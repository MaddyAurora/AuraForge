import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../util/getVortexPath", () => ({ default: vi.fn(() => "/tmp") }));

import { makeApiHarness, makeDeployedFile, makeMod, makeProfile } from "../../test-utils/builders";
import type { IApiHarness } from "../../test-utils/harnessTypes";
import { setDeploymentNecessary, setDeploymentPurged } from "../mod_management/actions/deployment";
import { deploymentReducer } from "../mod_management/reducers/deployment";
import ModHistory from "../mod_management/util/ModHistory";
import { setModEnabled } from "../profile_management/actions/profiles";
import { profilesReducer } from "../profile_management/reducers/profiles";
import { eligible, recordDeployment, restoreDeployment } from "./deploymentActions";
import { checkpoint } from "./deploymentCheckpoint";
import { persistentReducer } from "./reducers";

const GAME = "skyrimse";
const PROFILE = "profile-1";

let harness: IApiHarness;
// the file mapping the next simulated deployment produces; unset derives it from the enabled mods
let wrongMapping: boolean;

const profile = () => harness.getState().persistent.profiles[PROFILE];
const enabled = () =>
  Object.keys(profile().modState)
    .filter((id) => profile().modState[id].enabled)
    .sort();
const events = () => harness.getState().persistent.history.historyStacks.mods;
const latest = () => events()[events().length - 1];
const enable = (id: string, value = true) =>
  harness.api.store.dispatch(setModEnabled(PROFILE, id, value));

/** Stands in for the deployment service, which records a checkpoint when it succeeds. */
function deploy(purged = false) {
  const files = wrongMapping ? ["unexpected"] : enabled();
  harness.api.store.dispatch(setDeploymentPurged(GAME, purged));
  harness.api.store.dispatch(setDeploymentNecessary(GAME, false));
  recordDeployment(
    harness.api,
    GAME,
    checkpoint(
      profile(),
      harness.getState().persistent.mods[GAME],
      purged ? {} : { "": files.map((id) => makeDeployedFile({ relPath: id, source: id })) },
      purged,
    ),
  );
}

beforeEach(() => {
  wrongMapping = false;
  harness = makeApiHarness(
    {
      activeProfileId: PROFILE,
      profiles: { [PROFILE]: makeProfile({ id: PROFILE, gameId: GAME }) },
      mods: {
        [GAME]: {
          A: makeMod({ id: "A", installationPath: "A", attributes: { version: "1" } }),
          B: makeMod({ id: "B", installationPath: "B", attributes: { version: "1" } }),
        },
      },
    },
    [
      { path: ["persistent", "deployment"], reducer: deploymentReducer },
      { path: ["persistent", "profiles"], reducer: profilesReducer },
      { path: ["persistent", "history"], reducer: persistentReducer },
    ],
  );
  harness.setState((draft) => {
    draft.session.base = { activity: {}, toolsRunning: {} } as typeof draft.session.base;
  });
  harness.api.events.on("deploy-mods", (done: (err: Error | null) => void) => {
    deploy();
    done(null);
  });
  harness.api.events.on("purge-mods", (_: boolean, done: (err: Error | null) => void) => {
    deploy(true);
    done(null);
  });
});

describe("restoreDeployment", () => {
  beforeEach(() => {
    enable("A");
    deploy();
    enable("B");
    deploy();
  });

  it("goes back to the previous selection", async () => {
    await restoreDeployment(harness.api, latest());

    expect(enabled()).toEqual(["A"]);
    expect(harness.getState().persistent.deployment.needToDeploy[GAME]).toBe(false);
  });

  it("still works on state reloaded after a restart", () => {
    harness.setState((draft) => {
      draft.persistent = JSON.parse(JSON.stringify(draft.persistent)) as typeof draft.persistent;
    });
    expect(eligible(harness.getState(), latest())).toBe(true);
  });

  it("moves between purged and deployed", async () => {
    deploy(true);
    await restoreDeployment(harness.api, latest());
    expect(harness.getState().persistent.deployment.purged?.[GAME]).toBe(false);
    await restoreDeployment(harness.api, latest());
    expect(harness.getState().persistent.deployment.purged?.[GAME]).toBe(true);
  });

  it("is refused for an older checkpoint, a changed mod, pending changes or another profile", () => {
    expect(eligible(harness.getState(), events()[0])).toBe(false);
    const changed = (mutate: Parameters<IApiHarness["setState"]>[0]) => {
      const before = harness.getState();
      harness.setState(mutate);
      const result = eligible(harness.getState(), latest());
      harness.setState((draft) => {
        Object.assign(draft, structuredClone(before));
      });
      return result;
    };
    expect(
      changed((draft) => {
        draft.persistent.mods[GAME].A.attributes.version = "2";
      }),
    ).toBe(false);
    expect(
      changed((draft) => {
        draft.persistent.deployment.needToDeploy[GAME] = true;
      }),
    ).toBe(false);
    expect(
      changed((draft) => {
        draft.settings.profiles.activeProfileId = "other";
      }),
    ).toBe(false);
    expect(eligible(harness.getState(), latest())).toBe(true);
  });

  it("leaves the deployment pending when the files don't match the saved mapping", async () => {
    wrongMapping = true;

    await expect(restoreDeployment(harness.api, latest())).rejects.toThrow(/did not match/);
    expect(harness.getState().persistent.deployment.needToDeploy[GAME]).toBe(true);
  });

  it("leaves the deployment pending when the deployment fails", async () => {
    harness.api.events.removeAllListeners("deploy-mods");
    harness.api.events.on("deploy-mods", (done: (err: Error) => void) =>
      done(new Error("locked file")),
    );

    await expect(restoreDeployment(harness.api, latest())).rejects.toThrow("locked file");
    expect(harness.getState().persistent.deployment.needToDeploy[GAME]).toBe(true);
  });
});

describe("undoing a group of toggles", () => {
  const COUNT = 250;
  const changes = Array.from({ length: COUNT }, (_, index) => ({
    id: `mod-${index}`,
    name: `mod-${index}`,
    enabled: true,
    version: "1",
    installTime: undefined,
  }));
  const group = {
    type: "mods-toggled",
    gameId: GAME,
    data: { profileId: PROFILE, profileName: "Profile", changes },
  };
  let history: ModHistory;

  beforeEach(() => {
    harness.setState((draft) => {
      for (const { id } of changes) {
        draft.persistent.mods[GAME][id] = makeMod({
          id,
          installationPath: id,
          attributes: { version: "1" },
        });
        draft.persistent.profiles[PROFILE].modState[id] = { enabled: true, enabledTime: 0 };
      }
    });
    history = new ModHistory(harness.api);
  });

  it("disables them all, asks for a deployment and can't be repeated", async () => {
    await history.revert(group);

    expect(enabled()).toEqual([]);
    expect(harness.getState().persistent.deployment.needToDeploy[GAME]).toBe(true);
    await expect(history.revert(group)).rejects.toThrow(/no longer matches/);
  });

  it("changes nothing when one mod was updated since", async () => {
    harness.setState((draft) => {
      draft.persistent.mods[GAME]["mod-105"].attributes.version = "2";
    });

    await expect(history.revert(group)).rejects.toThrow(/no longer matches/);
    expect(enabled()).toHaveLength(COUNT);
  });
});
