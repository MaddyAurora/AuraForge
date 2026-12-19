import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import { AURAFORGE_MODS_DEFAULTS } from "../reducers/settings";
import { applyAuraForgeModsDefaults } from "./auraForgeModsDefaults";

const apiWith = (mods: object, modsTableViews?: object) => {
  const dispatch = vi.fn();
  const api = {
    getState: () => ({ settings: { mods, modsTableViews } }),
    store: { dispatch },
  } as unknown as IExtensionApi;
  return {
    api,
    actions: () => dispatch.mock.calls.map(([action]) => action),
    types: () => dispatch.mock.calls.map(([action]) => action.type),
  };
};

const views = {
  selected: "all",
  changes: {
    all: { widths: { version: 64, name: 410 } },
    status: { sort: { columnId: "name", direction: "asc" } },
  },
};

describe("applyAuraForgeModsDefaults", () => {
  it("switches settings saved before AuraForge to the new table and clears saved widths", () => {
    const { api, actions, types } = apiWith({ betaTable: false, propertiesOpen: false }, views);

    applyAuraForgeModsDefaults(api);

    expect(types()).toEqual([
      "SET_BETA_MODS_TABLE",
      "SET_MODS_TABLE_PROPERTIES_OPEN",
      "SET_MODS_TABLE_VIEW_COLUMN_WIDTHS",
      "AURAFORGE_SET_MODS_DEFAULTS",
    ]);
    expect(actions()[2].payload).toEqual({
      viewId: "all",
      widths: { version: undefined, name: undefined },
    });
  });

  it("only clears widths for settings that already had the new table", () => {
    const { api, types } = apiWith({ betaTable: false, auraForgeDefaults: 1 }, views);

    applyAuraForgeModsDefaults(api);

    expect(types()).toEqual(["SET_MODS_TABLE_VIEW_COLUMN_WIDTHS", "AURAFORGE_SET_MODS_DEFAULTS"]);
  });

  it("leaves settings alone once they've had the defaults, so a later choice is kept", () => {
    const { api, types } = apiWith(
      { betaTable: false, auraForgeDefaults: AURAFORGE_MODS_DEFAULTS },
      views,
    );

    applyAuraForgeModsDefaults(api);

    expect(types()).toEqual([]);
  });
});
