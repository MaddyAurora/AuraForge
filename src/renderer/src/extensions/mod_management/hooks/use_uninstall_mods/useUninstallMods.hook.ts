import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { useMainContext } from "@/contexts";
import { activeGameId } from "@/util/selectors";

import { confirmWithoutArchive } from "../../util/mod_archives/downloadArchives";
import { uninstallMods } from "../../util/uninstall_mods/uninstallMods";

/**
 * Uninstalls the given mods from the active game, keeping their archives so they can be installed
 * again: the legacy table's "Uninstalled" status, for the mods it's asked about. Asks first when an
 * archive is gone already. Resolves to whether they were uninstalled.
 */
export const useUninstallMods = () => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();

  return useCallback(
    async (modIds: string[]) => {
      const gameId = activeGameId(api.getState());
      return (
        (await confirmWithoutArchive(api, gameId, modIds, t)) && uninstallMods(api, gameId, modIds)
      );
    },
    [api, t],
  );
};
