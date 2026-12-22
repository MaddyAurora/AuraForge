import { createHash, randomUUID } from "crypto";
import { constants, createReadStream } from "fs";
import * as fs from "fs/promises";
import * as path from "path";

import type { VortexGameId } from "@vortex/shared";

import type { IMod } from "../mod_management/types/IMod";
import { DEFAULT_HISTORY_LIMIT } from "./historyLimit";

type Entry = { mod: IMod; enabledIn: string[]; digest: string; bytes: number };
export interface RecoveryBatch {
  id: string;
  game: VortexGameId;
  created: number;
  replacement: boolean;
  successor?: { digest: string; version?: string; installed: string; archive?: string };
  status: "prepared" | "removed" | "partial";
  items: Entry[];
  restored: string[];
}
export interface RecoveryList {
  records: RecoveryBatch[];
  // IDs of backups whose record can't be read. Their files are kept until the user clears them.
  damaged: string[];
}
export interface CaptureResult {
  // unset when there was nothing to back up
  batch?: RecoveryBatch;
  // installed mods that could not be copied, with the reason to show the user
  failed: Array<{ id: string; reason: string }>;
}

/**
 * How far a backup or restore has got. Bytes count every pass over the files, the copy and the
 * check that follows it, so a mod is done when bytes reach total.
 */
export interface RecoveryProgress {
  step: "backup" | "restore";
  // ID of the mod being copied or checked, and its place among the mods in this operation
  mod: string;
  item: number;
  items: number;
  bytes: number;
  total: number;
}
export type ProgressCallback = (progress: RecoveryProgress) => void;
export interface RestoreResult {
  restored: string[];
  // mods that were left as they were, with the reason to show the user
  failed: Array<{ id: string; reason: string }>;
}
type Validate = (batch: RecoveryBatch, item: Entry) => void;
type Register = (item: Entry) => void;

// Completed backups are dropped oldest first beyond this and a count. The newest is always kept.
export const MAX_BACKUP_BYTES = 20 * 1024 ** 3;
// Space left alone on the drive, so a backup can never be what fills it.
export const FREE_SPACE_RESERVE = 1024 ** 3;

// Vortex ignores staging folders with this prefix, so an interrupted restore never shows up as a mod.
const TEMP_PREFIX = "__vortex_auraforge-";

const key = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const active = new Set<string>();
let queue: Promise<void> = Promise.resolve();
function exclusive<T>(run: () => Promise<T>) {
  const result = queue.then(run);
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function child(dir: string, name: string) {
  if (!name || name.includes("\0") || /[\\/:]|[. ]$/.test(name) || name === "." || name === "..") {
    throw new Error("Invalid recovery path");
  }
  return path.join(dir, name);
}

async function stat(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function directory(dir: string) {
  const info = await stat(dir);
  if (!info?.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Missing or linked folder. Check the storage location: " + dir);
  }
}

// The staging folder itself may be a link the user set up. Only its contents must be real.
async function stagingFolder(dir: string) {
  const info = await fs.stat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (!info?.isDirectory()) {
    throw new Error("The staging folder is unavailable. Check the storage location: " + dir);
  }
}

async function measure(dir: string): Promise<number> {
  let bytes = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += await measure(file);
    else if (entry.isFile()) bytes += (await fs.lstat(file)).size;
  }
  return bytes;
}

async function requireSpace(dir: string, bytes: number) {
  const { bavail, bsize } = await fs.statfs(dir);
  if (bavail * bsize < bytes + FREE_SPACE_RESERVE) {
    throw new Error("Not enough free space for a backup on the drive holding " + dir);
  }
}

async function sameFile(left: string, right: string) {
  const digest = async (file: string) => {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest("hex");
  };
  return (await digest(left)) === (await digest(right));
}

// Whether everything in dir also exists unchanged in payload, as after a deletion that was cut short.
async function isRemnant(dir: string, payload: string): Promise<boolean> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    const saved = path.join(payload, entry.name);
    const info = await stat(saved);
    if (entry.isDirectory()) {
      if (!info?.isDirectory() || !(await isRemnant(file, saved))) return false;
    } else if (
      !entry.isFile() ||
      !info?.isFile() ||
      info.size !== (await fs.lstat(file)).size ||
      !(await sameFile(file, saved))
    ) {
      return false;
    }
  }
  return true;
}

// installTime is a Date until the state is reloaded, then a string.
function installedAt(mod: IMod | undefined) {
  const value = mod?.attributes?.installTime;
  if (value === undefined || value === null) return "";
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? String(value) : String(time);
}

