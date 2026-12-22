import { copyFile, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import getVortexPath from "../../../util/getVortexPath";

/** The files a game's plugin list and order are kept in. */
const LIST_FILES = ["plugins.txt", "loadorder.txt"];

/** Where the copy of a game's own plugin list is kept, inside AuraForge's folder. */
export const originalListFolder = (gameId: VortexGameId) =>
  path.join(getVortexPath("userData"), gameId, "plugin-list-before-auraforge");

const isMissing = (err: unknown) => getErrorCode(err) === "ENOENT";

/** How many plugins a list names. */
const countPlugins = (content: string) =>
  content.split(/\r?\n/).filter((line) => line.trim() !== "" && !line.startsWith("#")).length;

/**
 * AuraForge: copies the plugin list as it is into `target`, once: a copy that's there already is
 * the older one and stays. The copy only gets its name when it's complete. Resolves with how many
 * plugins it names, or undefined when nothing was copied.
 */
export async function keepOriginalList(
  source: string,
  target: string,
): Promise<number | undefined> {
  const there = await stat(target).then(
    () => true,
    (err: unknown) => {
      if (isMissing(err)) {
        return false;
      }
      throw err;
    },
  );
  if (there) {
    return undefined;
  }
  const partial = `${target}.partial`;
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { recursive: true });
  let plugins = 0;
  for (const name of LIST_FILES) {
    const copy = path.join(partial, name);
    try {
      await copyFile(path.join(source, name), copy);
    } catch (err) {
      if (isMissing(err)) {
        continue;
      }
      throw err;
    }
    plugins = Math.max(plugins, countPlugins(await readFile(copy, "latin1")));
  }
  // with nothing to keep, the empty folder still says that this game was looked at
  await rename(partial, target);
  return plugins > 0 ? plugins : undefined;
}

/** Keeps the list a game had before AuraForge first writes its own, and says so. */
export function makeOriginalListKeeper(api: IExtensionApi) {
  return async (gameId: VortexGameId, source: string): Promise<void> => {
    const target = originalListFolder(gameId);
    try {
      const plugins = await keepOriginalList(source, target);
      if (plugins !== undefined) {
        api.sendNotification({
          id: `plugin-list-kept-${gameId}`,
          type: "info",
          title: "Your old plugin list was saved",
          message:
            `AuraForge now keeps this game's plugin list, and only lists plugins that are ` +
            `installed. The list it found, with ${plugins} plugins, was copied first.`,
          actions: [
            { title: "Show the copy", action: () => void window.api.shell.openFile(target) },
          ],
        });
      }
    } catch (err) {
      api.sendNotification({
        id: `plugin-list-kept-${gameId}`,
        type: "warning",
        title: "Your old plugin list wasn't saved",
        message:
          "AuraForge now writes this game's plugin list and couldn't copy the one it found: " +
          getErrorMessageOrDefault(err),
      });
    }
  };
}
