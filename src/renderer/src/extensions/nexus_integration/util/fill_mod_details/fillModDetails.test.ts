import type NexusT from "@nexusmods/nexus-api";
import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";

import { createModDetailsFiller } from "./fillModDetails";

const GAME = VortexGameId("somegame");

vi.mock("../../util", () => ({
  nexusGames: () => [
    { id: 7, domain_name: "somegame" },
    { id: 8, domain_name: "othergame" },
  ],
  nexusGamesProm: () => Promise.resolve([]),
}));
vi.mock("@/extensions/gamemode_management/util/getGame", () => ({ getGame: () => undefined }));

const uid = (game: number, mod: number) => String((BigInt(game) << 32n) | BigInt(mod));

type Attributes = Record<string, unknown>;

const makeApp = (mods: Record<string, Attributes>) => {
  const state = {
    settings: { profiles: { activeProfileId: "p" } },
    persistent: {
      profiles: { p: { id: "p", gameId: GAME } },
      mods: {
        [GAME]: Object.fromEntries(
          Object.entries(mods).map(([id, attributes]) => [
            id,
            { id, type: "", attributes: { source: "nexus", ...attributes } },
          ]),
        ),
      },
    },
  };
  const set: Array<[string, string, unknown]> = [];
  const dispatch = (action: { payload: unknown }) => {
    const entries = Array.isArray(action.payload) ? action.payload : [action];
    for (const { payload } of entries as Array<{
      payload: { modId: string; attribute: string; value: unknown };
    }>) {
      set.push([payload.modId, payload.attribute, payload.value]);
      state.persistent.mods[GAME][payload.modId].attributes[payload.attribute] = payload.value;
    }
  };
  const modsByUid = vi.fn<(query: unknown, uids: string[]) => Promise<unknown[]>>(() =>
    Promise.resolve([]),
  );
  const api = { getState: () => state, store: { getState: () => state, dispatch } };
  // oxlint-disable typescript/no-unsafe-type-assertion -- only what the lookup uses
  const fill = createModDetailsFiller(
    api as unknown as IExtensionApi,
    { modsByUid } as unknown as NexusT,
  );
  // oxlint-enable typescript/no-unsafe-type-assertion
  return { fill, modsByUid, set, state };
};

const askedFor = (modsByUid: ReturnType<typeof makeApp>["modsByUid"]) =>
  modsByUid.mock.calls.map(([, uids]) => uids);

describe("filling in missing mod details", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks once for all mods without a picture, and leaves the others alone", async () => {
    const { fill, modsByUid } = makeApp({
      bare: { modId: 1 },
      sameMod: { modId: 1 },
      noPicture: { modId: 2, author: "Someone" },
      complete: { modId: 3, author: "Someone", pictureUrl: "https://x/3.png" },
      byHand: { source: undefined },
      elsewhere: { modId: 5, source: "website" },
    });

    await fill();

    expect(askedFor(modsByUid)).toEqual([[uid(7, 1), uid(7, 2)]]);
  });

  it("fills in what is missing and keeps what is there", async () => {
    const { fill, modsByUid, set } = makeApp({ mod: { modId: 1, author: "Mine", category: 4 } });
    modsByUid.mockResolvedValue([
      {
        uid: uid(7, 1),
        name: "Its name",
        author: "Theirs",
        summary: "",
        pictureUrl: "https://x/1.png",
        adultContent: false,
        modCategory: { id: "20,7" },
      },
    ]);

    await fill();

    expect(set).toEqual([
      ["mod", "modName", "Its name"],
      ["mod", "pictureUrl", "https://x/1.png"],
      ["mod", "adultContent", false],
    ]);
  });

  it("takes the category only from the same game", async () => {
    const { fill, modsByUid, set } = makeApp({
      own: { modId: 1 },
      foreign: { modId: 1, downloadGame: "othergame" },
    });
    modsByUid.mockResolvedValue([
      { uid: uid(7, 1), modCategory: { id: "20,7" } },
      { uid: uid(8, 1), modCategory: { id: "30,8" }, author: "Someone" },
    ]);

    await fill();

    expect(set).toEqual([
      ["own", "category", 20],
      ["foreign", "author", "Someone"],
    ]);
  });

  it("doesn't ask again for a mod that has no picture, unless told to", async () => {
    const { fill, modsByUid } = makeApp({ mod: { modId: 1 } });
    await fill();
    await fill();
    expect(modsByUid).toHaveBeenCalledTimes(1);

    await fill({ retry: true });
    expect(modsByUid).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failed lookup", async () => {
    const { fill, modsByUid } = makeApp({ mod: { modId: 1 } });
    modsByUid.mockRejectedValueOnce(new Error("offline"));
    await fill();
    await fill();

    expect(modsByUid).toHaveBeenCalledTimes(2);
  });

  it("skips a mod removed while the site answered", async () => {
    const { fill, modsByUid, set, state } = makeApp({ mod: { modId: 1 } });
    modsByUid.mockImplementation(() => {
      delete state.persistent.mods[GAME]["mod"];
      return Promise.resolve([{ uid: uid(7, 1), author: "Someone" }]);
    });
    await fill();

    expect(set).toEqual([]);
  });
});
