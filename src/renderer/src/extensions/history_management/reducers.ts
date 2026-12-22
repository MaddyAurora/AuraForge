import { actionsToReducerSpec } from "../../reducers/builder";
import {
  addHistoryEvent,
  focusHistoryEvent,
  markHistoryReverted,
  setHistoryEvent,
  setHistoryLimit,
  showHistory,
} from "./actions";
import { DEFAULT_HISTORY_LIMIT, type ISettingsHistory } from "./historyLimit";
import { appendEvent, addOperation, expireBeyond } from "./timeline";
import type { IHistoryEvent } from "./types";

export interface IHistoryPersistent {
  historyStacks: { [key: string]: IHistoryEvent[] };
}

const persistentActions = {
  addHistoryEvent,
  setHistoryEvent,
  markHistoryReverted,
  setHistoryLimit,
};
const settingsActions = { setHistoryLimit };
const sessionActions = { showHistory, focusHistoryEvent };

const persistentReducer = actionsToReducerSpec<IHistoryPersistent, typeof persistentActions>(
  {
    historyStacks: {},
  },
  persistentActions,
  {
    addHistoryEvent: (state, payload) => {
      const { stack, event, limit } = payload;
      const entries = state.historyStacks?.[stack] ?? [];
      if (stack === "mods" || stack === "plugins") {
        return { ...state, historyStacks: addOperation(state.historyStacks, stack, event, limit) };
      }
      const next = appendEvent(entries, event, limit);
      return { ...state, historyStacks: { ...state.historyStacks, [stack]: next } };
    },
    setHistoryLimit: (state, limit) => ({
      ...state,
      historyStacks: expireBeyond(state.historyStacks, limit),
    }),
    setHistoryEvent: (state, payload) => {
      const { stack, event } = payload;
      const events = state.historyStacks[stack].slice();
      const idx = events.findIndex((evt) => evt.id === event.id);
      if (idx < 0) return state;
      events[idx] = event;
      return { ...state, historyStacks: { ...state.historyStacks, [stack]: events } };
    },
    markHistoryReverted: (state, payload) => {
      const { stack, event } = payload;
      const events = state.historyStacks[stack].slice();
      const idx = events.findIndex((evt) => evt.id === event.id);
      if (idx < 0) return state;
      events[idx] = { ...events[idx], reverted: true };
      return { ...state, historyStacks: { ...state.historyStacks, [stack]: events } };
    },
  },
);

const settingsReducer = actionsToReducerSpec<ISettingsHistory, typeof settingsActions>(
  { limit: DEFAULT_HISTORY_LIMIT },
  settingsActions,
  { setHistoryLimit: (state, limit) => ({ ...state, limit }) },
);

export interface IHistoryState {
  stackToShow: string;
  /** The change the History page is asked to show. */
  focusedEvent?: string;
}

const sessionReducer = actionsToReducerSpec<IHistoryState, typeof sessionActions>(
  {
    stackToShow: undefined,
  },
  sessionActions,
  {
    showHistory: (state, payload) => ({ ...state, stackToShow: payload }),
    focusHistoryEvent: (state, payload) => ({ ...state, focusedEvent: payload }),
  },
);

export { persistentReducer, sessionReducer, settingsReducer };
