import type { Dirent } from "fs";
import * as fs from "fs/promises";
import * as path from "path";

import { getErrorCode, getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";

import { setDownloadCheckpoint } from "../../actions/downloads";
import { startActivity, stopActivity } from "../../actions/session";
import { stateWritten } from "../../store/persistDiffMiddleware";
import { InsufficientDiskSpace, NotFound, ProcessCanceled } from "../../util/CustomErrors";
import * as vortexFs from "../../util/fs";
import getVortexPath from "../../util/getVortexPath";
import { log } from "../../util/log";
import { cleanFailedTransfer, testPathTransfer, transferPath } from "../../util/transferPath";
import { isPathValid, isReservedDirectory } from "../../util/util";
import { setDownloadPath } from "../download_management/actions/settings";
import { setTransferDownloads } from "../download_management/actions/transactions";
import { writeDownloadsTag } from "../download_management/util/downloadDirectory";
import getDownloadPath from "../download_management/util/getDownloadPath";
import { setInstallPath } from "../mod_management/actions/settings";
import { setTransferMods } from "../mod_management/actions/transactions";
import { installPathForGame } from "../mod_management/selectors";
import { withActivationLock } from "../mod_management/util/activationStore";
import { getCurrentActivator } from "../mod_management/util/deploymentMethods";
import { NoDeployment } from "../mod_management/util/exceptions";
import getInstallPath from "../mod_management/util/getInstallPath";

/** The folders that can be moved: every game's downloads, or one game's installed mods. */
export type MovableFolder = "downloads" | "staging";

/** A move that passed every check that can be made before it starts. */
export interface IFolderMove {
  readonly kind: MovableFolder;
  /** Only unset for downloads, which belong to all games. */
  readonly gameId: VortexGameId | undefined;
  readonly from: string;
  readonly to: string;
}

export type MoveProgress = (text: string, percent: number) => void;

/** Deployment methods that don't need the mods on the game's drive. */
const ANY_DRIVE = ["symlink_activator", "symlink_activator_elevated"];
/** Longer paths make archives and mods with long file names fail. */
const MAX_LENGTH = 150;
const ACTIVITY = "moving-folder";

const refuse = (reason: string) => new ProcessCanceled(reason);

/** Where a folder is now. Downloads are moved for all games at once, so theirs is the shared one. */
export const currentFolder = (
  state: IState,
  kind: MovableFolder,
  gameId: VortexGameId | undefined,
): string =>
  kind === "downloads"
    ? getDownloadPath(state.settings.downloads.path)
    : installPathForGame(state, gameId);

/** Where a folder is unless the user moves it: inside the app's own data folder. */
export const defaultFolder = (kind: MovableFolder, gameId: VortexGameId | undefined): string =>
  kind === "downloads" ? getDownloadPath("") : getInstallPath("", gameId);

const isInside = (inner: string, outer: string) => {
  const relative = path.relative(outer, inner);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
};
const overlap = (left: string, right: string) => isInside(left, right) || isInside(right, left);
export const sameFolder = (left: string, right: string) => path.relative(left, right) === "";

/** The path with links resolved, also when its last folders don't exist yet. */
async function real(folder: string): Promise<string> {
  try {
    return await fs.realpath(folder);
  } catch (err) {
    const parent = path.dirname(folder);
    if (getErrorCode(err) !== "ENOENT" || parent === folder) {
      return folder;
    }
    return path.join(await real(parent), path.basename(folder));
  }
}

async function deviceOf(folder: string): Promise<number> {
  try {
    return (await fs.stat(folder)).dev;
  } catch (err) {
    const parent = path.dirname(folder);
    if (getErrorCode(err) !== "ENOENT" || parent === folder) {
      throw err;
    }
    return deviceOf(parent);
  }
}

async function isEmpty(folder: string): Promise<boolean> {
  try {
    return (await fs.readdir(folder)).length === 0;
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return true;
    }
    throw err;
  }
}

