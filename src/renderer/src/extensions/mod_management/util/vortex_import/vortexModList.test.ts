import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { parseVortexModList } from "./vortexModList";

const GAME = VortexGameId("starfield");
const parse = (data: unknown) => parseVortexModList(JSON.stringify(data), GAME);

describe("a list of one game's mods", () => {
  it("keeps what Vortex knew about a mod", () => {
    const rules = [{ type: "after", reference: { id: "base", versionMatch: "*" } }];
    const [entry] = parse({
      game: "starfield",
      mods: [
        {
          id: "Patch-12-1-0",
          name: "Patch",
          type: "data",
          installationPath: "Patch-12-1-0",
          enabled: true,
          version: "1.0",
          modId: 12,
          fileId: 34,
          source: "nexus",
          archive: "Patch.zip",
          archiveId: "abc",
          archivePresent: false,
          author: null,
          rules,
        },
      ],
    });

    expect(entry).toEqual({
      enabled: true,
      mod: {
        id: "Patch-12-1-0",
        state: "installed",
        type: "data",
        installationPath: "Patch-12-1-0",
        attributes: {
          name: "Patch",
          version: "1.0",
          modId: 12,
          fileId: 34,
          source: "nexus",
          fileName: "Patch.zip",
        },
        rules,
      },
    });
  });

  it("is refused for another game", () => {
    expect(() => parse({ game: "skyrim", mods: [{ id: "a" }] })).toThrow("another game");
  });

  it.each(["..", "C:\\Windows", "a/../../b"])("is refused with a mod in %s", (installationPath) => {
    expect(() => parse({ game: "starfield", mods: [{ id: "a", installationPath }] })).toThrow(
      "isn't in the mod folder itself",
    );
  });
});

describe("a backup of Vortex's state", () => {
  it("takes the installed mods, switched on as in the profile used last", () => {
    const entries = parse({
      persistent: {
        mods: {
          starfield: {
            a: { id: "a", state: "installed", type: "", attributes: { name: "A" } },
            b: { id: "b", state: "installed", type: "" },
            c: { id: "c", state: "downloading" },
          },
          skyrim: { d: { id: "d" } },
        },
        profiles: {
          old: { gameId: "starfield", lastActivated: 1, modState: { b: { enabled: true } } },
          last: { gameId: "starfield", lastActivated: 2, modState: { a: { enabled: true } } },
          other: { gameId: "skyrim", lastActivated: 3, modState: { b: { enabled: true } } },
        },
      },
    });

    expect(entries.map(({ mod, enabled }) => [mod.id, mod.attributes?.name, enabled])).toEqual([
      ["a", "A", true],
      ["b", "b", false],
    ]);
  });
});

it("is refused when it's something else", () => {
  expect(() => parseVortexModList("not json", GAME)).toThrow("can't be read");
  expect(() => parse([{ id: "Starfield.esm" }])).toThrow("isn't a list of mods");
  expect(() => parse({ game: "starfield", mods: [] })).toThrow("no mods");
});
