import { VortexGameId, VortexProfileId, VortexStagingFolder } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";

import { getGame } from "../../gamemode_management/util/getGame";
import { installPathForGame } from "../selectors";
import type { IDeployedFile } from "../types/IDeploymentMethod";
import type { FileAction, IFileEntry } from "../types/IFileEntry";
import { getManifest } from "./activationStore";
import { getCurrentActivator } from "./deploymentMethods";
import { findExternalChanges } from "./externalChanges";
import { type IDeployFiles, shownPath } from "./planDeployFiles";

/** A deployed file that was changed outside the app, as the deploy window shows it. */
export interface IOutsideChange {
  /** What the deploy goes by, with the action chosen. */
  entry: IFileEntry;
  /** Relative to the game's folder; a full path for one that's elsewhere. */
  path: string;
  /** The mod's id, or the staging folder's name for a mod that's gone. */
  mod: string;
}

/** The two things to do about each kind of change: keep it, or undo it. */
export const OUTSIDE_ACTIONS: Record<
  Exclude<IFileEntry["type"], "valchange">,
  readonly [FileAction, FileAction]
> = {
  refchange: ["import", "drop"],
  deleted: ["delete", "restore"],
  srcdeleted: ["import", "drop"],
};

/** "Newest" as what it comes to, so the window can say what will happen. */
const settle = (entry: IFileEntry): IFileEntry =>
  entry.action === "newest"
    ? { ...entry, action: entry.sourceModified > entry.destModified ? "drop" : "import" }
    : entry;

/**
 * AuraForge: the deployed files changed outside the app that a deploy would ask about, with the
 * actions its dialog preselects. Changes nothing.
 */
export async function findOutsideChanges(
  api: IExtensionApi,
  profileId: string,
  recentChanges: Set<string>,
): Promise<IOutsideChange[]> {
  const state = api.getState();
  const gameId = VortexGameId(state.persistent.profiles[profileId].gameId);
  const game = getGame(gameId);
  const gamePath = state.settings.gameMode.discovered?.[gameId]?.path;
  const method = getCurrentActivator(state, gameId, true);
  if (game === undefined || gamePath === undefined || method === undefined) {
    return [];
  }

  const modPaths = game.getModPaths(gamePath);
  const lastDeployment: { [typeId: string]: IDeployedFile[] } = {};
  for (const typeId of Object.keys(modPaths).filter((type) => !!modPaths[type])) {
    lastDeployment[typeId] = (await getManifest(api, typeId, gameId)).files;
  }
  const { toAsk } = await findExternalChanges(
    api,
    method,
    VortexProfileId(profileId),
    VortexStagingFolder(installPathForGame(state, gameId)),
    modPaths,
    lastDeployment,
    recentChanges,
  );

  const idByFolder = new Map(
    Object.entries(state.persistent.mods[gameId] ?? {}).map(
      ([id, mod]) => [mod.installationPath, id] as const,
    ),
  );
  return toAsk.map((entry) => ({
    entry: settle(entry),
    path: shownPath(gamePath, modPaths[entry.modTypeId], entry.filePath, entry.target),
    mod: idByFolder.get(entry.source) ?? entry.source,
  }));
}

/**
 * The files a deploy would change, without those that keeping an outside change leaves as they are:
 * the kept file goes to its mod first, so the deploy then finds it there.
 */
export const withoutKept = (
  files: IDeployFiles,
  outside: IOutsideChange[],
  isEnabled: (mod: string) => boolean,
): IDeployFiles => {
  const kept = new Map(
    outside
      .filter(({ entry, mod }) => entry.action === "import" && isEnabled(mod))
      .map((change) => [change.path, change]),
  );
  if (kept.size === 0) {
    return files;
  }
  return {
    ...files,
    changes: files.changes.filter((change) => {
      const keeps = kept.get(change.path);
      if (keeps === undefined) {
        return true;
      }
      const from = change.previousMod ?? change.mod;
      const missing = change.kind === "remove" || change.kind === "replace";
      return (
        from !== keeps.mod ||
        !(change.kind === "update" || (missing && keeps.entry.type === "srcdeleted"))
      );
    }),
  };
};
