import { describe, expect, it } from "vitest";

import { makeMod } from "../../../../test-utils/builders";
import type { IMod, IModRule } from "../../types/IMod";
import { ACCEPTED_CONFLICTS, acceptanceStamp, isConflictAccepted } from "./acceptedConflict";
import { type Conflicts, modOrderRows } from "./modOrder";

const after = (id: string): IModRule =>
  ({ type: "after", reference: { id, versionMatch: "*" } }) as IModRule;

const mod = (id: string, extra: Partial<IMod> = {}): IMod =>
  makeMod({
    id,
    type: "",
    rules: [],
    ...extra,
    attributes: { name: id, installTime: new Date(1000), ...extra.attributes },
  });

/** Each pair of mods with the files they share, seen from both sides. */
const shares = (...pairs: Array<[string, string, string[]]>): Conflicts => {
  const conflicts: Conflicts = {};
  for (const [lhs, rhs, files] of pairs) {
    (conflicts[lhs] ??= []).push({ otherMod: { id: rhs }, files });
    (conflicts[rhs] ??= []).push({ otherMod: { id: lhs }, files });
  }
  return conflicts;
};

const none = new Set<string>();

describe("modOrderRows", () => {
  it("gives every shared file to the last mod that has it, and counts what each wins", () => {
    const order = [mod("a"), mod("b", { rules: [after("a")] }), mod("c", { rules: [after("b")] })];
    const rows = modOrderRows(
      order,
      shares(
        ["a", "b", ["C:\\game\\x", "C:\\game\\y"]],
        ["a", "c", ["C:\\game\\x"]],
        ["b", "c", ["C:\\game\\X"]],
      ),
      none,
    );

    expect(rows.map(({ id, position, won, shared }) => [id, position, won, shared])).toEqual([
      ["a", 1, 0, 2],
      ["b", 2, 1, 2],
      ["c", 3, 1, 1],
    ]);
    const [withB] = rows[0].pairs;
    expect(withB.state).toBe("loses");
    // the pair loses x to a third mod
    expect(withB.files.map(({ winner }) => winner)).toEqual(["c", "b"]);
  });

  it("leaves out mods that aren't in the order", () => {
    const [row] = modOrderRows([mod("a")], shares(["a", "gone", ["x"]]), none);
    expect(row.pairs).toEqual([]);
    expect(row.shared).toBe(0);
  });

  it("says a pair without a rule is undecided, and who wins as it stands", () => {
    const rows = modOrderRows([mod("a"), mod("b")], shares(["a", "b", ["x"]]), new Set(["a", "b"]));
    expect(rows[0].pairs[0]).toMatchObject({
      state: "undecided",
      files: [{ path: "x", winner: "b" }],
    });
  });

  it("takes a pair the dependency manager has nothing open for as decided", () => {
    const rows = modOrderRows([mod("a"), mod("b")], shares(["a", "b", ["x"]]), none);
    expect(rows.map(({ pairs }) => pairs[0].state)).toEqual(["loses", "wins"]);
  });

  it("follows files chosen one by one over the order", () => {
    const order = [mod("a"), mod("b", { rules: [after("a")], fileOverrides: ["C:/game/x"] })];
    const rows = modOrderRows(order, shares(["a", "b", ["C:\\game\\X", "C:\\game\\y"]]), none);
    expect(rows[1].pairs[0]).toMatchObject({ state: "split", byFile: true });
    expect(rows[1].pairs[0].files.map(({ winner }) => winner)).toEqual(["a", "b"]);
  });

  it("names neither mod of a pair as winning when single files went to a third", () => {
    const order = [
      mod("a"),
      mod("b", { rules: [after("a")], fileOverrides: ["x"] }),
      mod("c", { rules: [after("b")], fileOverrides: ["x"] }),
    ];
    const rows = modOrderRows(
      order,
      shares(["a", "b", ["x"]], ["a", "c", ["x"]], ["b", "c", ["x"]]),
      none,
    );
    expect(rows[2].pairs.map(({ otherId, state }) => [otherId, state])).toEqual([
      ["a", "loses"],
      ["b", "split"],
    ]);
  });

  it("shows an accepted pair as accepted, and undecided ones first", () => {
    const b = mod("b");
    const c = mod("c");
    const a = mod("a", {
      attributes: { [ACCEPTED_CONFLICTS]: { b: acceptanceStamp(mod("a"), b) } },
    });
    const rows = modOrderRows(
      [a, b, c],
      shares(["a", "b", ["x"]], ["a", "c", ["y"]]),
      new Set(["a", "b", "c"]),
    );
    expect(rows[0].pairs.map(({ otherId, state }) => [otherId, state])).toEqual([
      ["c", "undecided"],
      ["b", "accepted"],
    ]);
  });
});

describe("isConflictAccepted", () => {
  const b = mod("b");
  const accepting = (stampOf: IMod, extra: Partial<IMod> = {}) =>
    mod("a", {
      ...extra,
      attributes: {
        ...extra.attributes,
        [ACCEPTED_CONFLICTS]: { b: acceptanceStamp(stampOf, b) },
      },
    });

  it("counts from either side, also once the install time was saved as text", () => {
    const a = accepting(mod("a"));
    expect(isConflictAccepted(a, b)).toBe(true);
    expect(isConflictAccepted(b, a)).toBe(true);
    const reloaded = mod("b", {
      attributes: { installTime: new Date(1000).toISOString() } as never,
    });
    expect(isConflictAccepted(a, reloaded)).toBe(true);
  });

  it("ends when either mod is installed again, or changes type", () => {
    const a = accepting(mod("a"));
    expect(isConflictAccepted(a, mod("b", { attributes: { installTime: 2000 } as never }))).toBe(
      false,
    );
    expect(isConflictAccepted(accepting(mod("a"), { type: "enb" }), b)).toBe(false);
    expect(isConflictAccepted(a, undefined)).toBe(false);
  });
});
