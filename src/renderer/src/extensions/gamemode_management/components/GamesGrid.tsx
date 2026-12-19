import React from "react";

import type { IGameStored } from "../types/IGameStored";
import type { IGameSection } from "./GameCard";
import { GameCard } from "./GameCard";

interface IGamesGridProps {
  /** The store each game was detected on, by game id, for cards discovery hasn't labelled. */
  detectedStores?: Record<string, string>;
  games: IGameStored[];
  /** AuraForge: posters in a grid, or compact rows in one panel. */
  layout?: "tile" | "row";
  section: IGameSection;
  onRefreshGameInfo: (gameId: string) => PromiseLike<void>;
}

export const GamesGrid = ({
  detectedStores,
  games,
  layout = "tile",
  section,
  onRefreshGameInfo,
}: IGamesGridProps) => (
  <div
    className={
      layout === "row"
        ? "flex flex-col overflow-hidden rounded-xl border border-stroke-weak bg-surface-mid/60"
        : "grid-games"
    }
  >
    {games.map((game) => (
      <GameCard
        detectedStore={detectedStores?.[game.id]}
        game={game}
        layout={layout}
        key={game.id + "_" + (game.contributed ?? "official")}
        section={section}
        onRefreshGameInfo={onRefreshGameInfo}
      />
    ))}
  </div>
);
