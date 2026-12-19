import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({
  ensureDirAsync: vi.fn(() => Promise.resolve()),
  copyAsync: vi.fn(() => Promise.resolve()),
  removeAsync: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../../../util/fs", () => disk);
vi.mock("../../../../util/getVortexPath", () => ({
  default: () => "C:\\AuraForge\\AuraForgeData",
}));
vi.mock("../../../../util/log", () => ({ log: vi.fn() }));

import { chooseGameCover, coverPathFor, coverURL, resetGameCover } from "./gameCover";

const USER_DATA = "C:\\AuraForge\\AuraForgeData";
const cyberpunk = VortexGameId("cyberpunk2077");

const makeApi = (covers: Record<string, string> = {}, picked = "D:\\Pictures\\Cover.PNG") => {
  const dispatch = vi.fn();
  return {
    api: {
      selectFile: vi.fn(() => Promise.resolve(picked)),
      translate: (text: string) => text,
      getState: () => ({ settings: { gameMode: { covers } } }),
      store: { dispatch },
      showErrorNotification: vi.fn(),
    } as never,
    dispatch,
  };
};

describe("game covers", () => {
  beforeEach(() => {
    disk.ensureDirAsync.mockClear();
    disk.copyAsync.mockClear();
    disk.removeAsync.mockClear();
  });

  it("names a copy for the game and the time, inside the covers folder", () => {
    expect(coverPathFor("cyberpunk2077", "D:\\Pictures\\Cover.PNG", 5)).toBe(
      path.join("covers", "cyberpunk2077-5.png"),
    );
  });

  it("turns a relative cover into a file URL under the user data folder", () => {
    expect(coverURL(undefined)).toBeUndefined();
    expect(coverURL(path.join("covers", "a.png"), USER_DATA)).toMatch(
      /^file:\/\/.*covers\/a\.png$/,
    );
  });

  it("copies the picked image in, keeps the relative path, and removes the old copy", async () => {
    const { api, dispatch } = makeApi({ cyberpunk2077: "covers/cyberpunk2077-1.png" });

    await chooseGameCover(api, cyberpunk);

    const [[source, target]] = disk.copyAsync.mock.calls as unknown as [string, string][];
    expect(source).toBe("D:\\Pictures\\Cover.PNG");
    expect(target.startsWith(path.join(USER_DATA, "covers", "cyberpunk2077-"))).toBe(true);
    const cover = (dispatch.mock.calls[0][0] as { payload: { cover: string } }).payload.cover;
    expect(path.isAbsolute(cover)).toBe(false);
    expect(path.join(USER_DATA, cover)).toBe(target);
    expect(disk.removeAsync).toHaveBeenCalledWith(
      path.join(USER_DATA, "covers/cyberpunk2077-1.png"),
    );
  });

  it("changes nothing when no image is picked", async () => {
    const { api, dispatch } = makeApi({}, "");

    await chooseGameCover(api, cyberpunk);

    expect(disk.copyAsync).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("keeps the old cover when the copy fails", async () => {
    disk.copyAsync.mockImplementationOnce(() => Promise.reject(new Error("disk full")));
    const { api, dispatch } = makeApi({ cyberpunk2077: "covers/cyberpunk2077-1.png" });

    await chooseGameCover(api, cyberpunk);

    expect(dispatch).not.toHaveBeenCalled();
    expect(disk.removeAsync).not.toHaveBeenCalled();
  });

  it("goes back to the game's own art on reset, removing only the picked copy", async () => {
    const { api, dispatch } = makeApi({ cyberpunk2077: "covers/cyberpunk2077-1.png" });

    await resetGameCover(api, cyberpunk);

    expect((dispatch.mock.calls[0][0] as { payload: unknown }).payload).toEqual({
      gameId: "cyberpunk2077",
      cover: undefined,
    });
    expect(disk.removeAsync).toHaveBeenCalledTimes(1);
    expect(disk.removeAsync).toHaveBeenCalledWith(
      path.join(USER_DATA, "covers/cyberpunk2077-1.png"),
    );
  });
});
