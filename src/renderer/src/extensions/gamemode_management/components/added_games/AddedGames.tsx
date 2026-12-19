import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useMainContext } from "@/contexts";
import { Listing } from "@/ui/components/listing/Listing";
import { Picker } from "@/ui/components/picker/Picker";

import type { IGameStored } from "../../types/IGameStored";
import { createGamesPageTracker } from "../../util/games_page_tracker/gamesPageTracker";
import { GamesGrid } from "../GamesGrid";
import { Section } from "../section/Section";

interface IAddedGamesProps {
  games: IGameStored[];
  count: string;
  filtering: boolean;
  sortOrder: string;
  onBrowseGameLocation: (gameId: string) => PromiseLike<void>;
  onRefreshGameInfo: (gameId: string) => PromiseLike<void>;
  onSortChange: (order: string) => void;
}

/** The games being managed: the ones a profile has been set up for. */
export const AddedGames = ({
  count,
  filtering,
  games,
  sortOrder,
  onRefreshGameInfo,
  onSortChange,
}: IAddedGamesProps) => {
  const { t } = useTranslation();
  const { api } = useMainContext();
  const tracker = useMemo(() => createGamesPageTracker(api), [api]);

  return (
    <Section
      actions={
        <Picker
          button={{ appearance: "subdued", size: "sm" }}
          options={[
            { label: t("Name A-Z"), value: "alphabetical" },
            { label: t("Recently used"), value: "recentlyused" },
          ]}
          value={sortOrder}
          onChange={(value) => {
            // the picker also answers a re-pick of the current order
            if (value === sortOrder) {
              return;
            }
            onSortChange(value);
            tracker.trackSortChanged({ section: "added", sort: value });
          }}
        />
      }
      count={count}
      description={t("The games AuraForge manages mods for.")}
      title={t("Your games")}
    >
      <Listing
        entityCount={games.length}
        noResultsMessage={
          filtering
            ? t("Try adjusting your search terms.")
            : t("Add an installed game to start managing its mods.")
        }
        noResultsTitle={filtering ? t("No games found") : t("No games managed yet")}
      >
        {/* AuraForge: the games being managed are always posters, whatever the layout. */}
        <GamesGrid games={games} section="added" onRefreshGameInfo={onRefreshGameInfo} />
      </Listing>
    </Section>
  );
};
