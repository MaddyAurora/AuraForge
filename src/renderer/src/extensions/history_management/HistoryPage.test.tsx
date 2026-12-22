import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, expect, it, vi } from "vitest";

const userData = vi.hoisted(() => ({ path: "" }));
vi.mock("../../util/getVortexPath", () => ({ default: vi.fn(() => userData.path) }));

import { makeApiHarness, makeMod, makeProfile } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import { makeTempDir } from "../../test-utils/tempDir";
import { deploymentReducer } from "../mod_management/reducers/deployment";
import { profilesReducer } from "../profile_management/reducers/profiles";
import HistoryPage from "./HistoryPage";
import { capture, finish } from "./recoveryStore";
import type { IHistoryEvent, IHistoryStack } from "./types";

const GAME = VortexGameId("skyrimse");
const IDS = ["First", "Second"];

let harness: IApiHarness;
let staging: string;

const stack: IHistoryStack = {
  size: 20,
  describe: (event) => `${event.type} ${event.data?.name ?? ""}`,
  describeRevert: () => "",
  canRevert: () => "never",
  revert: () => Promise.resolve(),
};

const event = (id: string, type: string, time: number, data: object = {}): IHistoryEvent =>
  ({ id, type, gameId: GAME, timestamp: time, data }) as IHistoryEvent;

beforeEach(async () => {
  userData.path = await makeTempDir("history-page-");
  staging = path.join(userData.path, "staging");
  const root = path.join(userData.path, "Recovery");
  const mods = IDS.map((id) =>
    makeMod({ id, installationPath: id, attributes: { version: "1", installTime: new Date(1) } }),
  );
  harness = makeApiHarness(
    {
      activeProfileId: "profile-1",
      profiles: { "profile-1": makeProfile({ id: "profile-1", gameId: GAME }) },
      mods: { [GAME]: {} },
      installPath: { [GAME]: staging },
    },
    [
      { path: ["persistent", "deployment"], reducer: deploymentReducer },
      { path: ["persistent", "profiles"], reducer: profilesReducer },
    ],
  );
  // a removal of both mods, backed up, as onRemoveMods leaves it
  for (const id of IDS) {
    await mkdir(path.join(staging, id), { recursive: true });
    await writeFile(path.join(staging, id, id + ".txt"), id);
  }
  const { batch } = await capture(
    root,
    staging,
    GAME,
    mods.map((mod) => ({ mod, enabledIn: ["profile-1"] })),
    false,
  );
  await finish(root, batch!.id, true);
  for (const id of IDS) await rm(path.join(staging, id), { recursive: true });
  const backup = { recoveryId: batch!.id };
  harness.setState((draft) => {
    draft.session.base = { activity: {}, toolsRunning: {} } as typeof draft.session.base;
    (draft.persistent as { history: unknown }).history = {
      historyStacks: {
        mods: [
          event("installed", "mod-installed", 1, { name: "Other" }),
          event("toggled", "mods-toggled", 2, { ...backup, changes: [] }),
          event("first", "mod-uninstalled", 3, { ...backup, id: "First", name: "First" }),
          event("second", "mod-uninstalled", 4, { ...backup, id: "Second", name: "Second" }),
          event("batch", "recovery-batch", 5, { ...backup, name: "2 mods" }),
        ],
      },
    };
  });
});

function renderPage() {
  render(
    <Provider store={harness.api.store}>
      <HistoryPage
        active
        api={harness.api}
        pageId="history"
        stacks={{ mods: stack }}
        onError={vi.fn()}
        onReverted={vi.fn()}
      />
    </Provider>,
  );
  return userEvent.setup();
}

it("shows one removal of two mods as one row, apart from unrelated changes", async () => {
  renderPage();

  const row = await screen.findByTestId("history-group");
  expect(row.textContent).toMatch(/Removed 2 mods: First and Second/);
  expect(await within(row).findByTestId("recovery-restore-all")).toBeTruthy();
  // only the unrelated install stays a row of its own; the four rows of the removal are folded
  expect(screen.getAllByTestId("history-event")).toHaveLength(1);
  expect(screen.getByText(/2 changes/)).toBeTruthy();
});

