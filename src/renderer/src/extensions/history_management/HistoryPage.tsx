import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";

import { Button } from "@/ui/components/button/Button";
import { Search } from "@/ui/components/search/Search";
import { joinClasses } from "@/ui/utils/joinClasses";
import { Page } from "@/views/components/Page/Page";
import { PageHeader } from "@/views/components/Page/PageHeader";
import { PageScroll } from "@/views/components/Page/PageScroll";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import { focusHistoryEvent } from "./actions";
import { DEPLOY_NOTES, groupEntries, HistoryRows, isBookkeeping } from "./HistoryGroup";
import { historyLimit } from "./historyLimit";
import RecoveryPanel from "./RecoveryPanel";
import type { IHistoryEvent, IHistoryStack } from "./types";
import { useRecovery } from "./useRecovery";

export default function HistoryPage(props: {
  active?: boolean;
  pageId?: string;
  api: IExtensionApi;
  stacks: Record<string, IHistoryStack>;
  onReverted: (stack: string, event: IHistoryEvent) => void;
  onError: (error: Error, stack: string, event: IHistoryEvent) => void;
}) {
  const events = useSelector((state: IState) => state.persistent.history.historyStacks);
  const limit = useSelector(historyLimit);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [count, setCount] = useState(50);
  const recovery = useRecovery(props.api);
  const rows = Object.entries(events ?? {})
    .filter(([key]) => (key === "mods" || key === "plugins") && props.stacks[key])
    .flatMap(([key, entries]) => entries.map((event) => ({ key, event })))
    .filter(({ event }) => !DEPLOY_NOTES.has(event.type) && !isBookkeeping(event))
    .filter(({ key, event }) => {
      if (filter === "backups" && event.data?.recoveryId === undefined) return false;
      if (
        filter === "deployments" &&
        event.type !== "deployment-checkpoint" &&
        event.type !== "deployed-anyway"
      )
        return false;
      if (filter === "orders" && event.type !== "plugins-sorted") return false;
      if (filter === "mods" && key !== "mods") return false;
      if (filter === "plugins" && key !== "plugins") return false;
      return [
        event.gameId,
        event.data?.name,
        event.data?.profileName,
        event.type.replaceAll("-", " "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase());
    })
    .sort((a, b) => (b.event.timestamp ?? 0) - (a.event.timestamp ?? 0));
  const { groups } = groupEntries(rows);

  // AuraForge: a change another page asked for is shown whatever was filtered or folded away, and
  // stays marked until the page is left.
  const dispatch = useDispatch();
  const asked = useSelector((state: IState) => state.session.history?.focusedEvent);
  const [focused, setFocused] = useState<string>();
  const focusedAt = groups.findIndex(({ events: own }) => own.some(({ id }) => id === focused));
  useEffect(() => {
    if (!props.active) {
      setFocused(undefined);
    } else if (asked !== undefined) {
      setQuery("");
      setFilter("all");
      setFocused(asked);
      dispatch(focusHistoryEvent(undefined));
    }
  }, [asked, dispatch, props.active]);

  const filters = [
    { id: "all", label: "All" },
    { id: "mods", label: "Mods" },
    { id: "deployments", label: "Deployments" },
    { id: "backups", label: "Backups" },
    // only for a game that has plugins to sort
    ...(props.stacks.plugins && (events?.plugins?.length ?? 0) > 0
      ? [
          { id: "plugins", label: "Plugins" },
          { id: "orders", label: "Load orders" },
        ]
      : []),
  ];

  return (
    <Page
      active={props.active}
      pageId={props.pageId}
      isFullWidth
      scrollable={false}
      data-testid="auraforge-history"
    >
      <PageHeader
        isFullWidth
        subtitle={`Undo any of your last ${limit} changes to each game.`}
        title="History"
      >
        <Search
          label="Search history"
          placeholder="Search history"
          value={query}
          onChange={setQuery}
        />
      </PageHeader>

      <PageScroll isFullWidth>
        <div className="flex flex-col gap-5 px-6 py-5">
          <RecoveryPanel api={props.api} />
          {recovery.message && (
            <p className="rounded-lg border border-stroke-weak p-3" role="status">
              {recovery.message}
            </p>
          )}

          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Filter history"
          >
            {filters.map(({ id, label }) => (
              <button
                key={id}
                aria-pressed={filter === id}
                className={joinClasses([
                  "h-7 rounded-full border px-3 text-xs font-semibold transition-colors",
                  filter === id
                    ? "border-primary-500/60 bg-primary-500/20 text-primary-100"
                    : "border-stroke-weak text-neutral-moderate hover:bg-surface-mid",
                ])}
                type="button"
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
            <span className="ml-auto text-xs text-neutral-subdued">
              {groups.length} {groups.length === 1 ? "change" : "changes"}
            </span>
          </div>

          {rows.length === 0 ? (
            <div className="rounded-xl border border-stroke-weak p-6 text-neutral-moderate">
              {query || filter !== "all"
                ? "No matching changes."
                : "Your mod and plugin changes will appear here."}
            </div>
          ) : (
            <HistoryRows
              api={props.api}
              entries={rows}
              focusedEvent={focused}
              limit={Math.max(count, focusedAt + 1)}
              recovery={recovery}
              stacks={props.stacks}
              onError={props.onError}
              onReverted={props.onReverted}
            />
          )}

          {groups.length > Math.max(count, focusedAt + 1) && (
            <Button
              appearance="moderate"
              brand="neutral"
              className="self-center"
              onClick={() => setCount(count + 50)}
            >
              Show more
            </Button>
          )}

          <p className="text-xs text-neutral-subdued">
            Each profile also keeps its last 10 load orders.
          </p>
        </div>
      </PageScroll>
    </Page>
  );
}
