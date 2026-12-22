import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  command: undefined as string | undefined,
  appPath: "",
  userData: "",
}));

const commandFor = (exec: string, args: string[]) =>
  [exec, ...args, "%1"].map((part) => `"${part}"`).join(" ");

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getAppPath: () => fake.appPath,
    getPath: () => fake.userData,
    isDefaultProtocolClient: (_: string, exec: string, args: string[]) =>
      fake.command === commandFor(exec, args),
    setAsDefaultProtocolClient: (_: string, exec: string, args: string[]) => {
      fake.command = commandFor(exec, args);
      return true;
    },
    removeAsDefaultProtocolClient: () => {
      fake.command = undefined;
      return true;
    },
  },
}));
vi.mock("winapi-bindings", () => ({
  default: {
    RegGetValue: () => {
      if (fake.command === undefined) {
        throw new Error("not found");
      }
      return { type: "REG_SZ", value: fake.command };
    },
    RegSetKeyValue: (_hive: string, _path: string, _key: string, value: string) => {
      fake.command = value;
    },
  },
}));
vi.mock("./logging", () => ({ log: vi.fn() }));

import { claimNxmLinks, followMovedFolder, opensNxmLinks, releaseNxmLinks } from "./nxmLinks";

const VORTEX = '"C:\\Vortex\\Vortex.exe" -d "%1"';

beforeEach(() => {
  fake.userData = mkdtempSync(path.join(tmpdir(), "nxm-"));
  fake.appPath = path.join(fake.userData, "app");
  fake.command = VORTEX;
});
afterEach(() => rmSync(fake.userData, { recursive: true, force: true }));

describe.runIf(process.platform === "win32")("nxm links", () => {
  it("gives them back to the program that had them, exactly as it was", () => {
    claimNxmLinks();
    expect(opensNxmLinks()).toBe(true);
    claimNxmLinks();
    releaseNxmLinks();
    expect(fake.command).toBe(VORTEX);
    expect(existsSync(path.join(fake.userData, "nxm-links.json"))).toBe(false);
  });

  it("leaves nothing behind when no program had them", () => {
    fake.command = undefined;
    claimNxmLinks();
    releaseNxmLinks();
    expect(fake.command).toBeUndefined();
  });

  it("doesn't touch links another program took since", () => {
    claimNxmLinks();
    fake.command = '"C:\\Other\\other.exe" "%1"';
    followMovedFolder();
    releaseNxmLinks();
    expect(fake.command).toBe('"C:\\Other\\other.exe" "%1"');
  });

  it("follows its folder when that moves, and still knows who had them", () => {
    claimNxmLinks();
    fake.appPath = path.join(fake.userData, "moved");
    expect(opensNxmLinks()).toBe(false);
    followMovedFolder();
    expect(opensNxmLinks()).toBe(true);
    releaseNxmLinks();
    expect(fake.command).toBe(VORTEX);
  });

  it("never claims them at a start on its own", () => {
    followMovedFolder();
    expect(fake.command).toBe(VORTEX);
  });
});
