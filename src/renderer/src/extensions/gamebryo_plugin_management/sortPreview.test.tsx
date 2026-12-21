import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, vi } from "vitest";

import { MainContext } from "@/contexts";

import { startActivity, stopActivity } from "../../actions/session";
import { settle } from "../../test-utils/async";
import { test } from "../../test-utils/gamebryoTest";
import type { ILootHarness } from "../../test-utils/harnessTypes";
import { setPendingPluginSort } from "../mod_management/actions/transactions";
import { lockPluginIndex } from "./actions/indexlock";
import { setPluginEnabled, setPluginOrder } from "./actions/loadOrder";
import LootInterface from "./autosort";
import { onceIndexLock } from "./indexlock";
import { orderedIds } from "./util/sortPlan";
import { applySortPreview, discardSortPreview, sortPreview } from "./util/sortPreview";
import { SortPreviewDialog } from "./views/SortPreviewDialog";

vi.mock(
  "../../util/webpack-hacks",
  async () => (await import("./lootMocks.js")).webpackHacksModule,
);
vi.mock(
  "../../util/getVortexPath",
  async () => (await import("./lootMocks.js")).getVortexPathModule,
);
vi.mock("./util/gameSupport", async () => (await import("./lootMocks.js")).gameSupportModule);
vi.mock("./util/masterlist", async () => (await import("./lootMocks.js")).masterlistModule);
vi.mock(
  "./util/findInvalidPlugins",
  async () => (await import("./lootMocks.js")).invalidPluginsModule,
);

const NAMES = ["A.esp", "B.esp", "C.esp", "D.esp"];
const SORTED = ["D.esp", "A.esp", "B.esp", "C.esp"];
const ids = (names: string[]) => names.map((name) => name.toLowerCase());

const order = (harness: ILootHarness) => orderedIds(harness.getState().loadOrder);
const preview = (harness: ILootHarness) =>
  new Promise<void>((resolve) => {
    harness.api.events.emit("preview-plugin-sort", resolve);
  });
const sortedNote = (harness: ILootHarness) =>
  harness.notifications.filter((note) => note.id === "loot-sorted").at(-1);
const undo = (harness: ILootHarness, dismiss: () => void = () => undefined) =>
  sortedNote(harness)?.actions?.[0].action(dismiss);

const prepare = async (harness: ILootHarness) => {
  await harness.seedPlugins(NAMES);
  harness.api.store.dispatch(setPluginOrder(NAMES, true));
  harness.loot.sortPlugins.mockResolvedValue(SORTED);
};

const show = (harness: ILootHarness) =>
  render(
    <Provider store={harness.api.store}>
      <MainContext.Provider value={{ api: harness.api } as never}>
        <SortPreviewDialog />
      </MainContext.Provider>
    </Provider>,
  );

beforeEach(() => {
  discardSortPreview();
});

