import type { ISettingsMods } from "@/types/IState";

import { actionsToPartialReducerSpec } from "../../../reducers/builder";
import * as actions from "../actions/settings";

/** The newest of AuraForge's one-time Mods page defaults; see applyAuraForgeModsDefaults. */
export const AURAFORGE_MODS_DEFAULTS = 2;

declare module "@/types/IState" {
  interface ISettingsMods {
    /** Whether the Properties panel shows beside the new Mods table. */
    propertiesOpen: boolean;
  }
}

/**
 * What this reducer keeps under `settings.mods`: all of it but the FOMOD installer's sandbox
 * switch, which that installer's own reducer keeps there.
 */
type ModsSettingsState = Omit<ISettingsMods, "installerSandbox">;

const defaultState: ModsSettingsState = {
  installPath: {},
  installPathMode: "userData",
  suggestInstallPathDirectory: "Vortex Mods",
  modlistState: {},
  activator: {},
  showDropzone: true,
  confirmPurge: true,
  cleanupOnDeploy: false,
  // AuraForge shows the new table, with its Properties panel, from the start.
  betaTable: true,
  propertiesOpen: true,
  auraForgeDefaults: AURAFORGE_MODS_DEFAULTS,
};

/**
 * reducer for changes to settings regarding mods. Partial: installer_fomod_ipc owns
 * installerSandbox in the same slice.
 */
export const settingsReducer = actionsToPartialReducerSpec<ISettingsMods, typeof actions>(
  defaultState,
  actions,
  {
    setInstallPath: (state, { gameId, path }) => ({
      ...state,
      installPath: { ...state.installPath, [gameId]: path },
    }),
    setInstallPathMode: (state, mode) => ({ ...state, installPathMode: mode }),
    setSuggestInstallPathDirectory: (state, path) => ({
      ...state,
      suggestInstallPathDirectory: path,
    }),
    setActivator: (state, { gameId, activatorId }) => ({
      ...state,
      activator: { ...state.activator, [gameId]: activatorId },
    }),
    setShowModDropzone: (state, show) => ({ ...state, showDropzone: show }),
    setConfirmPurge: (state, confirm) => ({ ...state, confirmPurge: confirm }),
    setCleanupOnDeploy: (state, cleanup) => ({ ...state, cleanupOnDeploy: cleanup }),
    setBetaModsTable: (state, beta) => ({ ...state, betaTable: beta }),
    setModsTablePropertiesOpen: (state, open) => ({ ...state, propertiesOpen: open }),
    setAuraForgeModsDefaults: (state, version) => ({ ...state, auraForgeDefaults: version }),
  },
  {
    installPath: {
      // shouldn't be possible
      description: () => "Severe! Invalid set of staging folders",
      elements: {
        _: {
          description: () => "Severe! A mod staging folder was corrupted and has to be reset",
          type: "string",
        },
      },
    },
  },
);
