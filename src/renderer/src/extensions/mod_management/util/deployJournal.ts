import { readFile } from "node:fs/promises";
import * as path from "path";

import { getErrorCode, getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import * as fs from "../../../util/fs";
import { writeFileAtomic } from "../../../util/fsAtomic";
import { log } from "../../../util/log";
import type { IDeployedFile } from "../types/IDeploymentMethod";

// AuraForge: the manifest is only written once a deployment or purge is through. Until then this
// file says what is being changed, so the next start can sort out one that was interrupted.

export interface IDeployJournal {
  version: 1;
  instance: string;
  gameId: VortexGameId;
  /** The deployment method making the change. */
  method: string;
  targetPath: string;
  /** What the manifest says about the files that change; none for new files. */
  previous: IDeployedFile[];
  /** What they become; none for files that are removed. */
  next: IDeployedFile[];
}

const journalPath = (stagingPath: string, modType: string | undefined) =>
  path.join(stagingPath, `auraforge.deploying.${modType ? `${modType}.` : ""}json`);

// the changes this session is making: those aren't interrupted
const running = new Set<string>();

/** Notes what is about to change. The change mustn't start if this fails. */
export async function writeJournal(
  stagingPath: string,
  modType: string | undefined,
  journal: Omit<IDeployJournal, "version">,
): Promise<void> {
  const file = journalPath(stagingPath, modType);
  await writeFileAtomic(file, JSON.stringify({ version: 1, ...journal }));
  running.add(file);
}

/** The change was made and the manifest tells the rest. */
export async function clearJournal(stagingPath: string, modType: string | undefined) {
  const file = journalPath(stagingPath, modType);
  running.delete(file);
  try {
    await fs.removeAsync(file);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      // the disk is checked against it once more, which changes nothing
      log("warn", "failed to remove the deployment journal", getErrorMessageOrDefault(err));
    }
  }
}

/** The change failed: what it left behind has to be sorted out like after a crash. */
export function abandonJournal(stagingPath: string, modType: string | undefined): void {
  running.delete(journalPath(stagingPath, modType));
}

/** The journal of a change that never finished, if there is one. */
export async function interruptedJournal(
  stagingPath: string,
  modType: string | undefined,
): Promise<IDeployJournal | undefined> {
  const file = journalPath(stagingPath, modType);
  if (running.has(file)) {
    return undefined;
  }
  let data: string;
  try {
    data = await readFile(file, "utf8");
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return undefined;
    }
    throw err;
  }
  try {
    const journal: IDeployJournal = JSON.parse(data);
    if (Array.isArray(journal.previous) && Array.isArray(journal.next)) {
      return journal;
    }
  } catch {
    // written in one go, so this isn't from an interruption
  }
  log("error", "the deployment journal can't be read and is ignored", { file });
  return undefined;
}
