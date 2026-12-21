import { stat } from "node:fs/promises";
import * as path from "path";

import { CycleError } from "@vortex/shared/errors";

import type { IExtensionApi } from "@/types/IExtensionContext";
import { fileMD5 } from "@/util/checksum";
import { discoveryByGame } from "@/util/selectors";
import { batchDispatch } from "@/util/util";

import { getGame } from "../../../gamemode_management/util/getGame";
import { getModType } from "../../../gamemode_management/util/modTypeExtensions";
import { setDeploymentNecessary } from "../../actions/deployment";
import { addModRule, removeModRule, setModAttribute } from "../../actions/mods";
import { installPathForGame } from "../../selectors";
import type { IMod, IModRule } from "../../types/IMod";
import { genSubDirFunc } from "../deploy";
import { deployedFilePath } from "../deployedFilePath";
import modName from "../modName";
import sortMods from "../sort";
import { testModReference } from "../testModReference";
import { ACCEPTED_CONFLICTS, acceptanceStamp } from "./acceptedConflict";
import type { IOrderTarget } from "./modOrder";

const modsOf = (api: IExtensionApi, { gameId }: IOrderTarget) =>
  api.getState().persistent.mods[gameId] ?? {};

const pairOf = (api: IExtensionApi, target: IOrderTarget, lhsId: string, rhsId: string) => {
  const mods = modsOf(api, target);
  const lhs = mods[lhsId];
  const rhs = mods[rhsId];
  if (lhs === undefined || rhs === undefined) {
    throw new Error("One of the mods isn't installed any more.");
  }
  return { mods, lhs, rhs };
};

/** The rules by which a mod goes before or after another. */
const orderRules = (mod: IMod, other: IMod): IModRule[] =>
  (mod.rules ?? []).filter(
    (rule) =>
      (rule.type === "after" || rule.type === "before") && testModReference(other, rule.reference),
  );

/**
 * AuraForge: has one mod's files win over another's, in place of what was decided before. Where
 * other rules need it the other way round, nothing is changed and it says which mods are in the way.
 */
export async function decideWinner(
  api: IExtensionApi,
  target: IOrderTarget,
  winnerId: string,
  loserId: string,
): Promise<void> {
  const { gameId, profile } = target;
  const { mods, lhs: winner, rhs: loser } = pairOf(api, target, winnerId, loserId);
  const rule: IModRule = { type: "after", reference: { id: loserId, versionMatch: "*" } };
  const dropped = [
    ...orderRules(winner, loser).map((old) => ({ modId: winnerId, old })),
    ...orderRules(loser, winner).map((old) => ({ modId: loserId, old })),
  ];
  const without = (mod: IMod) =>
    (mod.rules ?? []).filter((iter) => !dropped.some(({ old }) => old === iter));

  // tried on a copy first, so an impossible order is never stored
  const enabled = Object.values({
    ...mods,
    [winnerId]: { ...winner, rules: [...without(winner), rule] },
    [loserId]: { ...loser, rules: without(loser) },
  }).filter((mod) => profile.modState?.[mod.id]?.enabled === true);
  try {
    await sortMods(gameId, enabled, api);
  } catch (err) {
    if (err instanceof CycleError) {
      const names = [...new Set(err.cycles.flat())]
        .filter((id) => id !== winnerId && id !== loserId)
        .map((id) => modName(mods[id]) || id);
      throw new Error(
        names.length === 0
          ? "Another rule between these mods needs the opposite order."
          : `Rules with ${names.join(", ")} need the opposite order. Change those first.`,
        { cause: err },
      );
    }
    throw err;
  }

  batchDispatch(api.store, [
    ...dropped.map(({ modId, old }) => removeModRule(gameId, modId, old)),
    addModRule(gameId, winnerId, rule),
    setDeploymentNecessary(gameId, true),
  ]);
}

