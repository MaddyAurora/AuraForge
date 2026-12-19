import React from "react";
import { useTranslation } from "react-i18next";

import type { IGameStored } from "../../types/IGameStored";
import { GamesGrid } from "../GamesGrid";
import { Section } from "../section/Section";

interface IUnavailableGamesProps {
  count: string;
  games: IGameStored[];
  /** Why each game can't be managed, said under its name. */
  reasons: Record<string, string>;
  onBrowseGameLocation: (gameId: string) => PromiseLike<void>;
  onRefreshGameInfo: (gameId: string) => PromiseLike<void>;
}

/**
 * AuraForge: added games AuraForge can't reach right now, apart from the ones it can, each with
 * why and a way to point it at the game again. Nothing is shown while every game is reachable.
 */
export const UnavailableGames = ({
  count,
  games,
  reasons,
  onBrowseGameLocation,
  onRefreshGameInfo,
}: IUnavailableGamesProps) => {
  const { t } = useTranslation();

  if (games.length === 0) {
    return null;
  }

  return (
    <Section
      count={count}
      description={t(
        "Games you've added that AuraForge can't find right now. Their mods and profiles are kept.",
      )}
      testId="unavailable-games"
      title={t("Unavailable")}
    >
      <GamesGrid
        games={games}
        layout="row"
        section="added"
        unavailableReasons={reasons}
        onBrowseGameLocation={onBrowseGameLocation}
        onRefreshGameInfo={onRefreshGameInfo}
      />
    </Section>
  );
};
