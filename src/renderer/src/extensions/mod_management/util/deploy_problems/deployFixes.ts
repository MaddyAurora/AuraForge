import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";
import { getBatchContext, withBatchContext } from "@/util/BatchContext";

import { setPluginEnabled } from "../../../gamebryo_plugin_management/actions/loadOrder";
import { setModRequirementHidden } from "../../../health_check/actions/persistent";
import { setModsEnabled } from "../../../profile_management/actions/profiles";
import { setDeploymentNecessary } from "../../actions/deployment";
import { addModRule, removeModRule } from "../../actions/mods";
import type { IInstallOptions } from "../../types/IInstallOptions";
import type { IModRule } from "../../types/IMod";
import type { IRequirementProblem } from "./deployProblems";

/** Which profile the fixes are for. */
interface IFixTarget {
  profileId: string;
  gameId: VortexGameId;
}

const changed = (api: IExtensionApi, { gameId }: IFixTarget) =>
  api.store.dispatch(setDeploymentNecessary(gameId, true));

export const switchMod = async (
  api: IExtensionApi,
  target: IFixTarget,
  modId: string,
  enabled: boolean,
): Promise<void> => {
  // the deploy is waiting already, so the change mustn't start another
  await setModsEnabled(api, target.profileId, [modId], enabled, { allowAutoDeploy: false });
  changed(api, target);
};

/** Switches one plugin on or off, leaving the rest of its mod as it is. */
export const switchPlugin = (
  api: IExtensionApi,
  target: IFixTarget,
  plugin: string,
  enabled: boolean,
): void => {
  api.store.dispatch(setPluginEnabled(plugin, enabled));
  changed(api, target);
};

/** Has one mod load after the other, so its files are the ones the game gets. */
export const chooseWinner = (
  api: IExtensionApi,
  target: IFixTarget,
  winnerId: string,
  loserId: string,
): void => {
  api.store.dispatch(
    addModRule(target.gameId, winnerId, {
      type: "after",
      reference: { id: loserId, versionMatch: "*" },
    }),
  );
  changed(api, target);
};

export const removeRule = (
  api: IExtensionApi,
  target: IFixTarget,
  modId: string,
  rule: IModRule,
): void => {
  api.store.dispatch(removeModRule(target.gameId, modId, rule));
  changed(api, target);
};

/**
 * The requirement stays with the mod, marked as ignored, as collections do it. One from Nexus Mods
 * is hidden the way the Health check page does it, which is also where to get it back.
 */
export const ignoreRequirement = (
  api: IExtensionApi,
  target: IFixTarget,
  { modId, rule, nexus }: IRequirementProblem,
): void => {
  if (nexus !== undefined) {
    api.store.dispatch(setModRequirementHidden(nexus.modId, nexus.requirementId, true));
    return;
  }
  api.store.dispatch(addModRule(target.gameId, modId, { ...rule, ignored: true }));
};

const install = (api: IExtensionApi, downloadId: string, options: IInstallOptions) =>
  new Promise<string | undefined>((resolve, reject) => {
    api.events.emit("start-install-download", downloadId, options, (err, modId) =>
      err ? reject(err) : resolve(modId),
    );
  });

export const installRequired = async (
  api: IExtensionApi,
  target: IFixTarget,
  downloadId: string,
): Promise<void> => {
  const modId = await install(api, downloadId, { allowAutoEnable: false });
  if (modId !== undefined) {
    await switchMod(api, target, modId, true);
  }
};

/** Installs a mod again from its archive, with the choices made the last time. */
export const reinstall = async (
  api: IExtensionApi,
  target: IFixTarget,
  modId: string,
): Promise<void> => {
  const mod = api.getState().persistent.mods[target.gameId]?.[modId];
  if (mod?.archiveId === undefined) {
    throw new Error("The mod has no archive to install it from.");
  }
  const { installerChoices: choices } = mod.attributes ?? {};
  const { archiveId } = mod;
  const installed = await withBatchContext("install-mod", [archiveId], () => {
    // its files are gone, so there's no second copy to ask about: the new one takes its place
    getBatchContext("install-mod", archiveId)?.set("replace-or-variant", "replace");
    return install(api, archiveId, {
      ...(choices === undefined ? {} : { choices }),
      allowAutoEnable: false,
    });
  });
  if (installed !== undefined) {
    await switchMod(api, target, installed, true);
  }
};
