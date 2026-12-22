import { mkdir } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, vi } from "vitest";

import { makeMod, makeProfileMod } from "../../../test-utils/builders";
import { seedPluginDir, test } from "../../../test-utils/gamebryoTest";
import type { IGamebryoHarness } from "../../../test-utils/harnessTypes";
import { makeTempDir } from "../../../test-utils/tempDir";
import { setPluginEnabled } from "../actions/loadOrder";
import { seams } from "../lootMocks";
import { findPluginNeeds } from "./pluginNeeds";

const files = vi.hoisted(() => ({ staging: "", deployed: [] as string[] }));

vi.mock("./gameSupport", async () => ({
  ...(await import("../lootMocks.js")).gameSupportModule,
  pluginExtensions: () => [".esm", ".esp", ".esl"],
}));
vi.mock("../../mod_management/selectors", async (original) => ({
  ...(await original<object>()),
  installPathForGame: () => files.staging,
}));
vi.mock("../../mod_management/util/activationStore", () => ({
  getManifest: () =>
    Promise.resolve({ files: files.deployed.map((relPath) => ({ relPath, source: "x" })) }),
}));

const GAME = VortexGameId("skyrimse");

interface ISetup {
  /** Each mod's plugins, and whether it's on. */
  mods: Record<string, { plugins: string[]; enabled: boolean }>;
  masters: Record<string, string[]>;
  /** Plugin files in the game's Data folder. */
  data?: string[];
  off?: string[];
  alsoOn?: string[];
}

const check = async (makeGamebryo: () => IGamebryoHarness, setup: ISetup) => {
  const harness = makeGamebryo();
  await seedPluginDir(path.join(seams.base, "data"), setup.data ?? []);
  for (const [id, { plugins, enabled }] of Object.entries(setup.mods)) {
    await seedPluginDir(path.join(files.staging, id), plugins);
    harness.setState((draft) => {
      draft.persistent.mods[GAME] ??= {};
      draft.persistent.mods[GAME][id] = makeMod({ id, installationPath: id, state: "installed" });
      draft.persistent.profiles[harness.profileId].modState[id] = makeProfileMod({ enabled });
    });
    for (const plugin of plugins) {
      harness.api.store.dispatch(setPluginEnabled(plugin, !setup.off?.includes(plugin)));
    }
  }
  return findPluginNeeds(
    harness.api,
    harness.profileId,
    (file) => Promise.resolve(setup.masters[path.basename(file)] ?? []),
    setup.alsoOn,
  );
};

beforeEach(async () => {
  seams.base = await makeTempDir("plugin-needs-");
  seams.gameId = GAME;
  seams.nativePlugins = ["skyrim.esm"];
  files.staging = path.join(seams.base, "staging");
  files.deployed = [];
  await mkdir(files.staging);
});

const patch = { plugins: ["Patch.esp"], enabled: true };

describe("findPluginNeeds", () => {
  test("finds a plugin whose main file no mod has", async ({ makeGamebryo }) => {
    const found = await check(makeGamebryo, {
      mods: { patch },
      data: ["Skyrim.esm"],
      masters: { "Patch.esp": ["Skyrim.esm", "Big.esp"] },
    });
    expect(found).toEqual([
      { modId: "patch", plugin: "Patch.esp", needs: "Big.esp", state: "missing" },
    ]);
  });

  test("names the switched-off mod, even while its file is still in the game", async ({
    makeGamebryo,
  }) => {
    files.deployed = ["Big.esp"];
    const found = await check(makeGamebryo, {
      mods: { patch, big: { plugins: ["Big.esp"], enabled: false } },
      data: ["Big.esp"],
      masters: { "Patch.esp": ["Big.esp"] },
    });
    expect(found).toMatchObject([{ needs: "Big.esp", state: "mod-off", providerId: "big" }]);
  });

  test("tells when only the plugin is switched off", async ({ makeGamebryo }) => {
    const found = await check(makeGamebryo, {
      mods: { patch, big: { plugins: ["Big.esp"], enabled: true } },
      masters: { "Patch.esp": ["Big.esp"] },
      off: ["Big.esp"],
    });
    expect(found).toMatchObject([{ needs: "Big.esp", state: "plugin-off" }]);
  });

  test("is content with files from mods, from the game and put there by hand", async ({
    makeGamebryo,
  }) => {
    const found = await check(makeGamebryo, {
      mods: { patch, big: { plugins: ["Big.esp"], enabled: true } },
      data: ["Skyrim.esm", "ByHand.esp"],
      masters: { "Patch.esp": ["skyrim.esm", "BIG.esp", "ByHand.esp"] },
    });
    expect(found).toEqual([]);
  });

  test("tells what a plugin would lack once it's switched on", async ({ makeGamebryo }) => {
    const found = await check(makeGamebryo, {
      mods: { patch },
      masters: { "Patch.esp": ["Big.esp"] },
      off: ["Patch.esp"],
      alsoOn: ["Patch.esp"],
    });
    expect(found).toMatchObject([{ plugin: "Patch.esp", needs: "Big.esp", state: "missing" }]);
  });

  test("leaves switched-off plugins and mods alone", async ({ makeGamebryo }) => {
    const found = await check(makeGamebryo, {
      mods: { patch, other: { plugins: ["Other.esp"], enabled: false } },
      masters: { "Patch.esp": ["Big.esp"], "Other.esp": ["Big.esp"] },
      off: ["Patch.esp"],
    });
    expect(found).toEqual([]);
  });
});
