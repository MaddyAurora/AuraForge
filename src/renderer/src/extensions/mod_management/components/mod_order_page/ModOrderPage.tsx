import { getErrorMessageOrDefault, VortexGameId } from "@vortex/shared";
import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext, usePagesContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";
import { Search } from "@/ui/components/search/Search";
import { Typography } from "@/ui/components/typography/Typography";
import { joinClasses } from "@/ui/utils/joinClasses";
import { Page } from "@/views/components/Page/Page";
import { PageHeader } from "@/views/components/Page/PageHeader";
import { PageScroll } from "@/views/components/Page/PageScroll";

import { getGame } from "../../../gamemode_management/util/getGame";
import { activeProfile } from "../../../profile_management/selectors";
import type { IMod } from "../../types/IMod";
import {
  type Conflicts,
  deployOrder,
  type IModOrderRow,
  type IOrderTarget,
  modOrderRows,
} from "../../util/mod_order/modOrder";
import { ModOrderRow } from "./ModOrderRow";

/** The pages where a game's plugins, or its own load order, are sorted. */
const LOAD_ORDER_PAGES = [
  "gamebryo-plugins",
  "morrowind-plugins",
  "file-based-loadorder",
  "generic-loadorder",
  "kcd-load-order",
  "pillars2-loadorder",
];

const NO_MODS: { [id: string]: IMod } = {};
const NO_IDS: string[] = [];

type Filter = "sharing" | "undecided" | "all";

const FILTERS: Record<Filter, (row: IModOrderRow) => boolean> = {
  sharing: (row) => row.pairs.length > 0,
  undecided: (row) => row.pairs.some(({ state }) => state === "undecided"),
  all: () => true,
};

/** What the dependency manager keeps in the session for the active game. */
const dependencies = (state: IState) =>
  (
    state.session as {
      dependencies?: { conflicts?: Conflicts; issueMods?: { conflicts?: string[] } };
    }
  ).dependencies;

