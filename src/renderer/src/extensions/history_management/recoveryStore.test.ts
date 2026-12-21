import type * as FsPromises from "node:fs/promises";
import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeMod } from "../../test-utils/builders";
import { makeTempDir } from "../../test-utils/tempDir";
import type { IMod } from "../mod_management/types/IMod";
import type * as StoreModule from "./recoveryStore";

const statfs = vi.hoisted(() => ({ bavail: 1024 ** 3, bsize: 4096 }));
vi.mock("fs/promises", async (original) => ({
  ...(await original<typeof FsPromises>()),
  statfs: () => Promise.resolve(statfs),
}));

type Store = typeof StoreModule;

const GAME = VortexGameId("skyrimse");
const noCheck = () => undefined;

let store: Store;
let staging: string;
let root: string;

/** The store as a new session sees it: nothing held in memory, only what is on disk. */
async function restart(): Promise<Store> {
  vi.resetModules();
  store = await vi.importActual<Store>("./recoveryStore");
  return store;
}

function mod(id: string, version = "1"): IMod {
  return makeMod({
    id,
    installationPath: id,
    archiveId: "archive-" + version,
    attributes: { version, installTime: new Date(1000 * Number(version)) },
  });
}

async function install(id: string, files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(staging, id, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

const inMod = (id: string, name: string) => readFile(path.join(staging, id, name), "utf8");

async function backup(mods: IMod[], replacement = false) {
  const { batch, failed } = await store.capture(
    root,
    staging,
    GAME,
    mods.map((entry) => ({ mod: entry, enabledIn: ["profile"] })),
    replacement,
  );
  expect(failed).toEqual([]);
  return batch!;
}

async function backupAndRemove(entry: IMod, replacement = false) {
  const batch = await backup([entry], replacement);
  await rm(path.join(staging, entry.installationPath), { recursive: true });
  await store.finish(root, batch.id, true);
  return batch;
}

beforeEach(async () => {
  const base = await makeTempDir("recovery-store-");
  staging = path.join(base, "staging");
  root = path.join(base, "Recovery");
  await mkdir(staging);
  statfs.bavail = 1024 ** 3;
  await restart();
});

describe("capture", () => {
  it("copies files that later change in staging", async () => {
    await install("First", { "sub/file.txt": "old" });
    const batch = await backup([mod("First")]);
    await install("First", { "sub/file.txt": "new" });

    expect(await readFile(path.join(root, batch.id, "0", "sub", "file.txt"), "utf8")).toBe("old");
    await expect(store.verifyRemoval(batch, mod("First"), staging)).rejects.toThrow(/changed/);
  });

  it("has nothing to back up for a mod whose folder is gone", async () => {
    expect(
      await store.capture(root, staging, GAME, [{ mod: mod("Gone"), enabledIn: [] }], false),
    ).toEqual({ failed: [] });
  });

  it("still backs up the rest of a batch", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backup([mod("Gone"), mod("First")]);

    expect(batch.items.map((item) => item.mod.id)).toEqual(["First"]);
  });

  it("reports a mod holding a link and leaves no partial copy of it", async () => {
    await install("First", { "a.txt": "a" });
    await install("Linked", { "a.txt": "a" });
    await symlink(path.join(staging, "First"), path.join(staging, "Linked", "link"), "junction");

    const { batch, failed } = await store.capture(
      root,
      staging,
      GAME,
      [mod("Linked"), mod("First")].map((entry) => ({ mod: entry, enabledIn: [] })),
      false,
    );

    expect(failed).toEqual([{ id: "Linked", reason: expect.stringMatching(/link/) as string }]);
    expect(batch?.items.map((item) => item.mod.id)).toEqual(["First"]);
    expect((await readdir(path.join(root, batch!.id))).sort()).toEqual(["0", "record.json"]);
  });

  it("works in a staging folder that is itself a link", async () => {
    await install("First", { "a.txt": "a" });
    const link = staging + "-link";
    await symlink(staging, link, "junction");

    const { batch } = await store.capture(
      root,
      link,
      GAME,
      [{ mod: mod("First"), enabledIn: [] }],
      false,
    );

    expect(batch?.items).toHaveLength(1);
  });

  it("does not start a copy that would fill the drive", async () => {
    await install("First", { "a.txt": "a" });
    statfs.bavail = 10;

    const { batch, failed } = await store.capture(
      root,
      staging,
      GAME,
      [{ mod: mod("First"), enabledIn: [] }],
      false,
    );

    expect(batch).toBeUndefined();
    expect(failed[0].reason).toMatch(/free space/);
    expect(await readdir(root)).toEqual([]);
  });

  it.each(["..", "a/b", "a\\b", "dot."])("refuses the folder name %s", async (name) => {
    await expect(
      store.capture(
        root,
        staging,
        GAME,
        [{ mod: { ...mod("First"), installationPath: name }, enabledIn: [] }],
        false,
      ),
    ).rejects.toThrow(/Invalid/);
  });
});

describe("retention", () => {
  it("keeps the newest 20 completed backups and every unfinished one", async () => {
    await install("First", { "a.txt": "a" });
    const unfinished = await backup([mod("First")]);
    await store.finish(root, unfinished.id, false);
    const dropped: StoreModule.RecoveryBatch[] = [];
    for (let i = 0; i < 21; i++) {
      dropped.push(...(await store.finish(root, (await backup([mod("First")])).id, true)));
    }
    expect(dropped).toHaveLength(1);

    const { records } = await store.listRecovery(root);
    expect(records.filter((record) => record.status === "removed")).toHaveLength(20);
    expect(records.map((record) => record.id)).toContain(unfinished.id);
  });

  it("keeps as many completed backups as it's told", async () => {
    await install("First", { "a.txt": "a" });
    for (let i = 0; i < 3; i++) {
      await store.finish(root, (await backup([mod("First")])).id, true, 2);
    }

    expect((await store.listRecovery(root)).records).toHaveLength(2);
  });

  it("drops the oldest beyond the size limit but always keeps the newest", async () => {
    await install("First", { "a.txt": "a" });
    const huge = async () => {
      const batch = await backup([mod("First")]);
      const file = path.join(root, batch.id, "record.json");
      const record = JSON.parse(await readFile(file, "utf8")) as typeof batch;
      record.items[0].bytes = store.MAX_BACKUP_BYTES + 1;
      await writeFile(file, JSON.stringify(record));
      await store.finish(root, batch.id, true);
      return batch.id;
    };
    await huge();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newest = await huge();

    expect((await store.listRecovery(root)).records.map((record) => record.id)).toEqual([newest]);
  });

  it("does not clear a backup in use", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backup([mod("First")]);

    await expect(store.clearRecovery(root, [batch.id])).rejects.toThrow(/active/);
  });

  it("expires completed backups only", async () => {
    await install("First", { "a.txt": "a" });
    await install("Second", { "a.txt": "a" });
    const done = await backupAndRemove(mod("First"));
    const partial = await backup([mod("Second")]);
    await store.finish(root, partial.id, false);
    const expired = await store.expireBackups(root, [done.id, partial.id]);

    expect(expired.map((record) => record.id)).toEqual([done.id]);
    expect((await store.listRecovery(root)).records.map((record) => record.id)).toEqual([
      partial.id,
    ]);
  });
});

