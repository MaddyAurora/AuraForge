import * as path from "path";

import type { Normalize } from "@/util/getNormalizeFunc";
import { isChildPath } from "@/util/util";

/**
 * Whether the mods are somewhere else only because the whole AuraForge folder was moved: they are
 * in the same place inside its data folder, and nothing is left where they were. When the old folder
 * is still there, this one may be a copy, and which of the two to use is for the user to say.
 */
export const movedWithFolder = async (
  {
    configured,
    deployedFrom,
    userData,
  }: Record<"configured" | "deployedFrom" | "userData", string>,
  normalize: Normalize,
  exists: (folder: string) => PromiseLike<boolean>,
): Promise<boolean> => {
  if (!isChildPath(configured, userData)) {
    return false;
  }
  // from the data folder's own name on, such as AuraForgeData/Profile/<game>/mods
  const root = path.resolve(userData, "..", "..");
  const within = path.sep + path.relative(root, configured);
  return normalize(deployedFrom).endsWith(normalize(within)) && !(await exists(deployedFrom));
};
