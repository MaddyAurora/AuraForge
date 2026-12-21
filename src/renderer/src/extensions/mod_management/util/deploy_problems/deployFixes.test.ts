import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import { getBatchContext } from "@/util/BatchContext";

import { makeApiHarness, makeMod, makeProfile } from "../../../../test-utils/builders";
import { setModsEnabled } from "../../../profile_management/actions/profiles";
import { reinstall } from "./deployFixes";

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