describe("a damaged record", () => {
  it("is reported without hiding or blocking the others", async () => {
    await install("First", { "a.txt": "a" });
    const broken = await backupAndRemove(mod("First"));
    await writeFile(path.join(root, broken.id, "record.json"), "");
    await install("Second", { "a.txt": "a" });
    const good = await backupAndRemove(mod("Second"));

    const { records, damaged } = await store.listRecovery(root);
    expect(records.map((record) => record.id)).toEqual([good.id]);
    expect(damaged).toEqual([broken.id]);

    await store.expireBackups(root, [broken.id]);
    expect((await store.listRecovery(root)).damaged).toEqual([broken.id]);
    await store.clearRecovery(root, [broken.id]);
    expect((await store.listRecovery(root)).damaged).toEqual([]);
  });

  it("can't be used to delete outside the cache", async () => {
    await mkdir(root);
    await expect(store.clearRecovery(root, [".."])).rejects.toThrow(/Invalid/);
  });
});

describe("recover", () => {
  it("restores a removed mod once, after a restart", async () => {
    await install("First", { "sub/file.txt": "old" });
    await mkdir(path.join(staging, "First", "empty"));
    const batch = await backupAndRemove(mod("First"));
    await restart();
    const register = vi.fn();
    await store.recover(root, batch.id, 0, staging, noCheck, register);

    expect(await inMod("First", "sub/file.txt")).toBe("old");
    expect(await readdir(path.join(staging, "First"))).toEqual(["empty", "sub"]);
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ enabledIn: ["profile"] }));
    await expect(store.recover(root, batch.id, 0, staging, noCheck, register)).rejects.toThrow(
      /unavailable/,
    );
  });

  it("never overwrites files it does not know", async () => {
    await install("First", { "a.txt": "old", "b.txt": "b" });
    const batch = await backupAndRemove(mod("First"));
    await install("First", { "a.txt": "edited" });

    await expect(store.recover(root, batch.id, 0, staging, noCheck, vi.fn())).rejects.toThrow(
      /overwritten/,
    );
    expect(await readdir(path.join(staging, "First"))).toEqual(["a.txt"]);
    expect(await inMod("First", "a.txt")).toBe("edited");
  });

  it("rejects a tampered backup and leaves staging alone", async () => {
    await install("First", { "a.txt": "old" });
    const batch = await backupAndRemove(mod("First"));
    await writeFile(path.join(root, batch.id, "0", "a.txt"), "bad");

    await expect(store.recover(root, batch.id, 0, staging, noCheck, vi.fn())).rejects.toThrow(
      /changed/,
    );
    expect(await readdir(staging)).toEqual([]);
  });

  it("stops when the caller's check fails", async () => {
    await install("First", { "a.txt": "old" });
    const batch = await backupAndRemove(mod("First"));
    const refuse = () => {
      throw new Error("wrong game");
    };

    await expect(store.recover(root, batch.id, 0, staging, refuse, vi.fn())).rejects.toThrow(
      "wrong game",
    );
    expect(await readdir(staging)).toEqual([]);
  });
});

