import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { expect } from "vitest";

import { makeBlacklistGame } from "../../../test-utils/builders";
import { makeDeployedGame } from "../../../test-utils/deployedGame";
import { test } from "../../../test-utils/harnessTest";
import type { IExtensionApi, IExtensionContext } from "../../../types/IExtensionContext";
import getNormalizeFunc from "../../../util/getNormalizeFunc";
import hardlinkInit from "../../hardlink_activator";
import { installPathForGame } from "../../mod_management/selectors";
import moveInit from "../../move_activator";
import type { IDeploymentMethod } from "../types/IDeploymentMethod";
import {
  finalizeRecorded,
  getManifest,
  loadActivation,
  recordPurge,
  saveActivation,
  settleGame,
} from "./activationStore";
import BlacklistSet from "./BlacklistSet";
import { abandonJournal } from "./deployJournal";
import { getActivator, registerDeploymentMethod } from "./deploymentMethods";

// each test's game lends the methods its api
const api = {} as IExtensionApi;
for (const init of [hardlinkInit, moveInit]) {
  init({ api, registerDeploymentMethod } as unknown as IExtensionContext);
}

const JOURNAL = "auraforge.deploying.json";
const MODS = {
  first: { "own.ini": "own.ini of first", "sub/shared.txt": "shared of first" },
  second: { "sub/shared.txt": "shared of second", "sub/extra.txt": "extra of second" },
};
type Mod = keyof typeof MODS;

/** Text of every file in a folder, without the app's own. */
async function filesIn(folder: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && !/^(__|vortex\.|auraforge\.)/.test(entry.name)) {
      const full = path.join(entry.parentPath, entry.name);
      found[path.relative(folder, full).replaceAll("\\", "/")] = await readFile(full, "utf8");
    }
  }
  return found;
}

/** The parts of a linking method that touch a file, so a crash can be put at each. */
interface IFileSteps {
  linkFile: (...args: unknown[]) => PromiseLike<void>;
  unlinkFile: (...args: unknown[]) => PromiseLike<void>;
}

async function makeGame(methodId: string) {
  const game = await makeDeployedGame({ methodId });
  Object.assign(api, game.api);
  const method = getActivator(methodId);
  const staging = installPathForGame(game.getState(), game.gameId);
  const write = async (root: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    }
  };
  await write(game.dataPath, { "own.ini": "the game's own" });
  for (const [mod, files] of Object.entries(MODS)) {
    await write(path.join(staging, mod), files);
  }
  const target = {
    gameId: VortexGameId(game.gameId),
    modType: "",
    deployPath: game.dataPath,
    stagingPath: staging,
  };
  const normalize = await getNormalizeFunc(game.dataPath);
  const instance = game.getState().app.instanceId;
  const last = () => loadActivation(game.api, game.gameId, "", game.dataPath, staging, method);

  /** Deploys these mods, the last one winning. */
  const deploy = async (...mods: Mod[]) => {
    await method.prepare(game.dataPath, true, await last(), normalize);
    for (const mod of mods) {
      const none = new BlacklistSet([], makeBlacklistGame(), normalize);
      await method.activate(path.join(staging, mod), mod, "", none);
    }
    const files = await finalizeRecorded(game.api, method, target);
    await saveActivation(game.gameId, "", instance, game.dataPath, staging, files, methodId);
  };

  return {
    ...game,
    method,
    staging,
    target,
    deploy,
    deployed: async () => (await getManifest(game.api, "", game.gameId)).files,
    last,
    gameFiles: () => filesIn(game.dataPath),
    stagedFiles: () => filesIn(staging),
    /** The next start: nothing is being changed any more, and the game is opened. */
    restart: async () => {
      abandonJournal(staging, "");
      (method as unknown as { mQueue: Promise<void> }).mQueue = Promise.resolve();
      return settleGame(game.api, VortexGameId(game.gameId));
    },
  };
}

