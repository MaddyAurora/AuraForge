import type { Dirent } from "fs";
import * as fs from "fs/promises";
import * as path from "path";

import {
  FOLDER_TAG_NAME,
  FOLDER_TAG_NAME_HIDDEN,
  getErrorCode,
  getErrorMessageOrDefault,
  OLD_FOLDER_TAG_NAME,
  type VortexGameId,
} from "@vortex/shared";

import { gameFolderCheckConfig } from "@/extensions/analytics/gameFolderCheck/config";
import { steamCheckInput } from "@/extensions/analytics/gameFolderCheck/steamInput";
import { HELD_FOLDER } from "@/extensions/download_management/util/downloadNames";
import { getGame } from "@/extensions/gamemode_management/util/getGame";
import { getModType } from "@/extensions/gamemode_management/util/modTypeExtensions";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";
import { log } from "@/util/log";
import { normPath } from "@/util/normPath";

import { installPathForGame, modsForGame } from "../../selectors";
import { readOwnManifest } from "../activationStore";
import { genSubDirFunc } from "../deploy";
import modName from "../modName";
import type { ILeftover } from "./leftovers";

// Which files in a game folder came from mods can only be told by exclusion. Steam's own list says
// what is the game's. Without it, only folders the app itself made for mods are looked through.

export type GameLeftoverReason = "gameCopy" | "gameMade" | "gameUnknown";

/** Why less than everything was searched: no Steam list, an unusable deployment record, or a change. */
export type GameSearchNote = "limited" | "record" | "busy";

const MARKERS = new Set([FOLDER_TAG_NAME, FOLDER_TAG_NAME_HIDDEN, OLD_FOLDER_TAG_NAME]);
const SAVE_FOLDER = /^(?:saves?|saved ?games?|savegames?|savedata|userdata)$/i;
const NEVER = [
  // the app's own: originals it set aside, and what it deployed
  /\.vortex_backup$/i,
  /^vortex\.deployment.*\.json$/i,
  // saves, and the orders mods and plugins load in
  /\.(?:sav|save|ess|fos|skse|f4se|sfs)$/i,
  /^(?:modlist|plugins|loadorder)\.txt$/i,
  // bought or downloaded in Bethesda's games, so not on Steam's list
  /^cc[a-z]{3}(?:sse|fo4)\d{3}-/i,
  /^sfbgs/i,
];

/** Names Windows can hardly touch, so they're left alone. */
const ODD_NAME = /[. ]$/;

/** A path in the game folder, spelled one way: "" is the game folder itself. */
const keyOf = (relPath: string) => relPath.replace(/\//g, "\\").toLowerCase();
const parentOf = (key: string) => key.slice(0, Math.max(0, key.lastIndexOf("\\")));
const join = (folder: string, name: string) => (folder === "" ? name : `${folder}\\${name}`);

export const gameFolder = (state: IState, gameId: VortexGameId): string | undefined =>
  state.settings.gameMode.discovered?.[gameId]?.path;

/** A folder's path as it's really spelled; undefined when it's missing or reached through a link. */
const spelled = async (gamePath: string, folder: string): Promise<string | undefined> => {
  try {
    const [from, to] = await Promise.all([
      fs.realpath(gamePath),
      fs.realpath(path.join(gamePath, folder)),
    ]);
    const relPath = path.relative(from, to).replace(/\//g, "\\");
    return keyOf(relPath) === folder ? relPath : undefined;
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return undefined;
    }
    throw err;
  }
};

const entriesOf = async (folder: string): Promise<Dirent[]> => {
  try {
    return await fs.readdir(folder, { withFileTypes: true });
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes(getErrorCode(err) ?? "")) {
      return [];
    }
    throw err;
  }
};

/** Whether a link leads to a file next to it, as some logs have one to the newest. */
const linksWithin = async (folder: string, name: string): Promise<boolean> => {
  const target = path.resolve(folder, await fs.readlink(path.join(folder, name)));
  return (
    path.dirname(target).toLowerCase() === folder.toLowerCase() &&
    (await fs.lstat(target).catch(() => undefined))?.isFile() === true
  );
};

