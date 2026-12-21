import type { IMod, IModReference, IModRule } from "../../types/IMod";
import { isConflictAccepted } from "../mod_order/acceptedConflict";
import { renderModReference } from "../modName";
import { testModReference } from "../testModReference";

/** What the dependency manager knows of one file conflict: the other mod and the files shared. */
export interface IConflictInfo {
  otherMod: { id: string; name?: string } & Record<string, unknown>;
  files: string[];
}

/** Who provides the shared files: this mod, the other one, or nobody has decided. */
export type ConflictOutcome = "wins" | "loses" | "unresolved";

/** The same, or accepted as the files are identical in both. */
export type ConflictState = ConflictOutcome | "accepted";

export interface IModConflict {
  otherId: string;
  name: string;
  files: number;
  outcome: ConflictState;
}

const refers = (target: IMod | IConflictInfo["otherMod"] | undefined, reference: IModReference) =>
  target !== undefined && testModReference(target as IMod, reference);

/**
 * Whose files win between two conflicting mods, by their load order rules: one loaded "after"
 * the other provides the files. A rule either mod has counts; without one, it's unresolved.
 */
export const conflictOutcome = (
  mod: IMod,
  other: IMod | IConflictInfo["otherMod"],
): ConflictOutcome => {
  const own = (mod.rules ?? []).find(
    (rule) => (rule.type === "after" || rule.type === "before") && refers(other, rule.reference),
  );
  if (own !== undefined) {
    return own.type === "after" ? "wins" : "loses";
  }
  const theirs = ((other as IMod).rules ?? []).find(
    (rule) => (rule.type === "after" || rule.type === "before") && refers(mod, rule.reference),
  );
  if (theirs !== undefined) {
    return theirs.type === "after" ? "loses" : "wins";
  }
  return "unresolved";
};

/** A mod's file conflicts, unresolved first, then by name. */
export const modConflicts = (
  mod: IMod,
  conflicts: IConflictInfo[] | undefined,
  mods: { [id: string]: IMod },
): IModConflict[] =>
  (conflicts ?? [])
    .map((conflict): IModConflict => {
      const other = mods[conflict.otherMod.id] ?? conflict.otherMod;
      const outcome = conflictOutcome(mod, other);
      return {
        otherId: conflict.otherMod.id,
        name:
          mods[conflict.otherMod.id] !== undefined
            ? String(renderModReference(undefined, mods[conflict.otherMod.id], { version: false }))
            : (conflict.otherMod.name ?? conflict.otherMod.id),
        files: conflict.files.length,
        outcome:
          outcome === "unresolved" && isConflictAccepted(mod, mods[conflict.otherMod.id])
            ? "accepted"
            : outcome,
      };
    })
    .sort(
      (lhs, rhs) =>
        Number(rhs.outcome === "unresolved") - Number(lhs.outcome === "unresolved") ||
        lhs.name.localeCompare(rhs.name),
    );

/** How a requirement stands: met by an enabled mod, installed but off, or missing. */
export type RequirementState = "met" | "disabled" | "missing";

export interface IModRequirement {
  name: string;
  kind: "requires" | "recommends";
  state: RequirementState;
}

/** A mod's requirements and recommendations, and whether the active profile meets each. */
export const modRequirements = (
  mod: IMod,
  mods: { [id: string]: IMod },
  isEnabled: (modId: string) => boolean,
): IModRequirement[] =>
  (mod.rules ?? [])
    .filter(
      (rule): rule is IModRule & { type: "requires" | "recommends" } =>
        rule.type === "requires" || rule.type === "recommends",
    )
    .map((rule) => {
      const match = Object.values(mods).find(
        (candidate) => candidate.id !== mod.id && refers(candidate, rule.reference),
      );
      return {
        name: String(renderModReference(rule.reference, match, { version: false })),
        kind: rule.type,
        state: match === undefined ? "missing" : isEnabled(match.id) ? "met" : "disabled",
      };
    });