/** Runs a change that stops dead at its nth step on a file. Resolves to whether it got there. */
async function crashAt(
  method: IDeploymentMethod,
  step: keyof IFileSteps,
  nth: number,
  change: () => Promise<unknown>,
): Promise<boolean> {
  const steps = method as unknown as IFileSteps;
  const original = steps[step];
  let calls = 0;
  let stopped = false;
  steps[step] = (...args) => {
    if (calls++ >= nth) {
      stopped = true;
      return new Promise<void>(() => undefined);
    }
    return original.apply(method, args);
  };
  const done = change().then(() => true);
  while (!stopped && !(await Promise.race([done, tick()]))) {
    // still on its way
  }
  // what had begun beside it gets to finish
  await tick(60);
  steps[step] = original;
  return stopped;
}

const tick = (ms = 5) => new Promise<false>((resolve) => setTimeout(() => resolve(false), ms));

const STAGED = Object.fromEntries(
  Object.entries(MODS).flatMap(([mod, files]) =>
    Object.entries(files).map(([file, text]) => [`${mod}/${file}`, text]),
  ),
);

for (const methodId of ["hardlink_activator", "move_activator"]) {
  for (const step of ["linkFile", "unlinkFile"] as const) {
    for (const [what, before, after] of [
      ["a first deploy", [], ["first"]],
      ["a deploy that swaps mods", ["first"], ["second"]],
      ["a deploy that changes the winner", ["first"], ["first", "second"]],
      ["a deploy that takes the mods out", ["first", "second"], []],
    ] as Array<[string, Mod[], Mod[]]>) {
      test(`${methodId}: ${what}, stopped at any ${step}, leaves nothing behind`, async () => {
        for (let nth = 0; ; ++nth) {
          const game = await makeGame(methodId);
          await game.deploy(...before);
          if (!(await crashAt(game.method, step, nth, () => game.deploy(...after)))) {
            break;
          }

          expect(await game.restart()).toBe(true);

          // the manifest and the disk agree, so nothing looks changed from outside
          const files = await game.deployed();
          expect(
            await game.method.externalChanges(game.gameId, game.staging, game.dataPath, files),
          ).toEqual([]);
          expect(existsSync(path.join(game.staging, JOURNAL))).toBe(false);

          await game.deploy();
          expect(await game.gameFiles()).toEqual({ "own.ini": "the game's own" });
          expect(await game.stagedFiles()).toEqual(STAGED);
        }
      });
    }
  }
}

test("a purge that was interrupted gives the game's own file back", async () => {
  const game = await makeGame("hardlink_activator");
  await game.deploy("first");
  await recordPurge(game.api, game.method, game.target, await game.deployed());
  await unlink(path.join(game.dataPath, "own.ini"));

  expect(await game.restart()).toBe(true);

  expect(await game.gameFiles()).toEqual({
    "own.ini": "the game's own",
    "sub/shared.txt": "shared of first",
  });
  expect((await game.deployed()).map(({ relPath }) => path.basename(relPath))).toEqual([
    "shared.txt",
  ]);
});

test("a purge stopped after giving a file back doesn't take it for the mod's", async () => {
  const game = await makeGame("hardlink_activator");
  await game.deploy("first");
  // the mod's file is years older than the game's
  const deployed = (await game.deployed()).map((file) => ({ ...file, time: 1000 }));
  await recordPurge(game.api, game.method, game.target, deployed);
  await unlink(path.join(game.dataPath, "own.ini"));
  await rename(
    path.join(game.dataPath, "own.ini.vortex_backup"),
    path.join(game.dataPath, "own.ini"),
  );

  await game.restart();

  expect((await game.deployed()).map(({ relPath }) => path.basename(relPath))).toEqual([
    "shared.txt",
  ]);
});

test("a change that is still being made isn't sorted out", async () => {
  const game = await makeGame("hardlink_activator");
  await game.deploy("first");
  const files = await game.deployed();
  await recordPurge(game.api, game.method, game.target, files);

  expect(await settleGame(game.api, VortexGameId(game.gameId))).toBe(false);
  expect(existsSync(path.join(game.staging, JOURNAL))).toBe(true);
});

test("nothing is changed when what is about to happen can't be noted", async () => {
  const game = await makeGame("hardlink_activator");
  // a folder in the journal's place
  await mkdir(path.join(game.staging, JOURNAL, "x"), { recursive: true });

  await expect(game.deploy("first")).rejects.toThrow();

  expect(await game.gameFiles()).toEqual({ "own.ini": "the game's own" });
});