/** Where a mod keeps the file it deploys to a place in the game. */
function stagedFile(api: IExtensionApi, { gameId }: IOrderTarget, mod: IMod, deployed: string) {
  const state = api.getState();
  const game = getGame(gameId);
  const gamePath = discoveryByGame(state, gameId)?.path;
  const base = gamePath === undefined ? undefined : game?.getModPaths(gamePath)[mod.type ?? ""];
  if (game === undefined || base === undefined) {
    throw new Error("The game's folder isn't known.");
  }
  const root = deployedFilePath(base, genSubDirFunc(game, getModType(mod.type))(mod), "");
  return path.join(
    installPathForGame(state, gameId),
    mod.installationPath,
    path.relative(root, deployed),
  );
}

async function sameContent(lhs: string, rhs: string): Promise<boolean> {
  const [lhsStat, rhsStat] = await Promise.all([stat(lhs), stat(rhs)]);
  if (lhsStat.size !== rhsStat.size) {
    return false;
  }
  return (await fileMD5(lhs)) === (await fileMD5(rhs));
}

/** Which of the files two mods share are different; reads them all, so only when asked to. */
export async function differingFiles(
  api: IExtensionApi,
  target: IOrderTarget,
  lhsId: string,
  rhsId: string,
  files: string[],
  same: (lhs: string, rhs: string) => Promise<boolean> = sameContent,
): Promise<string[]> {
  const { lhs, rhs } = pairOf(api, target, lhsId, rhsId);
  const differing: string[] = [];
  // one at a time: archives can be gigabytes, often on one drive
  for (const file of files) {
    if (!(await same(stagedFile(api, target, lhs, file), stagedFile(api, target, rhs, file)))) {
      differing.push(file);
    }
  }
  return differing;
}

/**
 * AuraForge: accepts a conflict nobody has to decide: every file the two mods share is identical,
 * so the game gets the same whichever wins. Answers with the files that aren't, and then accepts
 * nothing. The acceptance is for these two installs only.
 */
export async function acceptIfIdentical(
  api: IExtensionApi,
  target: IOrderTarget,
  lhsId: string,
  rhsId: string,
  files: string[],
  same?: (lhs: string, rhs: string) => Promise<boolean>,
): Promise<string[]> {
  const before = pairOf(api, target, lhsId, rhsId);
  const stamp = acceptanceStamp(before.lhs, before.rhs);
  const differing =
    files.length === 0 ? [] : await differingFiles(api, target, lhsId, rhsId, files, same);
  if (files.length === 0 || differing.length > 0) {
    return differing;
  }
  const { lhs, rhs } = pairOf(api, target, lhsId, rhsId);
  if (acceptanceStamp(lhs, rhs) !== stamp) {
    throw new Error("One of the mods was installed again meanwhile. Compare them again.");
  }
  api.store.dispatch(
    setModAttribute(target.gameId, lhsId, ACCEPTED_CONFLICTS, {
      ...(lhs.attributes?.[ACCEPTED_CONFLICTS] as object | undefined),
      [rhsId]: stamp,
    }),
  );
  return [];
}

/** Takes an acceptance back, so the conflict has to be decided again. */
export function withdrawAcceptance(
  api: IExtensionApi,
  target: IOrderTarget,
  lhsId: string,
  rhsId: string,
): void {
  const mods = modsOf(api, target);
  for (const [modId, otherId] of [
    [lhsId, rhsId],
    [rhsId, lhsId],
  ]) {
    const accepted = mods[modId]?.attributes?.[ACCEPTED_CONFLICTS] as
      | Record<string, string>
      | undefined;
    if (accepted?.[otherId] !== undefined) {
      const { [otherId]: _withdrawn, ...rest } = accepted;
      api.store.dispatch(
        setModAttribute(
          target.gameId,
          modId,
          ACCEPTED_CONFLICTS,
          Object.keys(rest).length > 0 ? rest : undefined,
        ),
      );
    }
  }
}
