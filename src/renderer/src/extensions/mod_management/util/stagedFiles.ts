import * as path from "node:path";

import { getErrorCode } from "@vortex/shared";
import * as _ from "lodash";
import turbowalk from "turbowalk";

import * as fs from "../../../util/fs";
import type { Normalize } from "../../../util/getNormalizeFunc";
import type { IDeployment } from "../LinkingDeployment";

export interface IStagedSource {
  /** The mod's staging folder, in full. */
  sourcePath: string;
  /** The staging folder's name, which is what a deployment records as a file's source. */
  sourceName: string;
  /** The subfolder it's deployed to, for games that don't merge mods. */
  deployPath: string;
}

/**
 * Adds a staging folder's files to a deployment, over those already in it: mods come in order of
 * ascending priority. A folder that's gone adds none. `target` is asked for with every batch of
 * files, and those that come once it's undefined, as after a cancel, are dropped.
 */
export async function addStagedFiles(
  { sourcePath, sourceName, deployPath }: IStagedSource,
  skip: { has: (entry: string) => boolean },
  normalize: Normalize,
  target: () => IDeployment | undefined,
): Promise<void> {
  try {
    await fs.statAsync(sourcePath);
    await turbowalk(
      sourcePath,
      (entries) => {
        const deployment = target();
        if (deployment === undefined) {
          return;
        }
        for (const entry of entries) {
          if (entry.isDirectory) {
            continue;
          }
          const relPath = path.relative(sourcePath, entry.filePath);
          if (!skip.has(normalize(path.join(sourceName, relPath)))) {
            deployment[normalize(path.join(deployPath, relPath))] = {
              relPath,
              source: sourceName,
              target: deployPath,
              time: entry.mtime * 1000,
            };
          }
        }
      },
      { skipHidden: false },
    );
  } catch (err) {
    const code = getErrorCode(err);
    if (code !== "ENOTFOUND" && code !== "ENOENT") {
      throw err;
    }
  }
}

/** The keys of the files that differ between two deployments. */
export function diffDeployments(before: IDeployment, after: IDeployment) {
  const keysBefore = Object.keys(before);
  const keysAfter = Object.keys(after);
  const keysBoth = _.intersection(keysBefore, keysAfter);
  return {
    added: _.difference(keysAfter, keysBefore),
    removed: _.difference(keysBefore, keysAfter),
    sourceChanged: keysBoth.filter((key) => before[key]?.source !== after[key]?.source),
    contentChanged: keysBoth.filter(
      (key) => before[key]?.time !== after[key]?.time && before[key]?.source === after[key]?.source,
    ),
  };
}
