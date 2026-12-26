import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  persistent: {
    mods: {
      cyberpunk2077: {
        a: { type: "" },
        b: { type: "" },
        on: { type: "collection" },
        off: { type: "collection" },
      },
      starfield: { pack: { type: "collection" } },
    },
    profiles: {
      p1: { modState: { a: { enabled: true }, b: { enabled: true }, on: { enabled: true } } },
    },
  },
  settings: { profiles: { lastActiveProfile: { cyberpunk2077: "p1" } } },
}));

vi.mock("react-redux", () => ({
  shallowEqual: Object.is,
  useSelector: (selector: (from: unknown) => unknown) => selector(state),
}));

import { useModCounts } from "./useModCounts";

describe("useModCounts", () => {
  it("counts the mods, collections aside, and leaves out a game with none", () => {
    expect(renderHook(() => useModCounts()).result.current).toEqual({
      cyberpunk2077: { enabled: 2, total: 2 },
    });
  });
});
