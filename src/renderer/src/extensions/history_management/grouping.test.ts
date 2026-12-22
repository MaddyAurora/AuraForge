import { VortexGameId } from "@vortex/shared";
import { expect, it } from "vitest";

import { makeApiHarness, makeMod, makeProfile } from "../../test-utils/builders";
import { removeMod } from "../mod_management/actions/mods";
import ModHistory from "../mod_management/util/ModHistory";
import { profilesReducer } from "../profile_management/reducers/profiles";
import { linkOperation, unlinkOperation } from "./recoveryStore";
import { groupTimeline } from "./timeline";

const GAME = VortexGameId("skyrimse");

// Removing a selection links its mods to the removal's backup while it runs, as onRemoveMods does.
it("records each mod of one removal under that removal's backup", () => {
  const harness = makeApiHarness(
    {
      activeProfileId: "profile-1",
      profiles: { "profile-1": makeProfile({ id: "profile-1", gameId: GAME }) },
      mods: {
        [GAME]: {
          First: makeMod({ id: "First", installationPath: "First" }),
          Second: makeMod({ id: "Second", installationPath: "Second" }),
          Kept: makeMod({ id: "Kept", installationPath: "Kept" }),
        },
      },
    },
    [{ path: ["persistent", "profiles"], reducer: profilesReducer }],
  );
  new ModHistory(harness.api).init();

  linkOperation(GAME, ["First", "Second"], "backup-1");
  harness.api.store.dispatch(removeMod(GAME, "First"));
  harness.api.store.dispatch(removeMod(GAME, "Second"));
  unlinkOperation("backup-1");
  harness.api.store.dispatch(removeMod(GAME, "Kept"));

  const removals = harness.historyEntries
    .map(({ entry }) => entry)
    .filter((entry) => entry.type === "mod-uninstalled");
  expect(removals.map((entry) => [entry.data.id, entry.data.recoveryId])).toEqual([
    ["First", "backup-1"],
    ["Second", "backup-1"],
    ["Kept", undefined],
  ]);
  expect(groupTimeline(removals).map((group) => group.events.length)).toEqual([1, 2]);
});

it("says of a cleanup only what was deleted, and offers no undo after that", () => {
  const history = new ModHistory(makeApiHarness({}, []).api);
  const event = {
    id: "1",
    type: "files-cleaned",
    gameId: GAME,
    reverted: false,
    timestamp: 1,
    data: { heldId: "h", count: 5, bytes: 2048, name: "a.zip", left: 1 },
  };
  expect(history.canRevert(event)).toBe("yes");

  const deleted = { ...event, data: { ...event.data, deleted: true } };
  expect(history.describe(deleted)).toBe("Cleaned up 1 unused file and deleted for good");
  expect(history.canRevert(deleted)).toBe("invalid");
  expect(history.describeRevert(deleted)).toBeUndefined();
});
