import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";
import { TabBar } from "@/ui/components/tabs/TabBar";
import { TabButton } from "@/ui/components/tabs/TabButton";
import { TabPanel } from "@/ui/components/tabs/TabPanel";
import { TabProvider } from "@/ui/components/tabs/Tabs.context";
import { Typography } from "@/ui/components/typography/Typography";
import { joinClasses } from "@/ui/utils/joinClasses";

import { activeGameId } from "../../../profile_management/selectors";
import type {
  IRegisteredDetails,
  ModPropertiesTab,
  IModProperties,
} from "../../hooks/use_mod_properties/useModProperties.hook";
import { useModProperties } from "../../hooks/use_mod_properties/useModProperties.hook";
import {
  RegisteredModsVersionsProvider,
  useExternalDataVersions,
} from "../../hooks/use_registered_mods_columns/useRegisteredModsColumns.hook";
import type { IMod } from "../../types/IMod";
import type { IModWithState } from "../../types/IModProps";
import { ModPropertiesCard } from "../mod_properties_card/ModPropertiesCard";
import { ModPropertySection } from "../mod_property_section/ModPropertySection";
import { ModStatusCard, nexusPage } from "../mod_status_card/ModStatusCard";

interface IModPropertiesPanelProps {
  /** The selected mods, whose properties it works out and shows. */
  mods: IModWithState[];
  /** The collections each mod is in, by mod id. */
  memberships: { [modId: string]: IMod[] };
  /** The fields extensions registered for the legacy details pane. */
  registered: IRegisteredDetails;
  /** Classes for its frame, which the page sizes and places. */
  className?: string;
  /**
   * AuraForge: given while it floats over the table as a drawer, closes it, from its close button
   * or Escape.
   */
  onClose?: () => void;
}

const TABS: ModPropertiesTab[] = ["general", "advanced"];

/** Where Escape already means something: a text field, or a menu, list box or dialog open in it. */
const ownsEscape = (target: Element) =>
  !!target.closest(
    'input:not([type="checkbox"], [type="radio"], [type="button"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="dialog"]',
  );

/**
 * AuraForge: Escape in the panel, outside a field or open menu, hands focus back to the table it
 * sits beside, its selection kept, with the selected row scrolled into view.
 */
