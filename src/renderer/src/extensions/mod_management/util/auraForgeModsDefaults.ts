import type { IExtensionApi } from "../../../types/IExtensionContext";
import {
  setAuraForgeModsDefaults,
  setBetaModsTable,
  setModsTablePropertiesOpen,
} from "../actions/settings";
import { AURAFORGE_MODS_DEFAULTS } from "../reducers/settings";

/**
 * Brings settings saved before AuraForge's Mods page defaults up to them, once: the new table,
 * with its Properties panel open. A fresh profile starts with them, and records so, so this
 * leaves it alone; after it runs, a switch back to the classic table is kept.
 */
export const applyAuraForgeModsDefaults = (api: IExtensionApi): void => {
  const applied = api.getState().settings.mods?.auraForgeDefaults ?? 0;
  if (applied >= AURAFORGE_MODS_DEFAULTS) {
    return;
  }
  api.store?.dispatch(setBetaModsTable(true));
  api.store?.dispatch(setModsTablePropertiesOpen(true));
  api.store?.dispatch(setAuraForgeModsDefaults(AURAFORGE_MODS_DEFAULTS));
};
