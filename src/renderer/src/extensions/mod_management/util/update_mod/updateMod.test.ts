import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { choose, confirm, restoreReplaced, setModsEnabled } = vi.hoisted(() => ({
  restoreReplaced: vi.fn(() => Promise.resolve(true)),
  confirm: vi.fn(() => Promise.resolve(true)),
  choose: vi.fn((_api: unknown, _gameId: string, modIds: string[]) => Promise.resolve(modIds)),
  setModsEnabled: vi.fn(),
}));

vi.mock("../collection_update_warning/collectionUpdateWarning", () => ({
  confirmCollectionModUpdate: confirm,
  selectModsToUpdate: choose,
}));
vi.mock("@/extensions/profile_management/actions/profiles", () => ({ setModsEnabled }));
vi.mock("../../../history_management/restoreReplaced", () => ({ restoreReplaced }));
vi.mock("@/util/selectors", () => {
  const profile = (state: { profile: object }) => state.profile;
  return {
    activeGameId: () => "game",
    activeProfile: profile,
    profileById: (state: { profile: object }) => profile(state),
  };
});

import type { IExtensionApi } from "@/types/IExtensionContext";
import type { INotification } from "@/types/INotification";
import { ProcessCanceled, UserCanceled } from "@/util/CustomErrors";

import type { IMod } from "../../types/IMod";
import { updateAllMods, updateMod } from "./updateMod";

type Callback = (err: Error | null, id?: string) => void;

const GAME = VortexGameId("game");

/** A mod whose version 1 is installed, with version 2 out; its id numbers its page and files. */
const oldMod = (n: number, extra: object = {}) => ({
  id: `mod${n}`,
  type: "",
  state: "installed",
  attributes: {
    name: `Mod ${n}`,
    source: "nexus",
    modId: n,
    fileId: n * 10,
    newestFileId: n * 10 + 1,
    version: "1",
    newestVersion: "2",
    ...extra,
  },
});

/**
 * An app with the given mods, all enabled. Downloads and installs wait until they're answered, so a
 * test decides their order; `log` has the order installs and deploys were asked for.
 */
const makeApp = (mods: Array<ReturnType<typeof oldMod>>) => {
  const state = {
    profile: {
      id: "profile",
      modState: Object.fromEntries(mods.map(({ id }) => [id, { enabled: true }])),
    },
    persistent: {
      mods: { game: Object.fromEntries(mods.map((mod) => [mod.id, mod])) },
      deployment: { needToDeploy: { game: false } as Record<string, boolean> },
    },
    session: { base: { activity: {} as Record<string, string[]> } },
  };
  const downloads = new Map<number, Callback>();
  const installs = new Map<string, Callback>();
  const log: string[] = [];
  let deployed: Callback = () => undefined;

  const emit = vi.fn((event: string, ...args: unknown[]) => {
    if (event === "mod-update") {
      downloads.set(args[1] as number, args[4] as Callback);
    } else if (event === "start-install-download") {
      expect(args[1]).toEqual({ allowAutoEnable: false });
      log.push(`install ${args[0] as string}`);
      installs.set(args[0] as string, args[2] as Callback);
    } else if (event === "deploy-mods") {
      log.push("deploy");
      deployed = args[0] as Callback;
    }
    return true;
  });
  const notifications: INotification[] = [];
  const api = {
    // a new object each time, as the selectors remember what they made of the last one
    getState: () => ({ ...state }),
    events: { emit },
    store: {
      dispatch: ({ type, payload }: { type: string; payload: Record<string, string> }) => {
        const { activity } = state.session.base;
        const others = (activity[payload.group] ?? []).filter((id) => id !== payload.activityId);
        activity[payload.group] =
          type === "START_ACTIVITY" ? [...others, payload.activityId] : others;
      },
    },
    sendNotification: (notification: INotification) => notifications.push(notification),
    dismissNotification: vi.fn(),
    showErrorNotification: vi.fn(),
  };

  return {
    api: api as unknown as IExtensionApi,
    emit,
    log,
    state,
    showError: api.showErrorNotification,
    mod: (n: number) => state.persistent.mods.game[`mod${n}`] as unknown as IMod,
    last: () => notifications.at(-1),
    download: async (n: number, err: Error | null = null) => {
      await vi.waitFor(() => expect(downloads.has(n)).toBe(true));
      downloads.get(n)?.(err, err === null ? `dl${n}` : undefined);
    },
    /** Finishes installing a mod's update, in its place unless it gets an id of its own. */
    install: async (n: number, err: Error | null = null, newId = `mod${n}`) => {
      await vi.waitFor(() => expect(installs.has(`dl${n}`)).toBe(true));
      if (err === null) {
        const updated = { ...oldMod(n, { fileId: n * 10 + 1, version: "2" }), id: newId };
        state.persistent.mods = { game: { ...state.persistent.mods.game, [newId]: updated } };
        state.persistent.deployment.needToDeploy.game = true;
      }
      installs.get(`dl${n}`)?.(err, newId);
    },
    deploy: async (err: Error | null = null) => {
      await vi.waitFor(() => expect(log).toContain("deploy"));
      deployed(err);
    },
  };
};

