import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";
import { ProcessCanceled } from "@/util/CustomErrors";

import { onModUpdate } from "./eventHandlers";

// Importing eventHandlers reaches util/api, which builds Steam's singleton at module scope.
vi.mock("@/util/Steam", () => ({ default: {} }));
vi.mock("./membership", () => ({
  ensureFreshMembership: vi.fn(() => Promise.resolve()),
  refreshMembership: vi.fn(),
}));
vi.mock("@/util/fs", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  statAsync: vi.fn(async () => {
    const { default: Bluebird } = await import("bluebird");
    return Bluebird.resolve({});
  }),
}));

const GAME = VortexGameId("somegame");

/** An app that has file 21 of mod 2 among its finished downloads. */
const makeApp = (isPremium: boolean) => {
  const state = {
    settings: { downloads: { path: "C:/downloads" }, profiles: {} },
    session: { gameMode: { known: [{ id: GAME, name: "Some Game" }] } },
    persistent: {
      nexus: { userInfo: { isPremium } },
      downloads: {
        files: {
          dl: {
            state: "finished",
            game: [GAME],
            localPath: "update.zip",
            modInfo: { nexus: { ids: { modId: 2, fileId: 21 } } },
          },
        },
      },
    },
  };
  const emit = vi.fn();
  const api = {
    getState: () => state,
    store: { getState: () => state, dispatch: vi.fn() },
    events: { emit },
    showErrorNotification: vi.fn(),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what the handler uses
  return { api: api as unknown as IExtensionApi, emit };
};

const openUrl = vi.fn();
vi.stubGlobal("api", { ...window.api, shell: { openUrl } });

describe("onModUpdate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("installs the update itself when nobody asks for the download", async () => {
    const { api, emit } = makeApp(true);
    onModUpdate(api, {} as never)(GAME, 2, 21, "nexus");

    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith("start-install-download", "dl"));
  });

  it("hands over the download to who asked for it, without installing it", async () => {
    const { api, emit } = makeApp(true);
    const onDownloaded = vi.fn();
    onModUpdate(api, {} as never)(GAME, 2, 21, "nexus", onDownloaded);

    await vi.waitFor(() => expect(onDownloaded).toHaveBeenCalledWith(null, "dl"));
    expect(emit).not.toHaveBeenCalled();
  });

  it("opens the file's page without Premium, and says so", async () => {
    const { api } = makeApp(false);
    const onDownloaded = vi.fn();
    onModUpdate(api, {} as never)(GAME, 2, 21, "nexus", onDownloaded);

    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
    expect(onDownloaded).toHaveBeenCalledTimes(1);
    expect(onDownloaded.mock.calls[0][0]).toBeInstanceOf(ProcessCanceled);
  });
});
