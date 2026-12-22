import { unknownToError } from "@vortex/shared";
import React, { useEffect, useRef, useState } from "react";

import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";

import type { IExtensionApi } from "../../types/IExtensionContext";
import modName from "../mod_management/util/modName";
import { isUserAttribute } from "../mod_management/util/userAttributes";
import { BackupItem, RestoreAllButton } from "./BackupActions";
import { HistoryItem } from "./HistoryItem";
import { HistoryRow } from "./HistoryRow";
import { groupTimeline, type HistoryGroup as Group } from "./timeline";
import type { IHistoryEvent, IHistoryStack } from "./types";
import type { IRecovery } from "./useRecovery";

/** "TweakXL", "A and B", or "A, B and 6 more". */
function nameList(names: string[]) {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/**
 * One History row for one backed-up action, such as removing eight mods at once: what it did on
 * the left, Restore all or Revert update on the right. Expanding it lists each mod with its own
 * restore, then the recorded events.
 */
export function HistoryGroup(props: {
  api: IExtensionApi;
  group: Group;
  recovery: IRecovery;
  renderEvent: (event: IHistoryEvent) => React.ReactNode;
}) {
  const { api, group, recovery, renderEvent } = props;
  const [open, setOpen] = useState(false);
  const record = recovery.records.find((entry) => entry.id === group.recoveryId);
  const newest = group.events[0];
  const removed = group.events.filter((event) => event.type === "mod-uninstalled");

  const names = record
    ? record.items.map((item) => modName(item.mod, { version: false }))
    : // events are newest first; name the mods in the order they were removed
      [...removed].reverse().map((event) => String(event.data?.name ?? event.data?.id));
  const title = record?.replacement
    ? `Updated ${nameList(names)}`
    : `Removed ${names.length === 1 ? nameList(names) : `${names.length} mods: ${nameList(names)}`}`;

  const waiting = record
    ? record.items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !record.restored.includes(item.mod.id))
    : [];

  let action: React.ReactNode;
  if (!recovery.loaded) {
    action = <span className="opacity-80">Checking backup…</span>;
  } else if (!record) {
    action = <span className="opacity-80">Backup deleted</span>;
  } else if (waiting.length > 1) {
    action = <RestoreAllButton api={api} record={record} recovery={recovery} />;
  } else if (waiting.length === 1) {
    action = (
      <BackupItem
        buttonOnly
        api={api}
        index={waiting[0].index}
        record={record}
        recovery={recovery}
      />
    );
  } else {
    action = <span className="text-success-moderate">Restored</span>;
  }

  return (
    <HistoryRow
      action={action}
      event={newest}
      testId="history-group"
      title={
        <button
          aria-expanded={open}
          className="flex items-center gap-1 text-left hover:text-primary-200"
          data-testid="history-group-toggle"
          type="button"
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? "keyboard_arrow_down" : "chevron_right"} size="sm" />
          {title}
        </button>
      }
    >
      {open && (
        <div className="ml-5 overflow-hidden rounded-lg border border-stroke-weak">
          {record && (
            <div className="px-4 py-2" data-testid="history-group-mods">
              {record.items.map((item, index) => (
                <BackupItem
                  key={item.mod.id}
                  api={api}
                  index={index}
                  record={record}
                  recovery={recovery}
                />
              ))}
            </div>
          )}
          <div className="divide-y divide-stroke-weak border-t border-stroke-weak">
            {group.events.map(renderEvent)}
          </div>
        </div>
      )}
    </HistoryRow>
  );
}

const BATCH_VERBS: Record<string, string> = {
  "mod-enabled": "Enabled",
  "mod-disabled": "Disabled",
  "mod-installed": "Installed",
};

/** What undoing a batch did: how many changes it undid, and the mods it couldn't. */
interface IUndoResult {
  undone: number;
  skipped: string[];
}

/**
 * AuraForge: one History row for the same change made to several mods at once, such as enabling
 * six: what it did on the left, Undo all on the right. Undo all checks each change before undoing
 * it, undoes the ones it can in turn, and names any it couldn't; expanding lists each mod with its
 * own undo.
 */
