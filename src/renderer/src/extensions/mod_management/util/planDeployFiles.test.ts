import { mkdir, readdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// util/Steam reads paths at import time and there is no ApplicationData here
vi.mock("../../../util/getVortexPath", () => ({ default: vi.fn(() => "/tmp") }));
vi.mock("./sort", () => ({
  doSortMods: (_api: unknown, profile: IProfile, mods: Record<string, IMod>) =>
    Promise.resolve(Object.values(mods).filter(({ id }) => profile.modState[id]?.enabled)),
}));

import {
  makeApiHarness,
  makeMod,
  makeRealDeploymentMethod,
  resetHarnessRegistries,
} from "../../../test-utils/builders";
import { makeDeployedGame } from "../../../test-utils/deployedGame";
import type { IDeployedGameHarness } from "../../../test-utils/harnessTypes";
import { getGame } from "../../gamemode_management/util/getGame";
import hardlinkInit from "../../hardlink_activator";
import type { IProfile } from "../../profile_management/types/IProfile";
import { registerFileMerge } from "../modMerging";
import type { IDeployedFile } from "../types/IDeploymentMethod";
import type { IMod } from "../types/IMod";
import { getManifest } from "./activationStore";
import BlacklistSet, { fileOverrideEntries } from "./BlacklistSet";
import { registerDeploymentMethod } from "./deploymentMethods";
import { findOutsideChanges, withoutKept } from "./outsideChanges";
import { PlanAbandoned, planDeployFiles } from "./planDeployFiles";

const method = makeRealDeploymentMethod(makeApiHarness().api, hardlinkInit);
registerDeploymentMethod(method);

// applies to the one game that says so
registerFileMerge({
  test: (game) =>
    game.details?.mergesText === true
      ? {
          filter: (file) => file.endsWith(".merge"),
          baseFiles: () => [{ in: "", out: "all.merge" }],
        }
      : undefined,
  merge: () => Promise.resolve(),
  modType: "",
});

const normalize = (input: string) => input.toUpperCase();

let game: IDeployedGameHarness;
const inGame = (file: string) => path.join(game.dataPath, file);
const staged = (mod: string, file = "") => path.join(game.stagingPath, mod, file);

const setMods = (enabled: string[], overrides: Record<string, string[]> = {}) =>
  game.setState((draft) => {
    draft.persistent.mods[game.gameId] = Object.fromEntries(
      enabled.map((id) => [
        id,
        makeMod({ id, installationPath: id, fileOverrides: overrides[id]?.map(inGame) }),
      ]),
    );
    draft.persistent.profiles[game.profileId].modState = Object.fromEntries(
      enabled.map((id) => [id, { enabled: true, enabledTime: 0 }]),
    );
  });

const stage = async (mod: string, files: string[]) => {
  for (const file of files) {
    await mkdir(path.dirname(staged(mod, file)), { recursive: true });
    await writeFile(staged(mod, file), `${mod}:${file}`);
  }
};

const plan = () => planDeployFiles(game.api, game.profileId);

/** What the engine really does with the enabled mods. */
const deploy = async (): Promise<IDeployedFile[]> => {
  const mods = Object.values(game.getState().persistent.mods[game.gameId]);
  const { files } = await getManifest(game.api, "", game.gameId);
  const skip = new BlacklistSet([], getGame(game.gameId), normalize);
  await method.prepare(game.dataPath, true, files, normalize);
  for (const mod of mods) {
    fileOverrideEntries(mod, game.dataPath, normalize).forEach((entry) => skip.add(entry));
    await method.activate(staged(mod.id), mod.id, "", skip);
  }
  const deployed = await method.finalize(game.gameId, game.dataPath, game.stagingPath);
  await game.saveManifest(deployed, method.id);
  return deployed;
};

const listing = async () =>
  (await readdir(path.dirname(game.stagingPath), { recursive: true })).toSorted();

const kinds = (changes: Awaited<ReturnType<typeof plan>>["changes"]) =>
  Object.fromEntries(
    changes.map((change) => [
      path.basename(change.path),
      [change.kind, change.mod, change.previousMod].filter((part) => part !== undefined).join(" "),
    ]),
  );

beforeEach(async () => {
  game = await makeDeployedGame({ methodId: method.id });
  await mkdir(game.dataPath, { recursive: true });
});
afterEach(() => resetHarnessRegistries());

describe("planDeployFiles", () => {
  it("foresees what the engine then does, without writing anything", async () => {
    await stage("a", ["shared.txt", "a.txt", "sub/deep.txt", "edited.txt", "meta.ini"]);
    await stage("gone", ["gone.txt"]);
    setMods(["a", "gone"]);
    await deploy();

    await stage("b", ["shared.txt", "b.txt"]);
    await utimes(staged("a", "edited.txt"), new Date(2020, 1), new Date(2020, 1));
    await rm(staged("a", "a.txt"));
    setMods(["a", "b"]);
    const before = await listing();

    const { changes, combined } = await plan();

    expect(await listing()).toEqual(before);
    expect(combined).toEqual([]);
    expect(kinds(changes)).toEqual({
      "b.txt": "add b",
      "shared.txt": "replace b a",
      "edited.txt": "update a",
      "a.txt": "remove a",
      "gone.txt": "remove gone",
    });

    const deployed = await deploy();
    expect(deployed.map(({ relPath, source }) => `${source} ${relPath}`).toSorted()).toEqual(
      ["a edited.txt", `a ${path.join("sub", "deep.txt")}`, "b b.txt", "b shared.txt"].toSorted(),
    );
    expect((await plan()).changes).toEqual([]);
  });

  it("tells a file no mod put there from the mod's own link", async () => {
    await stage("a", ["game.txt", "mine.txt", "new.txt"]);
    setMods(["a"]);
    await deploy();
    await game.saveManifest([], method.id);
    await rm(inGame("game.txt"));
    await writeFile(inGame("GAME.txt"), "the game's");
    await rm(inGame("new.txt"));

    const { changes } = await plan();

    expect(
      changes.filter(({ backsUp }) => backsUp).map((change) => path.basename(change.path)),
    ).toEqual(["game.txt"]);
    expect(changes).toHaveLength(3);
  });

  it("knows when the game's own file comes back", async () => {
    await stage("a", ["game.txt", "a.txt"]);
    await writeFile(inGame("game.txt"), "the game's");
    setMods(["a"]);
    await deploy();
    setMods([]);

    const { changes } = await plan();

    expect(
      changes.map(({ path: shown, restores }) => [path.basename(shown), restores]).toSorted(),
    ).toEqual([
      ["a.txt", undefined],
      ["game.txt", true],
    ]);
  });

  it("leaves out files a mod was told not to deploy", async () => {
    await stage("a", ["shared.txt"]);
    await stage("b", ["shared.txt"]);
    setMods(["a", "b"], { b: ["shared.txt"] });

    expect(kinds((await plan()).changes)).toEqual({ "shared.txt": "add a" });
  });

  it("only names a file that's merged from several mods", async () => {
    Object.assign(getGame(game.gameId), { details: { mergesText: true } });
    await stage("a", ["part.merge", "a.txt"]);
    setMods(["a"]);

    const { combined, changes } = await plan();

    expect(combined.map((file) => path.basename(file))).toEqual(["all.merge"]);
    expect(kinds(changes)).toMatchObject({ "a.txt": "add a" });
  });

  it("gives paths within the game's folder", async () => {
    await stage("a", ["a.txt"]);
    setMods(["a"]);
    const gamePath = game.getState().settings.gameMode.discovered[game.gameId].path;

    const [{ path: shown }] = (await plan()).changes;

    expect(path.join(gamePath, shown)).toBe(inGame("a.txt"));
  });

  it("takes a mod without its staging folder as bringing nothing", async () => {
    await stage("a", ["a.txt"]);
    setMods(["a"]);
    await deploy();
    await rename(staged("a"), staged("elsewhere"));

    expect(kinds((await plan()).changes)).toEqual({ "a.txt": "remove a" });
  });

  it("finds what was changed outside, and leaves kept files out of the list", async () => {
    await stage("a", ["edited.txt", "deleted.txt", "lost.txt", "same.txt"]);
    setMods(["a"]);
    await deploy();
    await rm(inGame("edited.txt"));
    await writeFile(inGame("edited.txt"), "edited");
    await utimes(inGame("edited.txt"), new Date(2100, 1), new Date(2100, 1));
    await rm(inGame("deleted.txt"));
    await rm(staged("a", "lost.txt"));
    const before = await listing();

    const outside = await findOutsideChanges(game.api, game.profileId, new Set());

    expect(await listing()).toEqual(before);
    expect(
      outside
        .map(({ entry, mod, path: shown }) =>
          [path.basename(shown), mod, entry.type, entry.action].join(" "),
        )
        .toSorted(),
    ).toEqual([
      "deleted.txt a deleted restore",
      "edited.txt a refchange import",
      "lost.txt a srcdeleted import",
    ]);

    const files = await plan();
    expect(kinds(files.changes)).toEqual({ "lost.txt": "remove a" });
    expect(withoutKept(files, outside, () => true).changes).toEqual([]);
    // the mod is switched off, so the file goes from the game folder all the same
    expect(withoutKept(files, outside, () => false).changes).toHaveLength(1);
    expect(await findOutsideChanges(game.api, game.profileId, new Set(["a"]))).toEqual([]);
  });

  it("stops once nobody waits for it", async () => {
    setMods([]);
    await expect(planDeployFiles(game.api, game.profileId, () => false)).rejects.toBeInstanceOf(
      PlanAbandoned,
    );
  });

  it("knows nothing of a game that isn't set up", async () => {
    setMods([]);
    game.setState((draft) => {
      delete draft.settings.gameMode.discovered[VortexGameId(game.gameId)];
    });
    expect(await plan()).toEqual({ changes: [], combined: [] });
  });
});