/** Calls back for each file below a folder, following no links. */
const eachFile = async (
  folder: string,
  callback: (relPath: string) => void,
  relPath = "",
): Promise<void> => {
  for (const entry of await entriesOf(path.join(folder, relPath))) {
    const next = join(relPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.toLowerCase() !== HELD_FOLDER) {
        await eachFile(folder, callback, next);
      }
    } else if (entry.isFile()) {
      callback(next);
    }
  }
};

/** What Steam installed, or undefined when that can't be told for this folder. */
const steamFiles = async (
  state: IState,
  gameId: VortexGameId,
  gamePath: string,
): Promise<Set<string> | undefined> => {
  try {
    const input = await steamCheckInput(state, gameId, gameFolderCheckConfig().limits, false);
    if (input === undefined || normPath(input.gamePath) !== normPath(gamePath)) {
      return undefined;
    }
    const names = await window.api.gameFolderCheck.steamFiles(input);
    return names === null || names.length === 0 ? undefined : new Set(names.map(keyOf));
  } catch (err) {
    log("warn", "failed to read Steam's file list", { gameId, err: getErrorMessageOrDefault(err) });
    return undefined;
  }
};

/** Files by the mod they're from, and the mods each folder has files of. */
class ModFiles {
  readonly owners = new Map<string, string>();
  readonly #kinds = new Map<string, Set<string>>();
  readonly #direct = new Map<string, Set<string>>();
  readonly #below = new Map<string, Set<string>>();

