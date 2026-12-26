import { VortexGameId } from "@vortex/shared";
import React, { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import { numericNexusGameId } from "@/extensions/analytics/mixpanel/numericGameId";
import type { IAvailableExtension } from "@/types/extensions";
import type { IState } from "@/types/IState";
import type { IButtonBrand } from "@/ui/components/button/Button";
import { Button } from "@/ui/components/button/Button";
import { GameListRow } from "@/ui/components/game_tile/GameListRow";
import { GameTile } from "@/ui/components/game_tile/GameTile";
import type { IIconSource } from "@/ui/components/icon/Icon";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { activeGameId } from "@/util/selectors";

import { MOD_TYPE as COLLECTION_TYPE } from "../../collections/constants";
import { useGameCardActions } from "../hooks/use_game_card_actions/useGameCardActions.hook";
import { Tiers } from "../tiered/types";
import type { GameSource } from "../types/GameSource";
import type { IGameStored } from "../types/IGameStored";
import { chooseGameCover, coverURL, gameCover, resetGameCover } from "../util/game_cover/gameCover";
import { gameArtURL } from "../util/gameArtURL";
import {
  createGamesPageTracker,
  PRIMARY_ACTION_BY_SECTION,
  type TileActionPlacement,
} from "../util/games_page_tracker/gamesPageTracker";
import { GameDetailsModal } from "./GameDetailsModal";
import { useSupportTier } from "./TierZeroIndicator";

/**
 * Which of the Games page's three sections the card sits in. One prop rather than a
 * flag each, so a card can't claim to be both added and detected.
 */
export type IGameSection = "added" | "detected" | "supported";

export interface IGameCardProps {
  /**
   * The store the detected-games response matched the game on, named until discovery
   * finds the game and names the store itself.
   */
  detectedStore?: string;
  /** A tile for a game nothing is registered for carries the catalog's extension for it */
  game: IGameStored & { extension?: IAvailableExtension };
  /** AuraForge: a poster, or one compact row in a list. */
  layout?: "tile" | "row";
  section: IGameSection;
  /**
   * AuraForge: an added game AuraForge can't reach, with why. Its lead action points the game
   * at its folder again instead of opening it.
   */
  unavailable?: { reason: string; onLocate: () => void };
  onRefreshGameInfo?: (gameId: string) => PromiseLike<void>;
}

/**
 * A game on the Games page: the tile, plus everything about this particular game that
 * has to come out of the store — its art, which storefront it came from, the actions
 * extensions registered for it, and the details dialog its menu opens.
 */
export const GameCard = ({
  detectedStore,
  game,
  layout = "tile",
  onRefreshGameInfo,
  section,
  unavailable,
}: IGameCardProps) => {
  const { t } = useTranslation();
  const { api } = useMainContext();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const isActive = useSelector((state: IState) => activeGameId(state) === game.id);
  const supportTier = useSupportTier(game);

  const showDetails = useCallback(() => setDetailsOpen(true), []);
  const closeDetails = useCallback(() => setDetailsOpen(false), []);

  // added games' lead action is an "Open", so they don't record an add origin
  const source: GameSource | undefined =
    section === "detected" ? "detected_list" : section === "supported" ? "all_games" : undefined;

  const discoveredStore = useSelector(
    (state: IState) => state.settings.gameMode.discovered[game.id]?.store,
  );
  // Discovery's store is the copy Vortex will manage, so it wins. A game whose extension
  // isn't installed hasn't been through discovery, which leaves the detected store.
  const store = discoveredStore ?? detectedStore;

  const tracker = useMemo(() => createGamesPageTracker(api), [api]);
  const reportAction = useCallback(
    (placement: TileActionPlacement, action: string) =>
      tracker.trackTileAction({
        section,
        layout: layout === "row" ? "list" : "grid",
        placement,
        action,
        game_id: numericNexusGameId(game.id),
        game_store: store ?? null,
      }),
    [game.id, layout, section, store, tracker],
  );
  const reportMenuAction = useCallback(
    (action: string) => reportAction("menu", action),
    [reportAction],
  );

  // Registered actions still know games as managed or unmanaged, the older split of this.
  const { menu, primary } = useGameCardActions(
    game.id,
    section === "added" ? "managed" : "unmanaged",
    showDetails,
    source,
    reportMenuAction,
    store,
    game.extension,
  );
  const name = game.name.replace(/\t/g, " ");

  // AuraForge: an added game can wear a cover the user picked, kept in AuraForge's folder.
  const coverPath = useSelector((state: IState) =>
    section === "added" ? gameCover(state, game.id) : undefined,
  );
  const imageUrl = gameArtURL(game, coverURL(coverPath));
  const coverActions: IMenuAction[] =
    section === "added" && unavailable === undefined
      ? [
          {
            label: t("Choose cover image..."),
            icon: "image",
            onClick: () => void chooseGameCover(api, VortexGameId(game.id)),
          },
          ...(coverPath === undefined
            ? []
            : [
                {
                  label: t("Reset cover"),
                  icon: "restart_alt" as const,
                  onClick: () => void resetGameCover(api, VortexGameId(game.id)),
                },
              ]),
        ]
      : [];
  const menuActions = coverActions.length > 0 ? [...menu, coverActions] : menu;

  const actions: Record<
    IGameSection,
    { brand: IButtonBrand; icon?: IIconSource; label: string; reveal: boolean }
  > = {
    added: { brand: "neutral", label: t("Open"), reveal: true },
    detected: { brand: "primary", icon: "add", label: t("Add game"), reveal: false },
    supported: { brand: "neutral", icon: "add", label: t("Manual add"), reveal: true },
  };

  const action = actions[section];

  // Open on an added game is a click on that game in the spine: the layout activates the
  // game when it has to and shows the page the game was last on. The tile only asks, since
  // the profile switch takes the Games page down with it, this tile included.
  const openGame = useCallback(
    () => api.events.emit("open-game", VortexGameId(game.id)),
    [api, game.id],
  );

  const runPrimary = section === "added" ? openGame : primary?.onClick;
  const onPrimary =
    runPrimary &&
    (() => {
      reportAction("primary", isActive ? "open_mods" : PRIMARY_ACTION_BY_SECTION[section]);
      runPrimary();
    });

  // AuraForge: an added game says how many mods it has and how many its profile enables,
  // collections aside, as the Mods page doesn't list them as mods.
  const modCount = useSelector((state: IState) =>
    section === "added"
      ? Object.values(state.persistent.mods?.[game.id] ?? {}).filter(
          (mod) => mod.type !== COLLECTION_TYPE,
        ).length
      : 0,
  );
  const enabledCount = useSelector((state: IState) => {
    if (section !== "added") {
      return 0;
    }
    const profileId = state.settings.profiles?.lastActiveProfile?.[game.id];
    const modState = profileId ? state.persistent.profiles?.[profileId]?.modState : undefined;
    return Object.entries(state.persistent.mods?.[game.id] ?? {}).filter(
      ([modId, mod]) => mod.type !== COLLECTION_TYPE && modState?.[modId]?.enabled,
    ).length;
  });
  // Named rather than `count`, which i18next takes for a plural and these strings have none.
  const details = section === "added" && (
    <>
      <div>
        {modCount === 0
          ? t("No mods yet")
          : t("{{mods}} mods · {{enabled}} enabled", {
              replace: { mods: modCount, enabled: enabledCount },
            })}
      </div>
      {isActive && <div className="font-semibold text-primary-200">{t("Active now")}</div>}
    </>
  );

  const primaryAction = unavailable ? (
    <Button
      appearance="strong"
      brand="primary"
      leftIcon="folder"
      size="sm"
      onClick={unavailable.onLocate}
    >
      {t("Set location")}
    </Button>
  ) : (
    onPrimary && (
      <Button
        appearance="strong"
        brand={action.brand}
        className={layout === "row" ? undefined : "w-full"}
        leftIcon={action.icon}
        size={layout === "row" ? "sm" : undefined}
        onClick={onPrimary}
      >
        {action.label}
      </Button>
    )
  );

  const detailsModal = detailsOpen && (
    <GameDetailsModal
      isOpen
      gameId={game.id}
      gameName={name}
      onClose={closeDetails}
      onRefreshGameInfo={onRefreshGameInfo}
    />
  );

  if (layout === "row") {
    return (
      <>
        <GameListRow
          imageUrl={imageUrl}
          menu={{ actions: menuActions, label: t("Game options") }}
          name={name}
          primaryAction={primaryAction}
          store={store}
          subtitle={
            unavailable?.reason ??
            (game.contributed === undefined
              ? undefined
              : t("Game supported by {{name}}", { replace: { name: game.contributed } }))
          }
        />
        {detailsModal}
      </>
    );
  }

  return (
    <>
      <GameTile
        highlighted={section === "detected"}
        imageUrl={imageUrl}
        supportTier={supportTier === Tiers.tier0 ? supportTier : undefined}
        menu={{ actions: menuActions, label: t("Game options") }}
        name={name}
        details={details}
        primaryAction={primaryAction}
        revealPrimaryAction={action.reveal}
        store={store}
        supportedBy={game.contributed}
      />

      {detailsModal}
    </>
  );
};