/** Backs up several mods in one removal, as removing a selection does, then deletes them. */
async function removeTogether(ids: string[]) {
  for (const id of ids) await install(id, { [id + ".txt"]: id + " content" });
  const batch = await backup(ids.map((id) => mod(id)));
  for (const id of ids) await rm(path.join(staging, id), { recursive: true });
  await store.finish(root, batch.id, true);
  return batch;
}

describe("recoverAll", () => {
  it("restores every mod of a removal in one operation", async () => {
    const batch = await removeTogether(["First", "Second", "Third"]);
    await restart();
    const register = vi.fn();

    const result = await store.recoverAll(root, batch.id, staging, noCheck, register);

    expect(result).toEqual({ restored: ["First", "Second", "Third"], failed: [] });
    expect(await inMod("Second", "Second.txt")).toBe("Second content");
    expect(register).toHaveBeenCalledTimes(3);
    const [record] = (await store.listRecovery(root)).records;
    expect(record.restored).toEqual(["First", "Second", "Third"]);
    expect(record.status).toBe("removed");
  });

  it("skips mods restored one at a time already", async () => {
    const batch = await removeTogether(["First", "Second"]);
    await store.recover(root, batch.id, 0, staging, noCheck, vi.fn());
    const register = vi.fn();

    const result = await store.recoverAll(root, batch.id, staging, noCheck, register);

    expect(result.restored).toEqual(["Second"]);
    expect(register).toHaveBeenCalledTimes(1);
    await expect(store.recoverAll(root, batch.id, staging, noCheck, vi.fn())).rejects.toThrow(
      /already restored/,
    );
  });

  it("checks every mod first, restores the rest and names what it left", async () => {
    const batch = await removeTogether(["First", "Second", "Third"]);
    await install("Second", { "mine.txt": "not from the backup" });
    const refuseThird = (_: unknown, item: { mod: IMod }) => {
      if (item.mod.id === "Third") throw new Error("A mod already occupies this ID or folder.");
    };

    const result = await store.recoverAll(root, batch.id, staging, refuseThird, vi.fn());

    expect(result.restored).toEqual(["First"]);
    expect(result.failed).toEqual([
      { id: "Second", reason: expect.stringMatching(/overwritten/) },
      { id: "Third", reason: expect.stringMatching(/occupies/) },
    ]);
    expect(await readdir(path.join(staging, "Second"))).toEqual(["mine.txt"]);
    const [record] = (await store.listRecovery(root)).records;
    expect(record.restored).toEqual(["First"]);
  });

  it("changes nothing when the drive can't hold them all", async () => {
    const batch = await removeTogether(["First", "Second"]);
    statfs.bavail = 0;

    await expect(store.recoverAll(root, batch.id, staging, noCheck, vi.fn())).rejects.toThrow(
      /free space/,
    );
    expect(await readdir(staging)).toEqual([]);
  });

  it("keeps what it restored when a later mod fails", async () => {
    const batch = await removeTogether(["First", "Second"]);
    await writeFile(path.join(root, batch.id, "1", "Second.txt"), "tampered");

    const result = await store.recoverAll(root, batch.id, staging, noCheck, vi.fn());

    expect(result.restored).toEqual(["First"]);
    expect(result.failed).toEqual([{ id: "Second", reason: expect.stringMatching(/changed/) }]);
    expect(await readdir(staging)).toEqual(["First"]);
    await restart();
    expect((await store.listRecovery(root)).records[0].restored).toEqual(["First"]);
  });
});

