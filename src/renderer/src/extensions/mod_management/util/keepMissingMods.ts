import type { VortexGameId } from "@vortex/shared";

import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import { activeProfile } from "../../profile_management/selectors";
import { setDeploymentNecessary } from "../actions/deployment";

/**
 * AuraForge: keeps mods whose folder is gone. If any is switched on, asks for a deploy, which can't
 * go ahead without its files and so opens the window that offers to bring them back.
 */
export function keepMissingMods(api: IExtensionApi, gameId: VortexGameId, modIds: string[]): void {
  const profile = activeProfile(api.getState());
  if (
    profile?.gameId !== gameId ||
    !modIds.some((modId) => profile.modState?.[modId]?.enabled === true)
  ) {
    return;
  }
  api.store.dispatch(setDeploymentNecessary(gameId, true));
  api.events.emit(
    "deploy-mods",
    (err: Error | null) => log("debug", "deploy for missing mods ended", { error: err?.message }),
    profile.id,
  );
}
