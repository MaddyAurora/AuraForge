import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";

const { listRecovery, recover } = vi.hoisted(() => ({ listRecovery: vi.fn(), recover: vi.fn() }));

vi.mock("./recoveryStore", () => ({ isSameInstall: vi.fn(), listRecovery, recover }));
vi.mock("@/extensions/mod_management/selectors", () => ({ installPathForGame: () => "C:/mods" }));
vi.mock("@/util/getVortexPath", () => ({ default: () => "C:/data" }));

import { restoreReplaced } from "./restoreReplaced";

const GAME = VortexGameId("game");

const app = (mods: object) =>
  ({ store: { getState: () => ({ persistent: { mods: { game: mods } } }) } }) as IExtensionApi;

const record = (id: string, extra: object = {}) => ({
  id,
  game: "game",
  replacement: true,
  created: 100,
  items: [{ mod: { id: "a" } }],
  restored: [],
  ...extra,
});

describe("restoreReplaced", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves a mod that was never taken out", async () => {
    expect(await restoreReplaced(app({ a: {} }), GAME, "a", 50)).toBe(false);
    expect(recover).not.toHaveBeenCalled();
  });

  it("restores the backup the failed update made, not another one", async () => {
    listRecovery.mockResolvedValue({
      records: [
        record("earlier", { created: 10 }),
        record("done", { successor: {} }),
        record("other-mod", { items: [{ mod: { id: "b" } }] }),
        record("removed-by-hand", { replacement: undefined }),
        record("right"),
      ],
    });

    expect(await restoreReplaced(app({}), GAME, "a", 50)).toBe(true);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(recover.mock.calls[0].slice(1, 4)).toEqual(["right", 0, "C:/mods"]);
  });

  it("fails when there's no such backup", async () => {
    listRecovery.mockResolvedValue({ records: [record("earlier", { created: 10 })] });

    await expect(restoreReplaced(app({}), GAME, "a", 50)).rejects.toThrow("No backup");
  });
});
