import { beforeEach, describe, expect, it, vi } from "vitest";

import { startActivity } from "@/actions";
import { sessionReducer } from "@/reducers/session";
import { UserCanceled } from "@/util/CustomErrors";

import { makeApiHarness, makeProfile } from "../../../../test-utils/builders";
import type { IApiHarness } from "../../../../test-utils/harnessTypes";
import { deploymentReducer } from "../../reducers/deployment";
import type { FileAction } from "../../types/IFileEntry";
import type { IOutsideChange } from "../outsideChanges";
import {
  blockedDeploy,
  cancelBlockedDeploy,
  chooseOutside,
  passDeployGate,
  recheckBlockedDeploy,
  releaseBlockedDeploy,
} from "./deployGate";
import type { IDeployProblem } from "./deployProblems";

const mocks = vi.hoisted(() => ({
  problems: [] as unknown[],
  session: undefined as unknown,
}));

vi.mock("./deployProblems", async (original) => ({
  ...(await original<object>()),
  findDeployProblems: vi.fn(() => Promise.resolve(mocks.problems)),
}));
vi.mock("@/util/collectionInstallSessionSelectors", async (original) => ({
  ...(await original<object>()),
  getCollectionActiveSession: () => mocks.session,
}));

const staged = (id: string): IDeployProblem => ({ kind: "staged", id: `staged:${id}`, modId: id });
const running: IDeployProblem = { kind: "running", id: "running", detail: "game.exe" };
const incompatible = {
  kind: "incompatible",
  id: "incompatible:a|b",
  modIds: ["a", "b"],
} as IDeployProblem;

let harness: IApiHarness;
// what's accepted and refused is kept per profile, so each test has one of its own
let profileId: string;
let count = 0;

const shown = () => vi.waitFor(() => expect(blockedDeploy()).toBeDefined());
const pending = (value: boolean) =>
  harness.setState((draft) => {
    draft.persistent.deployment = {
      ...draft.persistent.deployment,
      needToDeploy: { skyrimse: value },
    };
  });

beforeEach(() => {
  profileId = `profile-${++count}`;
  harness = makeApiHarness(
    { profiles: { [profileId]: makeProfile({ id: profileId, gameId: "skyrimse" }) } },
    [
      { path: ["session", "base"], reducer: sessionReducer },
      { path: ["persistent", "deployment"], reducer: deploymentReducer },
    ],
  );
  pending(true);
  mocks.problems = [];
  mocks.session = undefined;
});

