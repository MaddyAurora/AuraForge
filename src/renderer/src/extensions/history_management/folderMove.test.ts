import { existsSync, unlinkSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ root: "" }));
vi.mock("../../util/getVortexPath", () => ({
  default: vi.fn((id: string) =>
    id === "application" ? app.root + "\\program" : app.root + "\\data",
  ),
}));
// the folder patterns remember the app's data folder, which every test has its own of
vi.mock("../download_management/util/getDownloadPath", () => ({
  default: (pattern: string, game?: string) =>
    [(pattern || "{USERDATA}\\downloads").replace("{USERDATA}", app.root + "\\data"), game]
      .filter(Boolean)
      .join("\\"),
}));
vi.mock("../../util/getVolumePath", () => ({ getVolumePath: () => app.root }));
const method = vi.hoisted(() => ({ id: "hardlink_activator" }));
vi.mock("../mod_management/util/deploymentMethods", async (original) => ({
  ...(await original<object>()),
  getCurrentActivator: () => method,
}));

const saving = vi.hoisted(() => ({ written: () => Promise.resolve() }));
vi.mock("../../store/persistDiffMiddleware", () => ({ stateWritten: () => saving.written() }));

import { downloadsReducer } from "../../reducers/downloads";
import { makeApiHarness } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import { makeTempDir, writeInto } from "../../test-utils/tempDir";
import type { IState } from "../../types/IState";
import { InsufficientDiskSpace } from "../../util/CustomErrors";
import { settingsReducer as downloadSettings } from "../download_management/reducers/settings";
import { transactionsReducer as downloadTransactions } from "../download_management/reducers/transactions";
import { settingsReducer as modSettings } from "../mod_management/reducers/settings";
import { transactionsReducer as modTransactions } from "../mod_management/reducers/transactions";
import {
  currentFolder,
  describeMoveError,
  moveFolder,
  planMove,
  removeUnfinishedCopy,
  verifyCopy,
} from "./folderMove";

const GAME = VortexGameId("cyberpunk2077");
let harness: IApiHarness;
let root: string;
let downloads: string;
let staging: string;

const at = (...parts: string[]) => path.join(root, ...parts);
const plan = (kind: "downloads" | "staging", chosen: string) =>
  planMove(harness.api.getState(), kind, GAME, chosen);
const change = (recipe: (draft: IState) => void) => harness.setState(recipe);

beforeEach(async () => {
  root = await makeTempDir("folder-move-");
  app.root = root;
  method.id = "hardlink_activator";
  downloads = at("data", "downloads");
  staging = at("staging");
  await writeInto(downloads, "cyberpunk2077/archive.zip");
  await writeInto(downloads, "skyrimse/other.7z");
  await writeInto(staging, "First/bin/first.dll");
  await mkdir(at("game"));
  harness = makeApiHarness(
    {
      mods: { [GAME]: {} },
      installPath: { [GAME]: staging },
      discovered: { [GAME]: { path: at("game") } },
    },
    [
      { path: ["settings", "downloads"], reducer: downloadSettings },
      { path: ["settings", "mods"], reducer: modSettings },
      { path: ["persistent", "transactions"], reducer: downloadTransactions },
      { path: ["persistent", "transactions"], reducer: modTransactions },
      { path: ["persistent", "downloads"], reducer: downloadsReducer },
    ],
  );
  change((draft) => {
    draft.session.base = { activity: {}, toolsRunning: {} } as typeof draft.session.base;
    draft.persistent.deployment = { needToDeploy: {}, purged: {}, deploymentCounter: {} };
  });
});

