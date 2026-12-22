import { readdir } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode } from "@vortex/shared";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import { installPathForGame } from "../../mod_management/selectors";
import type { IMod } from "../../mod_management/types/IMod";
import { getManifest } from "../../mod_management/util/activationStore";
import { activeProfile } from "../../profile_management/selectors";
import type { IStateWithGamebryo } from "../types/IStateWithGamebryo";
import { gameDataPath, gameSupported, nativePlugins } from "./gameSupport";
import { isPluginName } from "./isPlugin";
import toPluginId from "./toPluginId";

/** A switched-on plugin that the game can't load, because a plugin it's built on won't be there. */
export interface IPluginNeed {
  /** The mod the plugin comes from. */
  modId: string;
  plugin: string;
  /** The plugin file it can't do without. */
  needs: string;
  /** missing: nothing here has it. mod-off: a switched-off mod does. plugin-off: only it is off. */
  state: "missing" | "mod-off" | "plugin-off";
  /** The switched-off mod that has it. */
  providerId?: string;
}

const listFolder = async (folder: string): Promise<string[]> => {
  try {
    return await readdir(folder);
  } catch (err) {
    // a folder that's gone is a problem of its own, which the deploy check lists apart
    if (["ENOENT", "ENOTDIR"].includes(getErrorCode(err) ?? "")) {
      return [];
    }
    throw err;
  }
};

/**
 * AuraForge: what the plugins of the active profile will lack once it's deployed. It goes by the
 * mods folder rather than the game's, so it can tell before anything changes; "Needs another
 * plugin" on the Plugins page and its notification go by what's in the game. Plugins about to be
 * switched on can be passed in `alsoOn`, to tell what they'd lack.
 */
export async function findPluginNeeds(
  api: IExtensionApi,
  profileId: string,
  getMasters: (filePath: string) => Promise<string[]>,
  alsoOn: string[] = [],
): Promise<IPluginNeed[]> {
  const state = api.getState<IStateWithGamebryo>();
  const profile = activeProfile(state);
  // which plugins are on is only known for the profile that's open
  if (profile?.id !== profileId || !gameSupported(profile.gameId)) {
    return [];
  }
  const { gameId } = profile;
  const staging = installPathForGame(state, gameId);
  const dataPath = gameDataPath(gameId);
  const isPlugin = (name: string) => isPluginName(name, gameId);

  const installed = Object.values(state.persistent.mods[gameId] ?? {}).filter(
    (mod: IMod) => mod.state === "installed" && !!mod.installationPath,
  );
  const mods = await Promise.all(
    installed.map(async (mod) => {
      const folder = path.join(staging, mod.installationPath);
      // most mods hold what goes into Data, others the Data folder itself
      const [own, inData] = await Promise.all([
        listFolder(folder),
        listFolder(path.join(folder, "Data")),
      ]);
      return {
        id: mod.id,
        enabled: profile.modState?.[mod.id]?.enabled === true,
        files: [
          ...own.filter(isPlugin).map((name) => path.join(folder, name)),
          ...inData.filter(isPlugin).map((name) => path.join(folder, "Data", name)),
        ],
      };
    }),
  );

  const provided = new Set<string>();
  const switchedOff = new Map<string, string>();
  for (const mod of mods) {
    for (const file of mod.files) {
      if (mod.enabled) {
        provided.add(toPluginId(file));
      } else {
        switchedOff.set(toPluginId(file), mod.id);
      }
    }
  }
  // what's in the game itself, without what mods put there: that goes again when they're off
  const manifest = await getManifest(api, "", gameId);
  const deployed = new Set((manifest?.files ?? []).map(({ relPath }) => relPath.toLowerCase()));
  for (const name of await listFolder(dataPath)) {
    if (!deployed.has(name.toLowerCase())) {
      provided.add(toPluginId(name));
    }
  }

  const natives = new Set(nativePlugins(gameId));
  const autoEnable = state.settings.plugins?.autoEnable === true;
  const turningOn = new Set(alsoOn.map(toPluginId));
  const isOn = (id: string, unknown: boolean) =>
    natives.has(id) || turningOn.has(id) || (state.loadOrder?.[id]?.enabled ?? unknown);

  const needs = new Map<string, IPluginNeed>();
  const plugins = mods.flatMap(({ id, enabled, files }) =>
    enabled ? files.map((file) => ({ modId: id, file })) : [],
  );
  for (const { modId, file } of plugins) {
    if (!isOn(toPluginId(file), autoEnable)) {
      continue;
    }
    // one that can't be read is reported by the Plugins page
    const masters = await getMasters(file).catch((): string[] => []);
    for (const master of masters) {
      const id = toPluginId(master);
      let need: Pick<IPluginNeed, "state" | "providerId">;
      if (provided.has(id)) {
        if (isOn(id, true)) {
          continue;
        }
        need = { state: "plugin-off" };
      } else {
        const providerId = switchedOff.get(id);
        need = providerId === undefined ? { state: "missing" } : { state: "mod-off", providerId };
      }
      needs.set(`${toPluginId(file)}|${id}`, {
        modId,
        plugin: path.basename(file),
        needs: master,
        ...need,
      });
    }
  }
  return [...needs.values()];
}
