import * as fs from "fs/promises";
import * as path from "path";

import { getErrorCode, getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import { startActivity, stopActivity } from "@/actions/session";
import {
  addLocalDownload,
  removeDownloadSilent,
  setCompatibleGames,
  setDownloadHash,
  setDownloadInstalled,
  setDownloadModInfo,
  setDownloadTime,
} from "@/extensions/download_management/actions/state";
import { downloadPathForGame } from "@/extensions/download_management/selectors";
import { TEMP_DOWNLOAD_PREFIX } from "@/extensions/download_management/util/downloadNames";
import { getGame } from "@/extensions/gamemode_management/util/getGame";
import { markHistoryReverted, setHistoryEvent } from "@/extensions/history_management/actions";
import type { IHistoryEvent } from "@/extensions/history_management/types";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";
import calculateFolderSize from "@/util/calculateFolderSize";
import { ProcessCanceled } from "@/util/CustomErrors";
import { IGNORABLE_PREFIXES } from "@/util/getFileList";
import { log } from "@/util/log";
import { batchDispatch } from "@/util/util";

import { INSTALLING_ACTIVITY } from "../../hooks/use_install_mods/useInstallMods.hook";
import { installPathForGame, modsForGame } from "../../selectors";
import { readOwnManifest } from "../activationStore";
import modName from "../modName";
import {
  findGameLeftovers,
  gameFolder,
  type GameLeftoverReason,
  type GameSearchNote,
} from "./gameLeftovers";
import {
  deleteHeld,
  type HeldKind,
  holdItems,
  type IFailedItem,
  type IHeldArea,
  type IHeldItem,
  listHeld,
  newHeldId,
  putBackItems,
} from "./heldFiles";

/** Opens the window that finds a game's unused downloads, mod folders and leftover game files. */
export const FIND_LEFTOVERS_EVENT = "auraforge-find-leftovers";

/** Told to the window when what's held changed, for the Storage page to look again. */
export const HELD_CHANGED_EVENT = "auraforge-held-files";

export const CLEANUP_EVENT = "files-cleaned";

/**
 * Why a file is thought to be unused: its mod was uninstalled, another version of its mod is
 * installed, it was never installed, an interrupted download left it, or no mod uses the folder.
 * The "game" reasons are for files in the game folder: a copy of an installed mod's file that isn't
 * deployed, made next to an installed mod's files, or neither.
 */
export type LeftoverReason =
  | "uninstalled"
  | "otherVersion"
  | "neverInstalled"
  | "unfinished"
  | "noMod"
  | GameLeftoverReason;

export interface ILeftover {
  kind: HeldKind;
  name: string;
  /** The mod's name, where the download has it. */
  title?: string;
  bytes: number;
  /** When the file was last changed. */
  time: number;
  reason: LeftoverReason;
  /** For "otherVersion": what's installed instead. */
  installed?: string;
  downloadId?: string;
  /** For the "game" reasons: the mod it belongs to, and how many files a folder has. */
  mod?: string;
  files?: number;
}

export interface ICleanupResult {
  held: IHeldItem[];
  failed: IFailedItem[];
}

const lower = (name: string | undefined) => (name ?? "").toLowerCase();

/** Why nothing can be cleaned or put back right now, or undefined when it can. */
export const cleanupBlocked = (state: IState): string | undefined =>
  Object.values(state.session.base.activity ?? {}).some((running) => running?.length > 0)
    ? "Mods are being changed. Wait until that finishes."
    : undefined;

/** The archives a mod of any game was installed from. */
const usedArchives = (state: IState) =>
  new Set(
    Object.values(state.persistent.mods ?? {}).flatMap((mods) =>
      Object.values(mods).map(({ archiveId }) => archiveId),
    ),
  );

/** The staging folders mods of any game are in: games can share one. */
const usedFolders = (state: IState) =>
  new Set(
    Object.values(state.persistent.mods ?? {}).flatMap((mods) =>
      Object.values(mods).flatMap(({ id, installationPath }) => [
        lower(id),
        lower(installationPath),
      ]),
    ),
  );

const downloading = (state: IState) =>
  Object.values(state.persistent.downloads.files ?? {}).some(({ state: at }) =>
    ["init", "started", "finalizing"].includes(at),
  );

/** The files a download, or a paused one's checkpoint, still writes to or is known by. */
const knownFiles = (state: IState) =>
  new Set([
    ...Object.values(state.persistent.downloads.files ?? {}).map(({ localPath }) =>
      lower(localPath),
    ),
    ...Object.values(state.persistent.downloads.checkpoints ?? {}).map((checkpoint) =>
      lower(checkpoint?.dest === undefined ? undefined : path.basename(checkpoint.dest)),
    ),
  ]);

/** Whether an item is still unused, asked again right before it's moved. */
const stillUnused = (state: IState, { kind, name, download }: IHeldItem): boolean => {
  switch (kind) {
    case "archive": {
      const known = download && state.persistent.downloads.files?.[download.id];
      return (
        known?.state === "finished" &&
        known.localPath === name &&
        !usedArchives(state).has(download?.id) &&
        !state.session.base.activity?.[INSTALLING_ACTIVITY]?.includes(download?.id ?? "")
      );
    }
    case "unfinished":
      return !downloading(state) && !knownFiles(state).has(lower(name));
    case "folder":
      return !usedFolders(state).has(lower(name));
    case "game":
      // can't be told from the state; `cleanLeftovers` looks at the disk again
      return false;
  }
};

const readFolder = async (folder: string) => {
  try {
    return await fs.readdir(folder, { withFileTypes: true });
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return [];
    }
    throw err;
  }
};

