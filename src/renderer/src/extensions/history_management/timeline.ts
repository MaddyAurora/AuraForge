import type { IHistoryEvent } from "./types";

export function appendEvent(events: IHistoryEvent[], event: IHistoryEvent, limit: number) {
  const all = [...events, event];
  return all.slice(-Math.max(1, limit));
}

type Stacks = Record<string, IHistoryEvent[]>;

function expire(event: IHistoryEvent): IHistoryEvent {
  if (event.type === "deployment-checkpoint") {
    const { before, after, ...summary } = event.data;
    return { ...event, expired: true, data: summary };
  }
  return { ...event, expired: true };
}

/** Events that don't use up any of the changes History keeps. */
const NOTES = new Set([
  "mod-uninstalled",
  "mod-attribute-changed",
  "mod-version-changed",
  "will-deploy",
  "did-deploy",
  "deployed-anyway",
  "plugins-sorted",
  // its files are held until the user deletes them, however many changes follow
  "files-cleaned",
]);

/** Adds a mod or plugin change and expires what that pushes past the limit. */
export function addOperation(
  stacks: Stacks,
  stack: string,
  event: IHistoryEvent,
  limit: number,
): Stacks {
  const result = { ...stacks, [stack]: [...(stacks[stack] ?? []), event] };
  if (event.type === "plugins-sorted") {
    let count = 0;
    const entries = result[stack];
    for (let i = entries.length - 1; i >= 0; --i) {
      const row = entries[i];
      if (
        row.expired ||
        row.type !== event.type ||
        row.gameId !== event.gameId ||
        row.data.profileId !== event.data.profileId
      )
        continue;
      if (++count > 10)
        entries[i] = {
          ...row,
          expired: true,
          data: { profileId: row.data.profileId, profileName: row.data.profileName },
        };
    }
    return result;
  }

  return NOTES.has(event.type) ? result : expireBeyond(result, limit, event);
}

/**
 * Expires a game's changes older than its newest `limit`. Each game has its own, so installing
 * mods for one never costs another its backups. The two extensions persist separate arrays,
 * so their entries are merged by time, with `newest` first among ties. What History shows as one
 * row counts once: the steps that share a backup, and the same change made to several mods. So
 * does everything one collection installs.
 */
export function expireBeyond(stacks: Stacks, limit: number, newest?: IHistoryEvent): Stacks {
  const result = { ...stacks };
  const recent = [];
  for (const kind of ["mods", "plugins"]) {
    const entries = result[kind] ?? [];
    for (let i = entries.length - 1; i >= 0; --i) {
      const row = entries[i];
      if (!row.expired && !NOTES.has(row.type)) recent.push({ kind, i, row });
    }
  }
  recent.sort(
    (a, b) =>
      (b.row.timestamp ?? 0) - (a.row.timestamp ?? 0) ||
      Number(b.row === newest) - Number(a.row === newest),
  );
  const slotsOf = new Map<string, Set<string | IHistoryEvent>>();
  let last: { row: IHistoryEvent; kept: boolean } | undefined;
  for (const { kind, i, row } of recent) {
    const slots = slotsOf.get(row.gameId) ?? new Set<string | IHistoryEvent>();
    slotsOf.set(row.gameId, slots);
    const operation = row.data?.recoveryId ?? row.data?.collectionInstall ?? row;
    let kept = slots.has(operation);
    if (!kept && last !== undefined && sameBatch(last.row, row)) {
      kept = last.kept;
    } else if (!kept && slots.size < limit) {
      slots.add(operation);
      kept = true;
    }
    last = { row, kept };
    if (kept) continue;
    if (result[kind] === stacks[kind]) result[kind] = [...result[kind]];
    result[kind][i] = expire(row);
  }
  return result;
}

/** Rows of History that belong to one user action, newest event first. */
export interface HistoryGroup {
  key: string;
  // the backup shared by the group's events; restoring the group restores this backup
  recoveryId?: string;
  /** AuraForge: several mods enabled, disabled or installed at once, undone together. */
  batch?: boolean;
  events: IHistoryEvent[];
}

/** AuraForge: the changes made to several mods at once that History shows as one row. */
export const BATCH_TYPES = new Set(["mod-enabled", "mod-disabled", "mod-installed"]);

/**
 * How close together, in ms, the same change to several mods in one profile has to be to count as
 * one action: a bulk enable records every mod within a moment.
 */
export const BATCH_WINDOW = 2000;

const sameBatch = (last: IHistoryEvent, event: IHistoryEvent) =>
  last.data?.recoveryId === undefined &&
  event.data?.recoveryId === undefined &&
  BATCH_TYPES.has(event.type) &&
  last.type === event.type &&
  last.gameId === event.gameId &&
  last.data?.profileId === event.data?.profileId &&
  Math.abs((last.timestamp ?? 0) - (event.timestamp ?? 0)) <= BATCH_WINDOW;

const batchesWith = (group: HistoryGroup | undefined, event: IHistoryEvent) => {
  const last = group?.events.at(-1);
  return last !== undefined && sameBatch(last, event);
};

/**
 * Collects events into the actions the user took, newest first. Events that share a backup, such
 * as the change, the removals and the backup of one removal of several mods, form one group, and
 * so does the same change made to several mods of one profile at once. Every other event is a
 * group of its own.
 */
export function groupTimeline(events: IHistoryEvent[]): HistoryGroup[] {
  const groups: HistoryGroup[] = [];
  const byBackup = new Map<string, HistoryGroup>();
  const newest = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (b.event.timestamp ?? 0) - (a.event.timestamp ?? 0) || b.index - a.index);
  for (const { event, index } of newest) {
    const recoveryId: string | undefined = event.data?.recoveryId;
    let group = recoveryId !== undefined ? byBackup.get(recoveryId) : undefined;
    if (group === undefined && batchesWith(groups.at(-1), event)) {
      group = groups.at(-1)!;
      group.batch = true;
    }
    if (group === undefined) {
      group = {
        key: recoveryId !== undefined ? "backup:" + recoveryId : "event:" + (event.id ?? index),
        recoveryId,
        events: [],
      };
      groups.push(group);
      if (recoveryId !== undefined) byBackup.set(recoveryId, group);
    }
    group.events.push(event);
  }
  return groups;
}

export function sameOrder(left: string[] | undefined, right: string[]) {
  return left?.length === right.length && left.every((name, idx) => name === right[idx]);
}

export function reorderOnly(before: string[], after: string[]) {
  if (before.length < 2 || before.length !== after.length || sameOrder(before, after)) return false;
  const ids = new Set(before);
  return (
    ids.size === before.length &&
    new Set(after).size === after.length &&
    after.every((name) => ids.has(name))
  );
}
