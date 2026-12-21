import type { IMod } from "../../types/IMod";

/** The attribute holding a mod's accepted conflicts: the other mod's id, and what was accepted. */
export const ACCEPTED_CONFLICTS = "acceptedConflicts";

/** What identifies one install of a mod; a reinstall, an update or a new type makes another. */
const installStamp = (mod: IMod): string => {
  const time = mod.attributes?.installTime;
  const installed = time === undefined ? 0 : new Date(time as string | number | Date).getTime();
  return `${mod.id}|${mod.type ?? ""}|${installed}`;
};

/** What an acceptance is tied to: exactly these two installs, whichever is named first. */
export const acceptanceStamp = (lhs: IMod, rhs: IMod): string =>
  [installStamp(lhs), installStamp(rhs)].sort().join("||");

const accepts = (mod: IMod, other: IMod): boolean =>
  (mod.attributes?.[ACCEPTED_CONFLICTS] as Record<string, string> | undefined)?.[other.id] ===
  acceptanceStamp(mod, other);

/**
 * AuraForge: whether a file conflict was accepted because the files were identical in both mods.
 * That says nothing about another install of either, so it ends when one is installed again.
 */
export const isConflictAccepted = (lhs: IMod | undefined, rhs: IMod | undefined): boolean =>
  lhs !== undefined && rhs !== undefined && (accepts(lhs, rhs) || accepts(rhs, lhs));
