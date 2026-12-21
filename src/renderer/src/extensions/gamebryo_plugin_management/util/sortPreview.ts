import type { IExtensionApi } from "../../../types/IExtensionContext";
import { clearPendingPluginSort } from "../../mod_management/actions/transactions";
import { activeGameId, activeProfile } from "../../profile_management/selectors";
import { updatePluginOrder } from "../actions/loadOrder";
import { orderWithLocks } from "../indexlock";
import { NAMESPACE } from "../statics";
import type { IStateWithGamebryo } from "../types/IStateWithGamebryo";
import { findMoves, mergeSorted, orderedIds } from "./sortPlan";

/** One plugin a sort takes out of its place, with the numbers the Load Order column shows. */
export interface IPluginMove {
  id: string;
  name: string;
  /** undefined for a plugin that had no place yet */
  from: number | undefined;
  to: number;
  /** what loads right before it in the new order; undefined for the first plugin */
  after: string | undefined;
}

/** What a sort would do to a profile's load order. */
export interface ISortPlan {
  profileId: string | undefined;
  /** every plugin's id in the order it was worked out from */
  before: string[];
  /** every plugin's file name in the new order, locked plugins at their index */
  after: string[];
  /** the plugins that move, among those the Plugins page shows */
  moves: IPluginMove[];
  /** how many plugins the Plugins page shows */
  total: number;
}

const sameList = (lhs: string[], rhs: string[]) =>
  lhs.length === rhs.length && lhs.every((item, index) => item === rhs[index]);

/** Works out what taking on LOOT's order does, without changing anything. */
export function planPluginSort(api: IExtensionApi, sorted: string[]): ISortPlan {
  const state = api.getState<IStateWithGamebryo>();
  const loadOrder = state.loadOrder ?? {};
  const merged = mergeSorted(loadOrder, sorted, state.settings.plugins?.autoEnable ?? false);
  const after = orderWithLocks(state, activeGameId(state), merged);
  // entries of plugins that are gone stay in the load order; the page doesn't list them
  const pluginList = state.session.plugins?.pluginList ?? {};
  const shown = (id: string) => pluginList[id] !== undefined;
  const before = orderedIds(loadOrder);
  const visible = after.filter(shown);
  const place = (id: string) => loadOrder[id]?.loadOrder ?? -1;
  return {
    profileId: activeProfile(state)?.id,
    before,
    after: after.map((id) => merged[id].name),
    moves: findMoves(before.filter(shown), visible).map((id) => ({
      id,
      name: merged[id].name,
      from: place(id) < 0 ? undefined : place(id),
      to: after.indexOf(id),
      after: merged[visible[visible.indexOf(id) - 1]]?.name,
    })),
    total: visible.length,
  };
}

/** Whether the plan still starts from the active profile's order; false once anything moved. */
export function isPlanCurrent(state: IStateWithGamebryo, plan: ISortPlan): boolean {
  return (
    activeProfile(state)?.id === plan.profileId &&
    sameList(orderedIds(state.loadOrder ?? {}), plan.before)
  );
}

function undoPluginSort(api: IExtensionApi, plan: ISortPlan, names: string[]): void {
  const t = api.translate;
  const state = api.getState<IStateWithGamebryo>();
  const applied = orderedIds(state.loadOrder).map((id) => state.loadOrder[id].name);
  if (activeProfile(state)?.id !== plan.profileId || !sameList(applied, plan.after)) {
    api.sendNotification({
      id: "loot-sorted",
      type: "warning",
      message: t("sortPreview::undoChanged", { ns: NAMESPACE }),
      displayMS: 8000,
    });
    return;
  }
  api.store.dispatch(updatePluginOrder(names, false, false));
  api.sendNotification({
    id: "loot-sorted",
    type: "success",
    message: t("sortPreview::undone", { ns: NAMESPACE }),
    displayMS: 5000,
  });
}

/** Takes on a sort's order and says what moved, with a way back. */
export function commitPluginSort(api: IExtensionApi, plan: ISortPlan): void {
  const t = api.translate;
  const state = api.getState<IStateWithGamebryo>();
  const previousNames = plan.before.map((id) => state.loadOrder[id]?.name ?? id);
  api.store.dispatch(
    updatePluginOrder(plan.after, false, state.settings.plugins?.autoEnable ?? false),
  );
  if (plan.profileId !== undefined) {
    api.store.dispatch(clearPendingPluginSort(plan.profileId));
  }
  const moved = plan.moves.length;
  api.sendNotification({
    id: "loot-sorted",
    type: "success",
    message:
      moved === 0
        ? t("sortPreview::unchanged", { ns: NAMESPACE })
        : t("sortPreview::sorted", { ns: NAMESPACE, count: moved }),
    displayMS: moved === 0 ? 3000 : 10000,
    // a plugin that had no place before can't be put back where it was
    actions:
      moved > 0 && plan.before.length === plan.after.length
        ? [
            {
              title: t("sortPreview::undo", { ns: NAMESPACE }),
              action: (dismiss: () => void) => {
                dismiss();
                undoPluginSort(api, plan, previousNames);
              },
            },
          ]
        : undefined,
  });
  api.events.emit("did-sort-plugins", activeGameId(state), plan.profileId, "sorted");
}

// --- The sort waiting for an answer -------------------------------------------------------------

let current: ISortPlan | undefined;
const listeners = new Set<() => void>();

const setPreview = (plan: ISortPlan | undefined) => {
  current = plan;
  listeners.forEach((listener) => listener());
};

export const sortPreview = (): ISortPlan | undefined => current;

export const subscribeToSortPreview = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const showSortPreview = (plan: ISortPlan): void => setPreview(plan);

/** Drops the previewed order; the load order was never touched. */
export const discardSortPreview = (): void => setPreview(undefined);

/** Takes on the previewed order; refuses, and says so, once the load order moved on without it. */
export function applySortPreview(api: IExtensionApi): boolean {
  const plan = current;
  if (plan === undefined || !isPlanCurrent(api.getState<IStateWithGamebryo>(), plan)) {
    return false;
  }
  setPreview(undefined);
  commitPluginSort(api, plan);
  return true;
}