describe("previewing a sort", () => {
  test("shows what moves and leaves the order alone when it's discarded", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    harness.api.store.dispatch(setPendingPluginSort(harness.profileId, "col-1", 1));
    const before = harness.getState().loadOrder;

    await preview(harness);
    show(harness);

    expect(screen.getByTestId("sort-preview").textContent).toContain("D.esp");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(sortPreview()).toMatchObject({ total: 4, moves: [{ id: "d.esp", from: 3, to: 0 }] });

    await userEvent.click(screen.getByTestId("sort-preview-discard"));

    expect(screen.queryByTestId("sort-preview")).toBeNull();
    expect(harness.getState().loadOrder).toBe(before);
    // nothing was sorted, so a sort still owed to a collection stays owed
    expect(harness.getState().persistent.transactions.pendingPluginSort).toHaveProperty(
      harness.profileId,
    );
    expect(sortedNote(harness)).toBeUndefined();
  });

  test("applies the order it showed, and undoes it", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    await preview(harness);
    show(harness);

    await userEvent.click(screen.getByTestId("sort-preview-apply"));

    expect(order(harness)).toEqual(ids(SORTED));
    expect(sortPreview()).toBeUndefined();

    const dismiss = vi.fn();
    undo(harness, dismiss);
    expect(order(harness)).toEqual(ids(NAMES));
    expect(dismiss).toHaveBeenCalled();
  });

  test("gives a plugin that has no place yet no old one", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await harness.seedPlugins(NAMES);
    harness.api.store.dispatch(setPluginOrder(["A.esp", "B.esp", "C.esp"], true));
    harness.api.store.dispatch(setPluginEnabled("D.esp", true));
    harness.loot.sortPlugins.mockResolvedValue(SORTED);

    await preview(harness);

    expect(sortPreview()?.moves).toEqual([
      { id: "d.esp", name: "D.esp", from: undefined, to: 0, after: undefined },
    ]);
  });

  test("won't apply over an order that changed meanwhile, but sorts again", async ({
    makeLoot,
  }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    await preview(harness);
    show(harness);

    const changed = ["B.esp", "A.esp", "C.esp", "D.esp"];
    act(() => {
      harness.api.store.dispatch(setPluginOrder(changed, true));
    });

    expect(screen.queryByTestId("sort-preview-apply")).toBeNull();
    await userEvent.click(screen.getByTestId("sort-preview-again"));
    await screen.findByTestId("sort-preview-apply");
    expect(order(harness)).toEqual(ids(changed));
    expect(sortPreview()?.before).toEqual(ids(changed));
  });

  test("shows locked plugins where the lock puts them, which is where they end up", async ({
    makeLoot,
  }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    harness.api.store.dispatch(lockPluginIndex(harness.gameId, "D.esp", 1));
    onceIndexLock(harness.api, () => false);

    await preview(harness);
    // LOOT wants D first; the lock keeps it one further down
    expect(sortPreview()?.after).toEqual(["A.esp", "D.esp", "B.esp", "C.esp"]);

    applySortPreview(harness.api);
    await settle(50);
    expect(order(harness)).toEqual(["a.esp", "d.esp", "b.esp", "c.esp"]);
  });

  test("asks nothing when the order is already LOOT's", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    harness.loot.sortPlugins.mockResolvedValue(NAMES);

    await preview(harness);

    expect(sortPreview()).toBeUndefined();
    expect(sortedNote(harness)?.actions).toBeUndefined();
  });

  test("says to wait while mods are deployed, and doesn't sort afterwards", async ({
    makeLoot,
  }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    harness.api.store.dispatch(startActivity("mods", "deployment"));

    await preview(harness);
    harness.api.store.dispatch(stopActivity("mods", "deployment"));
    await settle(50);

    expect(harness.loot.sortPlugins).not.toHaveBeenCalled();
    expect(harness.notifications).toContainEqual(
      expect.objectContaining({ id: "loot-sort-not-run" }),
    );
  });

  test("leaves a failed sort to the message it already gave", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    harness.loot.sortPlugins.mockRejectedValueOnce(new Error("access violation"));

    await preview(harness);

    expect(sortPreview()).toBeUndefined();
    expect(order(harness)).toEqual(ids(NAMES));
    expect(harness.notifications).not.toContainEqual(
      expect.objectContaining({ id: "loot-sort-not-run" }),
    );
  });
});

describe("undoing an automatic sort", () => {
  test("puts the previous order back", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);

    await harness.sort(true);
    expect(order(harness)).toEqual(ids(SORTED));

    undo(harness);
    expect(order(harness)).toEqual(ids(NAMES));
  });

  test("refuses once the order changed again", async ({ makeLoot }) => {
    const harness = await makeLoot(LootInterface);
    await prepare(harness);
    await harness.sort(true);
    harness.api.store.dispatch(setPluginOrder(["C.esp", "A.esp", "B.esp", "D.esp"], true));

    undo(harness);

    expect(order(harness)).toEqual(["c.esp", "a.esp", "b.esp", "d.esp"]);
    expect(sortedNote(harness)?.type).toBe("warning");
  });
});
