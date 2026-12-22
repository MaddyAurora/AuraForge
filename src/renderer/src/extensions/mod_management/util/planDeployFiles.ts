import type { BigIntStats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IGame } from "@/types/IGame";
import getNormalizeFunc, { type Normalize } from "@/util/getNormalizeFunc";

import { getGame } from "../../gamemode_management/util/getGame";
import { getModType } from "../../gamemode_management/util/modTypeExtensions";
import { BACKUP_TAG, type IDeployment, mapWithConcurrency } from "../LinkingDeployment";
import { mergedSourceName, mergersFor } from "../modMerging";
import { installPathForGame } from "../selectors";
import type { IDeployedFile, IDeploymentMethod } from "../types/IDeploymentMethod";
import type { IMod } from "../types/IMod";
import type { IResolvedMerger } from "../types/IResolvedMerger";
import { getManifest } from "./activationStore";
import BlacklistSet, { fileOverrideEntries } from "./BlacklistSet";
import { genSubDirFunc } from "./deploy";
import { deployedFilePath } from "./deployedFilePath";
import { getCurrentActivator } from "./deploymentMethods";
import { doSortMods } from "./sort";
import { addStagedFiles, diffDeployments } from "./stagedFiles";

/** How many staging folders are read at once. */
const FOLDERS_AT_ONCE = 8;

/** One file a deploy would change in the game folder. */
export interface IDeployFileChange {
  /**
   * add: nothing of a mod is there yet; replace: it's another mod's so far; update: the same mod's,
   * but the file changed; remove: it goes, with nothing in its place.
   */
  kind: "add" | "replace" | "update" | "remove";
  /** Relative to the game's folder; a full path for one that's elsewhere. */
  path: string;
  /** The mod it comes from, or came from for one that goes: its id, or the staging folder's name
   * for a mod that's gone. */
  mod: string;
  /** For one that's another mod's so far, that mod. */
  previousMod?: string;
  /** No mod put the file that's there now, so it's backed up first. */
  backsUp?: boolean;
  /** For one that goes: the file it replaced comes back from its backup. */
  restores?: boolean;
}

export interface IDeployFiles {
  changes: IDeployFileChange[];
  /** Files put together from several mods while deploying. What's in them isn't known before. */
  combined: string[];
}

/** Thrown when nobody waits for the answer any more. */
export class PlanAbandoned extends Error {}

/** A deployed file's path within the game's folder, or in full for one that's elsewhere. */
export const shownPath = (
  gamePath: string,
  basePath: string,
  relPath: string,
  target: string | undefined,
): string => {
  const full = deployedFilePath(basePath, target, relPath);
  const relative = path.relative(gamePath, full);
  return relative.startsWith("..") || path.isAbsolute(relative) ? full : relative;
};

const toDeployment = (
  files: IDeployedFile[],
  normalize: Normalize,
  method: IDeploymentMethod,
): IDeployment =>
  Object.fromEntries(
    files.map((file) => {
      // moving files leaves a stand-in in the staging folder, under a name of its own
      const relPath = method.getDeployedPath(file.relPath);
      return [normalize(path.join(file.target || "", relPath)), { ...file, relPath }];
    }),
  );

/** The files that merges put together for a mod type, over whatever the mods bring there. */
const mergedPaths = (
  game: IGame,
  mergers: IResolvedMerger[],
  typeId: string,
  staged: Array<{ modPath: string; files: IDeployedFile[] }>,
  lastFiles: IDeployedFile[],
): string[] => {
  const outputs = new Set<string>();
  const used = new Set<IResolvedMerger>();
  if (mergers.length === 0 && (typeId !== "" || game.mergeArchive === undefined)) {
    return [];
  }
  for (const { modPath, files } of staged) {
    for (const { relPath } of files) {
      const filePath = path.join(modPath, relPath);
      if (typeId === "" && game.mergeArchive?.(filePath) === true) {
        outputs.add(relPath);
        continue;
      }
      const merger = mergers.find(({ match }) => match.filter(filePath));
      if (merger !== undefined) {
        used.add(merger);
      }
    }
  }
  used.forEach(({ match }) => match.baseFiles(lastFiles).forEach(({ out }) => outputs.add(out)));
  return [...outputs];
};

const lstatIfThere = async (file: string): Promise<BigIntStats | undefined> => {
  try {
    return await lstat(file, { bigint: true });
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return undefined;
    }
    throw err;
  }
};

/** Which of the files are there. A listing per folder is quicker than a look at each of them. */
const findPresent = async (files: string[]): Promise<Set<string>> => {
  const byFolder = new Map<string, string[]>();
  for (const file of files) {
    const folder = path.dirname(file);
    const inFolder = byFolder.get(folder);
    if (inFolder === undefined) {
      byFolder.set(folder, [file]);
    } else {
      inFolder.push(file);
    }
  }
  const present = new Set<string>();
  await mapWithConcurrency(
    [...byFolder],
    async ([folder, inFolder]) => {
      let names: Set<string>;
      try {
        names = new Set((await readdir(folder)).map((name) => name.toLowerCase()));
      } catch (err) {
        if (["ENOENT", "ENOTDIR"].includes(getErrorCode(err) ?? "")) {
          return;
        }
        throw err;
      }
      inFolder
        .filter((file) => names.has(path.basename(file).toLowerCase()))
        .forEach((file) => present.add(file));
    },
    FOLDERS_AT_ONCE,
  );
  return present;
};