/** Why nothing can be moved right now, or undefined when it can. */
export function moveBlocked(state: IState, kind: MovableFolder): string | undefined {
  if (Object.values(state.session.base.activity ?? {}).some((running) => running?.length > 0)) {
    return "Mods are being changed. Wait until that finishes.";
  }
  if (kind === "downloads") {
    const active = Object.values(state.persistent.downloads.files ?? {}).some((download) =>
      ["init", "started", "finalizing"].includes(download.state),
    );
    return active ? "Pause the running downloads, or wait until they finish." : undefined;
  }
  return Object.keys(state.session.base.toolsRunning ?? {}).length > 0
    ? "Close the game and its tools first."
    : undefined;
}

/**
 * Works out where a folder goes when the user picks `chosen`, and refuses what can't work or isn't
 * safe. Files only ever go into an empty folder: one that holds something, or a whole drive, gets
 * a new folder inside. Nothing on disk is changed.
 */
export async function planMove(
  state: IState,
  kind: MovableFolder,
  gameId: VortexGameId | undefined,
  chosen: string,
): Promise<IFolderMove> {
  const blocked = moveBlocked(state, kind);
  if (blocked !== undefined) {
    throw refuse(blocked);
  }
  if (!path.isAbsolute(chosen)) {
    throw refuse("Choose a folder on one of your drives.");
  }
  const from = currentFolder(state, kind, gameId);
  const source = await real(from);
  let to = await real(path.normalize(chosen));
  if (sameFolder(to, source)) {
    throw refuse("That's the folder in use now.");
  }
  if (path.dirname(to) === to || !(await isEmpty(to))) {
    to = path.join(to, kind === "downloads" ? "AuraForge Downloads" : `AuraForge Mods ${gameId}`);
    if (sameFolder(to, source)) {
      throw refuse("That's the folder in use now.");
    }
    if (!(await isEmpty(to))) {
      throw refuse(`${to} already holds files. Choose an empty folder.`);
    }
  }

  if (!isPathValid(to) || /[{}]/.test(to)) {
    throw refuse("That folder's name holds characters that can't be used here.");
  }
  if (to.length > MAX_LENGTH) {
    throw refuse("That folder's path is too long. Choose one closer to the drive's root.");
  }
  const appData = await real(getVortexPath("userData"));
  if (isReservedDirectory(to) || overlap(to, await real(path.join(appData, "Recovery")))) {
    throw refuse("AuraForge keeps its own files there. Choose another folder.");
  }
  if (isInside(to, await real(getVortexPath("application"))) && !isInside(to, appData)) {
    throw refuse("AuraForge's program files are there. Choose another folder.");
  }
  const discovered = state.settings.gameMode.discovered ?? {};
  for (const game of Object.values(discovered)) {
    if (game?.path && overlap(to, await real(game.path))) {
      throw refuse("A game is installed there. Choose a folder outside it.");
    }
  }
  const games = new Set([
    ...(gameId === undefined ? [] : [gameId]),
    ...Object.keys(state.persistent.mods ?? {}),
    ...Object.keys(state.settings.mods.installPath ?? {}),
  ]);
  const used = [
    getDownloadPath(state.settings.downloads.path),
    ...[...games].map((game) => installPathForGame(state, game)),
  ];
  for (const folder of used) {
    if (overlap(to, await real(folder))) {
      throw refuse(`${folder} is already used for downloads or mods. Choose a folder outside it.`);
    }
  }

  if (kind === "staging") {
    const method = getCurrentActivator(state, gameId, true)?.id;
    const gamePath = discovered[gameId]?.path;
    if (
      gamePath !== undefined &&
      !ANY_DRIVE.includes(method ?? "") &&
      (await deviceOf(to)) !== (await deviceOf(gamePath))
    ) {
      throw refuse(
        `Installed mods have to stay on the game's drive (${path.parse(gamePath).root}), ` +
          "or they can't be deployed.",
      );
    }
  }
  return { kind, gameId, from, to };
}

