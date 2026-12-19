import * as path from "path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({
  existing: new Set<string>(),
  contents: [] as string[],
  writes: [] as string[],
}));

vi.mock("../../../util/fs", () => ({
  statAsync: (target: string) =>
    disk.existing.has(target)
      ? Promise.resolve({})
      : Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
  readdirAsync: () => Promise.resolve(disk.contents),
  writeFileAsync: (target: string) => {
    disk.writes.push(target);
    return Promise.resolve();
  },
  ensureDirWritableAsync: () => Promise.resolve(),
  removeAsync: () => Promise.resolve(),
}));
vi.mock("../../../util/application", () => ({ getApplication: () => ({ quit: vi.fn() }) }));
vi.mock("./getDownloadPath", () => ({ default: () => "C:\\AuraForge\\Profile\\Downloads" }));

import { DOWNLOADS_DIR_TAG, ensureDownloadsDirectory } from "./downloadDirectory";

const FOLDER = "C:\\AuraForge\\Profile\\Downloads";
const TAG = path.join(FOLDER, DOWNLOADS_DIR_TAG);

const makeApi = (files: Record<string, unknown> = {}) => {
  const state = {
    app: { instanceId: "instance" },
    settings: { downloads: { path: FOLDER } },
    persistent: { downloads: { files } },
  };
  const showDialog = vi.fn(() => Promise.resolve({ action: "Ignore", input: {} }));
  return {
    api: {
      getState: () => state,
      store: { getState: () => state, dispatch: vi.fn() },
      showDialog,
      sendNotification: vi.fn(),
    } as never,
    showDialog,
  };
};

describe("ensureDownloadsDirectory", () => {
  beforeEach(() => {
    disk.existing = new Set([FOLDER]);
    disk.contents = [];
    disk.writes = [];
  });

  it("marks a fresh install's empty, unmarked folder without asking", async () => {
    const { api, showDialog } = makeApi();

    await ensureDownloadsDirectory(api);

    expect(showDialog).not.toHaveBeenCalled();
    expect(disk.writes).toEqual([TAG]);
  });

  it("still warns about an unmarked folder that has files in it", async () => {
    disk.contents = ["something.zip"];
    const { api, showDialog } = makeApi();

    await ensureDownloadsDirectory(api);

    expect(showDialog).toHaveBeenCalledWith(
      "error",
      "Downloads Folder invalid",
      expect.anything(),
      expect.anything(),
    );
  });

  it("still warns about an empty unmarked folder when downloads are known", async () => {
    const { api, showDialog } = makeApi({ abc: {} });

    await ensureDownloadsDirectory(api);

    expect(showDialog).toHaveBeenCalledTimes(1);
  });

  it("leaves a marked folder alone", async () => {
    disk.existing.add(TAG);
    const { api, showDialog } = makeApi();

    await ensureDownloadsDirectory(api);

    expect(showDialog).not.toHaveBeenCalled();
  });
});
