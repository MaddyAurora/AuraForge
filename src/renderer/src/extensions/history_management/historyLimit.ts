import type { IState } from "@/types/IState";

/** The choices for how many changes History can undo. A deployment stores its mod list twice. */
export const HISTORY_LIMITS = [20, 50, 100];
export const DEFAULT_HISTORY_LIMIT = 20;

export interface ISettingsHistory {
  limit: number;
}

/** How many recent mod and plugin changes History keeps reversible; a backup lasts as long. */
export const historyLimit = (state: IState): number => {
  const limit = state.settings.history?.limit;
  return limit !== undefined && HISTORY_LIMITS.includes(limit) ? limit : DEFAULT_HISTORY_LIMIT;
};