/** Throws unless everything in `from` is in `to` as well, with the same size. */
export async function verifyCopy(from: string, to: string): Promise<void> {
  const pending = [""];
  while (pending.length > 0) {
    const relative = pending.pop();
    const entries: Dirent[] = await fs.readdir(path.join(from, relative), { withFileTypes: true });
    pending.push(
      ...entries
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => path.join(relative, name)),
    );
    const files = entries.filter((entry) => !entry.isDirectory());
    for (let start = 0; start < files.length; start += 64) {
      await Promise.all(
        files.slice(start, start + 64).map(async ({ name }) => {
          const file = path.join(relative, name);
          const [before, after] = await Promise.all([
            fs.lstat(path.join(from, file)),
            fs.lstat(path.join(to, file)).catch(() => undefined),
          ]);
          if (
            after === undefined ||
            after.isFile() !== before.isFile() ||
            after.size !== before.size
          ) {
            throw refuse(`${file} wasn't copied correctly.`);
          }
        }),
      );
    }
  }
}

/**
 * Removes what an interrupted move left behind: an unfinished copy, or the rest of the old folder.
 * Refuses if that holds a file the folder in use doesn't have, so the only copy is never deleted.
 */
export async function removeUnfinishedCopy(copy: string, inUse: string): Promise<void> {
  if (overlap(await real(copy), await real(inUse))) {
    throw refuse(`Nothing was deleted: ${copy} is in use.`);
  }
  const pending = [""];
  while (pending.length > 0) {
    const relative = pending.pop();
    let entries: Dirent[];
    try {
      entries = await fs.readdir(path.join(copy, relative), { withFileTypes: true });
    } catch (err) {
      if (getErrorCode(err) === "ENOENT") {
        continue;
      }
      throw err;
    }
    for (const entry of entries) {
      const file = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        pending.push(file);
        continue;
      }
      // the app's own marks can be new in the copy
      const known = entry.name.startsWith("__vortex");
      if (!known && (await fs.lstat(path.join(inUse, file)).catch(() => undefined)) === undefined) {
        throw refuse(`Nothing was deleted: ${copy} holds ${file}, which ${inUse} doesn't have.`);
      }
    }
  }
  await vortexFs.removeAsync(copy);
}

/** The setting for a folder; one in the app's data folder keeps working when that is moved. */
function toSetting(folder: string): string {
  const appData = getVortexPath("userData");
  return isInside(folder, appData)
    ? path.join("{USERDATA}", path.relative(appData, folder))
    : folder;
}

/**
 * Points the app at the new folder. From here on the old one is only leftovers, and is noted as
 * such: if deleting it is interrupted, the next start offers to finish that.
 */
async function commit(api: IExtensionApi, { kind, gameId, from, to }: IFolderMove) {
  const { store } = api;
  if (kind === "staging") {
    store.dispatch(setInstallPath(gameId, toSetting(to)));
    store.dispatch(setTransferMods(gameId, from));
    return;
  }
  await writeDownloadsTag(api, to);
  // a paused download goes on writing to the file its checkpoint names
  const checkpoints = api.getState().persistent.downloads.checkpoints ?? {};
  for (const [id, checkpoint] of Object.entries(checkpoints)) {
    if (checkpoint?.dest !== undefined && isInside(checkpoint.dest, from)) {
      const dest = path.join(to, path.relative(from, checkpoint.dest));
      store.dispatch(setDownloadCheckpoint(id, { ...checkpoint, dest }));
    }
  }
  store.dispatch(setDownloadPath(toSetting(to)));
  store.dispatch(setTransferDownloads(from));
}

