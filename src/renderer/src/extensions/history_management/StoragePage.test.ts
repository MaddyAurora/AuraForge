import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

import { afterEach, describe, expect, it } from "vitest";

import { measure } from "./StoragePage";

describe("measure", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await fs.rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("adds up the files in a folder and its subfolders, and the drive's free space", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "aura-storage-"));
    await fs.writeFile(path.join(dir, "a.bin"), Buffer.alloc(1000));
    await fs.mkdir(path.join(dir, "sub"));
    await fs.writeFile(path.join(dir, "sub", "b.bin"), Buffer.alloc(24));

    const result = await measure(dir);

    expect(result.bytes).toBe(1024);
    expect(result.missing).toBeUndefined();
    expect(result.free).toBeGreaterThan(0);
  });

  it("says a folder that doesn't exist yet is missing, rather than empty", async () => {
    expect(await measure(path.join(os.tmpdir(), "aura-storage-none", "x"))).toEqual({
      missing: true,
    });
  });
});