const unusedArchives = async (
  state: IState,
  gameId: VortexGameId,
  folder: string,
): Promise<ILeftover[]> => {
  const used = usedArchives(state);
  const mods = Object.values(modsForGame(state, gameId));
  const downloads = Object.entries(state.persistent.downloads.files ?? {}).filter(
    ([id, { game, localPath, state: at }]) =>
      at === "finished" && !!localPath && game?.[0] === gameId && !used.has(id),
  );
  const found = await Promise.all(
    downloads.map(async ([id, download]): Promise<ILeftover | undefined> => {
      const name = download.localPath ?? "";
      const info = await fs.lstat(path.join(folder, name)).catch(() => undefined);
      if (info?.isFile() !== true) {
        return undefined;
      }
      const nexusId = download.modInfo?.nexus?.ids?.modId;
      const other =
        nexusId === undefined
          ? undefined
          : mods.find(
              ({ attributes }) =>
                attributes?.source === "nexus" && String(attributes.modId) === String(nexusId),
            );
      const { installed, modInfo } = download;
      return {
        kind: "archive",
        name,
        title: modInfo?.name ?? modInfo?.meta?.logicalFileName,
        bytes: info.size,
        time: info.mtimeMs,
        downloadId: id,
        ...(other !== undefined
          ? { reason: "otherVersion", installed: modName(other, { version: true }) }
          : { reason: installed === undefined ? "neverInstalled" : "uninstalled" }),
      };
    }),
  );
  return found.filter((item): item is ILeftover => item !== undefined);
};

const unfinishedFiles = async (state: IState, folder: string): Promise<ILeftover[]> => {
  if (downloading(state)) {
    return [];
  }
  const known = knownFiles(state);
  const names = (await readFolder(folder))
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(TEMP_DOWNLOAD_PREFIX) &&
        !known.has(lower(entry.name)),
    )
    .map(({ name }) => name);
  return Promise.all(
    names.map(async (name) => {
      const { size, mtimeMs } = await fs.lstat(path.join(folder, name));
      return { kind: "unfinished", name, bytes: size, time: mtimeMs, reason: "unfinished" };
    }),
  );
};

/**
 * The staging folders the game's deployed files come from, or undefined when that can't be told:
 * then no folder is called unused.
 */
const deployedFolders = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  staging: string,
): Promise<Set<string> | undefined> => {
  const gamePath = api.getState().settings.gameMode.discovered?.[gameId]?.path;
  const modPaths = gamePath === undefined ? undefined : getGame(gameId)?.getModPaths?.(gamePath);
  if (modPaths === undefined) {
    return undefined;
  }
  const sources = new Set<string>();
  for (const [modType, deployPath] of Object.entries(modPaths)) {
    if (!deployPath) {
      continue;
    }
    const read = await readOwnManifest(api, modType, deployPath, staging);
    if (read.kind === "damaged" || read.kind === "other-instance") {
      return undefined;
    }
    if (read.kind === "read") {
      read.manifest.files.forEach(({ source }) => sources.add(lower(source)));
    }
  }
  return sources;
};

const unusedFolders = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  staging: string,
): Promise<ILeftover[]> => {
  const used = usedFolders(api.getState());
  const names = (await readFolder(staging))
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !used.has(lower(entry.name)) &&
        !IGNORABLE_PREFIXES.some((prefix) => lower(entry.name).startsWith(prefix)),
    )
    .map(({ name }) => name);
  const deployed =
    names.length === 0 ? new Set<string>() : await deployedFolders(api, gameId, staging);
  if (deployed === undefined) {
    return [];
  }
  return Promise.all(
    names
      .filter((name) => !deployed.has(lower(name)))
      .map(async (name) => {
        const folder = path.join(staging, name);
        const [{ mtimeMs }, bytes] = await Promise.all([
          fs.lstat(folder),
          calculateFolderSize(folder),
        ]);
        return { kind: "folder", name, bytes, time: mtimeMs, reason: "noMod" };
      }),
  );
};

