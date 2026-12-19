import { VortexGameId } from "@vortex/shared";
import React, { type FC, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import { setOpenMainPage } from "@/actions";
import { usePagesContext, useWindowContext } from "@/contexts";
import { activeProfile as activeProfileSelector } from "@/extensions/profile_management/selectors";
import { Icon } from "@/ui/components/icon/Icon";
import { TooltipDelayGroup } from "@/ui/components/tooltip/TooltipDelayGroup";
import { joinClasses } from "@/ui/utils/joinClasses";
import { getIcon } from "@/views/components/icon_map/iconMap";
import { GameActions } from "@/views/layout/menu/components/game_actions/GameActions";
import { MenuButton } from "@/views/layout/menu/components/MenuButton";
import { ToolsProvider } from "@/views/layout/menu/context/ToolsContext";

import type { IMainPage } from "../../../types/IMainPage";
import type { IGameStored } from "../../../types/IState";
import { discovered as discoveredGamesSelector } from "../../../util/selectors";
import { Notifications } from "../Spine/notifications/Notifications";
import { useSpineContext } from "../Spine/SpineContext";
import { formatGameDisplayName, getGameImageUrls, useGameImage } from "../Spine/utils";
import { useManagedGames } from "./useManagedGames";

/** Tools for working on AuraForge itself, kept out of the way under Developer. */
const DEVELOPER_PAGES = new Set(["Design System", "Benchmarks", "Plan"]);

const AuraMark: FC = () => (
  <svg
    aria-hidden="true"
    fill="none"
    height="18"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
    width="18"
  >
    <path d="M12 2 4 7v10l8 5 8-5V7z" />
    <path d="m12 7-4 2.5v5L12 17l4-2.5v-5z" />
  </svg>
);

const GameCover: FC<{ game: IGameStored; size: string }> = ({ game, size }) => {
  const discovery = useSelector(discoveredGamesSelector)[game.id];
  const { cacheKey, sources, preferred } = getGameImageUrls(game, discovery);
  const { src, exhausted, onError, onLoad } = useGameImage(cacheKey, sources, preferred);
  const name = formatGameDisplayName(game.name);

  return (
    <span
      aria-hidden="true"
      className={joinClasses([
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-high text-sm font-bold",
        size,
      ])}
    >
      {exhausted ? (
        name.charAt(0).toUpperCase()
      ) : (
        <img
          alt=""
          className="absolute inset-0 size-full object-cover"
          src={src}
          onError={onError}
          onLoad={onLoad}
        />
      )}
    </span>
  );
};

const SectionLabel: FC<{ children: string }> = ({ children }) => {
  const { menuIsCollapsed } = useWindowContext();
  if (menuIsCollapsed) {
    return <div className="mx-2 my-2 border-t border-stroke-weak" />;
  }
  return (
    <div className="px-3 pt-4 pb-1.5 text-xs font-semibold tracking-widest text-neutral-weak uppercase">
      {children}
    </div>
  );
};

/** The game card at the top: shows the active game and opens a list to switch to another. */
const GameSwitcher: FC = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const { menuIsCollapsed } = useWindowContext();
  const { selectGame } = useSpineContext();
  const games = useManagedGames();
  const profile = useSelector(activeProfileSelector);
  const [open, setOpen] = useState(false);
  const active = games.find((game) => game.id === profile?.gameId);

  const pick = (gameId: string) => {
    setOpen(false);
    selectGame(VortexGameId(gameId));
  };

  return (
    <div className="flex flex-col gap-1" data-testid="aura-game-switcher">
      <button
        aria-expanded={open}
        className="flex items-center gap-x-3 rounded-xl border border-stroke-weak bg-surface-low p-2 text-left transition-colors hover:bg-surface-mid"
        title={menuIsCollapsed ? (active?.name ?? t("Choose a game")) : undefined}
        onClick={() => setOpen(!open)}
      >
        {active ? (
          <GameCover game={active} size="size-9" />
        ) : (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-high">
            <Icon name="sports_esports" size="sm" />
          </span>
        )}

        {!menuIsCollapsed && (
          <>
            <span className="min-w-0 grow">
              <span className="block truncate text-sm font-semibold text-neutral-strong">
                {active ? formatGameDisplayName(active.name) : t("Choose a game")}
              </span>
              {profile && active && (
                <span className="block truncate text-xs text-neutral-subdued">{profile.name}</span>
              )}
            </span>
            <Icon className="shrink-0 text-neutral-subdued" name="unfold_more" size="sm" />
          </>
        )}
      </button>

      {open && (
        <div
          className="flex flex-col gap-0.5 rounded-xl border border-stroke-weak bg-surface-low p-1"
          role="menu"
        >
          {games.map((game) => (
            <button
              className={joinClasses([
                "flex items-center gap-x-2.5 rounded-lg p-1.5 text-left text-sm transition-colors hover:bg-surface-mid",
                game.id === active?.id ? "text-primary-200" : "text-neutral-moderate",
              ])}
              key={game.id}
              role="menuitem"
              title={formatGameDisplayName(game.name)}
              onClick={() => pick(game.id)}
            >
              <GameCover game={game} size="size-7" />
              {!menuIsCollapsed && (
                <span className="truncate">{formatGameDisplayName(game.name)}</span>
              )}
            </button>
          ))}

          <button
            className="flex items-center gap-x-2.5 rounded-lg p-1.5 text-left text-sm text-neutral-subdued transition-colors hover:bg-surface-mid"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              dispatch(setOpenMainPage("Games", false));
            }}
          >
            <span className="flex size-7 shrink-0 items-center justify-center">
              <Icon name="add" size="sm" />
            </span>
            {!menuIsCollapsed && t("All games")}
          </button>
        </div>
      )}
    </div>
  );
};

