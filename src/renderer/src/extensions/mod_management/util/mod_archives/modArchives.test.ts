import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";
import { AlreadyDownloaded, UserCanceled } from "@/util/CustomErrors";

const mocks = vi.hoisted(() => ({ download: vi.fn(), dispatched: vi.fn() }));
vi.mock("@/extensions/gamemode_management/util/getGame", () => ({ getGame: () => ({}) }));
vi.mock("@/extensions/nexus_integration/util/convertGameId", () => ({
  nexusGameId: () => "somegame",
}));
vi.mock("@/extensions/nexus_integration/util/download_and_install/downloadAndInstall", () => ({
  downloadNexusFile: mocks.download,
}));

import { confirmWithoutArchive, downloadArchives, linkArchive } from "./downloadArchives";
import {
  checkAvailable,
  deleteModArchives,
  installedArchives,
  missingArchive,
} from "./modArchives";

const GAME = VortexGameId("game");

const mod = (id: string, fileId: number | undefined, extra: object = {}) => ({
  id,
  state: "installed",
  type: "",
  archiveId: `dl-${id}`,
  attributes: { name: id, source: "nexus", modId: 7, fileId },
  ...extra,
});
const archive = (size: number, extra: object = {}) => ({
  state: "finished",
  localPath: `${size}.zip`,
  size,
  game: ["game"],
  ...extra,
});

const setup = (mods: object[], files: object, activity: object = {}) => {
  const state = {
    persistent: {
      mods: { game: Object.fromEntries(mods.map((iter) => [(iter as { id: string }).id, iter])) },
      downloads: { files: { ...files } as Record<string, object> },
    },
    session: { base: { activity } },
  };
  const fetchFiles = vi.fn();
  const emit = vi.fn((event: string, id: string, cb: (err: Error | null) => void) => {
    delete state.persistent.downloads.files[id];
    cb(null);
  });
  const api = {
    getState: () => state as unknown as IState,
    store: { dispatch: mocks.dispatched },
    events: { emit },
    ext: { nexusFetchModFiles: fetchFiles },
    translate: (text: string) => text,
    showErrorNotification: vi.fn(),
    showDialog: vi.fn(),
  };
  return { state, api: api as unknown as IExtensionApi, mocked: api, fetchFiles, emit };
};

const onSite = (file_id: number, bytes: number, category_id = 1) => ({
  file_id,
  category_id,
  size_kb: Math.round(bytes / 1024),
});

beforeEach(() => vi.clearAllMocks());

