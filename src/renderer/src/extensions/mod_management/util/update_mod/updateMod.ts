import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";
import { activeGameId } from "@/util/selectors";

import type { IMod } from "../../types/IMod";
import {
  confirmCollectionModUpdate,
  selectModsToUpdate,
} from "../collection_update_warning/collectionUpdateWarning";
import { runUpdates } from "./runUpdates";
import { canUpdate, updatableModIds } from "./updatableMods";

/**
 * Updates a mod to its newest file, asking first if a collection has it, as that pins its version.
 * AuraForge: deploys afterwards, unless other updates are still waiting.
 */
export const updateMod = async (api: IExtensionApi, mod: IMod, gameId: VortexGameId) => {
  const activeGame = activeGameId(api.getState());
  if (!(await confirmCollectionModUpdate(api, activeGame, mod.id))) {
    return;
  }

  const installed = api.getState().persistent.mods[activeGame]?.[mod.id];
  if (installed !== undefined && canUpdate(installed)) {
    await runUpdates(api, activeGame, [mod.id], { all: false });
    return;
  }

  // an archive that isn't installed, or a mod from elsewhere than Nexus Mods
  api.events.emit(
    "mod-update",
    gameId,
    mod.attributes?.modId,
    mod.attributes?.newestFileId,
    mod.attributes?.source,
  );
};

/**
 * AuraForge: updates every enabled mod the last check found an update for, or those of them that
 * are given, then deploys once. Asks first about mods that a collection has.
 */
export const updateAllMods = async (api: IExtensionApi, modIds?: string[]) => {
  const gameId = activeGameId(api.getState());
  const updatable = updatableModIds(api.getState()).filter(
    (modId) => modIds === undefined || modIds.includes(modId),
  );
  const chosen = await selectModsToUpdate(api, gameId, updatable);
  if (chosen.length > 0) {
    api.dismissNotification("check-mods-version-complete");
    await runUpdates(api, gameId, chosen, { all: true });
  }
};
