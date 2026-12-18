import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { expect, vi } from "vitest";

const userData = vi.hoisted(() => ({ path: "" }));
vi.mock("../../util/getVortexPath", () => ({ default: vi.fn(() => userData.path) }));

import { makeRealDeploymentMethod, registerTestDeploymentMethod } from "../../test-utils/builders";
import { makeDeployedGame } from "../../test-utils/deployedGame";
import { test } from "../../test-utils/harnessTest";
import type { IDeployedGameHarness } from "../../test-utils/harnessTypes";
import { makeTempDir } from "../../test-utils/tempDir";
import type { INotification } from "../../types/INotification";
import { UserCanceled } from "../../util/CustomErrors";
import hardlinkInit from "../hardlink_activator";
import { interrupted, listRecovery, recover } from "../history_management/recoveryStore";
import { onRemoveMods } from "./eventHandlers";
import type InstallManager from "./InstallManager";
import { sessionReducer } from "./reducers/session";
import type { IRemoveModOptions } from "./types/IRemoveModOptions";
import { getAllActivators } from "./util/deploymentMethods";

const installManager = { markRecentRemoval: vi.fn() } as unknown as InstallManager;

/** A game with First and Second hardlinked into it, and the recovery cache in a temp folder. */
async function makeGame() {
  userData.path = await makeTempDir("vortex-user-data-");
  const game = await makeDeployedGame({
    methodId: "hardlink_activator",
    extraReducers: [{ path: ["session", "mods"], reducer: sessionReducer }],
  });
  game.setState((draft) => {
    draft.settings.profiles.lastActiveProfile = {};
  });
  const method = makeRealDeploymentMethod(game.api, hardlinkInit);
  registerTestDeploymentMethod(method);
  await game.deployMods(method, ["First", "Second"]);
  const staging = game.getState().settings.mods.installPath[game.gameId];
  return { game, staging, recovery: path.join(userData.path, "Recovery") };
}

function remove(game: IDeployedGameHarness, modIds: string[], options?: IRemoveModOptions) {
  return new Promise<void>((resolve, reject) => {
    void onRemoveMods(
      game.api,
      getAllActivators(),
      installManager,
      game.gameId,
      modIds,
      (err) => (err == null ? resolve() : reject(err)),
      options,
    );
  });
}

const modIds = (game: IDeployedGameHarness) =>
  Object.keys(game.getState().persistent.mods[game.gameId] ?? {}).sort();

test("removing a deployed mod undeploys it and leaves a backup that restores it", async () => {
  const { game, staging, recovery } = await makeGame();
  await remove(game, ["First"]);

  expect(modIds(game)).toEqual(["Second"]);
  expect(existsSync(path.join(staging, "First"))).toBe(false);
  expect(existsSync(path.join(game.dataPath, "First.esp"))).toBe(false);
  expect(existsSync(path.join(game.dataPath, "Second.esp"))).toBe(true);
  expect(await game.recordedFiles()).toEqual(["Second.esp"]);

  const { records } = await listRecovery(recovery);
  expect(records.map((record) => record.status)).toEqual(["removed"]);
  await recover(
    recovery,
    records[0].id,
    0,
    staging,
    () => undefined,
    () => undefined,
  );
  expect(await readdir(path.join(staging, "First"))).toEqual(["First.esp"]);
});

test("a mod whose staging folder is gone can be removed along with others", async () => {
  const { game, staging, recovery } = await makeGame();
  await rm(path.join(staging, "First"), { recursive: true });
  await remove(game, ["First", "Second"]);

  expect(modIds(game)).toEqual([]);
  const { records } = await listRecovery(recovery);
  expect(records[0].items.map((item) => item.mod.id)).toEqual(["Second"]);
});

