import { describe, expect, it } from "vitest";

import type { IModWithState } from "../../types/IModProps";
import { planBulkEnable } from "./BulkEnablePreview";

const mod = (id: string, enabled: boolean, state = "installed") =>
  ({ id, state, enabled, attributes: { name: id } }) as unknown as IModWithState;

describe("planBulkEnable", () => {
  const mods = {
    on: mod("on", true),
    off: mod("off", false),
    busy: mod("busy", false),
    archive: mod("archive", false, "downloaded"),
  };
  const isEnabled = (shown: IModWithState) => !!shown.enabled;
  const changing = new Set(["busy"]);

  it("sorts mods into those enabling changes, those already on, and those that can't change", () => {
    expect(planBulkEnable(Object.keys(mods), true, mods, isEnabled, changing)).toEqual({
      eligible: ["off"],
      skipped: ["on"],
      blocked: [
        { id: "busy", reason: "busy" },
        { id: "archive", reason: "notInstalled" },
      ],
    });
  });

  it("works the other way round for disabling", () => {
    expect(planBulkEnable(["on", "off"], false, mods, isEnabled, changing)).toEqual({
      eligible: ["on"],
      skipped: ["off"],
      blocked: [],
    });
  });

  it("counts a selected mod that's gone as not installed", () => {
    expect(planBulkEnable(["gone"], true, mods, isEnabled, changing).blocked).toEqual([
      { id: "gone", reason: "notInstalled" },
    ]);
  });
});
