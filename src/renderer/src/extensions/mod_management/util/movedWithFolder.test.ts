import * as path from "path";

import { describe, expect, it } from "vitest";

import { movedWithFolder } from "./movedWithFolder";

const mods = (folder: string, game = "game") =>
  path.resolve(path.sep, folder, "AuraForgeData", "Profile", game, "mods");
const userData = path.resolve(path.sep, "new", "AuraForgeData", "Profile");
const normalize = (input: string) => path.normalize(input).toUpperCase();
const check = (configured: string, deployedFrom: string, left = false) =>
  movedWithFolder({ configured, deployedFrom, userData }, normalize, () => Promise.resolve(left));

describe("movedWithFolder", () => {
  it("recognizes the whole folder having moved", async () => {
    expect(await check(mods("new"), mods("old"))).toBe(true);
  });

  it("leaves the choice to the user when the old folder is still there", async () => {
    expect(await check(mods("new"), mods("old"), true)).toBe(false);
  });

  it("isn't fooled by another game's mods, or mods kept elsewhere", async () => {
    expect(await check(mods("new"), mods("old", "other"))).toBe(false);
    expect(await check(mods("new"), path.resolve(path.sep, "mods"))).toBe(false);
    expect(await check(path.resolve(path.sep, "mods"), mods("old"))).toBe(false);
  });
});
