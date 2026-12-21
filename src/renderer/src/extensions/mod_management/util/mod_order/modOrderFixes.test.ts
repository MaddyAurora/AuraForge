import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { makeApiHarness, makeMod, makeProfile } from "../../../../test-utils/builders";
import { makeDeployedGame } from "../../../../test-utils/deployedGame";
import type { IMod, IModRule } from "../../types/IMod";
import { isConflictAccepted } from "./acceptedConflict";
import { deployOrder } from "./modOrder";
import { acceptIfIdentical, decideWinner, withdrawAcceptance } from "./modOrderFixes";

const gameId = VortexGameId("skyrimse");

const after = (id: string): IModRule =>
  ({ type: "after", reference: { id, versionMatch: "*" } }) as IModRule;

const setup = (rules: { [id: string]: IModRule[] }, disabled: string[] = []) => {
  const profile = makeProfile({
    id: "p",
    gameId,
    modState: Object.fromEntries(
      Object.keys(rules).map((id) => [id, { enabled: !disabled.includes(id), enabledTime: 0 }]),
    ),
  });
  const harness = makeApiHarness({
    profiles: { p: profile },
    activeProfileId: "p",
    mods: {
      [gameId]: Object.fromEntries(
        Object.entries(rules).map(([id, own]) => [
          id,
          makeMod({
            id,
            type: "",
            rules: own,
            attributes: { name: id, installTime: new Date(1000) },
          }),
        ]),
      ),
    },
  });
  const mod = (id: string): IMod => harness.getState().persistent.mods[gameId][id];
  return { api: harness.api, target: { gameId, profile }, mod };
};

describe("decideWinner", () => {
  it("has the winner go after the other mod, in place of the opposite rules", async () => {
    const { api, target, mod } = setup({
      a: [{ ...after("b"), type: "before" }],
      b: [after("a"), after("c")],
      c: [],
    });

    await decideWinner(api, target, "a", "b");

    expect(mod("a").rules).toEqual([after("b")]);
    expect(mod("b").rules).toEqual([after("c")]);
    const order = await deployOrder(api, target.profile, { a: mod("a"), b: mod("b"), c: mod("c") });
    expect(order.map(({ id }) => id)).toEqual(["c", "b", "a"]);
  });

  it("changes nothing when other mods need the opposite order, and names them", async () => {
    const { api, target, mod } = setup({ a: [], b: [after("c")], c: [after("a")] });
    const before = [mod("a"), mod("b"), mod("c")];

    await expect(decideWinner(api, target, "a", "b")).rejects.toThrow("Rules with c need");

    expect([mod("a"), mod("b"), mod("c")]).toEqual(before);
  });

  it("isn't stopped by the rules of a mod that's switched off", async () => {
    const { api, target, mod } = setup({ a: [], b: [after("c")], c: [after("a")] }, ["c"]);
    await decideWinner(api, target, "a", "b");
    expect(mod("a").rules).toEqual([after("b")]);
  });
});

describe("accepting a conflict", () => {
  const same = async (lhs: string, rhs: string) =>
    (await readFile(lhs, "utf8")) === (await readFile(rhs, "utf8"));

  /** Two staged mods with these files, and where the game gets them. */
  const staged = async (contents: { [id: string]: { [file: string]: string } }) => {
    const game = await makeDeployedGame();
    for (const [id, files] of Object.entries(contents)) {
      await mkdir(path.join(game.stagingPath, id, "meshes"), { recursive: true });
      for (const [file, content] of Object.entries(files)) {
        await writeFile(path.join(game.stagingPath, id, file), content);
      }
      game.setState((draft) => {
        draft.persistent.mods[game.gameId][id] = makeMod({
          id,
          installationPath: id,
          attributes: { name: id, installTime: new Date(1000) },
        });
      });
    }
    const target = {
      gameId: VortexGameId(game.gameId),
      profile: game.api.getState().persistent.profiles[game.profileId],
    };
    const mod = (id: string) => game.api.getState().persistent.mods[game.gameId][id];
    const inGame = (...files: string[]) => files.map((file) => path.join(game.dataPath, file));
    return { api: game.api, target, mod, inGame, setState: game.setState };
  };

  it("accepts files that are all identical, until it's taken back", async () => {
    const { api, target, mod, inGame } = await staged({
      a: { "x.esp": "1", "meshes/y.nif": "2" },
      b: { "x.esp": "1", "meshes/y.nif": "2" },
    });
    const files = inGame("x.esp", "meshes/y.nif");

    expect(await acceptIfIdentical(api, target, "a", "b", files, same)).toEqual([]);
    expect(isConflictAccepted(mod("a"), mod("b"))).toBe(true);
    expect(mod("a").rules ?? []).toEqual([]);

    withdrawAcceptance(api, target, "b", "a");
    expect(isConflictAccepted(mod("a"), mod("b"))).toBe(false);
    expect(mod("a").attributes).not.toHaveProperty("acceptedConflicts");
  });

  it("accepts nothing while a file differs, and says which", async () => {
    const { api, target, mod, inGame } = await staged({
      a: { "x.esp": "1", "meshes/y.nif": "2" },
      b: { "x.esp": "1", "meshes/y.nif": "other" },
    });
    const files = inGame("x.esp", "meshes/y.nif");

    expect(await acceptIfIdentical(api, target, "a", "b", files, same)).toEqual([files[1]]);
    expect(isConflictAccepted(mod("a"), mod("b"))).toBe(false);
  });

  it("fails, accepting nothing, when a file can't be read", async () => {
    const { api, target, mod, inGame } = await staged({ a: { "x.esp": "1" }, b: {} });
    await expect(acceptIfIdentical(api, target, "a", "b", inGame("x.esp"), same)).rejects.toThrow(
      "ENOENT",
    );
    expect(isConflictAccepted(mod("a"), mod("b"))).toBe(false);
  });

  it("doesn't accept a mod that was installed again while it compared", async () => {
    const { api, target, mod, inGame, setState } = await staged({
      a: { "x.esp": "1" },
      b: { "x.esp": "1" },
    });
    const reinstallMeanwhile = () => {
      setState((draft) => {
        draft.persistent.mods[target.gameId].b.attributes!.installTime = 2000 as never;
      });
      return Promise.resolve(true);
    };
    await expect(
      acceptIfIdentical(api, target, "a", "b", inGame("x.esp"), reinstallMeanwhile),
    ).rejects.toThrow("installed again");
    expect(isConflictAccepted(mod("a"), mod("b"))).toBe(false);
  });
});
