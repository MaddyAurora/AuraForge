import React, { type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Image } from "@/ui/components/image/Image";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { Typography } from "@/ui/components/typography/Typography";

import { STORES, titleCase } from "./GameTile";

export interface IGameListRowProps {
  imageUrl?: string;
  menu?: { actions: IMenuAction[][]; label: string };
  name: string;
  primaryAction?: ReactNode;
  store?: string;
  /** Said under the name in place of the store, such as who supports the game. */
  subtitle?: string;
}

/**
 * AuraForge: a game as one compact row, for a list where a poster each would crowd the page:
 * a small cover, the name and where it was found, and the one thing to do with it.
 */
export const GameListRow = ({
  imageUrl,
  menu,
  name,
  primaryAction,
  store,
  subtitle,
}: IGameListRowProps) => {
  const { t } = useTranslation();
  const storeLabel = store === undefined ? undefined : (STORES[store]?.label ?? titleCase(store));

  return (
    <div
      className="flex items-center gap-x-3 px-4 py-2.5 not-last:border-b not-last:border-stroke-weak"
      data-testid="game-list-row"
    >
      <Image
        alt=""
        aria-hidden
        className="h-12 w-9 shrink-0 overflow-hidden rounded-sm"
        decoding="async"
        fit="cover"
        imageType="game"
        loading="lazy"
        src={imageUrl}
      />

      <div className="min-w-0 flex-1">
        <Typography as="div" className="truncate font-semibold">
          {name}
        </Typography>

        {!!(subtitle ?? storeLabel) && (
          <Typography appearance="subdued" as="div" typographyType="body-sm">
            {subtitle ?? t("Found in {{store}}", { replace: { store: storeLabel } })}
          </Typography>
        )}
      </div>

      {primaryAction}

      {!!menu && (
        <Popover className="relative">
          {({ open }) => (
            <>
              <Tooltip content={t("More")} disabled={open} placement="top">
                <PopoverButton
                  appearance="subdued"
                  aria-haspopup="menu"
                  aria-label={menu.label}
                  brand="neutral"
                  leftIcon="more_vert"
                  size="sm"
                />
              </Tooltip>

              <PopoverPanel className="nxm-popover-panel-dropdown">
                {({ close }) => (
                  <PopoverMenu actions={menu.actions} label={menu.label} onSelect={close} />
                )}
              </PopoverPanel>
            </>
          )}
        </Popover>
      )}
    </div>
  );
};
