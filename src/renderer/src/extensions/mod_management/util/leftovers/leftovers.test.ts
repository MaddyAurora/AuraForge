import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stateReducer } from "@/extensions/download_management/reducers/state";
import { HELD_FOLDER } from "@/extensions/download_management/util/downloadNames";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";

const mocks = vi.hoisted(() => ({ downloads: "", staging: "", manifest: vi.fn() }));
vi.mock("@/extensions/gamemode_management/util/getGame", () => ({
  getGame: () => ({ getModPaths: () => ({ "": "Z:\\game\\mods" }) }),
}));
vi.mock("@/extensions/download_management/selectors", () => ({
  downloadPathForGame: () => mocks.downloads,
}));
vi.mock("../../selectors", () => ({
  installPathForGame: () => mocks.staging,
  modsForGame: (state: IState, gameId: VortexGameId) => state.persistent.mods[gameId] ?? {},
}));
vi.mock("../activationStore", () => ({ readOwnManifest: mocks.manifest }));

import {
  cleanLeftovers,
  deleteCleanup,
  findLeftovers,
  heldBatches,
  putBackCleanup,
} from "./leftovers";

const GAME = VortexGameId("game");
let root: string;

const write = async (folder: string, name: string, text = "x") => {
  const file = path.join(folder, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (folder: string, name: string) =>
  fs.access(path.join(folder, name)).then(
    () => true,
    () => false,
  );

const download = (localPath: string, extra: object = {}) => ({
  state: "finished",
  localPath,
  game: ["game"],
  size: 1,
  received: 1,
  fileTime: 5,
  urls: [],
  modInfo: {},
  ...extra,
});

const setup = (files: Record<string, object>, mods: Record<string, object> = {}) => {
  const events: Array<Record<string, any>> = [];
  const state = {
    settings: { gameMode: { discovered: { game: { path: "Z:\\game" } } } },
    session: { base: { activity: {} as Record<string, string[]> } },
    persistent: {
      mods: { game: mods },
      downloads: { files, checkpoints: {} },
      history: { historyStacks: { mods: events } },
    },
  };
  const reducers = stateReducer.reducers as Record<string, (s: unknown, p: unknown) => any>;
  // real download actions change the state
  const dispatch = vi.fn((action: any) => {
    for (const { type, payload } of Array.isArray(action.payload) ? action.payload : [action]) {
      if (type === "HISTORY_SET_EVENT") {
        events.splice(0, 1, payload.event);
      }
      const reduce = reducers[type];
      if (reduce !== undefined) {
        state.persistent.downloads = reduce(state.persistent.downloads, payload);
      }
    }
  });
  const api = {
    getState: () => state as unknown as IState,
    store: { dispatch },
    ext: {
      addToHistory: (_stack: string, event: object) => events.push({ id: "event", ...event }),
    },
  } as unknown as IExtensionApi;
  return { api, state, events, dispatch };
};

const dispatched = (dispatch: ReturnType<typeof vi.fn>, type: string) =>
  dispatch.mock.calls.map(([action]) => action).filter((action) => action.type === type);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "aura-leftovers-"));
  mocks.downloads = path.join(root, "downloads");
  mocks.staging = path.join(root, "staging");
  await fs.mkdir(mocks.downloads);
  await fs.mkdir(mocks.staging);
  mocks.manifest.mockReset().mockResolvedValue({ kind: "missing" });
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe("findLeftovers", () => {
  it("lists only archives no mod of any game uses, and says why", async () => {
    for (const name of ["used", "old", "never", "removed", "paused", "other", "shared"]) {
      await write(mocks.downloads, `${name}.zip`);
    }
    const nexus = { modInfo: { nexus: { ids: { modId: 7 } } } };
    const { api, state } = setup(
      {
        used: download("used.zip", nexus),
        old: download("old.zip", nexus),
        never: download("never.zip"),
        removed: download("removed.zip", { installed: { gameId: "game", modId: "gone" } }),
        paused: download("paused.zip", { state: "paused" }),
        other: download("other.zip", { game: ["othergame"] }),
        shared: download("shared.zip"),
        missing: download("missing.zip"),
      },
      { a: { id: "a", archiveId: "used", attributes: { source: "nexus", modId: 7, name: "A" } } },
    );
    Object.assign(state.persistent.mods, { othergame: { b: { id: "b", archiveId: "shared" } } });

    const found = await findLeftovers(api, GAME);

    expect(Object.fromEntries(found.map(({ name, reason }) => [name, reason]))).toEqual({
      "old.zip": "otherVersion",
      "never.zip": "neverInstalled",
      "removed.zip": "uninstalled",
    });
    expect(found.find(({ name }) => name === "old.zip")?.installed).toContain("A");
  });

  it("lists interrupted downloads' files, but not while something downloads or a paused one's", async () => {
    await write(mocks.downloads, "__vortex_tmp_1");
    await write(mocks.downloads, "__vortex_tmp_2");
    await write(mocks.downloads, "__vortex_downloads_folder");
    const { api, state } = setup({ p: download("__vortex_tmp_2", { state: "paused" }) });

    expect((await findLeftovers(api, GAME)).map(({ name }) => name)).toEqual(["__vortex_tmp_1"]);

    state.persistent.downloads.files.n = download("new.zip", { state: "started" });
    expect(await findLeftovers(api, GAME)).toEqual([]);
  });

  it("lists folders no mod is in, leaving the app's own and deployed ones out", async () => {
    for (const name of ["Mod", "Renamed", "stray", "half.installing", "deployed", "__vortex_x"]) {
      await write(mocks.staging, `${name}/file.txt`);
    }
    await write(mocks.staging, "vortex.deployment.msgpack");
    mocks.manifest.mockResolvedValue({
      kind: "read",
      manifest: { files: [{ source: "deployed" }] },
    });
    const { api, state } = setup(
      {},
      {
        Mod: { id: "Mod", installationPath: "mod" },
        x: { id: "x", installationPath: "renamed" },
      },
    );

    expect((await findLeftovers(api, GAME)).map(({ name }) => name).sort()).toEqual([
      "half.installing",
      "stray",
    ]);

    state.session.base.activity.mods = ["installing_x"];
    expect(await findLeftovers(api, GAME)).toEqual([]);
  });

  it.each(["damaged", "other-instance"])(
    "calls no folder unused when what's deployed can't be told (%s)",
    async (kind) => {
      await write(mocks.staging, "stray/file.txt");
      mocks.manifest.mockResolvedValue({ kind });
      expect(await findLeftovers(setup({}).api, GAME)).toEqual([]);
    },
  );
});

