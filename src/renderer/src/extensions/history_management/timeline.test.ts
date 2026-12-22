import { describe, expect, it } from "vitest";

import {
  addOperation,
  appendEvent,
  expireBeyond,
  groupTimeline,
  reorderOnly,
  sameOrder,
} from "./timeline";
import type { IHistoryEvent } from "./types";

type Stacks = Record<string, IHistoryEvent[]>;

let clock = 0;
function event(
  type: string,
  data: Record<string, unknown> = {},
  gameId = "skyrimse",
): IHistoryEvent {
  clock += 1;
  return { id: String(clock), type, gameId, timestamp: clock, data: { profileId: "p", ...data } };
}

const add = (stacks: Stacks, stack: string, ...events: IHistoryEvent[]) =>
  events.reduce((current, entry) => addOperation(current, stack, entry, 20), stacks);
const many = (count: number, make: () => IHistoryEvent) => Array.from({ length: count }, make);
const expired = (events: IHistoryEvent[]) => events.filter((entry) => entry.expired);

describe("addOperation", () => {
  it("never expires a cleanup, whose files are held until deleted, nor counts it", () => {
    const stacks = add({}, "mods", event("mod-installed"), event("files-cleaned"));
    const later = add(stacks, "mods", ...many(19, () => event("mod-attribute", {}, "fallout4")));
    expect(expired(later.mods)).toEqual([]);

    const past = add(later, "mods", ...many(5, () => event("mod-attribute", {}, "fallout4")));
    expect(past.mods.find(({ type }) => type === "files-cleaned")?.expired).toBeUndefined();
  });

  it("shares 20 slots between the mods and plugins of one game", () => {
    let stacks = add({}, "mods", event("recovery-batch"));
    stacks = add(stacks, "plugins", ...many(19, () => event("plugin-enabled")));
    expect(expired(stacks.mods)).toEqual([]);

    const next = add(stacks, "plugins", event("plugin-enabled"));
    expect(expired(next.mods)).toHaveLength(1);
    expect(expired(stacks.mods)).toEqual([]);
  });

  it("never expires one game's changes for another's", () => {
    const backup = event("recovery-batch", { recoveryId: "tweak" }, "cyberpunk2077");
    const stacks = add({}, "mods", backup, ...many(60, () => event("deployment-checkpoint")));
    expect(stacks.mods[0].expired).toBeUndefined();
    expect(expired(stacks.mods)).toHaveLength(40);
  });

  it("counts everything one collection installs as one change", () => {
    const install = { collectionInstall: "collection:1" };
    const stacks = add(
      {},
      "mods",
      event("recovery-batch"),
      ...many(40, () => event("mod-installed", install)),
      ...many(40, () => event("mod-enabled", install)),
    );
    expect(expired(stacks.mods)).toEqual([]);
  });

  it("counts the steps of one replacement as one slot", () => {
    const steps = ["mod-disabled", "recovery-batch", "mod-installed", "mod-enabled"];
    const updates = many(20, () => event("")).flatMap((_, recoveryId) =>
      steps.map((type) => event(type, { recoveryId })),
    );
    const stacks = add({}, "mods", ...updates);
    expect(expired(stacks.mods)).toEqual([]);

    expect(expired(add(stacks, "plugins", event("plugin-enabled")).mods)).toHaveLength(4);
  });

  it("counts one change to several mods as the one row History shows", () => {
    const installed = event("mod-installed");
    const enabled = many(24, () => event("mod-enabled"));
    const stacks = add({}, "mods", installed, ...enabled);
    expect(expired(stacks.mods)).toEqual([]);

    // pushed out, it goes as a whole
    const next = add(stacks, "plugins", ...many(19, () => event("plugin-enabled")));
    expect(expired(next.mods).map(({ type }) => type)).toEqual(["mod-installed"]);
    const later = add(next, "plugins", event("plugin-enabled"));
    expect(expired(later.mods)).toHaveLength(25);
  });

  it("keeps as many as the limit says, and lowering it expires the rest at once", () => {
    const stacks = many(50, () => event("plugin-enabled")).reduce(
      (current: Stacks, entry) => addOperation(current, "plugins", entry, 50),
      {},
    );
    expect(expired(stacks.plugins)).toEqual([]);

    const lowered = expireBeyond(stacks, 20);
    expect(expired(lowered.plugins)).toEqual(
      stacks.plugins.slice(0, 30).map((entry) => ({ ...entry, expired: true })),
    );
    expect(expired(stacks.plugins)).toEqual([]);
    // raising it again brings nothing back
    expect(expired(expireBeyond(lowered, 100).plugins)).toHaveLength(30);
  });

  it("does not spend slots on notes", () => {
    const stacks = add({}, "mods", event("mod-enabled"), ...many(30, () => event("did-deploy")));
    expect(expired(stacks.mods)).toEqual([]);
  });

  it("keeps 10 load orders for each profile, without the older orders' contents", () => {
    const order = (profileId: string) =>
      event("plugins-sorted", { profileId, before: ["a", "b"], after: ["b", "a"] });
    const stacks = add({}, "plugins", order("other"), ...many(11, () => order("p")));

    expect(expired(stacks.plugins)).toHaveLength(1);
    expect(expired(stacks.plugins)[0].data).not.toHaveProperty("before");
    expect(stacks.plugins[0].expired).toBeUndefined();
  });
});

