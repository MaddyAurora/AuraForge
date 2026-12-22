import { readFileSync } from "node:fs";
import * as path from "node:path";

import { expect, it } from "vitest";

import { VORTEX_VERSION } from "./vortexVersion";

it("is the newest Vortex release in the changelog", () => {
  const changelog = readFileSync(
    path.resolve(__dirname, "../../../../CHANGELOG.md"),
    "utf8",
  );

  expect(/^## \[([^\]]+)\]/m.exec(changelog)?.[1]).toBe(VORTEX_VERSION);
});
