import type { IDownload } from "../../download_management/types/IDownload";
import type { IMod } from "../types/IMod";

/**
 * Whether a mod is known to come from Nexus Mods. One found there by its page or file, but whose
 * source was never saved, counts too. Collections aren't mods installed from a file, so they do as
 * well, whoever made them.
 */
export const isFromNexus = ({ attributes, type }: Pick<IMod, "attributes" | "type">): boolean =>
  type === "collection" ||
  attributes?.source === "nexus" ||
  (attributes?.source === undefined && attributes?.modId !== undefined);

/** The same, for an archive that isn't installed. */
export const isDownloadFromNexus = ({ modInfo }: Pick<IDownload, "modInfo">): boolean =>
  modInfo?.source === "nexus" || modInfo?.nexus?.ids?.modId !== undefined;