describe("passDeployGate", () => {
  it("lets a deploy through when nothing is wrong, without asking", async () => {
    await expect(passDeployGate(harness.api, profileId)).resolves.toEqual([]);
    expect(blockedDeploy()).toBeUndefined();
  });

  it("holds a deploy with problems until it's called off, which cancels it", async () => {
    mocks.problems = [staged("a")];
    const gate = passDeployGate(harness.api, profileId);
    await shown();
    expect(blockedDeploy()?.problems).toEqual([staged("a")]);

    cancelBlockedDeploy();

    await expect(gate).rejects.toBeInstanceOf(UserCanceled);
    expect(blockedDeploy()).toBeUndefined();
  });

  it("isn't deploying while it waits, so mods can be fixed", async () => {
    harness.api.store.dispatch(startActivity("mods", "deployment_pending"));
    mocks.problems = [staged("a")];
    const gate = passDeployGate(harness.api, profileId);
    expect(harness.getState().session.base.activity.mods).toContain("deployment");
    await shown();

    expect(harness.getState().session.base.activity.mods).toEqual([]);

    cancelBlockedDeploy();
    await expect(gate).rejects.toBeInstanceOf(UserCanceled);
  });

  it("deploys once a fix has solved everything", async () => {
    mocks.problems = [staged("a")];
    const gate = passDeployGate(harness.api, profileId);
    await shown();

    mocks.problems = [];
    await recheckBlockedDeploy(harness.api, "Switched off a");
    expect(blockedDeploy()).toMatchObject({ problems: [], tried: ["Switched off a"] });

    await releaseBlockedDeploy(harness.api);
    await expect(gate).resolves.toEqual([]);
  });

  it("deploys with the problems listed when accepted, but not with a new one", async () => {
    mocks.problems = [staged("a")];
    const gate = passDeployGate(harness.api, profileId);
    await shown();

    mocks.problems = [staged("a"), staged("b")];
    await releaseBlockedDeploy(harness.api);
    expect(blockedDeploy()).toMatchObject({ grew: true, problems: [staged("a"), staged("b")] });

    await releaseBlockedDeploy(harness.api);
    await expect(gate).resolves.toEqual([staged("a"), staged("b")]);
  });

  it("never deploys with a problem the engine can't work around", async () => {
    mocks.problems = [incompatible];
    const gate = passDeployGate(harness.api, profileId);
    await shown();

    await releaseBlockedDeploy(harness.api);
    expect(blockedDeploy()).toBeDefined();

    cancelBlockedDeploy();
    await expect(gate).rejects.toBeInstanceOf(UserCanceled);
  });

  it("asks again for the next change, but not for a deploy that changes nothing", async () => {
    mocks.problems = [staged("a")];
    const first = passDeployGate(harness.api, profileId);
    await shown();
    await releaseBlockedDeploy(harness.api);
    await first;

    pending(false);
    await expect(passDeployGate(harness.api, profileId)).resolves.toEqual([staged("a")]);

    pending(true);
    const second = passDeployGate(harness.api, profileId);
    await shown();
    cancelBlockedDeploy();
    await expect(second).rejects.toBeInstanceOf(UserCanceled);
  });

  it("doesn't bring back problems turned down for an automatic deploy, only new ones", async () => {
    const automatic = () => passDeployGate(harness.api, profileId, { automatic: true });
    const needToDeploy = () => harness.getState().persistent.deployment.needToDeploy.skyrimse;
    pending(false);
    mocks.problems = [staged("a")];
    const first = automatic();
    await shown();
    cancelBlockedDeploy();
    await expect(first).rejects.toBeInstanceOf(UserCanceled);
    expect(needToDeploy()).toBe(true);

    pending(false);
    await expect(automatic()).rejects.toBeInstanceOf(UserCanceled);
    expect(blockedDeploy()).toBeUndefined();
    expect(needToDeploy()).toBe(true);

    mocks.problems = [staged("a"), staged("b")];
    const third = automatic();
    await shown();
    cancelBlockedDeploy();
    await expect(third).rejects.toBeInstanceOf(UserCanceled);
  });

  it("skips a blocked deploy nobody needs an answer for", async () => {
    mocks.problems = [staged("a")];
    await expect(
      passDeployGate(harness.api, profileId, { skipIfBlocked: true }),
    ).rejects.toBeInstanceOf(UserCanceled);
    expect(blockedDeploy()).toBeUndefined();
  });

  it("leaves a running game to the engine's notice unless Deploy was pressed", async () => {
    mocks.problems = [running];
    await expect(passDeployGate(harness.api, profileId)).resolves.toEqual([]);

    const gate = passDeployGate(harness.api, profileId, { manual: true });
    await shown();
    cancelBlockedDeploy();
    await expect(gate).rejects.toBeInstanceOf(UserCanceled);
  });

  it("lets the stages of a collection through and checks the deploy that ends it", async () => {
    mocks.session = {};
    mocks.problems = [staged("a")];
    await expect(passDeployGate(harness.api, profileId)).resolves.toEqual([]);

    const last = passDeployGate(harness.api, profileId, { isCollectionPostprocessCall: true });
    await shown();
    cancelBlockedDeploy();
    await expect(last).rejects.toBeInstanceOf(UserCanceled);
  });

  it("never stands in the way of getting out of a bad state", async () => {
    mocks.problems = [staged("a")];
    await expect(
      passDeployGate(harness.api, profileId, { manual: true, skipProblemCheck: true }),
    ).resolves.toEqual([]);
  });
});

