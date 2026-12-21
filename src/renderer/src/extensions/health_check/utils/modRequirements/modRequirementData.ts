import type { IModFileInfo, IModRequirementExt } from "@/extensions/health_check/types";

import type { IFileRequirementData } from "../fileRequirements/cardHelpers";

export const modToFileData = (
  mod: IModRequirementExt,
  mainFile: IModFileInfo | undefined,
): IFileRequirementData => ({
  fileUID: mod.uid,
  adultContent: mainFile?.adultContent ?? false,
  modName: mod.modName || mod.modUrl || "",
  modDescription: mainFile?.modSummary ?? "",
  modImageSrc: mainFile?.thumbnailUrl ?? "",
  // the page's newest file may not be the one that's installed, so that one goes by its state
  fileName: mainFile?.name ?? "",
  fileVersion: mod.installedModId === undefined ? (mainFile?.version ?? "") : "",
  installed: mod.installedModId !== undefined,
  enabled: false,
});