/** The active profile's mods in deployment order, worked out again when they change. */
const useDeployOrder = () => {
  const { api } = useMainContext();
  const profile = useSelector(activeProfile);
  const mods = useSelector((state: IState) =>
    profile === undefined ? NO_MODS : (state.persistent.mods[profile.gameId] ?? NO_MODS),
  );
  const [result, setResult] = useState<{ profileId: string; order?: IMod[]; error?: string }>();
  const profileId = profile?.id;
  const modState = profile?.modState;

  useEffect(() => {
    if (profile === undefined) {
      return undefined;
    }
    let current = true;
    deployOrder(api, profile, mods).then(
      (order) => current && setResult({ profileId: profile.id, order }),
      (err: unknown) =>
        current && setResult({ profileId: profile.id, error: getErrorMessageOrDefault(err) }),
    );
    return () => {
      current = false;
    };
    // the profile changes with every use; which mods are on is what matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, mods, modState, profileId]);

  // an order worked out for another profile isn't this one's
  return { profile, ...(result?.profileId === profileId ? result : undefined) };
};

const Edge = ({
  icon,
  text,
}: {
  icon: "arrow_downward" | "vertical_align_bottom";
  text: string;
}) => (
  <div className="flex items-center gap-x-2 px-3 text-neutral-subdued">
    <Icon name={icon} size="sm" />
    <Typography appearance="subdued" typographyType="body-sm">
      {text}
    </Typography>
  </div>
);

/**
 * AuraForge: the enabled mods in the order they're deployed, first to last, with what each shares
 * with the others and whose files the game gets. Settling a pair is done per pair of mods, never
 * by dragging: the order follows from those decisions. Plugins have an order, and a page, of
 * their own.
 */
export default function ModOrderPage(props: { active?: boolean; pageId?: string }) {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const { mainPages } = usePagesContext();
  const { profile, order, error } = useDeployOrder();
  const conflicts = useSelector((state: IState) => dependencies(state)?.conflicts);
  const undecided = useSelector(
    (state: IState) => dependencies(state)?.issueMods?.conflicts ?? NO_IDS,
  );
  const [filter, setFilter] = useState<Filter>("sharing");
  const [search, setSearch] = useState("");
  const wanted = useDeferredValue(search).trim().toLowerCase();
  const [open, setOpen] = useState<string>();

  const rows = useMemo(
    () =>
      order === undefined || conflicts === undefined
        ? undefined
        : modOrderRows(order, conflicts, new Set(undecided)),
    [conflicts, order, undecided],
  );
  const names = useMemo(() => new Map((rows ?? []).map(({ id, name }) => [id, name])), [rows]);
  const searched = useMemo(
    () => (rows ?? []).filter(({ name }) => name.toLowerCase().includes(wanted)),
    [rows, wanted],
  );
  const shown = searched.filter(FILTERS[filter]);

  const gameId = profile === undefined ? undefined : VortexGameId(profile.gameId);
  const target = useMemo(
    (): IOrderTarget | undefined =>
      profile === undefined || gameId === undefined ? undefined : { gameId, profile },
    [gameId, profile],
  );
  const toggle = useCallback(
    (id: string) => setOpen((current) => (current === id ? undefined : id)),
    [],
  );

  const loadOrderPage = mainPages.find((page) => {
    try {
      return LOAD_ORDER_PAGES.includes(page.id) && page.visible();
    } catch {
      return false;
    }
  });
  const separateFolders = gameId !== undefined && getGame(gameId)?.mergeMods === false;

  const note = (): string | undefined => {
    if (target === undefined) {
      return t("modOrder::noProfile");
    }
    if (separateFolders) {
      return t("modOrder::separateFolders");
    }
    if (error !== undefined) {
      return `${t("modOrder::failed", { replace: { error } })} ${t("modOrder::failedHint")}`;
    }
    if (rows === undefined) {
      return t("modOrder::waiting");
    }
    if (shown.length > 0) {
      return undefined;
    }
    if (wanted !== "" && rows.some(FILTERS[filter])) {
      return t("modOrder::emptySearch", { replace: { search: search.trim() } });
    }
    return {
      sharing: t("modOrder::emptySharing"),
      undecided: t("modOrder::emptyUndecided"),
      all: t("modOrder::emptyNone"),
    }[filter];
  };
  const message = note();

  const labels: Record<Filter, string> = {
    sharing: t("modOrder::filters::sharing"),
    undecided: t("modOrder::filters::undecided"),
    all: t("modOrder::filters::all"),
  };

  return (
    <Page
      active={props.active}
      data-testid="auraforge-mod-order"
      isFullWidth
      pageId={props.pageId}
      scrollable={false}
    >
      <PageHeader isFullWidth subtitle={t("modOrder::subtitle")} title={t("modOrder::title")} />

      <PageScroll isFullWidth>
        <div className="flex flex-col gap-4 px-6 py-5">
          {loadOrderPage !== undefined && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stroke-weak bg-surface-mid/60 px-4 py-3"
              data-testid="mod-order-plugins"
            >
              <Typography appearance="subdued" className="min-w-0" typographyType="body-sm">
                {t("modOrder::separate", { replace: { page: loadOrderPage.title } })}
              </Typography>

              <Button
                appearance="moderate"
                brand="neutral"
                size="sm"
                onClick={() => api.events.emit("show-main-page", loadOrderPage.id)}
              >
                {t("modOrder::openPage", { replace: { page: loadOrderPage.title } })}
              </Button>
            </div>
          )}

          {rows !== undefined && error === undefined && !separateFolders && (
            <div className="flex flex-wrap items-center gap-3">
              <Search
                className="w-64"
                label={t("modOrder::search")}
                placeholder={t("modOrder::search")}
                testId="mod-order-search"
                value={search}
                onChange={setSearch}
              />

              <div
                aria-label={t("modOrder::filters::label")}
                className="flex flex-wrap items-center gap-2"
                role="group"
              >
                {(Object.keys(FILTERS) as Filter[]).map((id) => (
                  <button
                    aria-pressed={filter === id}
                    className={joinClasses([
                      "flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
                      filter === id
                        ? "border-primary-500/60 bg-primary-500/20 text-primary-100"
                        : "border-stroke-weak text-neutral-moderate hover:bg-surface-mid",
                    ])}
                    data-testid={`mod-order-filter-${id}`}
                    key={id}
                    type="button"
                    onClick={() => setFilter(id)}
                  >
                    {labels[id]}

                    <span className={filter === id ? "text-primary-200" : "text-neutral-subdued"}>
                      {searched.filter(FILTERS[id]).length}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {message !== undefined && (
            <Typography appearance="subdued" data-testid="mod-order-note" typographyType="body-md">
              {message}
            </Typography>
          )}

          {message === undefined && target !== undefined && rows !== undefined && (
            <>
              <Edge icon="arrow_downward" text={t("modOrder::firstEdge")} />

              <ol className="flex flex-col gap-2" data-testid="mod-order-list">
                {shown.map((row) => (
                  <ModOrderRow
                    key={row.id}
                    last={rows.length}
                    names={names}
                    open={open === row.id}
                    row={row}
                    target={target}
                    onToggle={toggle}
                  />
                ))}
              </ol>

              <Edge icon="vertical_align_bottom" text={t("modOrder::lastEdge")} />

              {filter === "all" && (
                <Typography appearance="weak" className="px-3" typographyType="body-sm">
                  {t("modOrder::arbitrary")}
                </Typography>
              )}
            </>
          )}
        </div>
      </PageScroll>
    </Page>
  );
}
