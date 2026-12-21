import { getErrorMessageOrDefault } from "@vortex/shared";

import { log } from "@/logging";
import type { IExtensionApi } from "@/types/IExtensionContext";

import { checkModRequirements } from "../../checks/modRequirementsCheck";
import { isDependencyHidden, isModRequirementsEnabled } from "../../selectors";
import type { IModRequirementExt, IModRequirementsCheckMetadata } from "../../types";

/** How long a deploy waits for Nexus Mods before it goes on without the lists. */
const PATIENCE_MS = 5000;

/**
 * AuraForge: what the enabled mods of a profile need by their pages on Nexus Mods and don't have,
 * as the Health check page would list it: nothing that's hidden there, and nothing when the check
 * is switched off. A list that can't be had in time is left out, so being offline never stops a
 * deploy.
 */
export async function findUnmetNexusRequirements(
  api: IExtensionApi,
  profileId: string,
): Promise<Array<{ modId: string; requirement: IModRequirementExt }>> {
  const state = api.getState();
  if (!isModRequirementsEnabled(state)) {
    return [];
  }

  const patience = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      checkModRequirements(api, patience.signal, profileId),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const late = new Error("Nexus Mods took too long to answer");
          reject(late);
          patience.abort(late);
        }, PATIENCE_MS);
      }),
    ]);
    const { modRequirements } =
      (result.metadata as IModRequirementsCheckMetadata | undefined) ?? {};
    return Object.values(modRequirements ?? {}).flatMap(({ modId, nexusModId, missingMods }) =>
      missingMods
        .filter(({ id }) => !isDependencyHidden(state, nexusModId, id))
        .map((requirement) => ({ modId, requirement })),
    );
  } catch (err) {
    log("warn", "no Nexus Mods requirements for the deploy check", getErrorMessageOrDefault(err));
    return [];
  } finally {
    clearTimeout(timer);
  }
}
