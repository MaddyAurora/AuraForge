import { useMemo } from "react";
import { useSelector } from "react-redux";

import type { IGameStored } from "../../../types/IState";
import {
  discovered as discoveredGamesSelector,
  knownGames as knownGamesSelector,
  profiles as profilesSelector,
} from "../../../util/selectors";

/** Games with a profile and a discovered, visible install: the ones the sidebar can switch to. */
export const useManagedGames = (): IGameStored[] => {
  const knownGames = useSelector(knownGamesSelector);
  const discoveredGames = useSelector(discoveredGamesSelector);
  const allProfiles = useSelector(profilesSelector);

  return useMemo(() => {
    const withProfile = new Set(Object.values(allProfiles).map((profile) => profile.gameId));
    return knownGames.filter((game) => {
      const discovery = discoveredGames[game.id];
      return (
        withProfile.has(game.id) && discovery?.path !== undefined && discovery?.hidden !== true
      );
    });
  }, [knownGames, discoveredGames, allProfiles]);
};
