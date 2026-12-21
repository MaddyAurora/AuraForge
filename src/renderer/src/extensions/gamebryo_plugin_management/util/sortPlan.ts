import type { IPluginLoadOrder } from "../reducers/loadOrder";
import toPluginId from "./toPluginId";

/** The ids of a load order's plugins, first to load first; those without a place come last. */
export function orderedIds(loadOrder: IPluginLoadOrder): string[] {
  const rank = (id: string) => {
    const position = loadOrder[id]?.loadOrder ?? -1;
    return position < 0 ? Number.MAX_SAFE_INTEGER : position;
  };
  return Object.keys(loadOrder).toSorted((lhs, rhs) => rank(lhs) - rank(rhs));
}

/**
 * The load order once the sorted plugins come first, in that order, and the ones the sort left out
 * (not deployed, hidden from the game) follow in the order they had.
 */
export function mergeSorted(
  loadOrder: IPluginLoadOrder,
  sorted: string[],
  enableNew: boolean,
): IPluginLoadOrder {
  const names = new Map(sorted.map((name) => [toPluginId(name), name]));
  for (const id of orderedIds(loadOrder)) {
    if (!names.has(id)) {
      names.set(id, loadOrder[id].name ?? id);
    }
  }
  return Object.fromEntries(
    [...names].map(([id, name], index) => [
      id,
      { name, enabled: loadOrder[id]?.enabled ?? enableNew, loadOrder: index },
    ]),
  );
}

/**
 * The indices of a longest increasing run through the numbers, not necessarily side by side; among
 * equally long ones, the run with the most numbers that sit at their own index.
 */
function longestIncreasing(values: number[]): Set<number> {
  const scores: number[] = [];
  const previous: number[] = [];
  let last = -1;
  values.forEach((value, index) => {
    let best = -1;
    for (let earlier = 0; earlier < index; earlier++) {
      if (values[earlier] < value && (best < 0 || scores[earlier] > scores[best])) {
        best = earlier;
      }
    }
    // length counts first: all the bonuses together are worth less than one more number
    const own = values.length + 1 + (value === index ? 1 : 0);
    scores[index] = own + (best < 0 ? 0 : scores[best]);
    previous[index] = best;
    if (last < 0 || scores[index] > scores[last]) {
      last = index;
    }
  });
  const kept = new Set<number>();
  for (let index = last; index >= 0; index = previous[index]) {
    kept.add(index);
  }
  return kept;
}

/**
 * The fewest plugins that have to move to get from one order to the other. The rest only shift to
 * make room and keep their order among themselves, so listing them too would bury the real change.
 */
export function findMoves(before: string[], after: string[]): string[] {
  const positions = new Map(before.map((id, index) => [id, index]));
  const known = after.filter((id) => positions.has(id));
  const kept = longestIncreasing(known.map((id) => positions.get(id) ?? 0));
  const inPlace = new Set(known.filter((_, index) => kept.has(index)));
  return after.filter((id) => !inPlace.has(id));
}