test("a mod that can't be backed up is only removed after asking", async () => {
  const { game, staging, recovery } = await makeGame();
  await symlink(path.join(staging, "Second"), path.join(staging, "First", "link"), "junction");

  game.setNextDialog({ action: "Cancel", input: {} });
  await expect(remove(game, ["First", "Second"])).rejects.toBeInstanceOf(UserCanceled);
  expect(modIds(game)).toEqual(["First", "Second"]);
  expect(existsSync(path.join(game.dataPath, "First.esp"))).toBe(true);
  expect((await listRecovery(recovery)).records).toEqual([]);

  game.setNextDialog({ action: "Remove without backup", input: {} });
  await remove(game, ["First", "Second"]);
  expect(modIds(game)).toEqual([]);
  expect((await listRecovery(recovery)).records[0].items.map((item) => item.mod.id)).toEqual([
    "Second",
  ]);
});

test("a damaged backup does not make a removal fail", async () => {
  const { game, recovery } = await makeGame();
  const broken = path.join(recovery, "00000000-0000-0000-0000-000000000000");
  await mkdir(broken, { recursive: true });
  await writeFile(path.join(broken, "record.json"), "{");
  await remove(game, ["First"]);

  expect(modIds(game)).toEqual(["Second"]);
  expect((await listRecovery(recovery)).records[0].status).toBe("removed");
});

test("no longer managing a game removes its mods without copying them all first", async () => {
  const { game, recovery } = await makeGame();
  await Promise.all(
    ["First", "Second"].map((id) => remove(game, [id], { reason: "stop_managing_game" })),
  );

  expect(modIds(game)).toEqual([]);
  expect((await listRecovery(recovery)).records).toEqual([]);
});

test("a rollback stops before removing anything if the files are not the expected ones", async () => {
  const { game, recovery } = await makeGame();
  await expect(remove(game, ["First"], { expectedRecoveryDigest: "other" })).rejects.toThrow(
    /Nothing was removed/,
  );

  expect(modIds(game)).toEqual(["First", "Second"]);
  expect((await listRecovery(recovery)).records).toEqual([]);
});

test("removing several mods reports the backup's progress, then clears it", async () => {
  const { game } = await makeGame();
  const sent: INotification[] = [];
  game.api.sendNotification = (notification: INotification) => {
    sent.push(notification);
    return notification.id ?? "";
  };
  const dismissed: string[] = [];
  game.api.dismissNotification = (id: string) => void dismissed.push(id);

  await remove(game, ["First", "Second"]);

  const progress = sent.filter((entry) => entry.type === "activity");
  expect(progress[0]).toMatchObject({ title: "Backing up before removal", progress: 0 });
  expect(progress.map((entry) => entry.message)).toContain("Second (2 of 2)");
  expect(progress.at(-1)?.progress).toBe(100);
  expect(dismissed).toContain(progress[0].id);
});

test("a file edited in the game folder is backed up as edited and comes back that way", async () => {
  const { game, staging, recovery } = await makeGame();
  // the deployed file is a hardlink, so editing it in the game edits the staged copy too
  await writeFile(path.join(game.dataPath, "First.esp"), "edited in game");
  await remove(game, ["First"]);

  const { records } = await listRecovery(recovery);
  await recover(
    recovery,
    records[0].id,
    0,
    staging,
    () => undefined,
    () => undefined,
  );
  expect(await readFile(path.join(staging, "First", "First.esp"), "utf8")).toBe("edited in game");
});

test("a removal that fails partway keeps the mods and marks the backup unfinished", async () => {
  const { game, staging, recovery } = await makeGame();
  // undeployed already, then a handler refuses before any staged folder is deleted
  const emitAndAwait = game.api.emitAndAwait;
  game.api.emitAndAwait = ((event: string, ...args: unknown[]) =>
    event === "will-remove-mod"
      ? Promise.reject(new Error("game folder is busy"))
      : emitAndAwait(event, ...args)) as typeof game.api.emitAndAwait;

  await expect(remove(game, ["First", "Second"])).rejects.toThrow(/busy/);

  expect(modIds(game)).toEqual(["First", "Second"]);
  expect(await readdir(path.join(staging, "First"))).toEqual(["First.esp"]);
  const { records } = await listRecovery(recovery);
  expect(records.map((record) => record.status)).toEqual(["partial"]);
  expect(interrupted(records).map((record) => record.id)).toEqual([records[0].id]);
});
