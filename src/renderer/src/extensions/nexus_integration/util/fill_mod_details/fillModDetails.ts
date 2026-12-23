import type NexusT from "@nexusmods/nexus-api";
import type { IMod as INexusMod, IModQuery } from "@nexusmods/nexus-api";
import { getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import { getGame } from "@/extensions/gamemode_management/util/getGame";
import { setModAttribute } from "@/extensions/mod_management/actions/mods";
import type { IMod } from "@/extensions/mod_management/types/IMod";
import { activeGameId } from "@/extensions/profile_management/selectors";
import { log } from "@/logging";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { batchDispatch } from "@/util/util";

import { nexusGamesProm } from "../../util";
import { nexusGameId } from "../convertGameId";
import { makeModUID } from "../UIDs";

const QUERY: IModQuery = {
  uid: true,
  name: true,
  author: true,
  summary: true,
  description: true,
  pictureUrl: true,
  adultContent: true,
  modCategory: { id: true },
  uploader: { name: true, avatar: true, memberId: true },
};

const isEmpty = (value: unknown) => value === undefined || value === null || value === "";

const lacksDetails = ({ type, attributes }: IMod) =>
  type !== "collection" &&
  attributes?.source === "nexus" &&
  !isEmpty(attributes.modId) &&
  (isEmpty(attributes.pictureUrl) || isEmpty(attributes.author));

/** What the site says about a mod, by the attribute it is kept in. */
const attributesFrom = (found: Partial<INexusMod>, isSameGame: boolean) => {
  // the id is "<category>,<game>"
  const category = Number.parseInt(found.modCategory?.id ?? "", 10);
  return {
    modName: found.name,
    author: found.author,
    shortDescription: found.summary,
    description: found.description,
    pictureUrl: found.pictureUrl,
    adultContent: found.adultContent,
    uploader: found.uploader?.name,
    uploaderAvatar: found.uploader?.avatar,
    uploaderId: found.uploader?.memberId,
    // another game's categories have numbers of their own
    category: isSameGame && !Number.isNaN(category) ? category : undefined,
  };
};

/**
 * Makes the function that looks up the active game's mods that have no picture or author on Nexus
 * Mods, all in one go, and fills in what they lack. What a mod already has is kept. The site
 * answers without a login.
 *
 * A mod is asked about once a session, as many have no picture there either; `retry` asks again.
 */
export function createModDetailsFiller(api: IExtensionApi, nexus: NexusT) {
  const asked = new Set<string>();

  return async (options: { retry?: boolean } = {}): Promise<void> => {
    const gameId: VortexGameId | undefined = activeGameId(api.getState());
    const modsNow = () => api.getState().persistent.mods[gameId] ?? {};
    if (gameId === undefined || !Object.values(modsNow()).some(lacksDetails)) {
      return;
    }

    let uids: string[] = [];
    try {
      // the ids below are made with the site's list of games
      await nexusGamesProm();
      const uidOf = ({ attributes }: IMod) =>
        makeModUID({
          gameId: attributes?.downloadGame ?? gameId,
          modId: String(attributes?.modId),
          fileId: undefined,
        });
      const wanted = Object.values(modsNow()).filter(lacksDetails).map(uidOf);
      uids = [...new Set(wanted)].filter(
        (uid) => uid !== undefined && (options.retry === true || !asked.has(uid)),
      );
      if (uids.length === 0) {
        return;
      }
      uids.forEach((uid) => asked.add(uid));

      const found = new Map((await nexus.modsByUid(QUERY, uids)).map((mod) => [mod.uid, mod]));
      const domain: string | undefined = nexusGameId(getGame(gameId), gameId);
      // read again: mods can be removed or changed while the site answers
      const actions = Object.values(modsNow())
        .filter(lacksDetails)
        .flatMap((mod) => {
          const details = found.get(uidOf(mod));
          if (details === undefined) {
            return [];
          }
          const from = mod.attributes?.downloadGame ?? gameId;
          return Object.entries(attributesFrom(details, from === gameId || from === domain))
            .filter(([key, value]) => !isEmpty(value) && isEmpty(mod.attributes?.[key]))
            .map(([key, value]) => setModAttribute(gameId, mod.id, key, value));
        });
      batchDispatch(api.store, actions);
      log("info", "filled in missing mod details", {
        gameId,
        asked: uids.length,
        found: found.size,
        attributes: actions.length,
      });
    } catch (err) {
      // only decoration is missing, so it waits for the next occasion rather than bother anyone
      uids.forEach((uid) => asked.delete(uid));
      log("warn", "couldn't look up missing mod details", {
        gameId,
        error: getErrorMessageOrDefault(err),
      });
    }
  };
}