describe("Restore all after the app closed midway", () => {
  it("finishes on the next try without copying again what was already back", async () => {
    const batch = await removeTogether(["First", "Second", "Third"]);
    let closing = true;
    const register = vi.fn((item: { mod: IMod }) => {
      // the app closes once Second's files are in place, before Second is registered
      if (closing && item.mod.id === "Second") throw new Error("app closed");
    });
    const first = await store.recoverAll(root, batch.id, staging, noCheck, register);
    expect(first.restored).toEqual(["First", "Third"]);
    expect(await inMod("Second", "Second.txt")).toBe("Second content");

    await restart();
    closing = false;
    const reports: StoreModule.RecoveryProgress[] = [];
    const second = await store.recoverAll(root, batch.id, staging, noCheck, register, (progress) =>
      reports.push(progress),
    );

    expect(second).toEqual({ restored: ["Second"], failed: [] });
    expect(reports.at(-1)?.bytes).toBe(reports.at(-1)?.total);
    expect((await store.listRecovery(root)).records[0].status).toBe("removed");
  });
});

describe("progress", () => {
  it("reports each mod of a backup and ends at the total", async () => {
    await install("First", { "a.txt": "a".repeat(300) });
    await install("Second", { "b.txt": "b".repeat(100) });
    const reports: StoreModule.RecoveryProgress[] = [];

    await store.capture(
      root,
      staging,
      GAME,
      [mod("First"), mod("Second")].map((entry) => ({ mod: entry, enabledIn: [] })),
      false,
      (progress) => reports.push(progress),
    );

    expect(reports[0]).toMatchObject({ step: "backup", mod: "First", item: 0, items: 2, bytes: 0 });
    expect(reports.some((report) => report.mod === "Second" && report.item === 1)).toBe(true);
    // copied once and read back once
    expect(reports.at(-1)).toMatchObject({ bytes: 800, total: 800 });
  });

  it("reports a restore until every byte is copied and checked", async () => {
    const batch = await removeTogether(["First", "Second"]);
    const reports: StoreModule.RecoveryProgress[] = [];

    await store.recoverAll(root, batch.id, staging, noCheck, vi.fn(), (progress) =>
      reports.push(progress),
    );

    const total = 2 * batch.items.reduce((sum, item) => sum + item.bytes, 0);
    expect(reports.every((report) => report.step === "restore" && report.total === total)).toBe(
      true,
    );
    expect(reports.map((report) => report.mod)).toContain("Second");
    expect(reports.at(-1)?.bytes).toBe(total);
  });
});

