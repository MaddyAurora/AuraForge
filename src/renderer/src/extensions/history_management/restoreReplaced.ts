import path from "path";

import type { VortexGameId } from "@vortex/shared";

import { installPathForGame } from "@/extensions/mod_management/selectors";
import type { IExtensionApi } from "@/types/IExtensionContext";
import getVortexPath from "@/util/getVortexPath";

import { listRecovery, recover } from "./recoveryStore";
import { restoreChecks } from "./restoreChecks";

/**
 * Puts a mod back from the backup taken when an update replaced it, after that update failed to
 * install. Resolves false when there's nothing to put back, as the mod was never taken out.
 */
export const restoreReplaced = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  modId: string,
  since: number,
): Promise<boolean> => {
  const { store } = api;
  if (store === undefined || store.getState().persistent.mods[gameId]?.[modId] !== undefined) {
    return false;
  }
  const root = path.join(getVortexPath("userData"), "Recovery");
  const { records } = await listRecovery(root);
  const record = records
    .filter(
      ({ created, game, items, replacement, restored, successor }) =>
        replacement &&
        successor === undefined &&
        game === gameId &&
        created >= since &&
        items[0]?.mod.id === modId &&
        !restored.includes(modId),
    )
    .sort((lhs, rhs) => rhs.created - lhs.created)[0];
  if (record === undefined) {
    throw new Error("No backup of the previous version was found");
  }

  const staging = installPathForGame(store.getState(), gameId);
  const { validate, register } = restoreChecks(store, record, staging);
  await recover(root, record.id, 0, staging, validate, register);
  window.dispatchEvent(new Event("auraforge-recovery"));
  return true;
};