/**
 * AuraForge's one sidebar, in place of Vortex's game rail and page menu: the game switcher,
 * this game's pages, then the app's, with Play and the game's tools at the foot.
 */
export const AuraSidebar: FC = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const { menuIsCollapsed } = useWindowContext();
  const { mainPage } = usePagesContext();
  const { gamePages, homePages, selectDownloads } = useSpineContext();
  const profile = useSelector(activeProfileSelector);
  const gameId = profile?.gameId;
  const [developerOpen, setDeveloperOpen] = useState(false);

  const appPages = homePages.filter((page) => !DEVELOPER_PAGES.has(page.id));
  const developerPages = homePages.filter((page) => DEVELOPER_PAGES.has(page.id));

  const pageButton = (page: IMainPage) => (
    <MenuButton
      Badge={page.menuBadge}
      icon={page.menuIcon ?? getIcon(page.icon)}
      isActive={mainPage === page.id}
      key={page.id}
      onClick={() => {
        if (mainPage === page.id) {
          page.onReset?.();
        } else {
          dispatch(setOpenMainPage(page.id, false));
        }
      }}
    >
      {t(page.title, { ns: page.namespace })}
    </MenuButton>
  );

  return (
    <ToolsProvider>
      <TooltipDelayGroup
        as="nav"
        aria-label={t("Main")}
        className={joinClasses([
          "flex shrink-0 flex-col border-r border-stroke-weak bg-surface-base transition-[width]",
          menuIsCollapsed ? "w-18" : "w-60",
        ])}
        data-testid="aura-sidebar"
      >
        <div className="flex min-h-0 grow flex-col overflow-y-auto px-3 pt-3 pb-2">
          <div
            className={joinClasses("flex items-center gap-x-2.5 pb-4", {
              "justify-center": menuIsCollapsed,
              "px-1": !menuIsCollapsed,
            })}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary-700 bg-primary-950 text-primary-200">
              <AuraMark />
            </span>
            {!menuIsCollapsed && (
              <span className="text-lg font-bold tracking-tight text-neutral-strong">
                AuraForge
              </span>
            )}
          </div>

          <GameSwitcher />

          {gameId !== undefined && (
            <>
              <SectionLabel>{t("This game")}</SectionLabel>
              <div className="flex flex-col gap-y-0.5">
                {gamePages.map(pageButton)}
                <MenuButton
                  icon="download"
                  isActive={mainPage === "Downloads"}
                  onClick={() => selectDownloads(gameId)}
                >
                  {t("Downloads")}
                </MenuButton>
              </div>
            </>
          )}

          <SectionLabel>{t("App")}</SectionLabel>
          <div className="flex flex-col gap-y-0.5">
            {appPages.map(pageButton)}
            {gameId === undefined && (
              <MenuButton
                icon="download"
                isActive={mainPage === "Downloads"}
                onClick={() => selectDownloads()}
              >
                {t("Downloads")}
              </MenuButton>
            )}
          </div>

          {developerPages.length > 0 && (
            <div className="mt-2 flex flex-col gap-y-0.5">
              <button
                aria-expanded={developerOpen}
                className="flex items-center gap-x-1 px-3 pt-3 pb-1 text-xs font-semibold tracking-widest text-neutral-weak uppercase hover:text-neutral-subdued"
                onClick={() => setDeveloperOpen(!developerOpen)}
              >
                <Icon name={developerOpen ? "keyboard_arrow_down" : "chevron_right"} size="xs" />
                {!menuIsCollapsed && t("Developer")}
              </button>
              {developerOpen && developerPages.map(pageButton)}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-y-3 px-3 pt-2 pb-3">
          <div
            className={joinClasses(["flex", menuIsCollapsed ? "justify-center" : "justify-start"])}
          >
            <Notifications />
          </div>
          <GameActions />
        </div>
      </TooltipDelayGroup>
    </ToolsProvider>
  );
};