/**
 * Whether a registered mod is the installation that was backed up, or a bare entry that the
 * staging folder scan created for its files.
 */
export function isSameInstall(registered: IMod, saved: IMod) {
  if (registered.id !== saved.id || registered.installationPath !== saved.installationPath)
    return false;
  const scanned =
    registered.archiveId === undefined && registered.attributes?.version === undefined;
  return (
    scanned ||
    (registered.archiveId === saved.archiveId &&
      registered.attributes?.version === saved.attributes?.version &&
      installedAt(registered) === installedAt(saved))
  );
}

// Reports at most once per percent, and whenever the mod changes, so a large mod can't flood the caller.
function meter(
  step: RecoveryProgress["step"],
  items: number,
  total: number,
  report?: ProgressCallback,
) {
  let bytes = 0;
  let mod = "";
  let item = 0;
  let last = -1;
  const send = (force: boolean) => {
    if (!report) return;
    const percent = total > 0 ? Math.floor((Math.min(bytes, total) * 100) / total) : 100;
    if (!force && percent === last) return;
    last = percent;
    report({ step, mod, item, items, bytes: Math.min(bytes, total), total });
  };
  return {
    start(next: string, index: number) {
      mod = next;
      item = index;
      send(true);
    },
    add(count: number) {
      bytes += count;
      send(false);
    },
  };
}
type Meter = ReturnType<typeof meter>;

// Walk one file at a time. Include names, folder structure and sizes in the digest.
// Never hardlink to staging: deployed files may still be edited through another link.
async function tree(source: string, destination?: string, onRead?: (bytes: number) => void) {
  const hash = createHash("sha256");
  let bytes = 0;
  async function visit(dir: string, target?: string) {
    await directory(dir);
    if (target) await fs.mkdir(target);
    for (const name of (await fs.readdir(dir)).sort()) {
      const file = child(dir, name);
      const output = target && child(target, name);
      const info = await fs.lstat(file);
      if (info.isSymbolicLink()) throw new Error("Cannot snapshot a link: " + file);
      hash.update(JSON.stringify([name, info.isDirectory() ? "dir" : info.size]));
      if (info.isDirectory()) {
        await visit(file, output);
      } else {
        if (!info.isFile()) throw new Error("Unsupported recovery file: " + file);
        if (output) await fs.copyFile(file, output, constants.COPYFILE_EXCL);
        for await (const chunk of createReadStream(file)) {
          hash.update(chunk);
          onRead?.((chunk as Buffer).length);
        }
        bytes += info.size;
      }
    }
    hash.update("]");
  }
  await visit(source, destination);
  return { digest: hash.digest("hex"), bytes };
}

async function save(dir: string, batch: RecoveryBatch) {
  const temp = path.join(dir, randomUUID() + ".tmp");
  await fs.writeFile(temp, JSON.stringify(batch), { flag: "wx", flush: true });
  await fs.rename(temp, path.join(dir, "record.json"));
}

async function read(root: string, id: string): Promise<RecoveryBatch> {
  if (!key.test(id)) throw new Error("Invalid recovery ID");
  await directory(root);
  const dir = child(root, id);
  await directory(dir);
  const file = path.join(dir, "record.json");
  if (!(await stat(file))?.isFile()) throw new Error("Recovery record unavailable");
  const batch: RecoveryBatch = JSON.parse(await fs.readFile(file, "utf8"));
  if (batch.id !== id || !Array.isArray(batch.items) || !Array.isArray(batch.restored)) {
    throw new Error("Invalid recovery record");
  }
  return batch;
}

async function list(root: string): Promise<RecoveryList> {
  const records: RecoveryBatch[] = [];
  const damaged: string[] = [];
  if (await stat(root)) {
    await directory(root);
    for (const id of await fs.readdir(root)) {
      if (!key.test(id)) continue;
      // One unreadable record must not hide or block the others.
      try {
        records.push(await read(root, id));
      } catch {
        damaged.push(id);
      }
    }
  }
  return { records: records.sort((a, b) => b.created - a.created), damaged };
}

export const listRecovery = (root: string) => exclusive(() => list(root));

/** Backups left by an operation that did not finish, with mods still to look at. */
export function interrupted(records: RecoveryBatch[]) {
  return records.filter(
    (record) =>
      !active.has(record.id) &&
      record.status !== "removed" &&
      record.items.some((item) => !record.restored.includes(item.mod.id)),
  );
}

/**
 * Copies the installed files of each mod. A mod without files has nothing to back up. One that
 * can't be copied is reported in failed and left out, so the caller decides before removing it.
 */
