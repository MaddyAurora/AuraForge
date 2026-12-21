import { describe, expect, it } from "vitest";

import { findMoves, mergeSorted, orderedIds } from "./sortPlan";

const moves = (before: string, after: string) => findMoves(Array.from(before), Array.from(after));

describe("findMoves", () => {
  it("finds nothing in an order that stays the same", () => {
    expect(moves("abcd", "abcd")).toEqual([]);
  });

  it("names only the plugin that was taken out of its place, not the ones that made room", () => {
    expect(moves("abcde", "eabcd")).toEqual(["e"]);
    expect(moves("abcde", "bcdae")).toEqual(["a"]);
  });

  it("finds the fewest moves among several", () => {
    expect(moves("abcdef", "cabfde")).toEqual(["c", "f"]);
  });

  it("leaves out a plugin whose place stays the same when another list is as short", () => {
    expect(moves("abcdef", "cbdafe")).not.toContain("b");
    expect(moves("abc", "cba")).toEqual(["c", "a"]);
  });

  it("handles thousands of plugins without a noticeable wait", () => {
    const before = Array.from({ length: 4000 }, (_, index) => String(index));
    const after = [...before.slice(1), before[0]];
    const start = performance.now();
    expect(findMoves(before, after)).toEqual(["0"]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("counts a plugin that had no place yet", () => {
    expect(moves("ab", "axb")).toEqual(["x"]);
  });
});

describe("mergeSorted", () => {
  const entry = (name: string, loadOrder: number, enabled = true) => ({ name, enabled, loadOrder });

  it("keeps plugins the sort left out below the sorted ones, in the order they had", () => {
    const merged = mergeSorted(
      { "x.esp": entry("X.esp", 2, false), "y.esp": entry("Y.esp", 0), "a.esp": entry("A.esp", 1) },
      ["New.esp", "A.esp"],
      false,
    );
    expect(orderedIds(merged)).toEqual(["new.esp", "a.esp", "y.esp", "x.esp"]);
    expect(merged["new.esp"]).toEqual(entry("New.esp", 0, false));
    expect(merged["x.esp"]).toEqual(entry("X.esp", 3, false));
  });

  it("puts plugins without a place last", () => {
    expect(orderedIds({ "n.esp": entry("n.esp", -1), "a.esp": entry("a.esp", 0) })).toEqual([
      "a.esp",
      "n.esp",
    ]);
  });
});