export function BatchGroup(props: {
  group: Group;
  stackOf: (event: IHistoryEvent) => string;
  stacks: Record<string, IHistoryStack>;
  renderEvent: (event: IHistoryEvent) => React.ReactNode;
  onReverted: (stack: string, event: IHistoryEvent) => void;
  onError: (error: Error, stack: string, event: IHistoryEvent) => void;
}) {
  const { group, stackOf, stacks, renderEvent, onReverted, onError } = props;
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IUndoResult>();
  const pending = useRef(false);
  const newest = group.events[0];
  const nameOf = (event: IHistoryEvent) => String(event.data?.name ?? event.data?.id);
  // events are newest first; name the mods in the order they were changed
  const names = [...group.events].reverse().map(nameOf);
  const title = `${BATCH_VERBS[newest.type] ?? "Changed"} ${group.events.length} mods: ${nameList(names)}`;
  const stackFor = (event: IHistoryEvent) => stacks[stackOf(event)];
  const undoable = group.events.filter(
    (event) => !event.reverted && !event.expired && stackFor(event)?.canRevert(event) === "yes",
  );
  const describe =
    undoable.length > 0 ? stackFor(undoable[0])?.describeRevert(undoable[0]) : undefined;

  const undoAll = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    const outcome: IUndoResult = { undone: 0, skipped: [] };
    for (const event of [...group.events].reverse()) {
      const stack = stackFor(event);
      if (event.reverted) continue;
      if (event.expired || stack?.canRevert(event) !== "yes") {
        outcome.skipped.push(nameOf(event));
        continue;
      }
      try {
        await stack.revert(event);
        onReverted(stackOf(event), event);
        outcome.undone += 1;
      } catch (error) {
        outcome.skipped.push(nameOf(event));
        onError(unknownToError(error), stackOf(event), event);
      }
    }
    pending.current = false;
    setBusy(false);
    setConfirm(false);
    setResult(outcome);
  };

  let action: React.ReactNode;
  if (group.events.every((event) => event.reverted)) {
    action = <span className="text-sm text-neutral-subdued">Reverted</span>;
  } else if (undoable.length === 0) {
    action = (
      <span className="text-sm text-neutral-subdued" data-testid="history-batch-reason">
        {group.events.some((event) => event.expired)
          ? "Expired: past History's limit"
          : "Can't undo: changed since"}
      </span>
    );
  } else {
    action = (
      <>
        {confirm && !busy && (
          <Button appearance="weak" brand="neutral" size="sm" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        )}
        <Button
          appearance={confirm ? "strong" : "moderate"}
          brand={confirm ? "primary" : "neutral"}
          data-testid="history-batch-undo"
          disabled={busy}
          size="sm"
          onClick={() => (confirm ? void undoAll() : setConfirm(true))}
        >
          {busy
            ? "Working…"
            : confirm
              ? `Confirm: ${describe ?? "Undo"} for ${undoable.length}`
              : `Undo all (${undoable.length})`}
        </Button>
      </>
    );
  }

  return (
    <HistoryRow
      action={action}
      event={newest}
      testId="history-batch"
      title={
        <button
          aria-expanded={open}
          className="flex items-center gap-1 text-left hover:text-primary-200"
          data-testid="history-group-toggle"
          type="button"
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? "keyboard_arrow_down" : "chevron_right"} size="sm" />
          {title}
        </button>
      }
    >
      {result && (
        <p className="ml-5 text-sm text-neutral-subdued" data-testid="history-batch-result">
          {`Undid ${result.undone} of ${result.undone + result.skipped.length}.`}
          {result.skipped.length > 0 &&
            ` Couldn't undo ${nameList(result.skipped)}: changed since or expired.`}
        </p>
      )}
      {open && (
        <div className="ml-5 divide-y divide-stroke-weak overflow-hidden rounded-lg border border-stroke-weak">
          {group.events.map(renderEvent)}
        </div>
      )}
    </HistoryRow>
  );
}

/** A History event and the stack it belongs to. */
export interface IHistoryEntry {
  key: string;
  event: IHistoryEvent;
}

/** Collects entries into one group per action, newest first, as History shows them. */
export function groupEntries(entries: IHistoryEntry[]) {
  const stackOf = new Map(entries.map(({ key, event }) => [event, key]));
  return { stackOf, groups: groupTimeline(entries.map(({ event }) => event)) };
}