describe("installedArchives", () => {
  it("lists installed mods' archives, largest first, variants together", () => {
    const { api } = setup([mod("a", 1), mod("b", 2), mod("a2", 1, { archiveId: "dl-a" })], {
      "dl-a": archive(10),
      "dl-b": archive(20),
      other: archive(99),
    });

    expect(installedArchives(api.getState(), GAME).map(({ id, modIds }) => [id, modIds])).toEqual([
      ["dl-b", ["b"]],
      ["dl-a", ["a", "a2"]],
    ]);
    expect(installedArchives(api.getState(), GAME, ["a"]).map(({ id }) => id)).toEqual(["dl-a"]);
    expect(installedArchives(api.getState(), GAME, ["nothing"])).toEqual([]);
  });

  it("leaves out collections, unfinished downloads and anything in use", () => {
    const { api } = setup(
      [
        mod("col", 1, { type: "collection" }),
        mod("half", 2),
        mod("going", 3),
        mod("again", 4),
        mod("new", 5, { state: "installing" }),
      ],
      {
        "dl-col": archive(1),
        "dl-half": archive(2, { state: "paused" }),
        "dl-going": archive(3),
        "dl-again": archive(4),
        "dl-new": archive(5),
      },
      { "mods-removing": ["going"], "mods-installing": ["dl-again"] },
    );

    expect(installedArchives(api.getState(), GAME)).toEqual([]);
  });

  it("knows a download link only for a mod with its Nexus Mods file", () => {
    const { api } = setup(
      [
        mod("a", undefined),
        mod("b", 2, { attributes: { source: "website", modId: 7, fileId: 2 } }),
      ],
      { "dl-a": archive(1), "dl-b": archive(1) },
    );

    expect(installedArchives(api.getState(), GAME).map(({ source }) => source)).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("deleteModArchives", () => {
  const MB = 1024 * 1024;

  it("deletes only what Nexus Mods still has, asking for a mod's page once", async () => {
    const { api, state, emit, fetchFiles } = setup(
      [mod("ok", 1), mod("gone", 2), mod("removed", 3), mod("resized", 4)],
      {
        "dl-ok": archive(5 * MB),
        "dl-gone": archive(4 * MB),
        "dl-removed": archive(3 * MB),
        "dl-resized": archive(2 * MB),
      },
    );
    fetchFiles.mockResolvedValue([onSite(1, 5 * MB), onSite(3, 3 * MB, 6), onSite(4, 9 * MB)]);

    const result = await deleteModArchives(api, GAME, installedArchives(api.getState(), GAME));

    expect(fetchFiles).toHaveBeenCalledTimes(1);
    expect(result.deleted.map(({ id }) => id)).toEqual(["dl-ok"]);
    expect(result.kept.map(({ archive: { id }, reason }) => [id, reason])).toEqual([
      ["dl-gone", "gone"],
      ["dl-removed", "gone"],
      ["dl-resized", "different"],
    ]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(state.persistent.mods.game["ok"]).toEqual(mod("ok", 1));
  });

  it("keeps everything when Nexus Mods can't be asked", async () => {
    const { api, emit, fetchFiles } = setup([mod("a", 1)], { "dl-a": archive(MB) });
    fetchFiles.mockRejectedValue(new Error("offline"));

    const result = await deleteModArchives(api, GAME, installedArchives(api.getState(), GAME));

    expect(result.kept[0].reason).toBe("unknown");
    expect(emit).not.toHaveBeenCalled();
  });

  it("never deletes one without a download link, even if asked to", async () => {
    const { api, emit, fetchFiles } = setup([mod("a", undefined)], { "dl-a": archive(MB) });

    await deleteModArchives(api, GAME, installedArchives(api.getState(), GAME));

    expect(fetchFiles).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("keeps an archive that came into use while Nexus Mods was asked", async () => {
    const { api, state, emit, fetchFiles } = setup([mod("a", 1)], { "dl-a": archive(MB) });
    fetchFiles.mockImplementation(async () => {
      state.session.base.activity = { "mods-installing": ["dl-a"] };
      return [onSite(1, MB)];
    });

    const result = await deleteModArchives(api, GAME, installedArchives(api.getState(), GAME));

    expect(result.kept[0].reason).toBe("busy");
    expect(emit).not.toHaveBeenCalled();
  });

  it("says so when an archive can't be deleted, and goes on with the rest", async () => {
    const { api, emit, fetchFiles } = setup([mod("a", 1), mod("b", 2)], {
      "dl-a": archive(2 * MB),
      "dl-b": archive(MB),
    });
    fetchFiles.mockResolvedValue([onSite(1, 2 * MB), onSite(2, MB)]);
    emit.mockImplementationOnce((_event, _id, cb) => cb(new Error("in use")));

    const result = await deleteModArchives(api, GAME, installedArchives(api.getState(), GAME));

    expect(result.kept.map(({ reason }) => reason)).toEqual(["failed"]);
    expect(result.deleted.map(({ id }) => id)).toEqual(["dl-b"]);
  });

  it("allows for the site rounding a file's size", async () => {
    const { api, fetchFiles } = setup([mod("a", 1)], { "dl-a": archive(1500) });
    fetchFiles.mockResolvedValue([onSite(1, 1024)]);

    const checked = await checkAvailable(api, installedArchives(api.getState(), GAME));

    expect(checked.get("dl-a")).toBe("available");
  });
});

describe("downloading an archive again", () => {
  const finished = archive(5, { modInfo: { nexus: { ids: { modId: 7, fileId: "1" } } } });
  const actions = () => JSON.stringify(mocks.dispatched.mock.calls);

  it("offers it only for an installed mod whose archive is gone", () => {
    const { api } = setup([mod("a", 1), mod("b", 2)], { "dl-b": archive(1) });
    const { mods } = api.getState().persistent;

    expect(missingArchive(api.getState(), GAME, mods.game.a)).toMatchObject({
      modId: 7,
      fileId: 1,
    });
    expect(missingArchive(api.getState(), GAME, mods.game.b)).toBeUndefined();
  });

  it("asks for the same file, without installing, and gives it to the mod", async () => {
    const { api, state } = setup([mod("a", 1)], {});
    mocks.download.mockImplementation(async () => {
      state.persistent.downloads.files.fresh = finished;
      return "fresh";
    });

    await downloadArchives(api, GAME, ["a"]);

    expect(mocks.download).toHaveBeenCalledWith(
      api,
      expect.objectContaining({ gameDomain: "somegame", modId: "7", fileId: "1" }),
    );
    expect(actions()).toContain('"archiveId":"fresh"');
  });

  it("doesn't start a second download of the same file", async () => {
    const { api } = setup([mod("a", 1)], {});
    let finish = (_id: string) => undefined as void;
    mocks.download.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));

    const first = downloadArchives(api, GAME, ["a"]);
    await downloadArchives(api, GAME, ["a"]);
    finish("x");
    await first;

    expect(mocks.download).toHaveBeenCalledTimes(1);
  });

  it("uses the archive if it's in the folder already, and says nothing of a cancel", async () => {
    const { api, mocked } = setup([mod("a", 1)], { found: finished });
    mocks.download.mockRejectedValueOnce(new AlreadyDownloaded("5.zip", "found"));
    await downloadArchives(api, GAME, ["a"]);
    expect(actions()).toContain('"archiveId":"found"');

    mocks.download.mockRejectedValueOnce(new UserCanceled());
    await downloadArchives(api, GAME, ["a"]);
    expect(mocked.showErrorNotification).not.toHaveBeenCalled();

    mocks.download.mockRejectedValueOnce(new Error("boom"));
    await downloadArchives(api, GAME, ["a"]);
    expect(mocked.showErrorNotification).toHaveBeenCalledTimes(1);
  });

  it("leaves a mod with another file, or with its archive, alone", () => {
    const { api } = setup([mod("a", 99), mod("b", 1)], { fresh: finished, "dl-b": archive(1) });

    linkArchive(api, "fresh");

    expect(mocks.dispatched).not.toHaveBeenCalled();
  });
});

describe("confirmWithoutArchive", () => {
  const t = ((key: string) => key) as never;

  it("asks nothing while every archive is there", async () => {
    const { api, mocked } = setup([mod("a", 1)], { "dl-a": archive(1) });

    expect(await confirmWithoutArchive(api, GAME, ["a"], t)).toBe(true);
    expect(mocked.showDialog).not.toHaveBeenCalled();
  });

  it("names the mods that can and can't be downloaded again, and goes ahead only on Uninstall", async () => {
    const { api, mocked } = setup([mod("linked", 1), mod("byhand", undefined)], {});
    mocked.showDialog.mockResolvedValueOnce({ action: "Cancel" });

    expect(await confirmWithoutArchive(api, GAME, ["linked", "byhand"], t)).toBe(false);
    expect(mocked.showDialog.mock.calls[0][2].message.split("\n")).toEqual([
      "modsTable::archives::uninstall::linked",
      expect.stringContaining("linked"),
      "",
      "modsTable::archives::uninstall::unlinked",
      expect.stringContaining("byhand"),
    ]);

    mocked.showDialog.mockResolvedValueOnce({ action: "Uninstall" });
    expect(await confirmWithoutArchive(api, GAME, ["linked"], t)).toBe(true);
  });
});
