import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { beforeEach, expect, it, vi } from "vitest";

const userData = vi.hoisted(() => ({ path: "" }));
vi.mock("../../util/getVortexPath", () => ({ default: vi.fn(() => userData.path) }));

import { setOpenMainPage, setSettingsPage } from "../../actions/session";
import { makeApiHarness, makeMod, makeProfile } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import { makeTempDir } from "../../test-utils/tempDir";
import { deploymentReducer } from "../mod_management/reducers/deployment";
import { profilesReducer } from "../profile_management/reducers/profiles";
import { reportInterrupted } from "./index";
import RecoveryPanel from "./RecoveryPanel";
import { capture, finish } from "./recoveryStore";

const GAME = VortexGameId("skyrimse");
const mod = makeMod({
  id: "First",
  installationPath: "First",
  archiveId: "archive",
  attributes: { version: "1", installTime: new Date(1000) },
});

let harness: IApiHarness;
let staging: string;
let root: string;

/** Leaves a backup behind as if the app had closed while First was being removed. */
async function interruptRemoval() {
  await mkdir(path.join(staging, "First"), { recursive: true });
  await writeFile(path.join(staging, "First", "a.txt"), "a");
  const { batch } = await capture(root, staging, GAME, [{ mod, enabledIn: ["profile-1"] }], false);
  await finish(root, batch!.id, false);
  await rm(path.join(staging, "First", "a.txt"));
  return batch!;
}

function renderPanel() {
  render(
    <Provider store={harness.api.store}>
      <RecoveryPanel api={harness.api} />
    </Provider>,
  );
  return userEvent.setup();
}

beforeEach(async () => {
  userData.path = await makeTempDir("recovery-panel-");
  staging = path.join(userData.path, "staging");
  root = path.join(userData.path, "Recovery");
  harness = makeApiHarness(
    {
      activeProfileId: "profile-1",
      profiles: { "profile-1": makeProfile({ id: "profile-1", gameId: GAME }) },
      mods: { [GAME]: { First: mod } },
      installPath: { [GAME]: staging },
    },
    [
      { path: ["persistent", "deployment"], reducer: deploymentReducer },
      { path: ["persistent", "profiles"], reducer: profilesReducer },
    ],
  );
  harness.setState((draft) => {
    draft.session.base = { activity: {}, toolsRunning: {} } as typeof draft.session.base;
  });
});

it("points out an interrupted removal at startup, and restoring it settles it", async () => {
  await interruptRemoval();
  await reportInterrupted(harness.api, root);
  expect(harness.notifications.map((entry) => entry.id)).toEqual([
    "auraforge-interrupted-recovery",
  ]);

  const user = renderPanel();
  await screen.findByTestId("recovery-interrupted");
  await user.click(screen.getByTestId("recovery-restore"));
  await user.click(screen.getByTestId("recovery-confirm-restore"));
  await waitFor(() => expect(screen.queryByTestId("recovery-interrupted")).toBeNull());

  expect(await readFile(path.join(staging, "First", "a.txt"), "utf8")).toBe("a");
  expect(harness.getState().persistent.profiles["profile-1"].modState.First.enabled).toBe(true);
  expect(harness.getState().persistent.deployment.needToDeploy[GAME]).toBe(true);
});

it("does not replace another version installed since", async () => {
  await interruptRemoval();
  harness.setState((draft) => {
    draft.persistent.mods[GAME].First.attributes.version = "2";
  });
  const user = renderPanel();
  await user.click(await screen.findByTestId("recovery-restore"));
  await user.click(screen.getByTestId("recovery-confirm-restore"));

  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/already occupies/));
  expect(existsSync(path.join(staging, "First", "a.txt"))).toBe(false);
});

