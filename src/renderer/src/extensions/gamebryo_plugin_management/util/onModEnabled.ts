import * as path from "path";

import { getErrorCode } from "@vortex/shared";
import { ProcessCanceled, UserCanceled } from "@vortex/shared/errors";
import type { Action } from "redux";

import { setAttributeFilter, setAttributeVisible } from "../../../actions/tables";
import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import type { IState } from "../../../types/IState";
import { getCollectionActiveSession } from "../../../util/collectionInstallSessionSelectors";
import * as fs from "../../../util/fs";
import { batchDispatch } from "../../../util/util";
import { installPath } from "../../mod_management/selectors";
import type { IMod } from "../../mod_management/types/IMod";
import renderModName from "../../mod_management/util/modName";
import { activeGameId, activeProfile } from "../../profile_management/selectors";
import type { IProfile } from "../../profile_management/types/IProfile";
import { setPluginEnabled } from "../actions/loadOrder";
import { incrementNewPluginCounter } from "../actions/plugins";
import { NAMESPACE } from "../statics";
import { gameSupported } from "./gameSupport";
import { isPluginName } from "./isPlugin";

function notifyMultiplePlugins(
  api: IExtensionApi,
  mod: IMod,
  profile: IProfile,
  plugins: string[],
) {
  const t = api.translate;
  const { store } = api;
  const modName = renderModName(mod, { version: false });
  api.sendNotification({
    id: `multiple-plugins-${mod.id}`,
    type: "info",
    message: t('The mod "{{ modName }}" contains multiple plugins', {
      replace: { modName },
      ns: NAMESPACE,
    }),
    replace: {
      modName,
      modId: mod.id,
      tag: mod.attributes?.referenceTag,
    },
    actions: [
      {
        title: "Show",
        action: (dismiss) => {
          const stateNow: IState = store.getState();
          const gameModeNow = activeGameId(stateNow);
          if (gameModeNow === profile.gameId) {
            api.events.emit("show-main-page", "gamebryo-plugins");
            store.dispatch(setAttributeVisible("gamebryo-plugins", "modName", true));
            store.dispatch(setAttributeFilter("gamebryo-plugins", "modName", modName));
          } else {
            api.sendNotification({
              type: "info",
              message: t('Please activate "{{ gameId }}" to enable plugins manually', {
                replace: { gameId: profile.gameId },
                ns: NAMESPACE,
              }),
            });
          }

          dismiss();
        },
      },
      {
        title: "Enable all",
        action: (dismiss) => {
          plugins.forEach((plugin) => api.store.dispatch(setPluginEnabled(plugin, true)));
          dismiss();
        },
      },
    ],
  });
}

/**
 * 'mod-enabled' handler: when enabling a mod we automatically enable its plugin, if there is
 * (exactly) one. If there are more the user gets a notification asking whether to enable all.
 */
export async function handleModEnabled(
  api: IExtensionApi,
  profileId: string,
  modId: string,
): Promise<void> {
  const state: IState = api.store.getState();
  const currentProfile = activeProfile(state);
  if (currentProfile === undefined) {
    return;
  }

  if (profileId !== currentProfile.id || !gameSupported(currentProfile.gameId)) {
    return;
  }

  const mod: IMod = state.persistent.mods[currentProfile.gameId][modId];
  if (mod === undefined) {
    log("error", "newly activated mod not found", {
      profileId,
      modId,
    });
    return;
  }

  // sampled before the directory read so a tail-of-install member does not lose the session
  const collectionInstallActive = getCollectionActiveSession(state) !== undefined;

  let files: string[];
  try {
    files = await fs.readdirAsync(path.join(installPath(state), mod.installationPath));
  } catch (err) {
    if (err instanceof ProcessCanceled || err instanceof UserCanceled) {
      return;
    }
    if (getErrorCode(err) === "ENOENT") {
      // it stays in the list: Deploy offers to install it again or restore it from a backup
      log("warn", "the files of an enabled mod are gone", { modId });
      api.sendNotification({
        id: `mod-files-gone-${modId}`,
        type: "warning",
        title: api.translate("The files of {{mod}} are gone", {
          replace: { mod: renderModName(mod, { version: false }) },
          ns: NAMESPACE,
        }),
        message: api.translate(
          "Its folder was deleted outside AuraForge, so the game won't get this mod. " +
            "Press Deploy to install it again, or uninstall it.",
          { ns: NAMESPACE },
        ),
      });
    } else {
      api.showErrorNotification("Failed to read mod", err);
    }
    return;
  }

  const plugins = files.filter((fileName) => isPluginName(fileName, currentProfile.gameId));

  if (plugins.length === 0) {
    return;
  }

  // A mod enabled during a collection install gets every plugin enabled, regardless of
  // plugin count or automation settings; the postprocess parser applies the curator's
  // explicit states on top.
  if (
    plugins.length === 1 ||
    collectionInstallActive ||
    mod.attributes?.enableallplugins === true
  ) {
    const batched: Action[] = plugins.map((plugin) => setPluginEnabled(plugin, true));
    batched.push(incrementNewPluginCounter(plugins.length));
    batchDispatch(api.store, batched);
  } else {
    notifyMultiplePlugins(api, mod, currentProfile, plugins);
  }
}
