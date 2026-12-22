import { describe, expect, it } from "vitest";

import { findSwitch } from "./showInHistory";
import type { IHistoryEvent } from "./types";

const event = (id: string, type: string, timestamp: number, data: object): IHistoryEvent => ({
  id,
  type,
  gameId: "game",
  timestamp,
  data: { profileId: "p", ...data },
});

const events = [
  event("old", "mods-toggled", 1, { changes: [{ id: "a" }, { id: "b" }] }),
  event("several", "mods-toggled", 10, { changes: [{ id: "a" }, { id: "b" }] }),
  event("one", "mod-disabled", 11, { id: "c" }),
  event("removed", "mod-uninstalled", 12, { id: "a" }),
];

describe("findSwitch", () => {
  it("finds the newest switch of these mods since then", () => {
    expect(findSwitch(events, { profileId: "p", modIds: ["b"], since: 5 })?.id).toBe("several");
    expect(findSwitch(events, { profileId: "p", modIds: ["c"], since: 5 })?.id).toBe("one");
  });

  it("finds none from before, or in another profile", () => {
    expect(findSwitch(events, { profileId: "p", modIds: ["a"], since: 20 })).toBeUndefined();
    expect(findSwitch(events, { profileId: "q", modIds: ["a"], since: 5 })).toBeUndefined();
  });
});
