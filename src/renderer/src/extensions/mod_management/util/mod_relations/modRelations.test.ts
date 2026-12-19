import { describe, expect, it } from "vitest";

import type { IMod } from "../../types/IMod";
import { conflictOutcome, modConflicts, modRequirements } from "./modRelations";

const mod = (id: string, rules: object[] = [], name = id): IMod =>
  ({
    id,
    state: "installed",
    type: "",
    installationPath: id,
    attributes: { name, logicalFileName: name },
    rules,
  }) as IMod;

const ref = (id: string) => ({ id });

describe("conflictOutcome", () => {
  it("lets a mod loaded after the other provide the files, by either's rule", () => {
    expect(conflictOutcome(mod("a", [{ type: "after", reference: ref("b") }]), mod("b"))).toBe(
      "wins",
    );
    expect(conflictOutcome(mod("a", [{ type: "before", reference: ref("b") }]), mod("b"))).toBe(
      "loses",
    );
    expect(conflictOutcome(mod("a"), mod("b", [{ type: "after", reference: ref("a") }]))).toBe(
      "loses",
    );
    expect(conflictOutcome(mod("a"), mod("b", [{ type: "before", reference: ref("a") }]))).toBe(
      "wins",
    );
  });

  it("calls a conflict with no rule unresolved", () => {
    expect(conflictOutcome(mod("a"), mod("b"))).toBe("unresolved");
  });
});

describe("modConflicts", () => {
  it("lists unresolved conflicts first, then by name, with how many files each shares", () => {
    const mods = {
      a: mod("a", [{ type: "after", reference: ref("c") }]),
      b: mod("b"),
      c: mod("c"),
    };
    const rows = modConflicts(
      mods.a,
      [
        { otherMod: { id: "c" }, files: ["x", "y"] },
        { otherMod: { id: "b" }, files: ["z"] },
      ],
      mods,
    );

    expect(rows).toEqual([
      { otherId: "b", name: "b", files: 1, outcome: "unresolved" },
      { otherId: "c", name: "c", files: 2, outcome: "wins" },
    ]);
  });

  it("names a mod it doesn't have by what the conflict says", () => {
    expect(
      modConflicts(mod("a"), [{ otherMod: { id: "gone", name: "Gone" }, files: [] }], {})[0].name,
    ).toBe("Gone");
  });
});

describe("modRequirements", () => {
  it("says whether each requirement is enabled, installed but off, or missing", () => {
    const mods = {
      a: mod("a", [
        { type: "requires", reference: ref("b") },
        { type: "requires", reference: ref("c") },
        { type: "recommends", reference: { logicalFileName: "Nowhere" } },
        { type: "after", reference: ref("b") },
      ]),
      b: mod("b"),
      c: mod("c"),
    };

    expect(modRequirements(mods.a, mods, (id) => id === "b")).toEqual([
      { name: "b", kind: "requires", state: "met" },
      { name: "c", kind: "requires", state: "disabled" },
      { name: "Nowhere", kind: "recommends", state: "missing" },
    ]);
  });
});
