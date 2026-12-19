import React from "react";
import { useTranslation } from "react-i18next";

import { joinClasses } from "@/ui/utils/joinClasses";

import type {
  IModsTableFilters,
  ModsTableStatus,
  ModsTableUpdateStatus,
} from "../../util/mods_table_filters/modsTableFilters";

/** A one-click filter over the Mods table, and the status and update filters it sets. */
export interface IModsQuickFilter {
  id: "all" | "installed" | "enabled" | "disabled" | "updates" | "uninstalled" | "issues";
  status: ModsTableStatus[];
  update: ModsTableUpdateStatus;
  /** Shows only the mods with a problem, such as an unresolved conflict; not saved to a view. */
  issues?: boolean;
}

/** AuraForge: the chips above the Mods table, in order. */
export const MODS_QUICK_FILTERS: readonly IModsQuickFilter[] = [
  { id: "all", status: [], update: "all" },
  { id: "installed", status: ["enabled", "disabled"], update: "all" },
  { id: "enabled", status: ["enabled"], update: "all" },
  { id: "disabled", status: ["disabled"], update: "all" },
  { id: "updates", status: [], update: "available" },
  { id: "uninstalled", status: ["uninstalled"], update: "all" },
  { id: "issues", status: [], update: "all", issues: true },
];

/** The chip the filters showing amount to, if one does; none when the Filter menu set more. */
export const activeQuickFilter = (
  filters: Pick<IModsTableFilters, "status" | "update">,
): IModsQuickFilter["id"] | undefined =>
  MODS_QUICK_FILTERS.find(
    ({ issues, status, update }) =>
      !issues &&
      update === filters.update &&
      status.length === filters.status.length &&
      status.every((value) => filters.status.includes(value)),
  )?.id;

export interface IModsQuickFiltersProps {
  /** How many mods each chip would show. */
  counts: Record<IModsQuickFilter["id"], number>;
  /** The chip the filters showing amount to, if one does. */
  active: IModsQuickFilter["id"] | undefined;
  /** Sets the status and update filters to a chip's. */
  onPick: (filter: IModsQuickFilter) => void;
}

/**
 * AuraForge: one row of chips, All, Installed, Enabled, Disabled, Updates and Not installed, each with how
 * many mods it shows, setting the table's status and update filters in one click. Not installed
 * and Issues show only while there are any, or while picked.
 */
export const ModsQuickFilters = ({ active, counts, onPick }: IModsQuickFiltersProps) => {
  const { t } = useTranslation("mod_management");
  const labels: Record<IModsQuickFilter["id"], string> = {
    all: t("quickFilters::all"),
    installed: t("quickFilters::installed"),
    enabled: t("quickFilters::enabled"),
    disabled: t("quickFilters::disabled"),
    updates: t("quickFilters::updates"),
    uninstalled: t("quickFilters::uninstalled"),
    issues: t("quickFilters::issues"),
  };

  return (
    <div
      aria-label={t("quickFilters::label")}
      className="flex flex-wrap items-center gap-2"
      data-testid="mods-quick-filters"
      role="group"
    >
      {MODS_QUICK_FILTERS.filter(
        (filter) =>
          (filter.id !== "uninstalled" && filter.id !== "issues") ||
          counts[filter.id] > 0 ||
          active === filter.id,
      ).map((filter) => {
        const on = active === filter.id;
        return (
          <button
            key={filter.id}
            aria-pressed={on}
            className={joinClasses([
              "flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
              on
                ? "border-primary-500/60 bg-primary-500/20 text-primary-100"
                : "border-stroke-weak text-neutral-moderate hover:bg-surface-mid",
            ])}
            data-testid={`mods-quick-filter-${filter.id}`}
            type="button"
            onClick={() => onPick(filter)}
          >
            {labels[filter.id]}
            <span className={on ? "text-primary-200" : "text-neutral-subdued"}>
              {counts[filter.id]}
            </span>
          </button>
        );
      })}
    </div>
  );
};
