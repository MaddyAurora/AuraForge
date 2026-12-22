import { createSelector } from "reselect";

import type { IState } from "@/types/IState";
import { activeGameId, activeProfile } from "@/util/selectors";

import type { IMod } from "../../types/IMod";
import updateState from "../modUpdateState";

/** The activity group each mod being updated is listed in, by id, from the click to the end. */
export const UPDATING_ACTIVITY = "mods-updating";

const NO_MODS: { [modId: string]: IMod } = {};

/**
 * Whether AuraForge can update a mod by itself: the last check found a newer file on Nexus Mods
 * and knows which one it is. A collection updates from its own page.
 */
export const canUpdate = (mod: IMod): boolean =>
  mod.type !== "collection" &&
  mod.attributes?.source === "nexus" &&
  !!mod.attributes.newestFileId &&
  updateState(mod.attributes) === "update";

/** The active profile's enabled mods with an update that Update all would install. */
export const updatableModIds = createSelector(
  (state: IState) => state.persistent.mods[activeGameId(state)] ?? NO_MODS,
  (state: IState) => activeProfile(state)?.modState,
  (mods, modState): string[] =>
    Object.keys(mods).filter((modId) => modState?.[modId]?.enabled && canUpdate(mods[modId])),
);
