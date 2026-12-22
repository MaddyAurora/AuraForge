import { randomUUID } from "crypto";
import type { Stats } from "fs";
import * as fs from "fs/promises";
import * as path from "path";

import { getErrorCode, getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import type { IDownload } from "@/extensions/download_management/types/IDownload";
import { HELD_FOLDER } from "@/extensions/download_management/util/downloadNames";
import calculateFolderSize from "@/util/calculateFolderSize";
import { log } from "@/util/log";

// Cleaned files are held in HELD_FOLDER inside the folder they were cleaned from. That keeps them
// on its drive, so moving them is quick, and they go along when that folder is moved.

export type HeldKind = "archive" | "unfinished" | "folder" | "game";

export interface IHeldItem {
  kind: HeldKind;
  /** Its name in the folder it came from; for "game", its path in the game folder. */
  name: string;
  /** What it's called while held, where that isn't its name. */
  stored?: string;
  bytes: number;
  /** What the app knew of an archive, to register it again with. */
  download?: { id: string; info: IDownload };
}

/** What one cleanup took from one folder. */
export interface IHeldBatch {
  /** Shared by what the same cleanup took from another folder. */
  id: string;
  gameId: VortexGameId;
  created: number;
  items: IHeldItem[];
}

export interface IHeldArea extends IHeldBatch {
  /** The folder the items came from, and go back to. */
  area: string;
}

export interface IFailedItem {
  name: string;
  reason: "exists" | "missing" | "failed";
}

const RECORD = "record.json";
const FILES = "files";
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export const newHeldId = (): string => randomUUID();

const checkId = (id: string) => {
  if (!ID.test(id)) {
    throw new Error("Invalid cleanup ID");
  }
  return id;
};

const checkName = (name: unknown): string => {
  if (
    typeof name !== "string" ||
    name === "" ||
    /[\\/:]|[. ]$/.test(name) ||
    name.toLowerCase() === HELD_FOLDER
  ) {
    throw new Error("Invalid name in a cleanup record");
  }
  return name;
};

/** The parts of an item's place in its folder: one name, or a path for a game's files. */
const placeOf = ({ kind, name }: IHeldItem): string[] => {
  const parts = kind === "game" && typeof name === "string" ? name.split("\\") : [name];
  parts.forEach(checkName);
  return parts;
};

const storedAs = ({ name, stored }: IHeldItem): string => stored ?? name;

const checkItem = (item: IHeldItem) => {
  placeOf(item);
  checkName(storedAs(item));
};

const batchFolder = (area: string, id: string) => path.join(area, HELD_FOLDER, checkId(id));

const lstat = async (target: string): Promise<Stats | undefined> => {
  try {
    return await fs.lstat(target);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
    return undefined;
  }
};

/** Throws for a link, as nothing outside the area may be moved or deleted through one. */
const requireFolder = async (folder: string) => {
  const info = await lstat(folder);
  if (info?.isDirectory() !== true || info.isSymbolicLink()) {
    throw new Error(`Not a folder of its own: ${folder}`);
  }
};

/** Throws if a folder on the way to an item is a link, or missing and not to be made again. */
const requireWay = async (area: string, item: IHeldItem, make: boolean) => {
  let folder = area;
  for (const part of placeOf(item).slice(0, -1)) {
    folder = path.join(folder, part);
    if (make && (await lstat(folder)) === undefined) {
      await fs.mkdir(folder);
    }
    await requireFolder(folder);
  }
};

const save = async (folder: string, batch: IHeldBatch) => {
  const temp = path.join(folder, `${randomUUID()}.tmp`);
  await fs.writeFile(temp, JSON.stringify(batch), { flag: "wx", flush: true });
  await fs.rename(temp, path.join(folder, RECORD));
};

const read = async (area: string, id: string): Promise<IHeldArea> => {
  const folder = batchFolder(area, id);
  await requireFolder(path.join(area, HELD_FOLDER));
  await requireFolder(folder);
  const batch: IHeldBatch = JSON.parse(await fs.readFile(path.join(folder, RECORD), "utf8"));
  if (batch.id !== id || !Array.isArray(batch.items)) {
    throw new Error("Invalid cleanup record");
  }
  batch.items.forEach(checkItem);
  return { ...batch, area };
};

/** Drops the folders of a batch with nothing left in it. */
const discard = async (area: string, id: string) => {
  const folder = batchFolder(area, id);
  // rmdir and unlink, so anything unexpected in there stops it
  await fs.rmdir(path.join(folder, FILES));
  await fs.unlink(path.join(folder, RECORD));
  await fs.rmdir(folder);
  await fs.rmdir(path.join(area, HELD_FOLDER)).catch(() => undefined);
};

/** What can be put back from an area's folder, with only the items that are really there. */
export const listHeld = async (area: string): Promise<IHeldArea[]> => {
  let names: string[];
  try {
    names = await fs.readdir(path.join(area, HELD_FOLDER));
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
    return [];
  }
  const batches: IHeldArea[] = [];
  for (const id of names.filter((name) => ID.test(name))) {
    try {
      const batch = await read(area, id);
      const there = new Set(await fs.readdir(path.join(batchFolder(area, id), FILES)));
      batches.push({ ...batch, items: batch.items.filter((item) => there.has(storedAs(item))) });
    } catch (err) {
      // its files stay; one unreadable record mustn't hide the others
      log("warn", "failed to read a cleanup's record", {
        id,
        err: getErrorMessageOrDefault(err),
      });
    }
  }
  return batches.filter(({ items }) => items.length > 0).sort((a, b) => b.created - a.created);
};

/** The space an area's held files take. */
export const heldBytes = async (area: string): Promise<number> => {
  const folder = path.join(area, HELD_FOLDER);
  return (await lstat(folder)) === undefined ? 0 : calculateFolderSize(folder);
};

/**
 * Moves items from an area into its holding folder. The record is written first, so files moved
 * before an interruption can still be put back. `wanted` is asked right before each move;
 * `onMoved` is told after it.
 */
export const holdItems = async (
  batch: IHeldArea,
  wanted: (item: IHeldItem) => boolean,
  onMoved: (item: IHeldItem) => void,
): Promise<{ held: IHeldItem[]; failed: IFailedItem[] }> => {
  const { area, ...record } = batch;
  record.items.forEach(checkItem);
  const folder = batchFolder(area, record.id);
  await fs.mkdir(path.join(folder, FILES), { recursive: true });
  await requireFolder(path.join(area, HELD_FOLDER));
  await save(folder, record);

  const held: IHeldItem[] = [];
  const failed: IFailedItem[] = [];
  for (const item of record.items) {
    const { name } = item;
    try {
      const from = path.join(area, ...placeOf(item));
      const info = await lstat(from);
      if (info === undefined) {
        failed.push({ name, reason: "missing" });
      } else if (!wanted(item) || info.isSymbolicLink()) {
        failed.push({ name, reason: "failed" });
      } else {
        await requireWay(area, item, false);
        await fs.rename(from, path.join(folder, FILES, storedAs(item)));
        held.push(item);
        onMoved(item);
      }
    } catch (err) {
      log("warn", "failed to clean up a file", { name, err: getErrorMessageOrDefault(err) });
      failed.push({ name, reason: "failed" });
    }
  }
  if (held.length === 0) {
    await discard(area, record.id);
  } else if (failed.length > 0) {
    await save(folder, { ...record, items: held });
  }
  return { held, failed };
};

/**
 * Puts a batch's items back where they were. One whose place is taken stays held, so nothing is
 * ever overwritten. `beforeMove` registers an item and returns how to take that back.
 */
export const putBackItems = async (
  area: string,
  id: string,
  beforeMove: (item: IHeldItem) => () => void,
): Promise<{ restored: IHeldItem[]; inPlace: number; failed: IFailedItem[] }> => {
  const { area: _area, ...record } = await read(area, id);
  const folder = batchFolder(area, id);
  await requireFolder(path.join(folder, FILES));
  const restored: IHeldItem[] = [];
  let inPlace = 0;
  const failed: IFailedItem[] = [];
  for (const item of record.items) {
    const from = path.join(folder, FILES, storedAs(item));
    const to = path.join(area, ...placeOf(item));
    let undo: (() => void) | undefined;
    try {
      if ((await lstat(from)) === undefined) {
        // one that was never moved, or was put back before an interruption, isn't missing
        if ((await lstat(to)) === undefined) {
          failed.push({ name: item.name, reason: "missing" });
        } else {
          ++inPlace;
        }
      } else if ((await lstat(to)) !== undefined) {
        failed.push({ name: item.name, reason: "exists" });
      } else {
        await requireWay(area, item, true);
        undo = beforeMove(item);
        await fs.rename(from, to);
        restored.push(item);
      }
    } catch (err) {
      undo?.();
      log("warn", "failed to put a file back", {
        name: item.name,
        err: getErrorMessageOrDefault(err),
      });
      failed.push({ name: item.name, reason: "failed" });
    }
  }
  const left = record.items.filter(({ name }) =>
    failed.some((fail) => fail.name === name && fail.reason !== "missing"),
  );
  if (left.length === 0) {
    await discard(area, id);
  } else {
    await save(folder, { ...record, items: left });
  }
  return { restored, inPlace, failed };
};

/** Deletes a batch's files for good. */
export const deleteHeld = async (area: string, id: string): Promise<void> => {
  await requireFolder(path.join(area, HELD_FOLDER));
  const folder = batchFolder(area, id);
  await requireFolder(folder);
  // the record last: until then what's left can still be put back
  await fs.rm(path.join(folder, FILES), { recursive: true, force: true });
  await fs.rm(folder, { recursive: true, force: true });
  await fs.rmdir(path.join(area, HELD_FOLDER)).catch(() => undefined);
};
