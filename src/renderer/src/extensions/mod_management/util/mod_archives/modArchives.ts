import type { NexusGameDomain, VortexGameId } from "@vortex/shared";
import { VortexGameId as toVortexGameId } from "@vortex/shared";

import type { IDownload } from "@/extensions/download_management/types/IDownload";
import { getGame } from "@/extensions/gamemode_management/util/getGame";
import { nexusGameId } from "@/extensions/nexus_integration/util/convertGameId";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";
import { log } from "@/util/log";
import { toPromise } from "@/util/util";

import { INSTALLING_ACTIVITY } from "../../hooks/use_install_mods/useInstallMods.hook";
import { modsForGame } from "../../selectors";
import type { IMod } from "../../types/IMod";
import { isBeingRemoved } from "../confirm_remove_mods/confirmRemoveMods";

/** Opens the window that deletes installed mods' archives, for some mods or for all of a game's. */
export const DELETE_ARCHIVES_EVENT = "auraforge-delete-archives";

/** The file on Nexus Mods a mod was installed from. */
export interface INexusSource {
  gameId: VortexGameId;
  domain: NexusGameDomain;
  modId: number;
  fileId: number;
}

/** The archive of one or more installed mods: its variants share one. */
export interface IModArchive {
  id: string;
  fileName: string;
  bytes: number;
  modIds: string[];
  /** Where it can be downloaded again. Unset for one that didn't come from Nexus Mods. */
  source?: INexusSource;
}

/**
 * Whether Nexus Mods still has an archive's file. "different" is a file of another size, so the
 * details saved with the mod can't be trusted; "unknown" when it couldn't be asked.
 */
export type Availability = "available" | "gone" | "different" | "unknown";

/** Nexus Mods' category for a file its author removed. */
const REMOVED_CATEGORY = 6;

/** How far the size on the site, a rounded number of kilobytes, may be off the archive's. */
const SIZE_TOLERANCE = 0.05;

/** How many pages are asked about at once. */
const CHECKS_AT_ONCE = 4;

const idOf = (value: unknown): number | undefined => {
  const id = typeof value === "string" ? parseInt(value, 10) : value;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;
};

export const nexusSource = (mod: IMod, gameId: VortexGameId): INexusSource | undefined => {
  const { source, modId, fileId, downloadGame } = mod.attributes ?? {};
  const nexusModId = idOf(modId);
  const nexusFileId = idOf(fileId);
  if (source !== "nexus" || nexusModId === undefined || nexusFileId === undefined) {
    return undefined;
  }
  const from =
    typeof downloadGame === "string" && downloadGame !== "" ? toVortexGameId(downloadGame) : gameId;
  try {
    const domain = nexusGameId(getGame(from), from);
    return domain ? { gameId: from, domain, modId: nexusModId, fileId: nexusFileId } : undefined;
  } catch {
    return undefined;
  }
};

const isKept = (download: IDownload | undefined): download is IDownload & { localPath: string } =>
  download?.state === "finished" && !!download.localPath;

/** Whether an installed mod's archive is in Downloads. */
export const hasArchive = (state: IState, mod: IMod): boolean =>
  mod.archiveId !== undefined && isKept(state.persistent.downloads.files?.[mod.archiveId]);

/** An installed mod whose archive isn't in Downloads, but can be downloaded again. */
export const missingArchive = (
  state: IState,
  gameId: VortexGameId,
  mod: IMod | undefined,
): INexusSource | undefined =>
  mod?.state === "installed" && !hasArchive(state, mod) ? nexusSource(mod, gameId) : undefined;

/** Whether any of a game's installed mods has its archive in Downloads. */
export const hasInstalledArchives = (state: IState, gameId: VortexGameId): boolean =>
  Object.values(modsForGame(state, gameId)).some(
    (mod) => mod.state === "installed" && mod.type !== "collection" && hasArchive(state, mod),
  );

/**
 * The archives of a game's installed mods, largest first, or only those of `modIds`. A collection's
 * is left out, as it isn't a mod's files, and so is one being installed from, or whose mod is being
 * removed.
 */
