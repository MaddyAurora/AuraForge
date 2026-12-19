import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import { AURAFORGE_MODS_DEFAULTS } from "../reducers/settings";
import { applyAuraForgeModsDefaults } from "./auraForgeModsDefaults";

const apiWith = (mods: object) => {
  const dispatch = vi.fn();
  const api = {
    getState: () => ({ settings: { mods } }),
    store: { dispatch },
  } as unknown as IExtensionApi;
  return { api, types: () => dispatch.mock.calls.map(([action]) => action.type) };
};

describe("applyAuraForgeModsDefaults", () => {
  it("switches settings saved before AuraForge to the new table with its panel open", () => {
    const { api, types } = apiWith({ betaTable: false, propertiesOpen: false });

    applyAuraForgeModsDefaults(api);

    expect(types()).toEqual([
      "SET_BETA_MODS_TABLE",
      "SET_MODS_TABLE_PROPERTIES_OPEN",
      "AURAFORGE_SET_MODS_DEFAULTS",
    ]);
  });

  it("leaves settings alone once they've had the defaults, so a later choice is kept", () => {
    const { api, types } = apiWith({
      betaTable: false,
      auraForgeDefaults: AURAFORGE_MODS_DEFAULTS,
    });

    applyAuraForgeModsDefaults(api);

    expect(types()).toEqual([]);
  });
});
