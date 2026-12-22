import React from "react";

import { joinClasses } from "@/ui/utils/joinClasses";

import { getGame } from "../gamemode_management/util/getGame";
import type { IHistoryEvent } from "./types";

/** The colour of the dot that says what kind of change a row is. */
const DOT: Record<string, string> = {
  "mod-enabled": "bg-emerald-400",
  "mods-toggled": "bg-emerald-400",
  "mod-disabled": "bg-neutral-500",
  "mod-installed": "bg-sky-400",
  "mod-uninstalled": "bg-red-400",
  "recovery-batch": "bg-red-400",
  "deployment-checkpoint": "bg-primary-400",
  "deployed-anyway": "bg-warning-strong",
  "files-cleaned": "bg-sky-400",
  "plugins-sorted": "bg-amber-400",
  "mod-version-changed": "bg-amber-400",
};

/** "Cyberpunk 2077 · 3:18 PM": the game a change was made in and when, the day being its heading. */
export function rowMeta(event: IHistoryEvent) {
  const game = getGame(event.gameId);
  const name = game !== undefined ? (game.shortName ?? game.name) : event.gameId;
  const time = event.timestamp
    ? new Date(event.timestamp).toLocaleTimeString(undefined, { timeStyle: "short" })
    : undefined;
  return [name, time].filter(Boolean).join(" · ");
}

/**
 * AuraForge: one History change as a row of a day's card: a dot for its kind, what it did and
 * where, then what can be done about it on the right, and anything it expands to beneath.
 */
export function HistoryRow(props: {
  action?: React.ReactNode;
  children?: React.ReactNode;
  dimmed?: boolean;
  event: IHistoryEvent;
  testId: string;
  title: React.ReactNode;
}) {
  const { action, children, dimmed, event, testId, title } = props;

  return (
    <div
      className={joinClasses(["flex flex-col gap-2 px-4 py-3"], { "opacity-85": dimmed })}
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          aria-hidden
          className={joinClasses([
            "size-2 shrink-0 rounded-full",
            DOT[event.type] ?? "bg-neutral-500",
          ])}
        />

        <div className="min-w-48 flex-1">
          <div className="text-sm font-semibold text-neutral-strong">{title}</div>
          <div className="text-xs text-neutral-subdued">{rowMeta(event)}</div>
        </div>

        {!!action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>

      {children}
    </div>
  );
}
