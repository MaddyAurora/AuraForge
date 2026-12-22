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

/**
 * Whether a mod gets the Manual tag. One that's still being installed doesn't yet, as its details
 * only arrive at the end.
 */
export const showsManualTag = (mod: Pick<IMod, "attributes" | "state" | "type">): boolean =>
  mod.state !== "installing" && !isFromNexus(mod);

/** Whether an archive that isn't installed is known to come from Nexus Mods. */
export const isDownloadFromNexus = ({ modInfo }: Pick<IDownload, "modInfo">): boolean =>
  modInfo?.source === "nexus" || modInfo?.nexus?.ids?.modId !== undefined;
