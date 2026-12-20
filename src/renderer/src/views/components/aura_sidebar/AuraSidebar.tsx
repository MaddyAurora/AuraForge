import { VortexGameId } from "@vortex/shared";
import React, { type FC, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import { setOpenMainPage } from "@/actions";
import { usePagesContext, useWindowContext } from "@/contexts";
import { coverURL, gameCover } from "@/extensions/gamemode_management/util/game_cover/gameCover";
import { useDeployMods } from "@/extensions/mod_management/hooks/useDeployMods.hook";
import { activeProfile as activeProfileSelector } from "@/extensions/profile_management/selectors";
import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";
import { TooltipDelayGroup } from "@/ui/components/tooltip/TooltipDelayGroup";
import { joinClasses } from "@/ui/utils/joinClasses";
import { getIcon } from "@/views/components/icon_map/iconMap";
import { GameActions } from "@/views/layout/menu/components/game_actions/GameActions";
import { MenuButton } from "@/views/layout/menu/components/MenuButton";
import { ToolsProvider } from "@/views/layout/menu/context/ToolsContext";

import type { IMainPage } from "../../../types/IMainPage";
import type { IGameStored, IState } from "../../../types/IState";
import { discovered as discoveredGamesSelector } from "../../../util/selectors";
import { Notifications } from "../Spine/notifications/Notifications";
import { useSpineContext } from "../Spine/SpineContext";
import { formatGameDisplayName, getGameImageUrls, useGameImage } from "../Spine/utils";
import { useManagedGames } from "./useManagedGames";
import { type IModCount, useModCounts } from "./useModCounts";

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
  const cover = useSelector((state: IState) => coverURL(gameCover(state, game.id)));
  const { cacheKey, sources, preferred } = getGameImageUrls(game, discovery, cover);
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
    <div className="px-3 pt-3 pb-1 text-xs font-semibold tracking-widest text-neutral-weak uppercase">
      {children}
    </div>
  );
};

/** "6/8 enabled", short enough for the card at 1,000 mods; nothing for a game without mods. */
const enabledLabel = (t: (text: string, options?: object) => string, count?: IModCount) =>
  count === undefined
    ? undefined
    : t("{{enabled}}/{{total}} enabled", {
        replace: { enabled: count.enabled, total: count.total },
      });

/**
 * The game card at the top: shows the active game, its profile and how many mods are enabled,
 * and opens a list to switch to another. Leaving a game with changes still to deploy asks first.
 */
const GameSwitcher: FC = () => {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const { menuIsCollapsed } = useWindowContext();
  const { selectGame } = useSpineContext();
  const games = useManagedGames();
  const profile = useSelector(activeProfileSelector);
  const [open, setOpen] = useState(false);
  // the game picked while the active one still has changes to deploy
  const [leavingFor, setLeavingFor] = useState<string | undefined>(undefined);
  const active = games.find((game) => game.id === profile?.gameId);
  const counts = useModCounts();
  const { needToDeploy, autoDeploy, deploy } = useDeployMods();

  const close = () => {
    setOpen(false);
    setLeavingFor(undefined);
  };
  const switchTo = (gameId: string) => {
    close();
    selectGame(VortexGameId(gameId));
  };
  const pick = (gameId: string) => {
    if (active !== undefined && gameId !== active.id && needToDeploy && !autoDeploy) {
      setLeavingFor(gameId);
      return;
    }
    switchTo(gameId);
  };
  const activeName = active ? formatGameDisplayName(active.name) : "";

  return (
    <div className="flex flex-col gap-1" data-testid="aura-game-switcher">
      <button
        aria-expanded={open}
        className="flex items-center gap-x-3 rounded-xl border border-stroke-weak bg-surface-low p-2 text-left transition-colors hover:bg-surface-mid"
        title={menuIsCollapsed ? (active?.name ?? t("Choose a game")) : undefined}
        onClick={() => (open ? close() : setOpen(true))}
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
                <>
                  <span className="block truncate text-xs text-neutral-subdued">
                    {profile.name}
                  </span>
                  {counts[active.id] !== undefined && (
                    <span className="block truncate text-xs text-neutral-subdued">
                      {enabledLabel(t, counts[active.id])}
                    </span>
                  )}
                </>
              )}
            </span>
            <Icon className="shrink-0 text-neutral-subdued" name="unfold_more" size="sm" />
          </>
        )}
      </button>

      {open && leavingFor !== undefined && (
        <div
          className="flex flex-col gap-2 rounded-xl border border-warning-weak bg-surface-low p-3 text-xs"
          data-testid="aura-switch-pending"
          role="alertdialog"
          aria-label={t("Changes waiting to deploy")}
        >
          <span className="font-semibold text-neutral-strong">
            {t("{{game}} has changes waiting to deploy", { replace: { game: activeName } })}
          </span>
          <span className="text-neutral-subdued">
            {t("They'll still be waiting when you come back.")}
          </span>
          <div className="flex flex-wrap gap-1.5">
            <Button
              appearance="strong"
              brand="warning"
              size="sm"
              onClick={() => {
                close();
                deploy();
              }}
            >
              {t("Deploy first")}
            </Button>
            <Button
              appearance="subdued"
              brand="neutral"
              size="sm"
              onClick={() => switchTo(leavingFor)}
            >
              {t("Switch anyway")}
            </Button>
          </div>
        </div>
      )}

      {open && leavingFor === undefined && (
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
                <span className="min-w-0">
                  <span className="block truncate">{formatGameDisplayName(game.name)}</span>
                  {counts[game.id] !== undefined && (
                    <span className="block truncate text-xs text-neutral-subdued">
                      {enabledLabel(t, counts[game.id])}
                    </span>
                  )}
                </span>
              )}
            </button>
          ))}

          <button
            className="flex items-center gap-x-2.5 rounded-lg p-1.5 text-left text-sm text-neutral-subdued transition-colors hover:bg-surface-mid"
            role="menuitem"
            onClick={() => {
              close();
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
        <div className="flex min-h-0 grow [scrollbar-width:none] flex-col overflow-y-auto px-3 pt-3 pb-2">
          <div
            className={joinClasses("flex items-center gap-x-2.5 pb-3", {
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
            <div className="mt-1 flex flex-col gap-y-0.5">
              <button
                aria-expanded={developerOpen}
                className="flex items-center gap-x-1 px-3 pt-2 pb-1 text-xs font-semibold tracking-widest text-neutral-weak uppercase hover:text-neutral-subdued"
                onClick={() => setDeveloperOpen(!developerOpen)}
              >
                <Icon name={developerOpen ? "keyboard_arrow_down" : "chevron_right"} size="xs" />
                {!menuIsCollapsed && t("Developer")}
              </button>
              {developerOpen && developerPages.map(pageButton)}
            </div>
          )}
        </div>

        {/* AuraForge: the bell shares Play's row while the sidebar is open, so the pages above
            keep that room; folded, there's no room beside Play, so it sits above it. */}
        <div
          className={joinClasses([
            "flex px-3 pt-2 pb-3",
            menuIsCollapsed ? "flex-col items-center gap-y-3" : "items-end gap-x-2",
          ])}
          data-testid="aura-sidebar-footer"
        >
          <div className="flex shrink-0 justify-center">
            <Notifications />
          </div>
          <div className="flex min-w-0 grow justify-center">
            <GameActions />
          </div>
        </div>
      </TooltipDelayGroup>
    </ToolsProvider>
  );
};
