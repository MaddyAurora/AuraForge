import type { types } from "@nexusmods/vortex-api";
import { describe, expect, it } from "vitest";

import { isConflictResolved } from "./findRule";

const mod = (id: string, installTime: number, attributes: object = {}): types.IMod =>
  ({
    id,
    type: "",
    state: "installed",
    installationPath: id,
    attributes: { name: id, installTime: new Date(installTime), ...attributes },
  }) as unknown as types.IMod;

describe("isConflictResolved", () => {
  const accepted = { acceptedConflicts: { b: "a||1000||b||2000" } };

  it("takes a conflict accepted for these two installs as resolved, from either side", () => {
    const mods = { a: mod("a", 1000, accepted), b: mod("b", 2000) };
    expect(isConflictResolved(mods, "a", { id: "b" } as never)).toBe(true);
    expect(isConflictResolved(mods, "b", { id: "a" } as never)).toBe(true);
  });

  it("asks again once either mod was installed again", () => {
    const mods = { a: mod("a", 1000, accepted), b: mod("b", 3000) };
    expect(isConflictResolved(mods, "a", { id: "b" } as never)).toBe(false);
  });

  it("leaves a conflict with neither a rule nor an acceptance open", () => {
    const mods = { a: mod("a", 1000), b: mod("b", 2000) };
    expect(isConflictResolved(mods, "a", { id: "b" } as never)).toBe(false);
  });
});