  add(key: string, mod: string) {
    const note = (map: Map<string, Set<string>>, folder: string) =>
      map.set(folder, (map.get(folder) ?? new Set()).add(mod));
    if (!this.owners.has(key)) {
      this.owners.set(key, mod);
    }
    note(this.#direct, parentOf(key));
    const kinds = this.#kinds.get(parentOf(key)) ?? new Set();
    this.#kinds.set(parentOf(key), kinds.add(path.extname(key)));
    for (let folder = parentOf(key); folder !== ""; folder = parentOf(folder)) {
      note(this.#below, folder);
    }
  }

  /** The folders files go straight into. */
  folders(): string[] {
    return [...this.#direct.keys()];
  }

  /**
   * The mod that would have made a file right in a folder: the only one with files there, unless
   * the file is of a kind mods put there, as then it's as likely another mod's.
   */
  makerOf(folder: string, key: string): string | undefined {
    const mods = this.#direct.get(folder);
    return mods?.size === 1 && this.#kinds.get(folder)?.has(path.extname(key)) !== true
      ? [...mods][0]
      : undefined;
  }

  /** The one mod a folder belongs to; `null` when several do, `undefined` when none does. */
  modOf(folder: string): string | null | undefined {
    for (const mods of [this.#direct.get(folder), this.#below.get(folder)]) {
      if (mods?.size === 1) {
        return [...mods][0];
      }
    }
    return this.#below.has(folder) ? null : undefined;
  }
}

interface ISearch {
  gamePath: string;
  /** Files that are never offered: the game's, and those deployed now. */
  taken: Set<string>;
  /** Files deployed now or in the staging folder. */
  modFiles: ModFiles;
}

/** The files mods deployed, or undefined when the record can't be trusted. */
const deployedFiles = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  modPaths: Record<string, string>,
  toKey: (target: string) => string | undefined,
): Promise<Array<{ key: string; source: string }> | undefined> => {
  const staging = installPathForGame(api.getState(), gameId);
  const deployed: Array<{ key: string; source: string }> = [];
  for (const [modType, base] of Object.entries(modPaths)) {
    const record = await readOwnManifest(api, modType, base, staging);
    if (record.kind === "damaged" || record.kind === "other-instance") {
      return undefined;
    }
    if (record.kind === "read") {
      for (const { relPath, source, target } of record.manifest.files) {
        const key = toKey(path.join(base, target ?? "", relPath));
        if (key !== undefined) {
          deployed.push({ key, source });
        }
      }
    }
  }
  return deployed;
};

/** What the search should look through: whole folders, or only the files right in one. */
const placesToLook = async (
  gamePath: string,
  modPaths: string[],
  modFolders: string[],
  steam: Set<string> | undefined,
): Promise<{ whole: string[]; shallow: string[] }> => {
  const whole = new Set<string>();
  const shallow = new Set<string>();

  // folders the app made for mods aren't the game's
  const findMarked = async (relPath: string): Promise<void> => {
    const entries = await entriesOf(path.join(gamePath, relPath));
    if (relPath !== "" && entries.some(({ name }) => MARKERS.has(name.toLowerCase()))) {
      whole.add(keyOf(relPath));
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.toLowerCase() !== HELD_FOLDER) {
        await findMarked(join(relPath, entry.name));
      }
    }
  };
  await findMarked("");

  if (steam !== undefined) {
    const steamFolders = new Set<string>();
    for (const file of steam) {
      for (
        let folder = parentOf(file);
        folder !== "" && !steamFolders.has(folder);
        folder = parentOf(folder)
      ) {
        steamFolders.add(folder);
      }
    }
    modPaths.filter((folder) => folder !== "").forEach((folder) => whole.add(folder));
    for (const used of modFolders.filter((folder) => folder !== "")) {
      if (steamFolders.has(used)) {
        shallow.add(used);
        continue;
      }
      // up to the first folder the game shares, which stays out
      let folder = used;
      while (parentOf(folder) !== "" && !steamFolders.has(parentOf(folder))) {
        folder = parentOf(folder);
      }
      whole.add(folder);
    }
  }

  const covered = (folder: string): boolean => {
    for (let above = parentOf(folder); above !== ""; above = parentOf(above)) {
      if (whole.has(above)) {
        return true;
      }
    }
    return false;
  };
  return {
    whole: [...whole].filter((folder) => !covered(folder)),
    shallow: [...shallow].filter((folder) => !whole.has(folder) && !covered(folder)),
  };
};

const why = (
  { modFiles }: ISearch,
  key: string,
  root: string,
  deep: boolean,
): { reason: GameLeftoverReason; mod?: string } => {
  const owner = modFiles.owners.get(key);
  if (owner !== undefined) {
    return { reason: "gameCopy", mod: owner };
  }
  // the folder searched from is shared by all mods, so only what's right in it or its logs count
  for (let folder = parentOf(key); folder !== root && folder !== ""; folder = parentOf(folder)) {
    const mod = modFiles.modOf(folder);
    if (mod !== undefined) {
      return mod === null ? { reason: "gameUnknown" } : { reason: "gameMade", mod };
    }
  }
  const maker =
    deep && [root, join(root, "logs")].includes(parentOf(key))
      ? modFiles.makerOf(root, key)
      : undefined;
  return maker === undefined ? { reason: "gameUnknown" } : { reason: "gameMade", mod: maker };
};

/**
 * The leftovers in a folder. One holding nothing else, all for the same reason, becomes a single
 * item; `other` says that something in it has to stay.
 */
const look = async (
  search: ISearch,
  root: string,
  relPath: string,
  deep: boolean,
): Promise<{ items: ILeftover[]; other: boolean }> => {
  const folder = path.join(search.gamePath, relPath);
  const items: ILeftover[] = [];
  let other = false;
  for (const entry of await entriesOf(folder)) {
    const name = join(relPath, entry.name);
    const key = keyOf(name);
    if (entry.isDirectory()) {
      if (
        !deep ||
        SAVE_FOLDER.test(entry.name) ||
        entry.name.toLowerCase() === HELD_FOLDER ||
        ODD_NAME.test(entry.name)
      ) {
        other = true;
        continue;
      }
      const inside = await look(search, root, name, true);
      items.push(...inside.items);
      other ||= inside.other;
    } else if (
      MARKERS.has(entry.name.toLowerCase()) ||
      (entry.isSymbolicLink() && (await linksWithin(folder, entry.name)))
    ) {
      // goes along with its folder
    } else if (
      !entry.isFile() ||
      search.taken.has(key) ||
      NEVER.some((pattern) => pattern.test(entry.name)) ||
      ODD_NAME.test(entry.name)
    ) {
      other = true;
    } else {
      const { size, mtimeMs } = await fs.lstat(path.join(folder, entry.name));
      items.push({
        kind: "game",
        name,
        bytes: size,
        time: mtimeMs,
        files: 1,
        ...why(search, key, root, deep),
      });
    }
  }

  const [first] = items;
  const alike =
    first !== undefined &&
    items.every(({ reason, mod }) => reason === first.reason && mod === first.mod);
  if (other || !alike || keyOf(relPath) === root) {
    return { items, other };
  }
  return {
    items: [
      {
        ...first,
        name: relPath,
        bytes: items.reduce((sum, { bytes }) => sum + bytes, 0),
        time: Math.max(...items.map(({ time }) => time)),
        files: items.reduce((sum, { files }) => sum + (files ?? 0), 0),
      },
    ],
    other,
  };
};

/**
 * Looks for what mods left in the game folder, largest first. Changes nothing. Only the folders
 * mods use are looked through, and never offered are the game's own files, what's deployed now,
 * the app's own files, and what looks like a save.
 */
export const findGameLeftovers = async (
  api: IExtensionApi,
  gameId: VortexGameId,
): Promise<{ found: ILeftover[]; note?: GameSearchNote }> => {
  const state = api.getState();
  const discovery = state.settings.gameMode.discovered?.[gameId];
  const gamePath = gameFolder(state, gameId);
  const game = getGame(gameId);
  if (gamePath === undefined || game?.getModPaths === undefined) {
    return { found: [] };
  }
  const toKey = (target: string): string | undefined => {
    const relPath = path.relative(gamePath, target);
    return relPath.split(path.sep)[0] === ".." || path.isAbsolute(relPath)
      ? undefined
      : keyOf(relPath);
  };

  const modPaths = Object.fromEntries(
    Object.entries(game.getModPaths(gamePath)).filter(([, folder]) => !!folder),
  );
  const deployed = await deployedFiles(api, gameId, modPaths, toKey);
  if (deployed === undefined) {
    return { found: [], note: "record" };
  }

  const modFiles = new ModFiles();
  const mods = Object.values(modsForGame(state, gameId));
  const names = new Map(
    mods.flatMap((mod) => [mod.id, mod.installationPath].map((id) => [id, modName(mod)])),
  );
  for (const { key, source } of deployed) {
    modFiles.add(key, names.get(source) ?? source);
  }
  const staging = installPathForGame(state, gameId);
  for (const mod of mods) {
    const base = modPaths[mod.type ?? ""];
    if (mod.state !== "installed" || !mod.installationPath || base === undefined) {
      continue;
    }
    const target = path.join(base, genSubDirFunc(game, getModType(mod.type ?? ""))(mod));
    await eachFile(path.join(staging, mod.installationPath), (relPath) => {
      const key = toKey(path.join(target, relPath));
      if (key !== undefined) {
        modFiles.add(key, modName(mod));
      }
    });
  }

  const steam = await steamFiles(state, gameId, gamePath);
  const programs = [
    discovery?.executable ?? game.executable?.(gamePath),
    ...(game.requiredFiles ?? []),
    ...Object.values(discovery?.tools ?? {}).map(({ path: tool }) => tool),
  ]
    .filter((file): file is string => !!file)
    .map((file) => toKey(path.resolve(gamePath, file)))
    .filter((key): key is string => key !== undefined);

  const search: ISearch = {
    gamePath,
    taken: new Set([...(steam ?? []), ...deployed.map(({ key }) => key), ...programs]),
    modFiles,
  };
  const { whole, shallow } = await placesToLook(
    gamePath,
    Object.values(modPaths)
      .map(toKey)
      .filter((key): key is string => key !== undefined),
    modFiles.folders(),
    steam,
  );
  const found: ILeftover[] = [];
  for (const folder of [...whole, ...shallow]) {
    const relPath = await spelled(gamePath, folder);
    if (relPath !== undefined) {
      found.push(...(await look(search, folder, relPath, whole.includes(folder))).items);
    }
  }
  return {
    found: found.sort((a, b) => b.bytes - a.bytes),
    ...(steam === undefined ? { note: "limited" } : {}),
  };
};
