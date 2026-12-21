import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MainContext } from "@/contexts";

import { makeApiHarness, makeMod, makeProfile } from "../../../../test-utils/builders";
import type { IApiHarness } from "../../../../test-utils/harnessTypes";
import type { IModRule } from "../../types/IMod";
import ModOrderPage from "./ModOrderPage";

const mocks = vi.hoisted(() => ({
  pages: [] as unknown[],
  accept: vi.fn((..._args: unknown[]) => Promise.resolve([] as string[])),
}));

vi.mock("@/contexts", async (original) => ({
  ...(await original<object>()),
  usePagesContext: () => ({ mainPages: mocks.pages, mainPage: "auraforge-mod-order" }),
}));
vi.mock("../../util/mod_order/modOrderFixes", async (original) => ({
  ...(await original<object>()),
  acceptIfIdentical: mocks.accept,
}));

const GAME = "skyrimse";
const FILE = "C:\\game\\shared.esp";

const after = (id: string): IModRule =>
  ({ type: "after", reference: { id, versionMatch: "*" } }) as IModRule;

let harness: IApiHarness;

const show = (rules: { [id: string]: IModRule[] }, dependencies: object | undefined) => {
  harness = makeApiHarness({
    profiles: {
      p: makeProfile({
        id: "p",
        gameId: GAME,
        modState: Object.fromEntries(
          Object.keys(rules).map((id) => [id, { enabled: true, enabledTime: 0 }]),
        ),
      }),
    },
    activeProfileId: "p",
    mods: {
      [GAME]: Object.fromEntries(
        Object.entries(rules).map(([id, own]) => [
          id,
          makeMod({ id, type: "", attributes: { name: `Mod ${id}` }, rules: own }),
        ]),
      ),
    },
  });
  if (dependencies !== undefined) {
    harness.setState((draft) => {
      Object.assign(draft.session, { dependencies });
    });
  }
  render(
    <Provider store={harness.api.store}>
      <MainContext.Provider value={{ api: harness.api } as never}>
        <ModOrderPage active />
      </MainContext.Provider>
    </Provider>,
  );
};

const sharing = (undecided: string[]) => ({
  conflicts: {
    a: [{ otherMod: { id: "b" }, files: [FILE] }],
    b: [{ otherMod: { id: "a" }, files: [FILE] }],
  },
  issueMods: { conflicts: undecided },
});

beforeEach(() => {
  mocks.pages = [];
  mocks.accept.mockClear();
  mocks.accept.mockResolvedValue([]);
});

describe("ModOrderPage", () => {
  it("lists the mods that share files in order, labelling the first and last of all", async () => {
    show({ a: [], b: [after("a")], c: [after("b")] }, sharing([]));

    const list = await screen.findByTestId("mod-order-list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByTestId("mod-order-a").textContent).toContain("modOrder::first");
    expect(screen.getByTestId("mod-order-b").textContent).not.toContain("modOrder::last");

    await userEvent.click(screen.getByTestId("mod-order-filter-all"));
    expect(screen.getByTestId("mod-order-c").textContent).toContain("modOrder::last");
  });

  it("has a mod's files win once chosen", async () => {
    show({ a: [], b: [] }, sharing(["a", "b"]));
    await userEvent.click(
      within(await screen.findByTestId("mod-order-a")).getByRole("button", { expanded: false }),
    );
    await userEvent.click(screen.getByTestId("mod-order-use-a"));

    await waitFor(() =>
      expect(harness.getState().persistent.mods[GAME].a.rules).toEqual([after("b")]),
    );
    // already the winner, so only the other one is left to choose
    await waitFor(() => expect(screen.queryByTestId("mod-order-use-a")).toBeNull());
    expect(screen.getByTestId("mod-order-use-b")).toBeTruthy();
    expect(screen.queryByTestId("mod-order-accept")).toBeNull();
  });

  it("says how many files differ when a conflict can't be accepted", async () => {
    mocks.accept.mockResolvedValue([FILE]);
    show({ a: [], b: [] }, sharing(["a", "b"]));
    await userEvent.click(
      within(await screen.findByTestId("mod-order-a")).getByRole("button", { expanded: false }),
    );
    await userEvent.click(screen.getByTestId("mod-order-accept"));

    expect(await screen.findByTestId("mod-order-differ")).toBeTruthy();
    expect(mocks.accept.mock.calls[0].slice(2)).toEqual(["a", "b", [FILE]]);
  });

  it("points to the page where plugins are sorted, for a game that has one", async () => {
    const emit = vi.fn();
    mocks.pages = [
      { id: "gamebryo-plugins", title: "Plugins", visible: () => true },
      { id: "generic-loadorder", title: "Load order", visible: () => false },
    ];
    show({ a: [] }, sharing([]));
    harness.api.events.on("show-main-page", emit);
    await userEvent.click(within(screen.getByTestId("mod-order-plugins")).getByRole("button"));
    expect(emit).toHaveBeenCalledWith("gamebryo-plugins");
  });

  it("waits for the conflicts to be worked out", async () => {
    show({ a: [] }, undefined);
    expect((await screen.findByTestId("mod-order-note")).textContent).toBe("modOrder::waiting");
  });

  it("says when the rules go in a circle, instead of an order", async () => {
    show({ a: [after("b")], b: [after("a")] }, sharing([]));
    await waitFor(() =>
      expect(screen.getByTestId("mod-order-note").textContent).toContain("modOrder::failed"),
    );
    expect(screen.queryByTestId("mod-order-list")).toBeNull();
  });
});