/**
 * AuraForge: the notes a deployment leaves as it starts and finishes, which say nothing the
 * deployment's own row doesn't and can't be undone, so History leaves them out.
 */
export const DEPLOY_NOTES = new Set(["will-deploy", "did-deploy"]);

/** A detail the app keeps for itself, recorded before those were left out. */
export const isBookkeeping = ({ type, data }: IHistoryEvent) =>
  type === "mod-attribute-changed" && !isUserAttribute(String(data?.attribute));

const startOf = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** "Today", "Yesterday", or the date, as the heading over a day's changes. */
export function dayLabel(timestamp: number | undefined, now = new Date()) {
  if (!timestamp) return "Earlier";
  const day = new Date(timestamp);
  const daysAgo = Math.round((startOf(now) - startOf(day)) / 86_400_000);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return day.toLocaleDateString(undefined, { dateStyle: "long" });
}

/** A row of History, brought into view and marked while it's the change another page asked for. */
function FocusableRow({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) {
      ref.current?.scrollIntoView?.({ block: "center" });
      ref.current?.focus({ preventScroll: true });
    }
  }, [focused]);

  return (
    <div
      className={
        focused ? "border-l-4 border-l-primary-500 bg-primary-500/15 outline-none" : undefined
      }
      data-testid={focused ? "history-focused" : undefined}
      ref={ref}
      tabIndex={focused ? -1 : undefined}
    >
      {children}
    </div>
  );
}

/**
 * The rows of History, shared by the History page and the Mods page's history window: one row
 * per action, a backed-up removal or update as a group with its restore beside it.
 */
export function HistoryRows(props: {
  api: IExtensionApi;
  entries: IHistoryEntry[];
  stacks: Record<string, IHistoryStack>;
  recovery: IRecovery;
  limit?: number;
  /** The id of a change to bring into view and mark. */
  focusedEvent?: string;
  onReverted: (stack: string, event: IHistoryEvent) => void;
  onError: (error: Error, stack: string, event: IHistoryEvent) => void;
}) {
  const { api, entries, stacks, recovery, limit, focusedEvent, onReverted, onError } = props;
  const { stackOf, groups } = groupEntries(
    entries.filter(({ event }) => !DEPLOY_NOTES.has(event.type) && !isBookkeeping(event)),
  );
  const renderEvent = (event: IHistoryEvent) => {
    const key = stackOf.get(event) ?? "mods";
    return (
      <HistoryItem
        key={key + event.id}
        evt={event}
        stackId={key}
        stack={stacks[key]}
        onError={onError}
        onReverted={onReverted}
      />
    );
  };

  const renderGroup = (group: Group) => {
    if (group.batch && group.events.length > 1) {
      return (
        <BatchGroup
          group={group}
          renderEvent={renderEvent}
          stackOf={(event) => stackOf.get(event) ?? "mods"}
          stacks={stacks}
          onError={onError}
          onReverted={onReverted}
        />
      );
    }
    return group.recoveryId !== undefined ? (
      <HistoryGroup api={api} group={group} recovery={recovery} renderEvent={renderEvent} />
    ) : (
      renderEvent(group.events[0])
    );
  };

  const sections: Array<{ label: string; groups: Group[] }> = [];
  for (const group of groups.slice(0, limit)) {
    const label = dayLabel(group.events[0].timestamp);
    if (sections.at(-1)?.label !== label) sections.push({ label, groups: [] });
    sections.at(-1)!.groups.push(group);
  }

  return (
    <div className="flex flex-col gap-5">
      {sections.map((section) => (
        <section key={section.label} className="flex flex-col gap-2" data-testid="history-day">
          <h2 className="text-xs font-semibold tracking-widest text-neutral-subdued uppercase">
            {section.label}
          </h2>
          <div className="divide-y divide-stroke-weak overflow-hidden rounded-xl border border-stroke-weak bg-surface-mid/60">
            {section.groups.map((group) => (
              <FocusableRow
                key={group.key}
                focused={
                  focusedEvent !== undefined && group.events.some(({ id }) => id === focusedEvent)
                }
              >
                {renderGroup(group)}
              </FocusableRow>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
