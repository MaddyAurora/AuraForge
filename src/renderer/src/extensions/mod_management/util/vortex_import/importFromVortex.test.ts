import { existsSync } from "node:fs";
import { link, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { expect, vi } from "vitest";

import { makeGameHarness } from "../../../../test-utils/builders";
import { test } from "../../../../test-utils/harnessTest";
import { makeTempDir } from "../../../../test-utils/tempDir";
import type { IExtensionContext } from "../../../../types/IExtensionContext";
import hardlinkInit from "../../../hardlink_activator";
import { profilesReducer } from "../../../profile_management/reducers/profiles";
import { settingsReducer } from "../../reducers/settings";
import { getManifest, isDeployedElsewhere } from "../activationStore";
import { registerDeploymentMethod } from "../deploymentMethods";
import { importFromVortex } from "./importFromVortex";

const GAME = VortexGameId("skyrimse");
const METHOD = "hardlink_activator";

hardlinkInit({ api: {}, registerDeploymentMethod } as unknown as IExtensionContext);

const listed = (id: string, extra = {}) => ({
  id,
  name: `Mod ${id}`,
  type: "",
  enabled: true,
  ...extra,
});

/** A game Vortex deployed `on` to, with its mod folder renamed since and a list of its mods. */
async function makeVortexGame(mods = [listed("on"), listed("off", { enabled: false })]) {
  const root = await makeTempDir("vortex-import-");
  const old = path.join(root, "renamed");
  const folder = path.join(old, GAME);
  const harness = makeGameHarness(
    {
      gamePath: path.join(root, "game"),
      installPath: { [GAME]: path.join(root, "own", "mods") },
      instanceId: "this-copy",
      activatorId: METHOD,
    },
    [
      { path: ["persistent", "profiles"], reducer: profilesReducer },
      { path: ["settings", "mods"], reducer: settingsReducer },
    ],
  );
  await mkdir(harness.dataPath, { recursive: true });
  for (const id of ["on", "off"]) {
    await mkdir(path.join(folder, id), { recursive: true });
    await writeFile(path.join(folder, id, `${id}.esp`), id);
  }
  const deployed = path.join(harness.dataPath, "on.esp");
  await link(path.join(folder, "on", "on.esp"), deployed);

  const manifestPath = path.join(harness.dataPath, "vortex.deployment.json");
  const writeManifest = async (overrides = {}) => {
    const { mtimeMs } = await stat(deployed);
    await writeFile(
      manifestPath,
      JSON.stringify({
        version: 1,
        instance: "vortex",
        gameId: GAME,
        deploymentMethod: METHOD,
        stagingPath: path.join(root, "before-renaming"),
        files: [{ relPath: "on.esp", source: "on", target: "", time: mtimeMs }],
        ...overrides,
      }),
    );
  };
  await writeManifest();

  const list = path.join(root, "list.json");
  await writeFile(list, JSON.stringify({ game: GAME, mods }));

  const texts: string[] = [];
  let answer = "Import";
  Object.assign(harness.api, {
    selectFile: () => Promise.resolve(list),
    selectDir: () => Promise.resolve(old),
    showDialog: vi.fn((_type, _title, content, actions) => {
      texts.push(content.text);
      const labels = actions.map(({ label }) => label);
      const action = labels.find((label) => ["Choose list", answer].includes(label)) ?? labels[0];
      return Promise.resolve({ action, input: {} });
    }),
  });
  return {
    ...harness,
    folder,
    deployed,
    manifestPath,
    writeManifest,
    texts,
    decline: () => (answer = "Cancel"),
    mods: () => harness.getState().persistent.mods[GAME],
    modState: () => harness.getState().persistent.profiles[harness.profileId].modState,
    usedFolder: () => harness.getState().settings.mods.installPath[GAME],
  };
}

test("mods are imported where they are, and what Vortex deployed is taken over", async () => {
  const game = await makeVortexGame();
  const before = await stat(game.deployed);

  await importFromVortex(game.api);

  expect(Object.keys(game.mods())).toEqual(["on", "off"]);
  expect(game.modState().on.enabled).toBe(true);
  expect(game.modState().off.enabled).toBe(false);
  expect(game.usedFolder()).toBe(game.folder);
  const manifest = await getManifest(game.api, "", GAME);
  expect(manifest).toMatchObject({ instance: "this-copy", stagingPath: game.folder });
  expect(manifest.files.map((file) => file.relPath)).toEqual(["on.esp"]);
  // the very same file is still in the game
  expect((await stat(game.deployed)).ino).toBe(before.ino);
  expect(
    JSON.parse(await readFile(path.join(game.folder, "__vortex_staging_folder"), "utf8")),
  ).toEqual({ instance: "this-copy", game: GAME });
  expect(
    JSON.parse(
      await readFile(path.join(game.folder, "vortex.deployment.json.before-import"), "utf8"),
    ).instance,
  ).toBe("vortex");
});

test("nothing changes when the summary is declined", async () => {
  const game = await makeVortexGame();
  const manifest = await readFile(game.manifestPath, "utf8");
  game.decline();

  await importFromVortex(game.api);

  expect(game.mods()).toEqual({});
  expect(game.usedFolder()).not.toBe(game.folder);
  expect(await readFile(game.manifestPath, "utf8")).toBe(manifest);
  expect(existsSync(path.join(game.folder, "__vortex_staging_folder"))).toBe(false);
});

test("a mod without files is switched off, and one that isn't listed too", async () => {
  const game = await makeVortexGame([listed("on"), listed("empty"), listed("gone")]);
  await mkdir(path.join(game.folder, "empty", "SFSE"), { recursive: true });

  await importFromVortex(game.api);

  expect(Object.keys(game.mods()).sort()).toEqual(["empty", "off", "on"]);
  expect(game.modState().empty.enabled).toBe(false);
  expect(game.modState().off.enabled).toBe(false);
  expect(game.texts[1]).toContain("Mod empty");
  expect(game.texts[1]).toContain("Mod gone");
});

test("a file the game has the only copy of is left there and not counted as deployed", async () => {
  const game = await makeVortexGame();
  await rm(path.join(game.folder, "on", "on.esp"));
  await writeFile(path.join(game.folder, "on", "readme.txt"), "");

  await importFromVortex(game.api);

  expect(existsSync(game.deployed)).toBe(true);
  expect((await getManifest(game.api, "", GAME)).files).toEqual([]);
});

test.for([
  ["another method", { deploymentMethod: "move_activator" }],
  ["mods that weren't imported", { files: [{ relPath: "x", source: "x", time: 1 }] }],
  ["another game", { gameId: "fallout4" }],
] as const)("a deployment with %s stays Vortex's", async ([, overrides]) => {
  const game = await makeVortexGame();
  await game.writeManifest(overrides);
  const manifest = await readFile(game.manifestPath, "utf8");

  await importFromVortex(game.api);

  expect(await readFile(game.manifestPath, "utf8")).toBe(manifest);
  expect(game.texts.at(-1)).toContain("still belong to Vortex");
});

test("nothing is imported while the game's support doesn't know a kind of mod", async () => {
  const game = await makeVortexGame([listed("on", { type: "some-data-folder" })]);

  await importFromVortex(game.api);

  expect(game.mods()).toEqual({});
  expect(game.texts.at(-1)).toContain("some-data-folder");
});

test("nothing is imported over mods in another folder", async () => {
  const game = await makeVortexGame();
  game.setState((draft) => {
    draft.persistent.mods[GAME] = {
      own: { id: "own", type: "", state: "installed", installationPath: "own" },
    };
  });

  await importFromVortex(game.api);

  expect(Object.keys(game.mods())).toEqual(["own"]);
  expect(game.texts.at(-1)).toContain("already has mods for this game");
});

test("a game counts as Vortex's until its mods are imported", async () => {
  const game = await makeVortexGame();
  const isElsewhere = () => isDeployedElsewhere(game.api, { "": game.dataPath }, game.folder);

  expect(await isElsewhere()).toBe(true);
  await importFromVortex(game.api);
  expect(await isElsewhere()).toBe(false);
});