export const installedArchives = (
  state: IState,
  gameId: VortexGameId,
  modIds?: string[],
): IModArchive[] => {
  const mods = modsForGame(state, gameId);
  const installing = new Set(state.session.base?.activity?.[INSTALLING_ACTIVITY] ?? []);
  const wanted =
    modIds === undefined ? undefined : new Set(modIds.map((modId) => mods[modId]?.archiveId));
  const archives = new Map<string, IModArchive>();
  const busy = new Set<string>();

  for (const mod of Object.values(mods)) {
    const { archiveId } = mod;
    const download =
      archiveId === undefined ? undefined : state.persistent.downloads.files?.[archiveId];
    if (
      archiveId === undefined ||
      !isKept(download) ||
      (wanted !== undefined && !wanted.has(archiveId))
    ) {
      continue;
    }
    if (
      mod.state !== "installed" ||
      mod.type === "collection" ||
      installing.has(archiveId) ||
      isBeingRemoved(state, mod.id)
    ) {
      busy.add(archiveId);
      continue;
    }
    const known = archives.get(archiveId);
    if (known !== undefined) {
      known.modIds.push(mod.id);
      known.source ??= nexusSource(mod, gameId);
      continue;
    }
    archives.set(archiveId, {
      id: archiveId,
      fileName: download.localPath,
      bytes: download.size ?? 0,
      modIds: [mod.id],
      source: nexusSource(mod, gameId),
    });
  }

  return [...archives.values()].filter(({ id }) => !busy.has(id)).sort((a, b) => b.bytes - a.bytes);
};

/** Asks Nexus Mods whether it still has each archive's file. Never rejects. */
export const checkAvailable = async (
  api: IExtensionApi,
  archives: IModArchive[],
): Promise<Map<string, Availability>> => {
  const result = new Map<string, Availability>();
  // a mod's page lists all its files, so it's asked for once
  const pages = new Map<string, IModArchive[]>();
  for (const archive of archives) {
    if (archive.source === undefined) {
      result.set(archive.id, "gone");
      continue;
    }
    const page = `${archive.source.domain}/${archive.source.modId}`;
    pages.set(page, [...(pages.get(page) ?? []), archive]);
  }

  const waiting = [...pages.values()];
  const work = async () => {
    for (let page = waiting.shift(); page !== undefined; page = waiting.shift()) {
      const { domain, modId } = page[0].source!;
      try {
        const files = await api.ext.nexusFetchModFiles?.(domain, modId);
        for (const { id, source, bytes } of page) {
          const file = files?.find((iter) => iter.file_id === source?.fileId);
          const siteBytes = (file?.size_kb ?? 0) * 1024;
          result.set(
            id,
            files === undefined
              ? "unknown"
              : file === undefined || file.category_id === REMOVED_CATEGORY
                ? "gone"
                : siteBytes > 0 &&
                    bytes > 0 &&
                    Math.abs(siteBytes - bytes) > Math.max(2048, bytes * SIZE_TOLERANCE)
                  ? "different"
                  : "available",
          );
        }
      } catch (err) {
        log("warn", "failed to check a mod's files before deleting its archive", { modId, err });
        page.forEach(({ id }) => result.set(id, "unknown"));
      }
    }
  };
  await Promise.all(Array.from({ length: CHECKS_AT_ONCE }, work));
  return result;
};

/** Why an archive was kept: what Nexus Mods said of it, or that it's in use or couldn't be deleted. */
export type KeptReason = Exclude<Availability, "available"> | "busy" | "failed";

export interface IDeleteArchivesResult {
  deleted: IModArchive[];
  kept: Array<{ archive: IModArchive; reason: KeptReason }>;
}

/**
 * Deletes installed mods' archives for good, each only if Nexus Mods still has its file. The mods
 * stay as they are, and keep the details to download it again with.
 */
export const deleteModArchives = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  archives: IModArchive[],
): Promise<IDeleteArchivesResult> => {
  const availability = await checkAvailable(api, archives);
  const result: IDeleteArchivesResult = { deleted: [], kept: [] };

  for (const archive of archives) {
    const answer = availability.get(archive.id) ?? "unknown";
    if (answer !== "available") {
      result.kept.push({ archive, reason: answer });
      continue;
    }
    // read again: a mod may have been installed from it, or removed, since the window opened
    const [current] = installedArchives(api.getState(), gameId, archive.modIds).filter(
      ({ id }) => id === archive.id,
    );
    if (current === undefined) {
      result.kept.push({ archive, reason: "busy" });
      continue;
    }
    try {
      await toPromise<void>((cb) =>
        api.events.emit("remove-download", archive.id, cb, { confirmed: true }),
      );
      result.deleted.push(archive);
    } catch (err) {
      log("warn", "failed to delete a mod's archive", { archive: archive.id, err });
      result.kept.push({ archive, reason: "failed" });
    }
  }
  return result;
};
