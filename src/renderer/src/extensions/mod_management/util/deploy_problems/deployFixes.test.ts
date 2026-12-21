import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import { getBatchContext } from "@/util/BatchContext";

import { makeApiHarness, makeMod, makeProfile } from "../../../../test-utils/builders";
import { setModRequirementHidden } from "../../../health_check/actions/persistent";
import { setModsEnabled } from "../../../profile_management/actions/profiles";
import { ignoreRequirement, reinstall } from "./deployFixes";

vi.mock("../../../profile_management/actions/profiles", async (original) => ({
  ...(await original<object>()),
  setModsEnabled: vi.fn(() => Promise.resolve()),
}));

const gameId = VortexGameId("skyrimse");
const target = { profileId: "p", gameId };

const makeHarness = (archiveId?: string) =>
  makeApiHarness({
    profiles: { p: makeProfile({ id: "p", gameId }) },
    activeProfileId: "p",
    mods: {
      [gameId]: {
        a: makeMod({
          id: "a",
          archiveId,
          attributes: { installerChoices: { type: "fomod", options: [] } },
        }),
      },
    },
  });

describe("ignoreRequirement", () => {
  it("hides one from Nexus Mods as Health check does, and stores no rule", () => {
    const { api } = makeHarness();
    const dispatch = vi.spyOn(api.store, "dispatch");

    ignoreRequirement(api, target, {
      kind: "requirement",
      id: "r",
      modId: "a",
      rule: { type: "requires", reference: { versionMatch: "*" } },
      name: "Framework",
      nexus: { modId: 100, requirementId: "entry-1" },
    });

    expect(dispatch.mock.calls).toEqual([[setModRequirementHidden(100, "entry-1", true)]]);
  });
});

describe("reinstall", () => {
  it("replaces the mod with its earlier choices, without asking, and switches it on", async () => {
    const { api } = makeHarness("dl");
    const seen: unknown[] = [];
    api.events.on("start-install-download", (id, options, callback) => {
      seen.push(id, options, getBatchContext("install-mod", id)?.get("replace-or-variant"));
      callback?.(null, "a");
    });

    await reinstall(api, target, "a");

    expect(seen).toEqual([
      "dl",
      { choices: { type: "fomod", options: [] }, allowAutoEnable: false },
      "replace",
    ]);
    expect(setModsEnabled).toHaveBeenCalledWith(api, "p", ["a"], true, { allowAutoDeploy: false });
    // a later install of the same archive is asked about again
    expect(getBatchContext("install-mod", "dl")).toBeUndefined();
  });

  it("fails without an archive", async () => {
    await expect(reinstall(makeHarness().api, target, "a")).rejects.toThrow(/no archive/);
  });
});
