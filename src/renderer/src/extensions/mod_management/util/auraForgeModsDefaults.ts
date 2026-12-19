import type { IExtensionApi } from "../../../types/IExtensionContext";
import { setModsTableViewColumnWidths } from "../actions/modsTableViews";
import {
  setAuraForgeModsDefaults,
  setBetaModsTable,
  setModsTablePropertiesOpen,
} from "../actions/settings";
import type { IModsTableViewsState } from "../reducers/mods_table_views/modsTableViews";
import { AURAFORGE_MODS_DEFAULTS } from "../reducers/settings";

/**
 * Brings settings saved before AuraForge's Mods page defaults up to them, each step once:
 *
 * 1. The new table, with its Properties panel open.
 * 2. No saved column widths, so the narrower Version and Installation time defaults apply, and
 *    widths kept from a drag no longer push the table past the page.
 *
 * A fresh profile starts with them, and records so, so this leaves it alone; after a step runs,
 * a later choice of the user's is kept.
 */
export const applyAuraForgeModsDefaults = (api: IExtensionApi): void => {
  const state = api.getState();
  const applied = state.settings.mods?.auraForgeDefaults ?? 0;
  if (applied >= AURAFORGE_MODS_DEFAULTS) {
    return;
  }
  const dispatch = (action: Parameters<NonNullable<IExtensionApi["store"]>["dispatch"]>[0]) =>
    api.store?.dispatch(action);

  if (applied < 1) {
    dispatch(setBetaModsTable(true));
    dispatch(setModsTablePropertiesOpen(true));
  }
  if (applied < 2) {
    const views = (state.settings as { modsTableViews?: IModsTableViewsState }).modsTableViews;
    for (const [viewId, changes] of Object.entries(views?.changes ?? {})) {
      const widths = Object.keys(changes.widths ?? {});
      if (widths.length > 0) {
        dispatch(
          setModsTableViewColumnWidths(
            viewId,
            Object.fromEntries(widths.map((columnId) => [columnId, undefined])),
          ),
        );
      }
    }
  }
  dispatch(setAuraForgeModsDefaults(AURAFORGE_MODS_DEFAULTS));
};