describe("cleaning up", () => {
  const record = () =>
    download("a.zip", {
      modInfo: { name: "A mod", nexus: { ids: { modId: 7 } } },
      fileMD5: "abc",
      game: ["game", "game2"],
      installed: { gameId: "game", modId: "gone" },
    });

  const cleaned = async () => {
    await write(mocks.downloads, "a.zip", "archive");
    await write(mocks.staging, "stray/sub/file.txt", "text");
    const it = setup({ a: record() });
    const result = await cleanLeftovers(it.api, GAME, await findLeftovers(it.api, GAME));
    return { ...it, result, id: it.events[0]?.data.heldId as string };
  };

  it("holds files in the folder they came from, drops the download and notes one change", async () => {
    const { api, state, events, result } = await cleaned();

    expect(result.failed).toEqual([]);
    expect(await exists(mocks.downloads, "a.zip")).toBe(false);
    expect(await exists(mocks.staging, "stray")).toBe(false);
    expect(state.persistent.downloads.files).toEqual({});
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "files-cleaned", data: { count: 2, bytes: 11 } });
    expect((await heldBatches(api.getState(), GAME)).map(({ area }) => area).sort()).toEqual([
      mocks.downloads,
      mocks.staging,
    ]);
    // held files aren't found again
    expect(await findLeftovers(api, GAME)).toEqual([]);
  });

  it("puts everything back as it was, the download's details included", async () => {
    const { api, state, id, dispatch } = await cleaned();

    expect(await putBackCleanup(api, GAME, id)).toEqual({ restored: 2, failed: [] });

    expect(await fs.readFile(path.join(mocks.downloads, "a.zip"), "utf8")).toBe("archive");
    expect(await exists(mocks.staging, "stray/sub/file.txt")).toBe(true);
    expect(await exists(mocks.downloads, HELD_FOLDER)).toBe(false);
    expect(await exists(mocks.staging, HELD_FOLDER)).toBe(false);
    expect(state.persistent.downloads.files.a).toMatchObject({
      ...record(),
      size: 7,
      received: 7,
    });
    expect(dispatched(dispatch, "HISTORY_MARK_REVERTED")).toHaveLength(1);
  });

  it("never overwrites: a file whose place is taken stays held, and can be put back later", async () => {
    const { api, state, id, dispatch } = await cleaned();
    await write(mocks.downloads, "a.zip", "newer");

    const first = await putBackCleanup(api, GAME, id);

    expect(first).toEqual({ restored: 1, failed: [{ name: "a.zip", reason: "exists" }] });
    expect(await fs.readFile(path.join(mocks.downloads, "a.zip"), "utf8")).toBe("newer");
    expect(state.persistent.downloads.files).toEqual({});
    expect(dispatched(dispatch, "HISTORY_MARK_REVERTED")).toHaveLength(0);

    await fs.rm(path.join(mocks.downloads, "a.zip"));
    expect(await putBackCleanup(api, GAME, id)).toEqual({ restored: 1, failed: [] });
    expect(dispatched(dispatch, "HISTORY_MARK_REVERTED")).toHaveLength(1);
  });

  it("deletes only the held files for good, and says so in History", async () => {
    const { api, id, dispatch } = await cleaned();
    await write(mocks.downloads, "keep.zip");

    await deleteCleanup(api, GAME, id);

    expect(await fs.readdir(mocks.downloads)).toEqual(["keep.zip"]);
    expect(await fs.readdir(mocks.staging)).toEqual([]);
    expect(dispatched(dispatch, "HISTORY_SET_EVENT")[0].payload.event.data.deleted).toBe(true);
    await expect(putBackCleanup(api, GAME, id)).rejects.toThrow("holding folder");
  });

  it("leaves what came into use after the search, and notes nothing if nothing moved", async () => {
    await write(mocks.downloads, "a.zip");
    const { api, state, events } = setup({ a: record() });
    const found = await findLeftovers(api, GAME);
    Object.assign(state.persistent.mods.game, { m: { id: "m", archiveId: "a" } });

    const result = await cleanLeftovers(api, GAME, found);

    expect(result).toEqual({ held: [], failed: [{ name: "a.zip", reason: "failed" }] });
    expect(await exists(mocks.downloads, "a.zip")).toBe(true);
    expect(await exists(mocks.downloads, HELD_FOLDER)).toBe(false);
    expect(events).toEqual([]);
  });

  it("says so when held files were lost, instead of calling the cleanup undone", async () => {
    const { api, id, dispatch } = await cleaned();
    await fs.rm(path.join(mocks.downloads, HELD_FOLDER), { recursive: true });

    const { restored, failed } = await putBackCleanup(api, GAME, id);

    expect(restored).toBe(1);
    expect(failed).toEqual([{ name: "1 file", reason: "missing" }]);
    expect(dispatched(dispatch, "HISTORY_MARK_REVERTED")).toHaveLength(0);
  });

  it("refuses while mods are being changed", async () => {
    const { api, state, id } = await cleaned();
    state.session.base.activity.mods = ["deploying"];

    await expect(cleanLeftovers(api, GAME, [])).rejects.toThrow("Wait");
    await expect(putBackCleanup(api, GAME, id)).rejects.toThrow("Wait");
    await expect(deleteCleanup(api, GAME, id)).rejects.toThrow("Wait");
  });

  it("can put back what an interrupted cleanup had already moved", async () => {
    const { api, state, id } = await cleaned();
    const record = path.join(mocks.downloads, HELD_FOLDER, id, "record.json");
    const batch = JSON.parse(await fs.readFile(record, "utf8"));
    // listed, but the interruption came before it was moved
    batch.items.push({ kind: "archive", name: "later.zip", bytes: 1 });
    await fs.writeFile(record, JSON.stringify(batch));
    await write(mocks.downloads, "later.zip");

    const held = await heldBatches(api.getState(), GAME);
    expect(held.flatMap(({ items }) => items.map(({ name }) => name)).sort()).toEqual([
      "a.zip",
      "stray",
    ]);
    expect(await putBackCleanup(api, GAME, id)).toEqual({ restored: 2, failed: [] });
    expect(state.persistent.downloads.files.a).toBeDefined();
  });

  it("ignores a record that names a path outside its folder", async () => {
    const { api, id } = await cleaned();
    const record = path.join(mocks.downloads, HELD_FOLDER, id, "record.json");
    const batch = JSON.parse(await fs.readFile(record, "utf8"));
    batch.items[0].name = "..\\..\\evil";
    await fs.writeFile(record, JSON.stringify(batch));

    expect((await heldBatches(api.getState(), GAME)).map(({ area }) => area)).toEqual([
      mocks.staging,
    ]);
  });
});
