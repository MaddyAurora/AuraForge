import * as path from "path";

import { useEffect, useState } from "react";

import * as fs from "../../../../util/fs";

/**
 * AuraForge: why an added game can't be managed right now. "location" is a game with no folder
 * set, "drive" a folder on a drive that isn't there (unplugged, or a network share that's down),
 * "folder" a folder that's gone from a drive that is.
 */
export type MissingReason = "location" | "drive" | "folder";

const exists = (target: string): Promise<boolean> =>
  Promise.resolve(fs.statAsync(target)).then(
    () => true,
    () => false,
  );

/** Checks one game's folder, and its drive when the folder is missing. */
export const missingReason = async (
  gamePath: string | undefined,
  pathExists: (target: string) => Promise<boolean> = exists,
): Promise<MissingReason | undefined> => {
  if (!gamePath) {
    return "location";
  }
  if (await pathExists(gamePath)) {
    return undefined;
  }
  const root = path.parse(gamePath).root;
  return root && !(await pathExists(root)) ? "drive" : "folder";
};

/**
 * The added games whose folder can't be found, by game id. Checked when the list changes and
 * again whenever the window gets focus, so plugging a drive back in shows without a restart.
 */
export const useMissingGameFolders = (
  paths: Record<string, string | undefined>,
  pathExists?: (target: string) => Promise<boolean>,
): Record<string, MissingReason> => {
  const [missing, setMissing] = useState<Record<string, MissingReason>>({});
  // a stable key, so a new object with the same paths doesn't check again
  const key = JSON.stringify(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b)));

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      const entries: [string, string | undefined][] = JSON.parse(key);
      void Promise.all(
        entries.map(
          async ([id, gamePath]) => [id, await missingReason(gamePath, pathExists)] as const,
        ),
      ).then((results) => {
        if (cancelled) {
          return;
        }
        const next: Record<string, MissingReason> = {};
        for (const [id, reason] of results) {
          if (reason !== undefined) {
            next[id] = reason;
          }
        }
        setMissing((previous) =>
          JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
        );
      });
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
    };
  }, [key, pathExists]);

  return missing;
};