beforeEach(() => vi.clearAllMocks());

describe("updateMod", () => {
  it("deploys after the only update", async () => {
    const app = makeApp([oldMod(1)]);
    const done = updateMod(app.api, app.mod(1), GAME);
    await app.download(1);
    await app.install(1);
    await done;

    expect(app.log).toEqual(["install dl1", "deploy"]);
    await app.deploy();
    expect(app.last()?.message).toBe("Mod 1 updated and deployed");
  });

  it("leaves the deploy to the last update found, and offers it before", async () => {
    const app = makeApp([oldMod(1), oldMod(2)]);
    const first = updateMod(app.api, app.mod(1), GAME);
    await app.download(1);
    await app.install(1);
    await first;

    expect(app.log).toEqual(["install dl1"]);
    expect(app.last()?.message).toContain("1 more update is waiting");
    expect(app.last()?.actions?.map(({ title }) => title)).toEqual(["Deploy now"]);

    const second = updateMod(app.api, app.mod(2), GAME);
    await app.download(2);
    await app.install(2);
    await second;
    expect(app.log).toEqual(["install dl1", "install dl2", "deploy"]);
  });

  it("deploys once for updates started while others run", async () => {
    const app = makeApp([oldMod(1), oldMod(2)]);
    const both = [updateMod(app.api, app.mod(1), GAME), updateMod(app.api, app.mod(2), GAME)];
    await app.download(2);
    await app.download(1);
    await app.install(2);
    await app.install(1);
    await Promise.all(both);

    expect(app.log).toEqual(["install dl2", "install dl1", "deploy"]);
  });

  it("doesn't start a second update of a mod that's being updated", async () => {
    const app = makeApp([oldMod(1)]);
    const first = updateMod(app.api, app.mod(1), GAME);
    await vi.waitFor(() => expect(app.emit).toHaveBeenCalled());
    await updateMod(app.api, app.mod(1), GAME);
    expect(app.emit).toHaveBeenCalledTimes(1);

    await app.download(1);
    await app.install(1);
    await first;
  });

  it("says nothing when the file's page was opened instead", async () => {
    const app = makeApp([oldMod(1)]);
    const done = updateMod(app.api, app.mod(1), GAME);
    await app.download(1, new ProcessCanceled("Only available to premium users"));
    await done;

    expect(app.log).toEqual([]);
    expect(app.last()?.id).toBe("mods-updating");
    expect(app.api.dismissNotification).toHaveBeenLastCalledWith("mods-updating");
  });

  it("switches to a new version that was installed beside the old one", async () => {
    const app = makeApp([oldMod(1)]);
    const done = updateMod(app.api, app.mod(1), GAME);
    await app.download(1);
    await app.install(1, null, "mod1-v2");
    await done;

    const calls = setModsEnabled.mock.calls.map(([, , ids, enable]) => [ids, enable]);
    expect(calls).toEqual([
      [["mod1"], false],
      [["mod1-v2"], true],
    ]);
  });

  it("does nothing unless a collection's mod is confirmed", async () => {
    confirm.mockResolvedValueOnce(false);
    const app = makeApp([oldMod(1)]);
    await updateMod(app.api, app.mod(1), GAME);

    expect(app.emit).not.toHaveBeenCalled();
  });
});

