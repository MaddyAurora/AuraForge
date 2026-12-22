import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import { focusHistoryEvent } from "./actions";
import type { IHistoryEvent } from "./types";

/** Switching some mods on or off in a profile. */
export interface ISwitch {
  profileId: string;
  modIds: string[];
  /** When it began, so an older change to the same mods isn't taken for it. */
  since: number;
}

/** The newest change in History that switched any of these mods, if it was recorded. */
export function findSwitch(
  events: IHistoryEvent[],
  { profileId, modIds, since }: ISwitch,
): IHistoryEvent | undefined {
  const ids = new Set(modIds);
  return events.findLast(
    ({ type, data, timestamp }) =>
      (timestamp ?? 0) >= since &&
      data?.profileId === profileId &&
      (type === "mods-toggled"
        ? data.changes.some((change: { id: string }) => ids.has(change.id))
        : (type === "mod-enabled" || type === "mod-disabled") && ids.has(data.id)),
  );
}

/** Opens History at a switch of mods, or at the top if it isn't there. */
export function showInHistory(api: IExtensionApi, state: IState, change: ISwitch) {
  const event = findSwitch(state.persistent.history?.historyStacks?.mods ?? [], change);
  api.store?.dispatch(focusHistoryEvent(event?.id));
  api.events.emit("show-main-page", "auraforge-history");
}
