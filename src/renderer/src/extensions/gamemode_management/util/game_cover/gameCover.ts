import * as path from "path";
import * as url from "url";

import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "../../../../types/IExtensionContext";
import type { IState } from "../../../../types/IState";
import * as fs from "../../../../util/fs";
import getVortexPath from "../../../../util/getVortexPath";
import { log } from "../../../../util/log";
import { setGameCover } from "../../actions/settings";

/** Where picked covers are copied, inside the user data folder so the portable folder carries them. */
export const COVERS_FOLDER = "covers";

export const COVER_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif", "bmp"];

/** The cover the user picked for a game, as a path relative to the user data folder. */
export const gameCover = (state: IState, gameId: string): string | undefined =>
  state.settings.gameMode.covers?.[gameId];

/** Something an `<img>` can load for a cover's relative path. */
export const coverURL = (
  cover: string | undefined,
  userData: string = getVortexPath("userData"),
): string | undefined =>
  cover === undefined ? undefined : url.pathToFileURL(path.join(userData, cover)).href;

/**
 * The relative path a picked image is copied to. Named for the game and the time, so a new pick
 * is a new file and nothing still showing the old one keeps a cached copy of it.
 */
export const coverPathFor = (gameId: string, source: string, now: number = Date.now()): string =>
  path.join(COVERS_FOLDER, `${gameId}-${now}${path.extname(source).toLowerCase()}`);

const removeCopy = async (cover: string | undefined) => {
  if (cover === undefined) {
    return;
  }
  try {
    await fs.removeAsync(path.join(getVortexPath("userData"), cover));
  } catch (err) {
    // a copy left behind only takes space
    log("debug", "couldn't remove an old game cover", { cover, error: (err as Error).message });
  }
};

/** Asks for an image, copies it into AuraForge's folder and makes it the game's cover. */
export const chooseGameCover = async (api: IExtensionApi, gameId: VortexGameId): Promise<void> => {
  const source = await api.selectFile({
    title: api.translate("Choose a cover image"),
    filters: [{ name: api.translate("Images"), extensions: COVER_EXTENSIONS }],
  });
  if (!source) {
    return;
  }
  const previous = gameCover(api.getState(), gameId);
  const cover = coverPathFor(gameId, source);
  const userData = getVortexPath("userData");
  try {
    await fs.ensureDirAsync(path.join(userData, COVERS_FOLDER));
    await fs.copyAsync(source, path.join(userData, cover));
  } catch (err) {
    api.showErrorNotification("Couldn't use that image as the cover", err, { allowReport: false });
    return;
  }
  api.store?.dispatch(setGameCover(gameId, cover));
  await removeCopy(previous);
};

/** Goes back to the game's own art. Only the picked copy is removed; nothing else is touched. */
export const resetGameCover = async (api: IExtensionApi, gameId: VortexGameId): Promise<void> => {
  const previous = gameCover(api.getState(), gameId);
  api.store?.dispatch(setGameCover(gameId, undefined));
  await removeCopy(previous);
};
