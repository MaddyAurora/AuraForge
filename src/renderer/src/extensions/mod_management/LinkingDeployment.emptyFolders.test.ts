import * as nodeFs from "node:fs";

import { expect, vi } from "vitest";

import { type IDeploymentHarness, test } from "../../test-utils/deploymentTest";
import type { IGame } from "../../types/IGame";
import type * as Api from "../../util/api";

// A game like Cyberpunk 2077: mods merge into one folder, so a deployment skips the full cleanup.
vi.mock("../../util/api", async (original) => ({
  ...(await original<typeof Api>()),
  getGame: (id: string) => ({ id, mergeMods: true }) as IGame,
}));

/** Deploys again with nothing enabled, as removing the mod does. */
async function deployThenRemove(h: IDeploymentHarness) {
  await h.method.prepare(h.gameDir, true, h.manifest(), h.normalize);
  await h.method.finalize("cyberpunk2077", h.gameDir, h.stagingDir);
}

test("removing a mod takes away the folders its deployment created", async ({ makeDeployment }) => {
  const h = makeDeployment({
    gameId: "cyberpunk2077",
    files: { "red4ext/plugins/Camera/Camera.dll": "dll", "archive/pc/mod/camera.archive": "a" },
  });
  // folders the game already had, one with a file of its own
  nodeFs.mkdirSync(h.inGame("red4ext/plugins"), { recursive: true });
  nodeFs.mkdirSync(h.inGame("archive/pc/mod"), { recursive: true });
  nodeFs.writeFileSync(h.inGame("red4ext/plugins/other.ini"), "kept");
  await h.deploy();
  expect(nodeFs.readdirSync(h.inGame("red4ext/plugins/Camera"))).toContain("Camera.dll");

  await deployThenRemove(h);

  expect(nodeFs.existsSync(h.inGame("red4ext/plugins/Camera"))).toBe(false);
  expect(nodeFs.readdirSync(h.inGame("red4ext/plugins"))).toEqual(["other.ini"]);
  // existed before, so it carries no tag and stays even though it is empty now
  expect(nodeFs.readdirSync(h.inGame("archive/pc/mod"))).toEqual([]);
});

test("a created folder that gained a file of the user's stays, with that file", async ({
  makeDeployment,
}) => {
  const h = makeDeployment({
    gameId: "cyberpunk2077",
    files: { "red4ext/plugins/Camera/Camera.dll": "dll" },
  });
  await h.deploy();
  nodeFs.writeFileSync(h.inGame("red4ext/plugins/Camera/camera.log"), "written by the game");

  await deployThenRemove(h);

  expect(nodeFs.readdirSync(h.inGame("red4ext/plugins/Camera")).sort()).toEqual(
    ["__folder_managed_by_vortex", "camera.log"].sort(),
  );
});