describe("a review", () => {
  const review = { manual: true, review: true };

  it("waits for a yes with nothing wrong", async () => {
    const gate = passDeployGate(harness.api, profileId, review);
    expect(blockedDeploy()).toMatchObject({ review: true, checking: true, problems: [] });
    await vi.waitFor(() => expect(blockedDeploy()?.checking).toBe(false));

    await releaseBlockedDeploy(harness.api);

    await expect(gate).resolves.toEqual([]);
  });

  it("goes ahead after the check when Deploy was pressed before it was done", async () => {
    let complete: () => void = () => undefined;
    const ready = () => new Promise<void>((resolve) => (complete = resolve));
    const gate = passDeployGate(harness.api, profileId, review, undefined, { ready });
    await releaseBlockedDeploy(harness.api);
    expect(blockedDeploy()).toMatchObject({ wanted: true, checking: true });

    complete();

    await expect(gate).resolves.toEqual([]);
  });

  it("stays, with the problems, when that check finds some", async () => {
    mocks.problems = [staged("a")];
    const gate = passDeployGate(harness.api, profileId, review);
    await releaseBlockedDeploy(harness.api);
    await vi.waitFor(() => expect(blockedDeploy()?.checking).toBe(false));
    expect(blockedDeploy()).toMatchObject({ grew: true, wanted: false, problems: [staged("a")] });

    await releaseBlockedDeploy(harness.api);

    await expect(gate).resolves.toEqual([staged("a")]);
  });

  it("closed, doesn't keep a later automatic deploy from asking", async () => {
    mocks.problems = [staged("a")];
    const gate = passDeployGate(harness.api, profileId, review);
    await vi.waitFor(() => expect(blockedDeploy()?.checking).toBe(false));
    cancelBlockedDeploy();
    await expect(gate).rejects.toBeInstanceOf(UserCanceled);

    const automatic = passDeployGate(harness.api, profileId, { automatic: true });
    await shown();
    cancelBlockedDeploy();
    await expect(automatic).rejects.toBeInstanceOf(UserCanceled);
  });

  describe("with files changed outside the app", () => {
    const change = (destModified: number, action: FileAction = "import"): IOutsideChange => ({
      path: "a.txt",
      mod: "a",
      entry: {
        filePath: "a.txt",
        source: "a",
        type: "refchange",
        action,
        modTypeId: "",
        sourceModified: new Date(0),
        destModified: new Date(destModified),
      },
    });

    it("never decides for changes that weren't shown when Deploy was pressed", async () => {
      const onDecided = vi.fn();
      let found: (changes: IOutsideChange[]) => void = () => undefined;
      const gate = passDeployGate(harness.api, profileId, review, undefined, {
        findOutside: () => new Promise((resolve) => (found = resolve)),
        onDecided,
      });
      await releaseBlockedDeploy(harness.api);
      found([change(1)]);

      await gate;

      expect(onDecided).toHaveBeenCalledWith([]);
    });

    it("keeps a choice over a new check, unless the file changed again", async () => {
      let time = 1;
      const gate = passDeployGate(harness.api, profileId, review, undefined, {
        findOutside: () => Promise.resolve([change(time)]),
      });
      await vi.waitFor(() => expect(blockedDeploy()?.outside).toHaveLength(1));
      chooseOutside(() => "drop");

      await recheckBlockedDeploy(harness.api);
      expect(blockedDeploy()?.outside?.[0].entry.action).toBe("drop");

      time = 2;
      await recheckBlockedDeploy(harness.api);
      expect(blockedDeploy()?.outside?.[0].entry.action).toBe("import");

      cancelBlockedDeploy();
      await expect(gate).rejects.toBeInstanceOf(UserCanceled);
    });

    it("says why they couldn't be looked for, and still deploys", async () => {
      const gate = passDeployGate(harness.api, profileId, review, undefined, {
        findOutside: () => Promise.reject(new Error("locked")),
      });
      await vi.waitFor(() => expect(blockedDeploy()?.outsideError).toBe("locked"));
      await vi.waitFor(() => expect(blockedDeploy()?.checking).toBe(false));

      await releaseBlockedDeploy(harness.api);

      await expect(gate).resolves.toEqual([]);
    });
  });
});