export function capture(
  root: string,
  staging: string,
  game: VortexGameId,
  items: Array<Pick<Entry, "mod" | "enabledIn">>,
  replacement: boolean,
  report?: ProgressCallback,
) {
  return exclusive(async (): Promise<CaptureResult> => {
    const drive = path.parse(staging).root;
    if (drive && !(await stat(drive))) {
      throw new Error("Reconnect the drive holding the staging folder first: " + staging);
    }
    const failed: CaptureResult["failed"] = [];
    const present: typeof items = [];
    for (const item of items) {
      if (await stat(child(staging, item.mod.installationPath))) present.push(item);
    }
    if (present.length === 0) return { failed };
    await stagingFolder(staging);
    await fs.mkdir(root, { recursive: true });
    await directory(root);
    const id = randomUUID();
    const temp = child(root, id + ".pending");
    await fs.mkdir(temp);
    const batch: RecoveryBatch = {
      id,
      game,
      replacement,
      created: Date.now(),
      items: [],
      restored: [],
      status: "prepared",
    };
    // A folder that can't be measured fails again below, with its reason.
    const sizes: number[] = [];
    for (const item of present) {
      sizes.push(await measure(child(staging, item.mod.installationPath)).catch(() => 0));
    }
    const progress = meter(
      "backup",
      present.length,
      2 * sizes.reduce((sum, bytes) => sum + bytes, 0),
      report,
    );
    try {
      for (const [index, item] of present.entries()) {
        progress.start(item.mod.id, index);
        const source = child(staging, item.mod.installationPath);
        const relative = path.relative(await fs.realpath(source), await fs.realpath(root));
        if (!relative || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
          throw new Error("Recovery storage overlaps the mod folder");
        }
        const target = child(temp, String(batch.items.length));
        try {
          await requireSpace(root, sizes[index]);
          const snapshot = await tree(source, target, progress.add);
          if ((await tree(target, undefined, progress.add)).digest !== snapshot.digest)
            throw new Error("Backup verification failed");
          batch.items.push({ ...item, ...snapshot });
        } catch (error) {
          await fs.rm(target, { recursive: true, force: true });
          failed.push({ id: item.mod.id, reason: getReason(error) });
        }
      }
      if (batch.items.length === 0) {
        await fs.rm(temp, { recursive: true, force: true });
        return { failed };
      }
      await save(temp, batch);
      await fs.rename(temp, child(root, id));
      active.add(id);
      return { batch, failed };
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      throw error;
    }
  });
}

function getReason(error: unknown) {
  return error instanceof Error ? error.message : "Unknown error";
}

/** Drops a backup whose operation was cancelled before anything changed. */
export function abandon(root: string, id: string) {
  return exclusive(async () => {
    active.delete(id);
    await discard(root, id);
  });
}

/** Removes copies that were still being written when the app closed. Nothing depended on them yet. */
export function tidyRecovery(root: string) {
  return exclusive(async () => {
    if (!(await stat(root))) return;
    await directory(root);
    for (const name of await fs.readdir(root)) {
      if (name.endsWith(".pending") && key.test(name.slice(0, -".pending".length))) {
        await fs.rm(child(root, name), { recursive: true, force: true });
      }
    }
  });
}

export async function verifyRemoval(batch: RecoveryBatch, mod: IMod, staging: string) {
  const item = batch.items.find((entry) => entry.mod.id === mod.id);
  if (!item) return;
  if ((await tree(child(staging, mod.installationPath))).digest !== item.digest) {
    throw new Error("Files changed during removal. Kept the staged mod: " + mod.id);
  }
}

async function discard(root: string, id: string) {
  if (active.has(id) || pinned.has(id)) throw new Error("An operation is still in progress");
  if (!key.test(id)) throw new Error("Invalid recovery ID");
  await directory(root);
  await directory(child(root, id));
  await fs.rm(child(root, id), { recursive: true });
}

/** Marks a backup done, then deletes the oldest past the limits, counted per game, and returns those. */
export function finish(
  root: string,
  id: string,
  success: boolean,
  maxBackups = DEFAULT_HISTORY_LIMIT,
) {
  return exclusive(async () => {
    const dropped: RecoveryBatch[] = [];
    try {
      const record = await read(root, id);
      record.status = success ? "removed" : "partial";
      await save(child(root, id), record);
    } finally {
      active.delete(id);
    }
    const completed = (await list(root)).records.filter(
      (r) => r.status === "removed" && !active.has(r.id),
    );
    let bytes = 0;
    const perGame = new Map<string, number>();
    for (const [index, old] of completed.entries()) {
      const newer = perGame.get(old.game) ?? 0;
      perGame.set(old.game, newer + 1);
      bytes += old.items.reduce((sum, item) => sum + item.bytes, 0);
      if (index > 0 && (newer >= maxBackups || bytes > MAX_BACKUP_BYTES) && !pinned.has(old.id)) {
        await discard(root, old.id);
        dropped.push(old);
      }
    }
    return dropped;
  });
}