describe("planMove", () => {
  it("uses an empty folder, or one that doesn't exist yet, as it is", async () => {
    await mkdir(at("empty"));
    expect((await plan("downloads", at("empty"))).to).toBe(at("empty"));
    expect((await plan("downloads", at("new", "deep"))).to).toBe(at("new", "deep"));
    expect(existsSync(at("new"))).toBe(false);
  });

  it("makes its own folder inside one that holds something", async () => {
    await writeInto(at("used"), "holiday.jpg");

    expect((await plan("downloads", at("used"))).to).toBe(at("used", "AuraForge Downloads"));
    expect((await plan("staging", at("used"))).to).toBe(at("used", `AuraForge Mods ${GAME}`));

    await writeInto(at("used", "AuraForge Downloads"), "old.zip");
    await expect(plan("downloads", at("used"))).rejects.toThrow(/already holds files/);
  });

  it.each([
    ["the folder in use", "downloads", ["data", "downloads"], /in use now/],
    ["a folder inside it", "downloads", ["data", "downloads", "sub"], /already used/],
    ["the mods folder", "downloads", ["staging", "sub"], /already used/],
    ["the downloads folder", "staging", ["data", "downloads", "sub"], /already used/],
    ["the game's folder", "staging", ["game"], /game is installed there/],
    ["the program's folder", "downloads", ["program", "x"], /program files/],
    ["the backups", "downloads", ["data", "Recovery", "x"], /own files/],
    ["a name with braces", "downloads", ["{game}"], /characters/],
  ] as const)("refuses %s", async (_what, kind, parts, reason) => {
    await expect(plan(kind, at(...parts))).rejects.toThrow(reason);
  });

  it("refuses while something is going on", async () => {
    change((draft) => {
      draft.persistent.downloads.files = {
        a: { state: "started", game: [GAME] },
      } as unknown as typeof draft.persistent.downloads.files;
      draft.session.base.toolsRunning = {
        game: {},
      } as unknown as typeof draft.session.base.toolsRunning;
    });
    await expect(plan("downloads", at("new"))).rejects.toThrow(/Pause/);
    await expect(plan("staging", at("new"))).rejects.toThrow(/Close the game/);

    change((draft) => {
      draft.session.base.activity = { mods: ["deployment"] };
    });
    await expect(plan("downloads", at("new"))).rejects.toThrow(/being changed/);
  });
});

