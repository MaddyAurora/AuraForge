import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";
import { discoveryByGame } from "@/util/selectors";

import { getGame } from "../../../gamemode_management/util/getGame";
import type { IProfile } from "../../../profile_management/types/IProfile";
import type { IMod } from "../../types/IMod";
import { conflictOutcome, type IConflictInfo } from "../mod_relations/modRelations";
import modName from "../modName";
import { doSortMods } from "../sort";
import { isConflictAccepted } from "./acceptedConflict";

/** A collection only lists other mods, so it has no place among the files. */
const COLLECTION_TYPE = "collection";

/** How two mods that share files stand: by a rule, by single files, accepted, or undecided. */
export type PairState = "wins" | "loses" | "split" | "accepted" | "undecided";

export interface ISharedFile {
  /** Where the file goes in the game. */
  path: string;
  /** The mod whose copy the game gets. */
  winner: string;
}

export interface ISharingPair {
  otherId: string;
  state: PairState;
  /** Single files were chosen for one of the two, so a rule no longer settles them all. */
  byFile: boolean;
  files: ISharedFile[];
}

export interface IModOrderRow {
  id: string;
  name: string;
  version: string | undefined;
  /** Its place in the deployment, from 1: a later mod's files replace an earlier one's. */
  position: number;
  pairs: ISharingPair[];
  /** How many of its files another enabled mod has too, and how many of those the game gets. */
  shared: number;
  won: number;
}

/** The page's id, for opening it from elsewhere. */
export const MOD_ORDER_PAGE = "auraforge-mod-order";

export type Conflicts = { [modId: string]: IConflictInfo[] };

const key = (file: string) => file.replace(/\//g, "\\").toLowerCase();

/**
 * AuraForge: a profile's enabled mods in the order they're deployed: one mod type after another,
 * and within a type by the mods' rules. Fails when the rules go round in a circle.
 */
export async function deployOrder(
  api: IExtensionApi,
  profile: IProfile,
  mods: { [id: string]: IMod },
): Promise<IMod[]> {
  const sorted = (await doSortMods(api, profile, mods)).filter(
    (mod) => mod.type !== COLLECTION_TYPE,
  );
  const gamePath = discoveryByGame(api.getState(), profile.gameId)?.path;
  const modPaths = gamePath === undefined ? {} : getGame(profile.gameId)?.getModPaths(gamePath);
  const types = Object.keys(modPaths ?? {});
  const placeOf = (mod: IMod) => {
    const index = types.indexOf(mod.type ?? "");
    return index === -1 ? types.length : index;
  };
  return sorted
    .map((mod, index) => ({ mod, index, place: placeOf(mod) }))
    .sort((lhs, rhs) => lhs.place - rhs.place || lhs.index - rhs.index)
    .map(({ mod }) => mod);
}

/**
 * What each mod in the order shares with the others, and whose copy of each file is used.
 * `undecided` are the mods the dependency manager still wants a decision on: it also knows the
 * rules of the mod database, which aren't stored with the mods.
 */
export function modOrderRows(
  order: IMod[],
  conflicts: Conflicts,
  undecided: ReadonlySet<string>,
): IModOrderRow[] {
  const place = new Map(order.map((mod, index) => [mod.id, index]));
  const overrides = new Map(
    order.map((mod) => [mod.id, new Set((mod.fileOverrides ?? []).map(key))]),
  );
  const pairsOf = (mod: IMod) =>
    (conflicts[mod.id] ?? []).filter(({ otherMod }) => place.has(otherMod.id));

  const sharers = new Map<string, Set<string>>();
  for (const mod of order) {
    for (const { files, otherMod } of pairsOf(mod)) {
      for (const file of files) {
        const ids = sharers.get(key(file)) ?? new Set();
        sharers.set(key(file), ids.add(mod.id).add(otherMod.id));
      }
    }
  }

  // a mod that overrides a file leaves it to the others; of those, the last one deployed wins
  const winners = new Map<string, string>();
  for (const [file, ids] of sharers) {
    const inOrder = [...ids].sort((lhs, rhs) => place.get(lhs)! - place.get(rhs)!);
    const winner =
      inOrder.filter((id) => !overrides.get(id)!.has(file)).at(-1) ?? inOrder[inOrder.length - 1];
    winners.set(file, winner);
  }

  return order.map((mod, index) => {
    const seen = new Set<string>();
    const pairs = pairsOf(mod).map(({ files, otherMod }): ISharingPair => {
      files.forEach((file) => seen.add(key(file)));
      const other = order[place.get(otherMod.id)!];
      const byRule = conflictOutcome(mod, other);
      const byFile = files.some(
        (file) => overrides.get(mod.id)!.has(key(file)) || overrides.get(other.id)!.has(key(file)),
      );
      const own = files.filter((file) => winners.get(key(file)) === mod.id).length;
      const theirs = files.filter((file) => winners.get(key(file)) === other.id).length;
      const state = (): PairState => {
        if (byRule === "unresolved") {
          if (isConflictAccepted(mod, other)) {
            return "accepted";
          }
          if (undecided.has(mod.id) && undecided.has(other.id)) {
            return "undecided";
          }
        } else if (!byFile) {
          return byRule;
        }
        // single files can also go to a third mod, so that neither of these two wins any
        if ((own > 0 && theirs > 0) || (byFile && own === 0 && theirs === 0)) {
          return "split";
        }
        return own > 0 || (theirs === 0 && index > place.get(other.id)!) ? "wins" : "loses";
      };
      return {
        otherId: other.id,
        state: state(),
        byFile,
        files: files.map((file) => ({ path: file, winner: winners.get(key(file))! })),
      };
    });
    return {
      id: mod.id,
      name: modName(mod) || mod.id,
      version: mod.attributes?.version,
      position: index + 1,
      pairs: pairs.sort(
        (lhs, rhs) =>
          Number(rhs.state === "undecided") - Number(lhs.state === "undecided") ||
          place.get(lhs.otherId)! - place.get(rhs.otherId)!,
      ),
      shared: seen.size,
      won: [...seen].filter((file) => winners.get(file) === mod.id).length,
    };
  });
}

/** Which profile, and game, a decision is for. */
export interface IOrderTarget {
  gameId: VortexGameId;
  profile: IProfile;
}
