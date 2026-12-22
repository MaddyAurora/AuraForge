import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { KEEP, lostProtections, sortByCare } from "./auraforge-upstream.mjs";

const read = (file: string) =>
  fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");

describe("lostProtections", () => {
  it("finds every protection in this checkout", () => {
    expect(lostProtections(read)).toEqual([]);
  });

  it("names each protection whose file an update removed", () => {
    expect(lostProtections(() => undefined)).toHaveLength(KEEP.length);
  });

  it("notices Vortex's updater coming back", () => {
    const lost = lostProtections((file: string) =>
      file.endsWith("updater.ts") ? `${read(file)}\nsetupAutoUpdater(installType);` : read(file),
    );
    expect(lost).toEqual([expect.stringContaining("updater")]);
  });
});

describe("sortByCare", () => {
  it("sorts changed files by what they need", () => {
    expect(
      sortByCare([
        "pnpm-lock.yaml",
        "src/renderer/src/reducers/session.ts",
        "src/main/src/main.ts",
        "extensions/collections/src/index.ts",
        "extensions/collections/src/other.ts",
        "extensions/games/game-skyrimse/index.js",
        ".github/workflows/main.yml",
        "src/renderer/src/views/Page.tsx",
      ]),
    ).toEqual({
      packages: ["pnpm-lock.yaml"],
      savedData: ["src/renderer/src/reducers/session.ts"],
      startup: ["src/main/src/main.ts"],
      extensions: ["extensions/collections", "extensions/games/game-skyrimse"],
      workflows: [".github/workflows/main.yml"],
    });
  });

  it("leaves tests out", () => {
    const care = sortByCare(["src/renderer/src/util/migrate.test.ts", "packages/e2e/package.json"]);
    expect(Object.values(care).flat()).toEqual([]);
  });
});
