import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HELD_FOLDER } from "@/extensions/download_management/util/downloadNames";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";

const mocks = vi.hoisted(() => ({
  root: "",
  steamInput: vi.fn(),
  steamFiles: vi.fn(),
  manifest: vi.fn(),
}));
vi.mock("@/extensions/analytics/gameFolderCheck/steamInput", () => ({
  steamCheckInput: mocks.steamInput,
}));
vi.mock("@/extensions/gamemode_management/util/getGame", () => ({
  getGame: () => ({
    executable: () => "bin/game.exe",
    requiredFiles: ["bin/game.exe"],
    getModPaths: (gamePath: string) => ({ "": gamePath }),
  }),
}));
vi.mock("@/extensions/download_management/selectors", () => ({
  downloadPathForGame: () => path.join(mocks.root, "downloads"),
}));
vi.mock("../../selectors", () => ({
  installPathForGame: () => path.join(mocks.root, "staging"),
  modsForGame: (state: IState, gameId: VortexGameId) => state.persistent.mods[gameId] ?? {},
}));
vi.mock("../activationStore", () => ({ readOwnManifest: mocks.manifest }));

import { findGameLeftovers } from "./gameLeftovers";
import { cleanLeftovers, findInGameFolder, putBackCleanup } from "./leftovers";

const GAME = VortexGameId("game");
const MARKER = "__folder_managed_by_vortex";
let game: string;

const write = async (folder: string, files: string[]) => {
  for (const name of files) {
    const file = path.join(folder, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "x");
  }
};
const exists = (name: string) =>
  fs.access(path.join(game, name)).then(
    () => true,
    () => false,
  );