it("lists each mod with its own restore when the row is expanded", async () => {
  const user = renderPage();
  await screen.findByTestId("history-group");

  await user.click(screen.getByTestId("history-group-toggle"));

  // the row lists its mods once the backups have been read from disk
  const mods = await screen.findByTestId("history-group-mods", {}, { timeout: 5000 });
  expect(within(mods).getAllByTestId("recovery-restore")).toHaveLength(2);
  expect(screen.getAllByTestId("history-event")).toHaveLength(5);
});

it("restores the whole removal from its History row", async () => {
  const user = renderPage();
  const row = await screen.findByTestId("history-group");

  await user.click(await within(row).findByTestId("recovery-restore-all"));
  await user.click(within(row).getByTestId("recovery-confirm-restore-all"));
  // the row settles once every view of the cache has reloaded
  await waitFor(() => expect(row.textContent).toMatch(/Restored$/));

  expect(screen.getAllByRole("status").map((status) => status.textContent)).toContainEqual(
    expect.stringMatching(/Restored 2 of 2/),
  );
  expect(await readFile(path.join(staging, "Second", "Second.txt"), "utf8")).toBe("Second");
  expect(Object.keys(harness.getState().persistent.mods[GAME]).sort()).toEqual(IDS);
});

it("says so when a removal's backup is gone, once the cache has been read", async () => {
  harness.setState((draft) => {
    const history = (
      draft.persistent as { history: { historyStacks: Record<string, IHistoryEvent[]> } }
    ).history;
    history.historyStacks.mods = [
      event("gone", "mod-uninstalled", 9, { recoveryId: "deleted-backup", id: "Old", name: "Old" }),
    ];
  });
  renderPage();

  const row = await screen.findByTestId("history-group");
  await waitFor(() => expect(row.textContent).toMatch(/Removed Old.*Backup deleted/));
});

it("leaves out the notes a deployment leaves as it starts and finishes", async () => {
  harness.setState((draft) => {
    const stacks = (draft.persistent as { history: { historyStacks: Record<string, unknown[]> } })
      .history.historyStacks;
    stacks.mods.push(event("start", "will-deploy", 6), event("end", "did-deploy", 7));
  });
  renderPage();
  await screen.findByTestId("history-group");

  expect(screen.queryByText(/will-deploy|did-deploy/)).toBeNull();
  expect(screen.getAllByTestId("history-event")).toHaveLength(1);
});

it("shows only backed-up changes under Backups", async () => {
  const user = renderPage();
  await screen.findByTestId("history-group");

  await user.click(screen.getByRole("button", { name: "Backups" }));

  expect(screen.getByRole("button", { name: "Backups" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByTestId("history-group")).toBeTruthy();
  // the unrelated install isn't backed up
  expect(screen.queryAllByTestId("history-event")).toHaveLength(0);
});

it("shows and marks the change another page asked for, however old", async () => {
  harness.setState((draft) => {
    const stacks = (draft.persistent as { history: { historyStacks: Record<string, unknown[]> } })
      .history.historyStacks;
    // hours apart, so none is taken for part of another's change
    stacks.mods = Array.from({ length: 60 }, (_, index) =>
      event(`e${index}`, "mod-enabled", (index + 1) * 3_600_000, { name: `Mod ${index}` }),
    );
    (draft.session as { history: unknown }).history = { focusedEvent: "e2" };
  });
  renderPage();

  expect(await screen.findByTestId("history-focused")).toHaveTextContent("Mod 2");
});

it("puts the changes under a heading for their day", async () => {
  renderPage();
  await screen.findByTestId("history-group");

  // the fixtures' times are the first milliseconds of 1970
  expect(screen.getAllByTestId("history-day")).toHaveLength(1);
});