/** Which of the files to add have something in their place already that isn't the mod's own link. */
const findOccupied = async (
  added: Array<{ target: string; source: string }>,
): Promise<Set<string>> => {
  const present = await findPresent(added.map(({ target }) => target));
  const occupied = new Set<string>();
  await mapWithConcurrency(
    added.filter(({ target }) => present.has(target)),
    async ({ target, source }) => {
      const [there, staged] = await Promise.all([lstatIfThere(target), lstatIfThere(source)]);
      const isLink =
        there?.isSymbolicLink() === true ||
        (there !== undefined && there.ino === staged?.ino && there.dev === staged.dev);
      if (there !== undefined && !isLink) {
        occupied.add(target);
      }
    },
    FOLDERS_AT_ONCE,
  );
  return occupied;
};

/**
 * AuraForge: the files a deploy of the profile would change, worked out the way the deploy does it,
 * from the staging folders and the last deployment, writing nothing. It can't foresee what merges
 * and the game's own extension make of the files while deploying. Rejects with PlanAbandoned once
 * `isWanted` says nobody waits for it.
 */
export async function planDeployFiles(
  api: IExtensionApi,
  profileId: string,
  isWanted: () => boolean = () => true,
): Promise<IDeployFiles> {
  const checkWanted = () => {
    if (!isWanted()) {
      throw new PlanAbandoned();
    }
  };

  const state = api.getState();
  const profile = state.persistent.profiles[profileId];
  const gameId = VortexGameId(profile.gameId);
  const game = getGame(gameId);
  const discovery = state.settings.gameMode.discovered?.[gameId];
  const method = getCurrentActivator(state, gameId, true);
  const result: IDeployFiles = { changes: [], combined: [] };
  if (game === undefined || discovery?.path === undefined || method === undefined) {
    return result;
  }

  const gamePath = discovery.path;
  const staging = installPathForGame(state, gameId);
  const mods = state.persistent.mods[gameId] ?? {};
  const sorted = (await doSortMods(api, profile, mods)).filter((mod) => !!mod.installationPath);
  const idByFolder = new Map(
    Object.values(mods).map((mod: IMod) => [mod.installationPath, mod.id] as const),
  );
  const modOf = (file: IDeployedFile) => idByFolder.get(file.source) ?? file.source;
  const mergers = mergersFor(game, discovery);

  const modPaths = game.getModPaths(gamePath);
  for (const typeId of Object.keys(modPaths).filter((type) => !!modPaths[type])) {
    checkWanted();
    const basePath = modPaths[typeId];
    const normalize = await getNormalizeFunc(basePath);
    const lastFiles = (await getManifest(api, typeId, gameId)).files;
    const before = toDeployment(lastFiles, normalize, method);
    const subDir = genSubDirFunc(game, getModType(typeId));
    const typeMods = sorted.filter((mod) => (mod.type || "") === typeId);

    const skip = new BlacklistSet([], game, normalize);
    typeMods
      .flatMap((mod) => fileOverrideEntries(mod, basePath, normalize))
      .forEach((entry) => skip.add(entry));
    const staged = await mapWithConcurrency(
      typeMods,
      async (mod) => {
        checkWanted();
        const modPath = path.join(staging, mod.installationPath);
        const files: IDeployment = {};
        await addStagedFiles(
          { sourcePath: modPath, sourceName: mod.installationPath, deployPath: subDir(mod) },
          skip,
          normalize,
          () => files,
        );
        return { modPath, files: Object.values(files) };
      },
      FOLDERS_AT_ONCE,
    );
    checkWanted();

    // in the order they're deployed, so the last one to bring a file has it
    const after = toDeployment(
      staged.flatMap(({ files }) => files),
      normalize,
      method,
    );

    const merged = mergedPaths(
      game,
      mergers.filter(({ modType }) => modType === typeId),
      typeId,
      staged,
      lastFiles,
    );
    const shown = (file: Pick<IDeployedFile, "relPath" | "target">) =>
      shownPath(gamePath, basePath, file.relPath, file.target);
    const mergedDir = subDir(null);
    for (const relPath of merged) {
      const key = normalize(path.join(mergedDir, relPath));
      delete before[key];
      delete after[key];
      result.combined.push(shown({ relPath, target: mergedDir }));
    }

    const diff = diffDeployments(before, after);
    const added = diff.added.map((key) => ({
      key,
      target: path.join(basePath, after[key].target || "", after[key].relPath),
      source: path.join(staging, after[key].source, after[key].relPath),
    }));
    const occupied = await findOccupied(added);
    const removed = diff.removed.map((key) => ({
      key,
      backup: path.join(basePath, before[key].target || "", before[key].relPath) + BACKUP_TAG,
    }));
    const backups = await findPresent(removed.map(({ backup }) => backup));
    // a merged file that nothing goes into any more is just removed
    const nameOf = (file: IDeployedFile) =>
      file.source === mergedSourceName(typeId) && file.merged?.length
        ? file.merged[0]
        : modOf(file);

    // not pushed as arguments: a mod can bring more files than a call takes
    result.changes = result.changes.concat(
      added.map(
        ({ key, target }): IDeployFileChange => ({
          kind: "add",
          path: shown(after[key]),
          mod: modOf(after[key]),
          ...(occupied.has(target) ? { backsUp: true } : {}),
        }),
      ),
      diff.sourceChanged.map(
        (key): IDeployFileChange => ({
          kind: "replace",
          path: shown(after[key]),
          mod: modOf(after[key]),
          previousMod: nameOf(before[key]),
        }),
      ),
      diff.contentChanged.map(
        (key): IDeployFileChange => ({
          kind: "update",
          path: shown(after[key]),
          mod: modOf(after[key]),
        }),
      ),
      removed.map(
        ({ key, backup }): IDeployFileChange => ({
          kind: "remove",
          path: shown(before[key]),
          mod: nameOf(before[key]),
          ...(backups.has(backup) ? { restores: true } : {}),
        }),
      ),
    );
  }
  checkWanted();
  return result;
}