/** Mods by name with their files; those in `off` aren't deployed. */
const setup = async (mods: Record<string, string[]>, off: string[] = []) => {
  const events: Array<Record<string, any>> = [];
  for (const [id, files] of Object.entries(mods)) {
    await write(path.join(mocks.root, "staging", id), files);
  }
  const on = Object.entries(mods).filter(([id]) => !off.includes(id));
  await write(
    game,
    on.flatMap(([, files]) => files),
  );
  mocks.manifest.mockResolvedValue({
    kind: "read",
    manifest: {
      files: on.flatMap(([source, files]) =>
        files.map((file) => ({ relPath: file.replace(/\//g, "\\"), source, time: 1 })),
      ),
    },
  });
  const state = {
    settings: { gameMode: { discovered: { game: { path: game, store: "steam" } } } },
    session: { base: { activity: {} as Record<string, string[]>, toolsRunning: {} as object } },
    persistent: {
      mods: {
        game: Object.fromEntries(
          Object.keys(mods).map((id) => [
            id,
            { id, installationPath: id, state: "installed", type: "", attributes: { name: id } },
          ]),
        ),
      },
      downloads: { files: {}, checkpoints: {} },
      history: { historyStacks: { mods: events } },
    },
  };
  const api = {
    getState: () => state as unknown as IState,
    store: { dispatch: vi.fn() },
    ext: {
      addToHistory: (_stack: string, event: object) => events.push({ id: "event", ...event }),
    },
  } as unknown as IExtensionApi;
  return { api, state, events };
};

const STEAM = ["bin\\game.exe", "bin\\Engine.dll", "archive\\base.archive", "scripts\\core\\a.ws"];

const search = async (api: IExtensionApi) => {
  const { found, note } = await findGameLeftovers(api, GAME);
  return {
    note,
    found: Object.fromEntries(
      found.map(({ name, reason, mod }) => [name, mod === undefined ? reason : [reason, mod]]),
    ),
  };
};

beforeEach(async () => {
  mocks.root = await fs.mkdtemp(path.join(os.tmpdir(), "aura-game-leftovers-"));
  game = path.join(mocks.root, "game");
  await write(game, STEAM);
  mocks.steamInput.mockReset().mockImplementation(async () => ({ gamePath: game }));
  mocks.steamFiles.mockReset().mockResolvedValue(STEAM);
  mocks.manifest.mockReset();
  vi.stubGlobal("api", { log: vi.fn(), gameFolderCheck: { steamFiles: mocks.steamFiles } });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(mocks.root, { recursive: true, force: true });
});

describe("findGameLeftovers", () => {
  it("says which mod a file belongs to, and gathers a folder with nothing else in it", async () => {
    const { api } = await setup(
      {
        Tweaks: ["Plugins/mods/tweaks/init.lua"],
        Other: ["Plugins/mods/other/init.lua"],
        Off: ["Plugins/mods/off/init.lua", "Plugins/mods/off/more.lua"],
      },
      ["Off"],
    );
    await write(game, [
      "Plugins/mods/tweaks/settings.json",
      "Plugins/mods/off/init.lua",
      "Plugins/mods/off/more.lua",
      "Plugins/mods/removed/a.lua",
      "Plugins/mods/removed/deep/b.lua",
      "Plugins/stray.log",
    ]);

    expect(await search(api)).toEqual({
      note: undefined,
      found: {
        "Plugins\\mods\\tweaks\\settings.json": ["gameMade", "Tweaks"],
        "Plugins\\mods\\off": ["gameCopy", "Off"],
        "Plugins\\mods\\removed": "gameUnknown",
        "Plugins\\stray.log": "gameUnknown",
      },
    });
  });

  it("looks only right inside a folder mods share with the game, and never at the top", async () => {
    const { api } = await setup({ Loader: ["bin/version.dll", "root.ini"] });
    await write(game, [
      "bin/old.dll",
      "bin/CrashReporter/log.txt",
      "archive/not-a-mod-folder.archive",
      "readme.txt",
    ]);

    expect((await search(api)).found).toEqual({ "bin\\old.dll": "gameUnknown" });
  });

  it("never offers the game's files, the app's own, saves or load orders", async () => {
    const { api } = await setup({ Mod: ["bin/x.dll", "mods/a/a.txt"] });
    await write(game, [
      "bin/Engine.dll.vortex_backup",
      "mods/vortex.deployment.json",
      "mods/saves/one.txt",
      "mods/quick.sav",
      "mods/modlist.txt",
      `mods/${HELD_FOLDER}/x.txt`,
    ]);

    expect((await search(api)).found).toEqual({});
  });

  it("keeps a folder in pieces when something in it has to stay", async () => {
    const { api } = await setup({ Mod: ["mods/a/a.txt"] });
    await write(game, ["mods/old/x.txt", "mods/old/y.txt", "mods/old/saves/s.txt"]);

    expect(Object.keys((await search(api)).found).sort()).toEqual([
      "mods\\old\\x.txt",
      "mods\\old\\y.txt",
    ]);
  });

  it.each([
    ["there is no list", () => mocks.steamInput.mockResolvedValue(undefined)],
    [
      "the list is for another folder",
      () => mocks.steamInput.mockResolvedValue({ gamePath: "Z:" }),
    ],
    ["the list is incomplete", () => mocks.steamFiles.mockResolvedValue(null)],
    ["it can't be read", () => mocks.steamFiles.mockRejectedValue(new Error("no"))],
  ])("searches only the app's own folders when %s", async (_why, arrange) => {
    arrange();
    const { api } = await setup({ Mod: ["bin/x.dll", "mods/a/a.txt"] });
    await write(game, ["bin/old.dll", "mods/old.txt", `made/${MARKER}`, "made/left/z.txt"]);

    expect(await search(api)).toEqual({
      note: "limited",
      found: { "made\\left": "gameUnknown" },
    });
  });

  it.each(["damaged", "other-instance"])("searches nothing with a %s record", async (kind) => {
    const { api } = await setup({ Mod: ["mods/a.txt"] });
    await write(game, ["mods/old.txt"]);
    mocks.manifest.mockResolvedValue({ kind });

    expect(await search(api)).toEqual({ note: "record", found: {} });
  });

  it("knows a loader's own settings and logs, but not another mod's file next to it", async () => {
    const { api } = await setup({
      Loader: ["loader/Loader.dll"],
      A: ["loader/plugins/a/a.dll"],
      B: ["loader/plugins/b/b.dll"],
    });
    await write(game, [
      "loader/config.ini",
      "loader/logs/1.log",
      "loader/other.dll",
      "loader/stuff/x.bin",
    ]);

    expect((await search(api)).found).toEqual({
      "loader\\config.ini": ["gameMade", "Loader"],
      "loader\\logs": ["gameMade", "Loader"],
      "loader\\other.dll": "gameUnknown",
      "loader\\stuff": "gameUnknown",
    });
  });

  it("gathers a folder whose only link is to a file next to it", async (test) => {
    const { api } = await setup({ Mod: ["mods/a/a.txt"] });
    await write(game, ["mods/old/1.log", "mods/old/2.log"]);
    try {
      await fs.symlink("2.log", path.join(game, "mods", "old", "new.log"), "file");
    } catch {
      // Windows only allows this with developer mode or as an administrator
      test.skip();
    }

    expect((await search(api)).found).toEqual({ "mods\\old": "gameUnknown" });
  });

  it("follows no links", async () => {
    const { api } = await setup({ Mod: ["mods/a.txt"] });
    const outside = path.join(mocks.root, "outside");
    await write(outside, ["mine.txt"]);
    await fs.symlink(outside, path.join(game, "mods", "link"), "junction");

    expect((await search(api)).found).toEqual({});
  });

  it("waits while mods are being changed", async () => {
    const { api, state } = await setup({ Mod: ["mods/a.txt"] });
    state.session.base.activity.mods = ["deployment"];

    expect(await findInGameFolder(api, GAME)).toEqual({ found: [], note: "busy" });
  });
});

describe("cleaning the game folder", () => {
  const cleanable = async () => {
    const it = await setup({ Mod: ["mods/a/a.txt"] });
    await write(game, ["mods/old/deep/x.txt", "mods/b/x.txt", "mods/loose.txt"]);
    return { ...it, found: (await findGameLeftovers(it.api, GAME)).found };
  };

  it("holds files with the same name apart, and puts each back in its folder", async () => {
    const { api, events, found } = await cleanable();

    const { held, failed } = await cleanLeftovers(api, GAME, found);

    expect(failed).toEqual([]);
    expect(held.map(({ name }) => name).sort()).toEqual([
      "mods\\b",
      "mods\\loose.txt",
      "mods\\old",
    ]);
    expect(await exists("mods/old")).toBe(false);
    expect(await exists("mods/a/a.txt")).toBe(true);
    expect((await findGameLeftovers(api, GAME)).found).toEqual([]);

    const id: string = events[0].data.heldId;
    expect(await putBackCleanup(api, GAME, id)).toEqual({ restored: 3, failed: [] });
    expect(await exists("mods/old/deep/x.txt")).toBe(true);
    expect(await exists("mods/b/x.txt")).toBe(true);
    expect(await exists(HELD_FOLDER)).toBe(false);
  });

  it("makes a folder again that's gone meanwhile", async () => {
    const { api, events, found } = await cleanable();
    await cleanLeftovers(api, GAME, found);
    await fs.rm(path.join(game, "mods"), { recursive: true });

    await putBackCleanup(api, GAME, events[0].data.heldId);

    expect(await exists("mods/loose.txt")).toBe(true);
  });

  it("leaves a folder that something was deployed into after the search", async () => {
    const { api, found } = await cleanable();
    await write(game, ["mods/old/new.txt"]);
    mocks.manifest.mockResolvedValue({
      kind: "read",
      manifest: { files: [{ relPath: "mods\\old\\new.txt", source: "Mod", time: 1 }] },
    });

    const { failed } = await cleanLeftovers(
      api,
      GAME,
      found.filter(({ name }) => name === "mods\\old"),
    );

    expect(failed).toEqual([{ name: "mods\\old", reason: "failed" }]);
    expect(await exists("mods/old/deep/x.txt")).toBe(true);
  });

  it("refuses while the game runs", async () => {
    const { api, state, found } = await cleanable();
    state.session.base.toolsRunning = { "game.exe": {} };

    await expect(cleanLeftovers(api, GAME, found)).rejects.toThrow("running");
    expect(await exists("mods/old/deep/x.txt")).toBe(true);
  });

  it.each(["..\\evil", "mods\\..\\..\\evil", "C:\\evil", "\\evil", `${HELD_FOLDER}\\x`])(
    "refuses a path like %s",
    async (name) => {
      const { api, found } = await cleanable();
      const { held, failed } = await cleanLeftovers(api, GAME, [{ ...found[0], name }]);

      expect(held).toEqual([]);
      expect(failed).toEqual([{ name, reason: "failed" }]);
    },
  );

  it("won't put anything back through a link", async () => {
    const { api, events, found } = await cleanable();
    await cleanLeftovers(api, GAME, found);
    const outside = path.join(mocks.root, "outside");
    await fs.mkdir(outside);
    await fs.rm(path.join(game, "mods"), { recursive: true });
    await fs.symlink(outside, path.join(game, "mods"), "junction");

    const { restored, failed } = await putBackCleanup(api, GAME, events[0].data.heldId);

    expect(restored).toBe(0);
    expect(failed).toHaveLength(3);
    expect(await fs.readdir(outside)).toEqual([]);
  });
});
