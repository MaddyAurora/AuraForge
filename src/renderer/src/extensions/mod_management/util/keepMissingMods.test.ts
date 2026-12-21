import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import { makeApiHarness, makeProfile } from "../../../test-utils/builders";
import { keepMissingMods } from "./keepMissingMods";

const GAME = VortexGameId("skyrimse");

const run = (gameId: VortexGameId, modIds: string[]) => {
  const harness = makeApiHarness({
    profiles: {
      p: makeProfile({
        id: "p",
        gameId: GAME,
        modState: {
          on: { enabled: true, enabledTime: 0 },
          off: { enabled: false, enabledTime: 0 },
        },
      }),
    },
    activeProfileId: "p",
  });
  const deploy = vi.fn();
  harness.api.events.on("deploy-mods", deploy);
  keepMissingMods(harness.api, gameId, modIds);
  return deploy;
};

describe("keepMissingMods", () => {
  it("asks for a deploy when a missing mod is switched on", () => {
    expect(run(GAME, ["off", "on"])).toHaveBeenCalledWith(expect.any(Function), "p");
  });

  it("leaves switched-off mods, and other games, be", () => {
    expect(run(GAME, ["off"])).not.toHaveBeenCalled();
    expect(run(VortexGameId("fallout4"), ["on"])).not.toHaveBeenCalled();
  });
});
