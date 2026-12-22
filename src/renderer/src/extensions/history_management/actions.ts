import safeCreateAction from "../../actions/safeCreateAction";
import type { IHistoryEvent } from "./types";

export const addHistoryEvent = safeCreateAction(
  "HISTORY_ADD_EVENT",
  (stack: string, event: IHistoryEvent, limit: number) => ({
    stack,
    event,
    limit,
  }),
);

/** Sets how many changes stay reversible; older ones expire at once. */
export const setHistoryLimit = safeCreateAction("HISTORY_SET_LIMIT", (limit: number) => limit);

export const setHistoryEvent = safeCreateAction(
  "HISTORY_SET_EVENT",
  (stack: string, event: IHistoryEvent) => ({ stack, event }),
);

export const markHistoryReverted = safeCreateAction(
  "HISTORY_MARK_REVERTED",
  (stack: string, event: IHistoryEvent) => ({ stack, event }),
);

/** Asks the History page to show a change by its id, or forgets that once it has. */
export const focusHistoryEvent = safeCreateAction(
  "HISTORY_FOCUS_EVENT",
  (eventId: string | undefined) => eventId,
);

export const showHistory = safeCreateAction("HISTORY_SHOW", (stack: string) => stack);
