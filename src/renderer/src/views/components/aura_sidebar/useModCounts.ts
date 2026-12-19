import { useMemo } from "react";
import { shallowEqual, useSelector } from "react-redux";

import type { IState } from "../../../types/IState";

export interface IModCount {
  enabled: number;
  total: number;
}

/**
 * AuraForge: how many mods each game has, and how many its last active profile enables, for
 * the game switcher. Games with no mods are left out.
 */
export const useModCounts = (): Record<string, IModCount> => {
  const mods = useSelector((state: IState) => state.persistent?.mods ?? {});
  const profiles = useSelector((state: IState) => state.persistent?.profiles ?? {});
  const lastActive = useSelector(
    (state: IState) => state.settings?.profiles?.lastActiveProfile ?? {},
    shallowEqual,
  );

  return useMemo(() => {
    const counts: Record<string, IModCount> = {};
    for (const [gameId, gameMods] of Object.entries(mods)) {
      const modIds = Object.keys(gameMods ?? {});
      if (modIds.length === 0) {
        continue;
      }
      const modState = profiles[lastActive[gameId]]?.modState ?? {};
      counts[gameId] = {
        enabled: modIds.filter((id) => modState[id]?.enabled === true).length,
        total: modIds.length,
      };
    }
    return counts;
  }, [mods, profiles, lastActive]);
};