// The confirmation dialog owns the exact list. New arrivals can never be cleared by it.
export function clearRecovery(root: string, ids: string[]) {
  return exclusive(async () => {
    if (ids.some((id) => active.has(id) || pinned.has(id)))
      throw new Error("Wait for active removals to finish");
    for (const id of ids) await discard(root, id);
  });
}

// Interrupted restores leave copies under TEMP_PREFIX. Nothing refers to them.
async function clearTemporary(staging: string) {
  for (const name of await fs.readdir(staging)) {
    if (name.startsWith(TEMP_PREFIX))
      await fs.rm(child(staging, name), { recursive: true, force: true });
  }
}

// What is at the mod's place in staging. Anything that isn't from this backup stops the restore.
async function targetState(target: string, payload: string, digest: string) {
  if (!(await stat(target))) return "missing";
  await directory(target);
  // An earlier restore was cut short after the files were back.
  if ((await tree(target)).digest === digest) return "complete";
  // A removal was cut short. What is left is also in the backup.
  if (await isRemnant(target, payload)) return "remnant";
  throw new Error("Existing files would be overwritten. Restore cancelled.");
}

// Puts one mod back. The caller holds the queue, has read the batch and saves it afterwards.
async function restoreItem(
  root: string,
  batch: RecoveryBatch,
  index: number,
  staging: string,
  validate: Validate,
  register: Register,
  progress: Meter,
) {
  const item = batch.items[index];
  validate(batch, item);
  const target = child(staging, item.mod.installationPath);
  const payload = child(child(root, batch.id), String(index));
  const temp = child(staging, TEMP_PREFIX + randomUUID());
  const remains = child(staging, TEMP_PREFIX + randomUUID());
  if ((await targetState(target, payload, item.digest)) === "complete") {
    progress.add(2 * item.bytes);
  } else {
    try {
      await requireSpace(staging, item.bytes);
      const copy = await tree(payload, temp, progress.add);
      if (
        copy.digest !== item.digest ||
        (await tree(temp, undefined, progress.add)).digest !== item.digest
      ) {
        throw new Error("Recovery files have changed. Restore cancelled.");
      }
      validate(batch, item);
      if ((await targetState(target, payload, item.digest)) === "remnant")
        await fs.rename(target, remains);
      await fs.rename(temp, target);
      await fs.rm(remains, { recursive: true, force: true });
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      throw error;
    }
  }
  register(item);
  batch.restored.push(item.mod.id);
  if (batch.items.every((entry) => batch.restored.includes(entry.mod.id))) batch.status = "removed";
}

export function recover(
  root: string,
  id: string,
  index: number,
  staging: string,
  validate: Validate,
  register: Register,
  report?: ProgressCallback,
) {
  return exclusive(async () => {
    if (active.has(id)) throw new Error("Removal is still in progress");
    const batch = await read(root, id);
    const item = batch.items[index];
    if (!Number.isSafeInteger(index) || !item || batch.restored.includes(item.mod.id)) {
      throw new Error("Recovery entry unavailable");
    }
    validate(batch, item);
    await stagingFolder(staging);
    await clearTemporary(staging);
    const progress = meter("restore", 1, 2 * item.bytes, report);
    progress.start(item.mod.id, 0);
    await restoreItem(root, batch, index, staging, validate, register, progress);
    await save(child(root, id), batch);
  });
}

/**
 * Restores every mod of a backup that isn't back yet, as one operation. Each mod is checked before
 * any is changed. A mod that fails a check, or fails while restoring, is left as it was and
 * reported; the others are restored. The record is saved after each mod, so an interruption
 * leaves it matching what is in staging.
 */