describe("after the app closed midway", () => {
  it("drops a copy that was still being written", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backup([mod("First")]);
    await rename(path.join(root, batch.id), path.join(root, batch.id + ".pending"));
    await restart();
    await store.tidyRecovery(root);

    expect(await readdir(root)).toEqual([]);
    expect(await inMod("First", "a.txt")).toBe("a");
  });

  it("before removal: the mod is intact and restoring only registers it", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backup([mod("First")]);
    await restart();
    expect(store.interrupted((await store.listRecovery(root)).records)).toHaveLength(1);
    const register = vi.fn();
    await store.recover(root, batch.id, 0, staging, noCheck, register);

    expect(register).toHaveBeenCalledOnce();
    expect(store.interrupted((await store.listRecovery(root)).records)).toEqual([]);
  });

  it("during removal: what is left of the mod is completed from the backup", async () => {
    await install("First", { "a.txt": "a", "sub/b.txt": "b", "sub/c.txt": "c" });
    const batch = await backup([mod("First")]);
    await rm(path.join(staging, "First", "a.txt"));
    await rm(path.join(staging, "First", "sub", "b.txt"));
    await restart();
    await store.recover(root, batch.id, 0, staging, noCheck, vi.fn());

    expect(await inMod("First", "a.txt")).toBe("a");
    expect(await inMod("First", "sub/b.txt")).toBe("b");
    expect(await readdir(staging)).toEqual(["First"]);
  });

  it("after removal: the mod can be restored", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backup([mod("First")]);
    await rm(path.join(staging, "First"), { recursive: true });
    await restart();
    await store.recover(root, batch.id, 0, staging, noCheck, vi.fn());

    expect(await inMod("First", "a.txt")).toBe("a");
  });

  it("after the files are back but before the mod is registered: restoring again registers it", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backupAndRemove(mod("First"));
    const crash = () => {
      throw new Error("closed");
    };
    await expect(store.recover(root, batch.id, 0, staging, noCheck, crash)).rejects.toThrow(
      "closed",
    );
    await restart();
    const register = vi.fn();
    await store.recover(root, batch.id, 0, staging, noCheck, register);

    expect(register).toHaveBeenCalledOnce();
  });

  it("during a restore: its unfinished copy is cleaned up", async () => {
    await install("First", { "a.txt": "a" });
    const batch = await backupAndRemove(mod("First"));
    await install("__vortex_auraforge-left", { "a.txt": "a" });
    await store.recover(root, batch.id, 0, staging, noCheck, vi.fn());

    expect(await readdir(staging)).toEqual(["First"]);
  });
});

describe("isSameInstall", () => {
  const saved = mod("First");
  it("matches the same install after its time was reloaded as text", () => {
    expect(store.isSameInstall(JSON.parse(JSON.stringify(saved)) as IMod, saved)).toBe(true);
  });
  it("matches the bare entry a staging folder scan adds", () => {
    expect(store.isSameInstall(makeMod({ id: "First", installationPath: "First" }), saved)).toBe(
      true,
    );
  });
  it("tells another version apart", () => {
    expect(store.isSameInstall(mod("First", "2"), saved)).toBe(false);
  });
});

describe("rollbackUpdate", () => {
  let installed: IMod | undefined;
  let previous: string;

  /** Removes the installed version the way the removal service does, with its own backup. */
  const removeCurrent = async (digest: string) => {
    const batch = await backup([installed!], true);
    expect(batch.items[0].digest).toBe(digest);
    await rm(path.join(staging, "First"), { recursive: true });
    await store.finish(root, batch.id, true);
    installed = undefined;
  };
  const rollback = (remove = removeCurrent) =>
    store.rollbackUpdate(
      root,
      previous,
      staging,
      () => installed,
      remove,
      () =>
        store.recover(root, previous, 0, staging, noCheck, (item) => {
          installed = item.mod;
        }),
    );

  beforeEach(async () => {
    await install("First", { "a.txt": "one", "only-old.txt": "x" });
    previous = (await backupAndRemove(mod("First", "1"), true)).id;
    installed = mod("First", "2");
    await install("First", { "a.txt": "two" });
    await store.bindReplacement(root, previous, staging, installed);
  });

  it("swaps the versions and keeps a backup of the newer one", async () => {
    await rollback();

    expect(installed?.attributes?.version).toBe("1");
    expect(await readdir(path.join(staging, "First"))).toEqual(["a.txt", "only-old.txt"]);
    const { records } = await store.listRecovery(root);
    expect(
      records.flatMap((record) => record.items.map((item) => item.mod.attributes?.version)).sort(),
    ).toEqual(["1", "2"]);
  });

  it("works after a restart, when the install time is reloaded as text", async () => {
    installed = JSON.parse(JSON.stringify(installed)) as IMod;
    await restart();
    await rollback();

    expect(await inMod("First", "a.txt")).toBe("one");
  });

  it("refuses when the updated mod was edited", async () => {
    await install("First", { "a.txt": "my edit" });

    await expect(rollback()).rejects.toThrow(/changed/);
    expect(await inMod("First", "a.txt")).toBe("my edit");
  });

  it("can be finished by hand if the app closes between removing and restoring", async () => {
    const crash = async (digest: string) => {
      await removeCurrent(digest);
      throw new Error("closed");
    };
    await expect(rollback(crash)).rejects.toThrow("closed");
    await restart();
    await store.recover(root, previous, 0, staging, noCheck, vi.fn());

    expect(await inMod("First", "a.txt")).toBe("one");
    expect((await store.listRecovery(root)).records).toHaveLength(2);
  });
});
