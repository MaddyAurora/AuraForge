import type { Store } from "redux";
import { batch } from "redux-act";

import { setDeploymentNecessary } from "@/extensions/mod_management/actions/deployment";
import { addMod } from "@/extensions/mod_management/actions/mods";
import { installPathForGame } from "@/extensions/mod_management/selectors";
import { setModEnabled } from "@/extensions/profile_management/actions/profiles";
import { activeGameId } from "@/extensions/profile_management/selectors";
import type { IState } from "@/types/IState";

import { isSameInstall, type RecoveryBatch } from "./recoveryStore";

/** The checks a restore repeats just before it changes staging, and how it registers the mod. */
export const restoreChecks = (
  store: Pick<Store<IState>, "dispatch" | "getState">,
  record: RecoveryBatch,
  staging: string,
) => {
  return {
    validate: (batch: RecoveryBatch, { mod }: RecoveryBatch["items"][number]) => {
      const state = store.getState();
      if (
        record.game !== batch.game ||
        activeGameId(state) !== batch.game ||
        installPathForGame(state, batch.game) !== staging
      ) {
        throw new Error("Switch to the original game and confirm its staging location first.");
      }
      const mods = state.persistent.mods[batch.game] ?? {};
      if (
        (mods[mod.id] && !isSameInstall(mods[mod.id], mod)) ||
        Object.values(mods).some(
          (other) =>
            other.id !== mod.id &&
            other.installationPath?.toLowerCase() === mod.installationPath.toLowerCase(),
        )
      ) {
        throw new Error("A mod already occupies this ID or folder. No files replaced.");
      }
    },
    register: ({ mod, enabledIn }: RecoveryBatch["items"][number]) => {
      const profiles = Object.values(store.getState().persistent.profiles).filter(
        (profile) => profile.gameId === record.game,
      );
      store.dispatch(
        batch([
          addMod(record.game, mod),
          ...profiles.map((profile) =>
            setModEnabled(profile.id, mod.id, enabledIn.includes(profile.id)),
          ),
          setDeploymentNecessary(record.game, true),
        ]),
      );
      if (!store.getState().persistent.mods[record.game]?.[mod.id]) {
        throw new Error("Files restored, but registration failed. Inspect the staging folder.");
      }
    },
  };
};