/**
 * Looks for a game's archives no installed mod uses, what interrupted downloads left, and folders
 * among its installed mods that no mod uses, largest first. Changes nothing.
 */
export const findLeftovers = async (
  api: IExtensionApi,
  gameId: VortexGameId,
): Promise<ILeftover[]> => {
  const state = api.getState();
  const downloads = downloadPathForGame(state, gameId);
  const found = await Promise.all([
    unusedArchives(state, gameId, downloads),
    unfinishedFiles(state, downloads),
    // a mod being installed has a folder before it has an entry
    cleanupBlocked(state) === undefined
      ? unusedFolders(api, gameId, installPathForGame(state, gameId))
      : [],
  ]);
  return found.flat().sort((a, b) => b.bytes - a.bytes);
};

/** Looks for what mods left in the game folder. Changes nothing. */
export const findInGameFolder = async (
  api: IExtensionApi,
  gameId: VortexGameId,
): Promise<{ found: ILeftover[]; note?: GameSearchNote }> =>
  // half a deployment can't be told from leftovers
  cleanupBlocked(api.getState()) === undefined
    ? findGameLeftovers(api, gameId)
    : { found: [], note: "busy" };

/** The folder a kind of item is cleaned from and held in. */
const areaOf = (state: IState, gameId: VortexGameId, kind: HeldKind): string | undefined => {
  switch (kind) {
    case "folder":
      return installPathForGame(state, gameId);
    case "game":
      return gameFolder(state, gameId);
    default:
      return downloadPathForGame(state, gameId);
  }
};

/** The folders of a game that can hold cleaned files. */
export const heldAreas = (state: IState, gameId: VortexGameId): string[] => {
  const kinds: HeldKind[] = ["archive", "folder", "game"];
  const areas = kinds.map((kind) => areaOf(state, gameId, kind));
  return [...new Set(areas.filter((area): area is string => area !== undefined))];
};

/** Keeps deploys, installs and folder moves away meanwhile. */
const whileCleaning = async <T>(api: IExtensionApi, run: () => Promise<T>): Promise<T> => {
  const blocked = cleanupBlocked(api.getState());
  if (blocked !== undefined) {
    throw new ProcessCanceled(blocked);
  }
  api.store?.dispatch(startActivity("mods", "cleaning-up"));
  try {
    return await run();
  } finally {
    api.store?.dispatch(stopActivity("mods", "cleaning-up"));
    window.dispatchEvent(new Event(HELD_CHANGED_EVENT));
  }
};

/** Moves leftovers to the holding folder, and notes it in History. */
export const cleanLeftovers = (
  api: IExtensionApi,
  gameId: VortexGameId,
  leftovers: ILeftover[],
): Promise<ICleanupResult> =>
  whileCleaning(api, async () => {
    const state = api.getState();
    const id = newHeldId();
    const running = Object.keys(state.session.base.toolsRunning ?? {}).length > 0;
    if (running && leftovers.some(({ kind }) => kind === "game")) {
      throw new ProcessCanceled("The game or one of its tools is running. Close it first.");
    }
    const inGame = new Set<string>(
      leftovers.some(({ kind }) => kind === "game")
        ? (await findGameLeftovers(api, gameId)).found.map(({ name }) => name)
        : [],
    );
    const result: ICleanupResult = { held: [], failed: [] };

    for (const area of heldAreas(state, gameId)) {
      const items = leftovers
        .filter(({ kind }) => areaOf(state, gameId, kind) === area)
        .map(({ kind, name, bytes, downloadId }, index): IHeldItem => {
          const info =
            downloadId === undefined ? undefined : state.persistent.downloads.files[downloadId];
          return {
            kind,
            name,
            bytes,
            ...(kind === "game" ? { stored: `held-${index + 1}` } : {}),
            ...(downloadId !== undefined && info !== undefined
              ? { download: { id: downloadId, info } }
              : {}),
          };
        });
      if (items.length === 0) {
        continue;
      }
      const moved: IHeldItem[] = [];
      try {
        const { failed } = await holdItems(
          { id, gameId, created: Date.now(), items, area },
          (item) =>
            item.kind === "game" ? inGame.has(item.name) : stillUnused(api.getState(), item),
          (item) => {
            moved.push(item);
            if (item.download !== undefined) {
              api.store?.dispatch(removeDownloadSilent(item.download.id));
            }
          },
        );
        result.failed.push(...failed);
      } catch (err) {
        log("warn", "failed to clean up a folder", { area, err: getErrorMessageOrDefault(err) });
        result.failed.push(
          ...items
            .filter((item) => !moved.includes(item))
            .map(({ name }): IFailedItem => ({ name, reason: "failed" })),
        );
      }
      result.held.push(...moved);
    }

    if (result.held.length > 0) {
      api.ext.addToHistory?.("mods", {
        type: CLEANUP_EVENT,
        gameId,
        data: {
          heldId: id,
          count: result.held.length,
          bytes: result.held.reduce((sum, { bytes }) => sum + bytes, 0),
          name: result.held[0].name,
        },
      });
    }
    return result;
  });