export function recoverAll(
  root: string,
  id: string,
  staging: string,
  validate: Validate,
  register: Register,
  report?: ProgressCallback,
) {
  return exclusive(async (): Promise<RestoreResult> => {
    if (active.has(id)) throw new Error("Removal is still in progress");
    const batch = await read(root, id);
    const pending = batch.items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !batch.restored.includes(item.mod.id));
    if (pending.length === 0) throw new Error("Everything in this backup is already restored");
    await stagingFolder(staging);
    await clearTemporary(staging);
    const failed: RestoreResult["failed"] = [];
    const ready: typeof pending = [];
    for (const entry of pending) {
      try {
        validate(batch, entry.item);
        await targetState(
          child(staging, entry.item.mod.installationPath),
          child(child(root, id), String(entry.index)),
          entry.item.digest,
        );
        ready.push(entry);
      } catch (error) {
        failed.push({ id: entry.item.mod.id, reason: getReason(error) });
      }
    }
    const bytes = ready.reduce((sum, { item }) => sum + item.bytes, 0);
    if (ready.length > 0) await requireSpace(staging, bytes);
    const progress = meter("restore", ready.length, 2 * bytes, report);
    const restored: string[] = [];
    for (const [position, { item, index }] of ready.entries()) {
      progress.start(item.mod.id, position);
      try {
        await restoreItem(root, batch, index, staging, validate, register, progress);
        restored.push(item.mod.id);
        await save(child(root, id), batch);
      } catch (error) {
        failed.push({ id: item.mod.id, reason: getReason(error) });
      }
    }
    return { restored, failed };
  });
}

// A match is recorded only by the installer that actually replaced this entry.
export function bindReplacement(root: string, id: string, staging: string, mod: IMod) {
  return exclusive(async () => {
    const record = await read(root, id);
    const previous = record.items[0]?.mod;
    if (
      !record.replacement ||
      record.status !== "removed" ||
      record.items.length !== 1 ||
      previous?.id !== mod.id ||
      mod.state !== "installed" ||
      previous.installationPath !== mod.installationPath ||
      record.successor
    ) {
      throw new Error("Cannot identify the installed replacement");
    }
    await stagingFolder(staging);
    const { digest } = await tree(child(staging, mod.installationPath));
    record.successor = {
      digest,
      version: mod.attributes?.version,
      installed: installedAt(mod),
      archive: mod.archiveId,
    };
    await save(child(root, id), record);
  });
}

const pinned = new Set<string>();

// Scope mechanical disable/install notifications to the user's replacement.
const operations = new Map<string, string>();
export function linkOperation(game: string, ids: string[], operation: string) {
  for (const id of ids) operations.set(JSON.stringify([game, id]), operation);
}
export function unlinkOperation(operation: string) {
  for (const [id, value] of operations) if (value === operation) operations.delete(id);
}
export function linkedOperation(game: string, ids: string[]) {
  const links = new Set(ids.map((id) => operations.get(JSON.stringify([game, id]))));
  return links.size === 1 ? links.values().next().value : undefined;
}

export async function rollbackUpdate(
  root: string,
  id: string,
  staging: string,
  current: () => IMod | undefined,
  remove: (digest: string) => Promise<void>,
  restore: () => Promise<void>,
) {
  if (pinned.has(id)) throw new Error("Rollback already in progress");
  pinned.add(id);
  try {
    const expected = await exclusive(async () => {
      const record = await read(root, id);
      const old = record.items[0];
      const next = record.successor;
      const mod = current();
      if (
        !next ||
        !mod ||
        record.restored.length ||
        record.status !== "removed" ||
        mod.state !== "installed" ||
        mod.id !== old.mod.id ||
        mod.installationPath !== old.mod.installationPath ||
        mod.archiveId !== next.archive ||
        mod.attributes?.version !== next.version ||
        installedAt(mod) !== next.installed
      ) {
        throw new Error("This backup does not match the currently installed version.");
      }
      await stagingFolder(staging);
      const payload = child(child(root, id), "0");
      if ((await tree(payload)).digest !== old.digest)
        throw new Error("Backup verification failed");
      if (
        (await tree(child(staging, mod.installationPath))).digest !== next.digest ||
        current() !== mod
      )
        throw new Error("The updated mod changed. No files replaced.");
      return next.digest;
    });
    // The normal removal path first verifies a second backup, then undeploys.
    // It takes the cache lock itself, so never hold the queue while calling it.
    await remove(expected);
    if (current()) throw new Error("The current mod could not be removed.");
    await restore();
  } finally {
    pinned.delete(id);
  }
}

/** Deletes the completed backups among `ids` and returns them, so the user can be told. */
export function expireBackups(root: string, ids: string[]) {
  return exclusive(async () => {
    const expired: RecoveryBatch[] = [];
    for (const id of ids) {
      if (!key.test(id) || pinned.has(id) || active.has(id) || !(await stat(child(root, id))))
        continue;
      const record = await read(root, id).catch(() => undefined);
      if (record?.status === "removed") {
        await discard(root, id);
        expired.push(record);
      }
    }
    return expired;
  });
}