describe("updateAllMods", () => {
  it("installs one at a time and deploys once, after the last", async () => {
    const app = makeApp([oldMod(1), oldMod(2), oldMod(3)]);
    const done = updateAllMods(app.api);
    await app.download(1);
    await app.download(2);
    await app.download(3);
    await app.install(1);
    expect(app.log).not.toContain("install dl3");
    await app.install(2);
    await app.install(3);
    await done;

    expect(app.log).toEqual(["install dl1", "install dl2", "install dl3", "deploy"]);
    await app.deploy();
    expect(app.last()?.message).toBe("3 mods updated and deployed");
  });

  it("leaves out disabled mods, collections and files that can't be told", async () => {
    const app = makeApp([
      oldMod(1),
      oldMod(2),
      oldMod(3, { newestFileId: "unknown" }),
      oldMod(4, { source: "website" }),
      { ...oldMod(5), type: "collection" },
    ]);
    app.state.profile.modState.mod2.enabled = false;
    const done = updateAllMods(app.api);
    await app.download(1);
    await app.install(1);
    await done;

    expect(choose).toHaveBeenCalledWith(app.api, "game", ["mod1"]);
    expect(app.log).toEqual(["install dl1", "deploy"]);
  });

  it("doesn't deploy when an update failed, names it and offers to deploy", async () => {
    const app = makeApp([oldMod(1), oldMod(2)]);
    const done = updateAllMods(app.api);
    await app.download(1, new Error("offline"));
    await app.download(2);
    await app.install(2);
    await done;

    expect(app.log).toEqual(["install dl2"]);
    expect(app.last()).toMatchObject({
      type: "warning",
      message:
        "Mod 2 updated. Not updated, so still on the old version: Mod 1. Nothing is deployed yet.",
    });
    app.last()?.actions?.[0].action(() => undefined);
    expect(app.log.at(-1)).toBe("deploy");
  });

  it("puts the old version back when its update can't be installed", async () => {
    const app = makeApp([oldMod(1)]);
    const done = updateAllMods(app.api);
    await app.download(1);
    await app.install(1, new Error("damaged"));
    await done;

    expect(restoreReplaced).toHaveBeenCalledWith(app.api, "game", "mod1", expect.any(Number));
    expect(app.log).toEqual(["install dl1"]);
    expect(app.last()?.message).toBe("Not updated, so still on the old version: Mod 1.");
  });

  it("says when the old version couldn't be put back", async () => {
    restoreReplaced.mockRejectedValueOnce(new Error("no backup"));
    const app = makeApp([oldMod(1)]);
    const done = updateAllMods(app.api);
    await app.download(1);
    await app.install(1, new Error("damaged"));
    await done;

    expect(app.last()?.message).toContain("no longer installed: Mod 1. Restore it from History.");
  });

  it("says so when the deploy was stopped", async () => {
    const app = makeApp([oldMod(1)]);
    const done = updateAllMods(app.api);
    await app.download(1);
    await app.install(1);
    await done;
    await app.deploy(new UserCanceled());

    expect(app.last()?.message).toContain("not deployed yet");
    expect(app.showError).not.toHaveBeenCalled();
  });

  it("doesn't deploy another profile's updates", async () => {
    const app = makeApp([oldMod(1)]);
    const done = updateAllMods(app.api);
    await app.download(1);
    app.state.profile = { ...app.state.profile, id: "other" };
    await app.install(1);
    await done;

    expect(app.log).toEqual(["install dl1"]);
    expect(app.last()?.message).toContain("Nothing is deployed yet");
  });
});
