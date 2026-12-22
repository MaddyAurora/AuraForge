import type { VortexGameId } from "@vortex/shared";
import { parseError } from "@vortex/shared";
import type { VortexErrorKind } from "@vortex/shared/errors";
import type { TFunction } from "i18next";

import { setDownloadInstalled } from "@/extensions/download_management/actions/state";
import { downloadNexusFile } from "@/extensions/nexus_integration/util/download_and_install/downloadAndInstall";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { AlreadyDownloaded } from "@/util/CustomErrors";
import { batchDispatch } from "@/util/util";

import { setModArchiveId } from "../../actions/mods";
import { modsForGame } from "../../selectors";
import modName from "../modName";
import { hasArchive, missingArchive, nexusSource } from "./modArchives";

const CANCELED_KINDS: VortexErrorKind[] = ["user-canceled", "process-canceled"];

/** The files being downloaded again, so a second click doesn't start another. */
const pending = new Set<string>();

/**
 * Gives a finished download to the installed mods it's the missing archive of, so they can be
 * installed again from it and it isn't listed as a mod of its own.
 */
export const linkArchive = (api: IExtensionApi, downloadId: string): void => {
  const state = api.getState();
  const download = state.persistent.downloads.files?.[downloadId];
  const ids = download?.modInfo?.nexus?.ids;
  if (download?.state !== "finished" || ids?.modId === undefined || ids?.fileId === undefined) {
    return;
  }

  const actions = Object.keys(state.persistent.mods ?? {}).flatMap((key) => {
    const gameId = key as VortexGameId;
    return Object.values(modsForGame(state, gameId)).flatMap((mod) => {
      const source = missingArchive(state, gameId, mod);
      return source !== undefined &&
        download.game?.includes(source.gameId) &&
        String(source.modId) === String(ids.modId) &&
        String(source.fileId) === String(ids.fileId)
        ? [
            setModArchiveId(gameId, mod.id, downloadId),
            setDownloadInstalled(downloadId, gameId, mod.id),
          ]
        : [];
    });
  });
  if (actions.length > 0 && api.store !== undefined) {
    batchDispatch(api.store, actions);
  }
};

/**
 * Downloads the archives of installed mods again, the same files they were installed from, without
 * installing them. An account without Premium confirms each on Nexus Mods. Reports any failure but
 * a cancel.
 */
export const downloadArchives = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  modIds: string[],
): Promise<void> => {
  await Promise.all(
    modIds.map(async (modId) => {
      const state = api.getState();
      const mod = modsForGame(state, gameId)[modId];
      const source = missingArchive(state, gameId, mod);
      if (source === undefined) {
        return;
      }
      const key = `${source.domain}/${source.modId}/${source.fileId}`;
      if (pending.has(key)) {
        return;
      }
      pending.add(key);
      const name = modName(mod);
      try {
        linkArchive(
          api,
          await downloadNexusFile(api, {
            gameDomain: source.domain,
            gameId: source.gameId,
            modId: String(source.modId),
            fileId: String(source.fileId),
            name,
          }),
        );
      } catch (err) {
        if (err instanceof AlreadyDownloaded && err.downloadId !== undefined) {
          linkArchive(api, err.downloadId);
        } else if (!CANCELED_KINDS.includes(parseError(err).data.kind)) {
          api.showErrorNotification?.(
            api.translate("Failed to download {{name}}", { replace: { name } }),
            err,
            { allowReport: false },
          );
        }
      } finally {
        pending.delete(key);
      }
    }),
  );
};

/**
 * Asks before uninstalling when a mod's archive is gone, as it can't be installed again without
 * downloading it, or at all if it has no download link. Resolves to whether to go ahead.
 */
export const confirmWithoutArchive = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  modIds: string[],
  t: TFunction,
): Promise<boolean> => {
  const state = api.getState();
  const mods = modsForGame(state, gameId);
  const without = modIds
    .map((modId) => mods[modId])
    .filter((mod) => mod !== undefined && !hasArchive(state, mod));
  if (without.length === 0) {
    return true;
  }

  const named = (list: typeof without) => list.map((mod) => modName(mod, { version: true }));
  const linked = named(without.filter((mod) => nexusSource(mod, gameId) !== undefined));
  const unlinked = named(without.filter((mod) => nexusSource(mod, gameId) === undefined));
  const text = (key: string) => t(`modsTable::archives::uninstall::${key}`);

  const result = await api.showDialog?.(
    "question",
    text("title"),
    {
      text: text("text"),
      message: [
        ...(linked.length > 0 ? [text("linked"), ...linked] : []),
        ...(linked.length > 0 && unlinked.length > 0 ? [""] : []),
        ...(unlinked.length > 0 ? [text("unlinked"), ...unlinked] : []),
      ].join("\n"),
    },
    [{ label: "Cancel" }, { label: "Uninstall" }],
  );
  return result?.action === "Uninstall";
};
