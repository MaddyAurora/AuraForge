import * as nodeFs from "node:fs";

import { expect, vi } from "vitest";

import { test } from "../../test-utils/deploymentTest";
import type * as fsModule from "../../util/fs";

const drives = vi.hoisted(() => ({ separate: false, next: 0 }));

vi.mock("../../util/fs", async (importOriginal) => ({
  ...(await importOriginal<typeof fsModule>()),
  statSync: (target: string) => {
    const stats = nodeFs.statSync(target);
    return drives.separate ? Object.assign(stats, { dev: ++drives.next }) : stats;
  },
}));

// A deployed file has the id of the staged one, as unrelated files on two drives can also have.
test("a purge deletes files by id only when the mods are on the game's drive", async ({
  makeDeployment,
}) => {
  const h = makeDeployment({ files: { "mod.esp": "esp data" } });
  await h.deploy();

  drives.separate = true;
  await h.method.purge(h.stagingDir, h.gameDir, "skyrimse");
  expect(h.deployedFiles()).toEqual(["mod.esp"]);

  drives.separate = false;
  await h.method.purge(h.stagingDir, h.gameDir, "skyrimse");
  expect(h.deployedFiles()).toEqual([]);
});