/** Registers an archive as it was before it was cleaned. Returns how to take that back. */
const register = (api: IExtensionApi, { name, bytes, download }: IHeldItem) => {
  if (download === undefined || api.store === undefined) {
    return () => undefined;
  }
  const { id, info } = download;
  const [game] = info.game;
  batchDispatch(api.store, [
    addLocalDownload(id, game, name, bytes),
    ...Object.entries(info.modInfo ?? {}).map(([key, value]) => setDownloadModInfo(id, key, value)),
    ...(info.game.length > 1 ? [setCompatibleGames(id, info.game)] : []),
    ...(info.fileMD5 ? [setDownloadHash(id, info.fileMD5)] : []),
    ...(info.fileTime ? [setDownloadTime(id, info.fileTime)] : []),
    ...(info.installed
      ? [setDownloadInstalled(id, info.installed.gameId, info.installed.modId)]
      : []),
  ]);
  return () => {
    api.store?.dispatch(removeDownloadSilent(id));
  };
};

const cleanupEvent = (state: IState, id: string): IHistoryEvent | undefined =>
  state.persistent.history?.historyStacks?.mods?.find(
    ({ type, data }) => type === CLEANUP_EVENT && data?.heldId === id,
  );

/** The game's held files, one entry per cleanup and folder. */
export const heldBatches = async (state: IState, gameId: VortexGameId): Promise<IHeldArea[]> =>
  (await Promise.all(heldAreas(state, gameId).map(listHeld)))
    .flat()
    .filter((batch) => batch.gameId === gameId)
    .sort((a, b) => b.created - a.created);

/**
 * Puts a cleanup's files back where they were and marks it undone in History once nothing of it
 * is held any more. A file whose place is taken stays held.
 */
export const putBackCleanup = (
  api: IExtensionApi,
  gameId: VortexGameId,
  id: string,
): Promise<{ restored: number; failed: IFailedItem[] }> =>
  whileCleaning(api, async () => {
    const batches = (await heldBatches(api.getState(), gameId)).filter((batch) => batch.id === id);
    if (batches.length === 0) {
      throw new ProcessCanceled("The files aren't in the holding folder any more.");
    }
    const failed: IFailedItem[] = [];
    let restored = 0;
    let inPlace = 0;
    for (const { area } of batches) {
      const done = await putBackItems(area, id, (item) => register(api, item));
      restored += done.restored.length;
      inPlace += done.inPlace;
      failed.push(...done.failed);
    }
    const event = cleanupEvent(api.getState(), id);
    if (event !== undefined) {
      // History knows how many files there should be, also when a whole folder of them is gone
      const expected: number = event.data.left ?? event.data.count;
      const lost = expected - restored - inPlace - failed.length;
      if (lost > 0) {
        failed.push({ name: lost === 1 ? "1 file" : `${lost} files`, reason: "missing" });
      }
      api.store?.dispatch(
        failed.length === 0
          ? markHistoryReverted("mods", event)
          : setHistoryEvent("mods", {
              ...event,
              data: { ...event.data, left: expected - restored - inPlace },
            }),
      );
    }
    return { restored, failed };
  });

/** Deletes a cleanup's held files for good, after which History can't undo it. */
export const deleteCleanup = (
  api: IExtensionApi,
  gameId: VortexGameId,
  id: string,
): Promise<void> =>
  whileCleaning(api, async () => {
    const batches = (await heldBatches(api.getState(), gameId)).filter((batch) => batch.id === id);
    for (const { area } of batches) {
      await deleteHeld(area, id);
    }
    const event = cleanupEvent(api.getState(), id);
    if (event !== undefined) {
      api.store?.dispatch(
        setHistoryEvent("mods", { ...event, data: { ...event.data, deleted: true } }),
      );
    }
  });

/** Why something couldn't be put back, for the user. */
export const describeFailed = (failed: IFailedItem[]): string => {
  const reasons: Record<IFailedItem["reason"], string> = {
    exists: "something else is in its place now",
    missing: "not in the holding folder any more",
    failed: "Windows wouldn't move it",
  };
  const shown = failed.slice(0, 5).map(({ name, reason }) => `${name}: ${reasons[reason]}`);
  const more = failed.length > shown.length ? [`and ${failed.length - shown.length} more`] : [];
  return [...shown, ...more].join("\n");
};