describe("order helpers", () => {
  it("appends within a limit", () => {
    expect(appendEvent([event("a"), event("b")], event("c"), 2).map((entry) => entry.type)).toEqual(
      ["b", "c"],
    );
  });

  it.each([
    [["x", "y"], ["y", "x"], true],
    [["x", "y"], ["x", "y"], false],
    [["x", "y"], ["x", "z"], false],
    [["x", "y"], ["x", "x"], false],
  ])("reorderOnly(%j, %j) is %s", (before, after, result) => {
    expect(reorderOnly(before, after)).toBe(result);
  });

  it("does not match an unknown order", () => {
    expect(sameOrder(undefined, [])).toBe(false);
  });
});

describe("groupTimeline", () => {
  it("collects one removal of several mods into one group, newest first", () => {
    const toggled = event("mods-toggled", { recoveryId: "backup-1" });
    const first = event("mod-uninstalled", { id: "First", recoveryId: "backup-1" });
    const second = event("mod-uninstalled", { id: "Second", recoveryId: "backup-1" });
    const batch = event("recovery-batch", { recoveryId: "backup-1" });
    const deployed = event("deployment-checkpoint");

    const groups = groupTimeline([toggled, first, second, batch, deployed]);

    expect(groups.map((group) => group.key)).toEqual(["event:" + deployed.id, "backup:backup-1"]);
    expect(groups[1].recoveryId).toBe("backup-1");
    expect(groups[1].events).toEqual([batch, second, first, toggled]);
  });

  it("keeps unrelated events apart, and separate removals apart", () => {
    const groups = groupTimeline([
      event("mod-uninstalled", { recoveryId: "backup-1" }),
      event("mod-installed"),
      event("mod-uninstalled", { recoveryId: "backup-2" }),
    ]);

    expect(groups.map((group) => group.recoveryId)).toEqual(["backup-2", undefined, "backup-1"]);
  });
});

describe("groupTimeline batches", () => {
  const toggle = (
    id: string,
    timestamp: number,
    type = "mod-enabled",
    profileId = "p",
  ): IHistoryEvent => ({
    id,
    type,
    gameId: "g",
    timestamp,
    data: { id, name: id, profileId },
  });

  it("groups the same change to several mods of one profile made within a moment", () => {
    const groups = groupTimeline([toggle("a", 1000), toggle("b", 1001), toggle("c", 1500)]);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ batch: true });
    expect(groups[0].events.map((event) => event.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps apart changes of another kind, another profile, or far apart in time", () => {
    const groups = groupTimeline([
      toggle("a", 1000),
      toggle("b", 1001, "mod-disabled"),
      toggle("c", 1002, "mod-disabled", "other"),
      toggle("d", 9000, "mod-disabled", "other"),
    ]);

    expect(groups.map((group) => group.events.length)).toEqual([1, 1, 1, 1]);
  });

  it("never batches a change linked to a backup with one that isn't", () => {
    const backed = { ...toggle("b", 1001), data: { id: "b", profileId: "p", recoveryId: "r" } };
    const groups = groupTimeline([toggle("a", 1000), backed]);

    expect(groups.map((group) => group.key)).toEqual(["backup:r", "event:a"]);
  });
});
