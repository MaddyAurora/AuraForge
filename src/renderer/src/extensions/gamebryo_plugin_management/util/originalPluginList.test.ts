import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { makeTempDir } from "../../../test-utils/tempDir";
import { keepOriginalList } from "./originalPluginList";

let source: string;
let target: string;

beforeEach(async () => {
  const base = await makeTempDir("original-list-");
  source = path.join(base, "game");
  target = path.join(base, "kept", "list");
  await mkdir(source);
});

describe("keepOriginalList", () => {
  it("copies both files as they are and counts the plugins", async () => {
    const list = "# made by the game\r\n*A.esp\r\nB.esp\r\n";
    await writeFile(path.join(source, "plugins.txt"), list);
    await writeFile(path.join(source, "loadorder.txt"), "A.esp\r\nB.esp\r\nC.esp");

    expect(await keepOriginalList(source, target)).toBe(3);
    expect(await readFile(path.join(target, "plugins.txt"), "utf8")).toBe(list);
    expect((await readdir(target)).sort()).toEqual(["loadorder.txt", "plugins.txt"]);
  });

  it("never replaces the first copy", async () => {
    await writeFile(path.join(source, "plugins.txt"), "*First.esp");
    await keepOriginalList(source, target);
    await writeFile(path.join(source, "plugins.txt"), "*Second.esp");

    expect(await keepOriginalList(source, target)).toBeUndefined();
    expect(await readFile(path.join(target, "plugins.txt"), "utf8")).toBe("*First.esp");
  });

  it("starts over after a copy that didn't finish", async () => {
    await mkdir(`${target}.partial`, { recursive: true });
    await writeFile(path.join(`${target}.partial`, "loadorder.txt"), "half");
    await writeFile(path.join(source, "plugins.txt"), "*A.esp");

    expect(await keepOriginalList(source, target)).toBe(1);
    expect(await readdir(target)).toEqual(["plugins.txt"]);
  });

  it("has nothing to tell for a game without a list, and doesn't take a later one for it", async () => {
    expect(await keepOriginalList(source, target)).toBeUndefined();
    await writeFile(path.join(source, "plugins.txt"), "*Ours.esp");
    expect(await keepOriginalList(source, target)).toBeUndefined();
    expect(await readdir(target)).toEqual([]);
  });
});