const returnToTable = (event: React.KeyboardEvent<HTMLElement>, onClose?: () => void) => {
  if (
    event.key !== "Escape" ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    ownsEscape(event.target as Element)
  ) {
    return;
  }
  const table = event.currentTarget.closest(".nxm-table-aside")?.parentElement;
  if (!(table instanceof HTMLElement)) {
    return;
  }
  event.preventDefault();
  table.focus({ preventScroll: true });
  table.querySelector('[role="row"][aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  onClose?.();
};

/** Its fixed header, its gutter lined up with its scroll area's, with room for focus rings. */
const HEADER_CLASSES =
  "-mt-1 mr-1.5 flex shrink-0 scrollbar-gutter-stable overflow-hidden pt-1 pr-1.5 pb-4 pl-5";

/** Where its contents scroll and fade out at the foot, as Browse's mod details do. */
const SCROLL_CLASSES =
  "mr-1.5 min-h-0 flex-1 scrollbar-gutter-stable overflow-y-auto scroll-fade pr-1.5 pb-9 pl-5 scroll-fade-9";

/** The sections on a tab, ruled off from each other. */
const sectionsOn = (properties: IModProperties, tab: ModPropertiesTab) =>
  properties.sections
    .filter((section) => section.tab === tab)
    .map((section) => <ModPropertySection key={section.id} section={section} />);

/**
 * The selected mods' properties, beside the new Mods table, some of them to change. One mod's are
 * on two tabs: General, headed by its card, and Advanced, left out while it has nothing. Several
 * mods show their count and what they can all change, and none an empty state. The tab the user
 * picked stays as the selection changes, falling back to General where it's gone; switching tabs
 * starts the new one at its top.
 */
export const ModPropertiesPanel = ({
  mods,
  memberships,
  registered,
  className,
  onClose,
}: IModPropertiesPanelProps) => {
  const { t } = useTranslation("mod_management");
  const gameId = useSelector(activeGameId);
  const { detailsOnly, values } = registered;
  // Its extension fields that aren't columns are worked out again as it opens, before they're
  // drawn, as no one heard of a change to their data while it was closed, nor since the table
  // stopped showing one as a column; quietly, as the table doesn't show them.
  useState(() => detailsOnly.forEach(({ id }) => values.invalidate(id, { quietly: true })));
  // Worked out here, only while the panel is mounted, as it reads a mod's INI edits from disk and
  // each change re-renders only the panel, not the table.
  const properties = useModProperties(mods, memberships, registered);
  // The data outside the mods of those fields, which the table doesn't hear of, listened for only
  // while it's open. A change draws only the panel again, not telling the table, which doesn't
  // show them. It's only ever beside the new table.
  const versions = useExternalDataVersions(detailsOnly, true, values, true);
  const [picked, setPicked] = useState<ModPropertiesTab>("general");
  const tabScrollRef = useRef<HTMLDivElement>(null);

  // Each written out, so the strings can be found.
  const tabLabels: Record<ModPropertiesTab, string> = {
    general: t("modsTable::properties::general"),
    advanced: t("modsTable::properties::advanced"),
  };

  const tabs = TABS.filter(
    (id) =>
      (id === "general" && properties.card !== undefined) ||
      properties.sections.some((section) => section.tab === id),
  );
  const tab = tabs.includes(picked) ? picked : "general";

  const body = () => {
    if (properties.count === 0) {
      return (
        <div className={SCROLL_CLASSES} data-testid="mod-properties-empty">
          <div className="mx-auto flex flex-col items-center gap-y-2 py-8">
            <Icon className="text-neutral-weak" name="info" size="lg" />

            <Typography appearance="weak" as="div" className="text-center font-medium">
              {t("modsTable::properties::noSelection")}
            </Typography>
          </div>
        </div>
      );
    }

    // What they can all change, under their count: there's no card or tab to tell them apart.
    if (properties.count > 1) {
      return (
        <>
          <div className={joinClasses([HEADER_CLASSES, "items-center"])}>
            <Typography appearance="moderate" data-testid="mod-properties-count">
              {t("modsTable::properties::count", { count: properties.count })}
            </Typography>
          </div>

          {/* General's then Advanced's, in one run, as there are no tabs to put them on. */}
          <div className={SCROLL_CLASSES} data-testid="mod-properties-scroll-area">
            <div className="flex flex-col divide-y divide-stroke-weak">
              {sectionsOn(properties, "general")}
              {sectionsOn(properties, "advanced")}
            </div>
          </div>
        </>
      );
    }

    return (
      <TabProvider
        tab={tab}
        tabListId="mod-properties"
        tabType="secondary"
        onSetSelectedTab={(next) => {
          setPicked(next as ModPropertiesTab);
          if (tabScrollRef.current) {
            tabScrollRef.current.scrollTop = 0;
          }
        }}
      >
        <div className={joinClasses([HEADER_CLASSES, "items-center"])}>
          <TabBar className="min-w-0 flex-1">
            {tabs.map((id) => (
              <TabButton
                // Picked out from the panel, whose colour a selected secondary tab otherwise takes.
                className="aria-selected:bg-surface-translucent-low aria-selected:text-neutral-strong"
                key={id}
                name={tabLabels[id]}
                panelId={id}
              />
            ))}
          </TabBar>
        </div>

        <div className={SCROLL_CLASSES} data-testid="mod-properties-scroll-area" ref={tabScrollRef}>
          {tabs.map((id) => (
            <TabPanel className="flex flex-col divide-y divide-stroke-weak" id={id} key={id}>
              {id === "general" && !!properties.card && (
                <div className="pb-4">
                  <ModPropertiesCard
                    card={properties.card}
                    nexusPage={mods.length === 1 ? nexusPage(mods[0], gameId) : undefined}
                  />
                </div>
              )}

              {/* AuraForge: what the mod's in and what to do about it, under its card. */}
              {id === "general" && mods.length === 1 && <ModStatusCard mod={mods[0]} />}

              {sectionsOn(properties, id)}
            </TabPanel>
          ))}
        </div>
      </TabProvider>
    );
  };

  return (
    <aside
      aria-label={t("modsTable::properties::label")}
      className={joinClasses(["relative flex min-h-0 flex-col", className])}
      data-testid="mod-properties-panel"
      onKeyDown={(event) => returnToTable(event, onClose)}
    >
      {!!onClose && (
        <div className="absolute top-0 right-3 z-10">
          <Button
            appearance="weak"
            aria-label={t("modsTable::properties::close")}
            brand="neutral"
            data-testid="mod-properties-close"
            leftIcon="close"
            size="sm"
            onClick={onClose}
          />
        </div>
      )}
      <RegisteredModsVersionsProvider versions={versions}>{body()}</RegisteredModsVersionsProvider>
    </aside>
  );
};