describe("moveFolder", () => {
  it("moves every game's downloads, and a paused download goes on in the new folder", async () => {
    const paused = path.join(downloads, GAME, "part.vortex");
    await writeFile(paused, "part");
    change((draft) => {
      draft.persistent.downloads.checkpoints = {
        a: { downloadId: "a", dest: paused, resource: "r", completedRanges: [], etag: undefined },
      };
    });
    const progress = vi.fn();

    const move = await plan("downloads", at("new"));
    expect(await moveFolder(harness.api, move, progress)).toBeUndefined();

    const state = harness.getState();
    expect(currentFolder(state, "downloads", GAME)).toBe(at("new"));
    expect(await readFile(at("new", "skyrimse", "other.7z"), "utf8")).toBe("skyrimse/other.7z");
    expect(existsSync(at("new", GAME, "archive.zip"))).toBe(true);
    expect(existsSync(at("new", "__vortex_downloads_folder"))).toBe(true);
    expect(state.persistent.downloads.checkpoints.a.dest).toBe(at("new", GAME, "part.vortex"));
    expect(existsSync(downloads)).toBe(false);
    expect(state.persistent.transactions.transfer).toEqual({});
    expect(progress).toHaveBeenCalledWith("Checking the moved files", 100);
  });

  it("deletes the old folder only once the new one is saved as the one in use", async () => {
    let there: boolean | undefined;
    let inUse: string | undefined;
    let noted: string | undefined;
    saving.written = async () => {
      there = existsSync(path.join(downloads, "skyrimse", "other.7z"));
      inUse = currentFolder(harness.getState(), "downloads", GAME);
      const { transfer } = harness.getState().persistent.transactions;
      noted = (transfer as Record<string, string>).downloads;
    };

    await moveFolder(harness.api, await plan("downloads", at("new")), vi.fn());
    saving.written = () => Promise.resolve();

    expect(there).toBe(true);
    expect(inUse).toBe(at("new"));
    // so the next start can finish deleting it
    expect(noted).toBe(downloads);
    expect(existsSync(downloads)).toBe(false);
  });

  it("moves downloads without a game open, and tells extensions", async () => {
    const moved = vi.fn();
    harness.api.events.on("did-move-downloads", moved);
    const move = await planMove(harness.api.getState(), "downloads", undefined, at("new"));

    await moveFolder(harness.api, move, vi.fn());

    expect(moved).toHaveBeenCalledTimes(1);
    expect(existsSync(at("new", GAME, "archive.zip"))).toBe(true);
  });

  it("keeps a folder in the app's data folder relative to it", async () => {
    await moveFolder(harness.api, await plan("downloads", at("data", "elsewhere")), vi.fn());

    expect(harness.getState().settings.downloads.path).toBe("{USERDATA}\\elsewhere");
  });

  it("takes the mods out of the game before moving them", async () => {
    let there: boolean | undefined;
    harness.api.events.on("purge-mods", (_fallback: boolean, done: (err: null) => void) => {
      there = existsSync(at("new"));
      change((draft) => {
        draft.persistent.deployment.purged = { [GAME]: true };
      });
      done(null);
    });

    await moveFolder(harness.api, await plan("staging", at("new")), vi.fn());

    expect(there).toBe(false);
    expect(harness.getState().settings.mods.installPath[GAME]).toBe(at("new"));
    expect(existsSync(at("new", "First", "bin", "first.dll"))).toBe(true);
    expect(existsSync(staging)).toBe(false);
  });

  it("moves nothing when the mods stay in the game", async () => {
    harness.api.events.on("purge-mods", (_fallback: boolean, done: (err: null) => void) =>
      done(null),
    );

    await expect(
      moveFolder(harness.api, await plan("staging", at("new")), vi.fn()),
    ).rejects.toThrow(/couldn't be taken out/);
    expect(existsSync(path.join(staging, "First", "bin", "first.dll"))).toBe(true);
    expect(existsSync(at("new"))).toBe(false);
  });

  it("keeps the old folder and removes the copy when a file didn't arrive", async () => {
    const move = await plan("downloads", at("new"));
    const damage = (text: string) => {
      if (text === "Checking the moved files") {
        unlinkSync(at("new", "skyrimse", "other.7z"));
      }
    };

    await expect(moveFolder(harness.api, move, damage)).rejects.toThrow(/other.7z/);

    expect(existsSync(path.join(downloads, "skyrimse", "other.7z"))).toBe(true);
    expect(existsSync(at("new"))).toBe(false);
    const state = harness.getState();
    expect(currentFolder(state, "downloads", GAME)).toBe(downloads);
    expect(state.persistent.transactions.transfer).toEqual({});
    expect(state.session.base.activity.mods ?? []).toEqual([]);
  });

  it("leaves files alone that turned up in the new folder after it was planned", async () => {
    const move = await plan("downloads", at("new"));
    await writeInto(at("new"), "mine.txt");

    await expect(moveFolder(harness.api, move, vi.fn())).rejects.toThrow(/already holds files/);
    expect(existsSync(at("new", "mine.txt"))).toBe(true);
    expect(existsSync(downloads)).toBe(true);
  });

  it("says so when the old folder isn't there", async () => {
    const move = await plan("downloads", at("new"));
    await rm(downloads, { recursive: true });

    await expect(moveFolder(harness.api, move, vi.fn())).rejects.toThrow(/can't be found/);
  });
});

describe("removeUnfinishedCopy", () => {
  it("removes a copy that never got complete", async () => {
    await writeInto(at("copy"), "skyrimse/other.7z");
    await writeFile(at("copy", "skyrimse", "other.7z"), "half");
    await writeInto(at("copy"), "__vortex_downloads_folder");

    await removeUnfinishedCopy(at("copy"), downloads);

    expect(existsSync(at("copy"))).toBe(false);
    expect(existsSync(path.join(downloads, "skyrimse", "other.7z"))).toBe(true);
  });

  it("deletes nothing when the copy holds the only one of a file", async () => {
    await writeInto(at("copy"), "cyberpunk2077/archive.zip");
    await writeInto(at("copy"), "skyrimse/other.7z");
    await rm(path.join(downloads, "skyrimse"), { recursive: true });

    await expect(removeUnfinishedCopy(at("copy"), downloads)).rejects.toThrow(/Nothing was/);

    expect(existsSync(at("copy", "cyberpunk2077", "archive.zip"))).toBe(true);
    expect(existsSync(at("copy", "skyrimse", "other.7z"))).toBe(true);
  });

  it("never deletes the folder in use", async () => {
    await expect(removeUnfinishedCopy(downloads, downloads)).rejects.toThrow(/in use/);
    expect(existsSync(path.join(downloads, "skyrimse", "other.7z"))).toBe(true);
  });

  it("has nothing to do when the copy is gone", async () => {
    await expect(removeUnfinishedCopy(at("copy"), downloads)).resolves.toBeUndefined();
  });
});

describe("verifyCopy", () => {
  it("notices a file with another size", async () => {
    await writeInto(at("copy"), "cyberpunk2077/archive.zip");
    await writeInto(at("copy"), "skyrimse/other.7z");
    await verifyCopy(downloads, at("copy"));

    await writeFile(at("copy", "skyrimse", "other.7z"), "short");
    await expect(verifyCopy(downloads, at("copy"))).rejects.toThrow(/other.7z/);
  });
});

it("puts a full drive and a file in use in plain words", () => {
  expect(describeMoveError(new InsufficientDiskSpace("X:\\"))).toMatch(/free space/);
  expect(describeMoveError(Object.assign(new Error("x"), { code: "EBUSY" }))).toMatch(/in use/);
});