it("deletes one backup only after confirming", async () => {
  const batch = await interruptRemoval();
  const user = renderPanel();
  await user.click(await screen.findByTestId("recovery-delete"));
  expect(existsSync(path.join(root, batch.id))).toBe(true);
  await user.click(screen.getByTestId("recovery-confirm-delete"));

  // The Delete button is already gone while it asks to confirm, so wait for the folder itself;
  // deleting it can take longer than a second under load. Then for the panel to reload.
  await waitFor(() => expect(existsSync(path.join(root, batch.id))).toBe(false), {
    timeout: 5000,
  });
  await waitFor(() => expect(screen.queryByTestId("recovery-confirm-delete")).toBeNull(), {
    timeout: 5000,
  });
  // The row can still be there for a moment until the reload finishes.
  await waitFor(() => expect(screen.queryByTestId("recovery-delete")).toBeNull(), {
    timeout: 5000,
  });
});

it("lists readable backups next to a damaged one", async () => {
  const broken = path.join(root, "00000000-0000-0000-0000-000000000000");
  await interruptRemoval();
  await mkdir(broken);
  renderPanel();

  expect(await screen.findByTestId("recovery-damaged")).toBeTruthy();
  expect(screen.getAllByTestId("recovery-delete")).toHaveLength(1);
});

it("stays quiet at startup when nothing was interrupted", async () => {
  await reportInterrupted(harness.api, root);
  expect(harness.notifications).toEqual([]);
});

it("restores a whole removal at once, showing progress and offering to deploy", async () => {
  const second = makeMod({
    id: "Second",
    installationPath: "Second",
    archiveId: "archive-2",
    attributes: { version: "1", installTime: new Date(2000) },
  });
  for (const id of ["First", "Second"]) {
    await mkdir(path.join(staging, id), { recursive: true });
    await writeFile(path.join(staging, id, id + ".txt"), id);
  }
  const { batch } = await capture(
    root,
    staging,
    GAME,
    [mod, second].map((entry) => ({ mod: entry, enabledIn: ["profile-1"] })),
    false,
  );
  await finish(root, batch!.id, true);
  for (const id of ["First", "Second"]) await rm(path.join(staging, id), { recursive: true });
  harness.setState((draft) => {
    delete draft.persistent.mods[GAME].First;
  });
  const deploys = vi.fn();
  harness.api.events.on("deploy-mods", deploys);

  const user = renderPanel();
  await user.click(await screen.findByTestId("recovery-restore-all"));
  await user.click(screen.getByTestId("recovery-confirm-restore-all"));
  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Restored 2 of 2/));
  // the panel reloads the cache afterwards; until then Restore all comes back in place of its
  // confirmation, and once nothing is left to restore both are gone
  await waitFor(() => {
    expect(screen.queryByTestId("recovery-confirm-restore-all")).toBeNull();
    expect(screen.queryByTestId("recovery-restore-all")).toBeNull();
  });
  expect(screen.getByTestId("recovery-cache").textContent).toMatch(/All restored/);

  expect(await readFile(path.join(staging, "Second", "Second.txt"), "utf8")).toBe("Second");
  const modState = harness.getState().persistent.profiles["profile-1"].modState;
  expect(modState.First.enabled && modState.Second.enabled).toBe(true);
  const progress = harness.notifications.filter((entry) => entry.type === "activity");
  expect(progress.at(-1)).toMatchObject({ title: "Restoring mods", progress: 100 });
  expect(harness.dismissedNotifications).toContain(progress[0].id);

  const restored = harness.notifications.find((entry) => entry.type === "success");
  expect(restored?.title).toBe("2 mods restored");
  restored?.actions?.[0].action(() => undefined);
  expect(deploys).toHaveBeenCalledTimes(1);
});

it("leads to the limit on the settings page shared by all games", async () => {
  const user = renderPanel();
  const dispatch = vi.spyOn(harness.api.store, "dispatch");

  await user.click(await screen.findByTestId("history-change-limit"));

  expect(dispatch).toHaveBeenCalledWith(setOpenMainPage("application_settings", false));
  expect(dispatch).toHaveBeenCalledWith(setSettingsPage("Mods"));
});