/** Takes the deployed mods out of the game: their links point into the folder that moves. */
async function purge(api: IExtensionApi, gameId: VortexGameId) {
  const deployable = await new Promise<boolean>((resolve, reject) => {
    api.events.emit("purge-mods", false, (err: Error | null) => {
      if (err === null) {
        resolve(true);
      } else if (err instanceof NoDeployment) {
        resolve(false);
      } else {
        reject(err);
      }
    });
  });
  // a purge that was cancelled, or couldn't start, doesn't report an error
  if (deployable && api.getState().persistent.deployment.purged?.[gameId] !== true) {
    throw refuse("The mods couldn't be taken out of the game, so nothing was moved.");
  }
}

/**
 * Moves a folder as planned. The old one is deleted only after every file was found in the new one
 * and the app uses that; until then any failure removes the copy and leaves the old folder in use.
 * Resolves to the old folder if it couldn't be deleted completely.
 */
export async function moveFolder(
  api: IExtensionApi,
  move: IFolderMove,
  onProgress: MoveProgress,
): Promise<string | undefined> {
  const { kind, gameId, from, to } = move;
  // time has passed since it was planned
  const blocked = moveBlocked(api.getState(), kind);
  if (blocked !== undefined) {
    throw refuse(blocked);
  }
  if (!(await isEmpty(to))) {
    throw refuse(`${to} already holds files. Choose an empty folder.`);
  }
  await fs.stat(from).catch(() => {
    throw refuse(`${from} can't be found. Reconnect its drive first.`);
  });

  const setTransfer = (destination: string | undefined) =>
    api.store.dispatch(
      kind === "downloads"
        ? setTransferDownloads(destination)
        : setTransferMods(gameId, destination),
    );

  onProgress("Checking free space", 0);
  await testPathTransfer(from, to);
  if (kind === "staging") {
    onProgress("Taking the mods out of the game", 0);
    await purge(api, gameId);
  }

  let committed = false;
  const transfer = async () => {
    setTransfer(to);
    await vortexFs.ensureDirWritableAsync(to, () =>
      Promise.reject(refuse("AuraForge isn't allowed to write to that folder.")),
    );
    onProgress("Moving files", 0);
    await transferPath(
      from,
      to,
      (_from, _to, percent) => onProgress("Moving files", percent),
      async () => {
        onProgress("Checking the moved files", 100);
        await verifyCopy(from, to);
        await commit(api, move);
        // the old folder may only go once the next start is sure to use the new one
        await stateWritten();
        committed = true;
        if (kind === "downloads") {
          api.events.emit("did-move-downloads");
        }
        onProgress("Removing the old folder", 100);
      },
    );
  };

  // keeps deploys, installs and other moves away meanwhile
  api.store.dispatch(startActivity("mods", ACTIVITY));
  if (kind === "downloads") {
    api.events.emit("will-move-downloads");
  }
  try {
    await (kind === "staging" ? withActivationLock(transfer) : transfer());
    setTransfer(undefined);
    return undefined;
  } catch (err) {
    if (committed) {
      log("warn", "old folder not deleted after a move", {
        from,
        err: getErrorMessageOrDefault(err),
      });
      // the user is told where it is
      setTransfer(undefined);
      return from;
    }
    // the folder was empty before, so everything in it is the unfinished copy
    try {
      await cleanFailedTransfer(to);
      setTransfer(undefined);
    } catch (cleanupErr) {
      // stays noted, so the next start offers to remove it
      log("warn", "failed to remove an unfinished move", getErrorMessageOrDefault(cleanupErr));
    }
    if (kind === "downloads") {
      api.events.emit("refresh-downloads", gameId, () => undefined);
    }
    throw err;
  } finally {
    api.store.dispatch(stopActivity("mods", ACTIVITY));
  }
}

/** A failed move in the user's words. */
export function describeMoveError(err: unknown): string {
  if (err instanceof InsufficientDiskSpace) {
    return "There isn't enough free space on that drive.";
  }
  if (err instanceof NotFound) {
    return "That drive can't be found.";
  }
  if (["EPERM", "EACCES", "EBUSY"].includes(getErrorCode(err) ?? "")) {
    return "A file is in use or protected. Close programs that may be using the folder and try again.";
  }
  return getErrorMessageOrDefault(err);
}
