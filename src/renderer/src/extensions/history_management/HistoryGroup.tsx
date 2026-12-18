import React, { useState } from "react";

import { Button } from "@/ui/components/button/Button";

import type { IExtensionApi } from "../../types/IExtensionContext";
import { getGame } from "../gamemode_management/util/getGame";
import modName from "../mod_management/util/modName";
import { BackupItem, RestoreAllButton } from "./BackupActions";
import type { HistoryGroup as Group } from "./timeline";
import type { IHistoryEvent } from "./types";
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
  const game = getGame(newest.gameId);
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
    <>
      <tr className="h-10 border-t border-neutral-700" data-testid="history-group">
        <td className="min-w-40 pl-3">
          {newest.timestamp ? new Date(newest.timestamp).toLocaleString() : "—"}
        </td>
        <td className="min-w-40">
          {game !== undefined ? (game.shortName ?? game.name) : newest.gameId}
        </td>
        <td className="px-4">
          <Button
            appearance="weak"
            aria-expanded={open}
            brand="neutral"
            data-testid="history-group-toggle"
            leftIcon={open ? "keyboard_arrow_down" : "chevron_right"}
            size="sm"
            onClick={() => setOpen(!open)}
          >
            {title}
          </Button>
        </td>
        <td className="pr-3">{action}</td>
      </tr>
      {open && (
        <>
          {record && (
            <tr>
              <td />
              <td colSpan={3} className="px-4 pb-2" data-testid="history-group-mods">
                {record.items.map((item, index) => (
                  <BackupItem
                    key={item.mod.id}
                    api={api}
                    index={index}
                    record={record}
                    recovery={recovery}
                  />
                ))}
              </td>
            </tr>
          )}
          {group.events.map(renderEvent)}
        </>
      )}
    </>
  );
}
