import { readdir, stat } from "node:fs/promises";
import * as path from "node:path";

import { getErrorMessageOrDefault, VortexGameId } from "@vortex/shared";
import { CycleError } from "@vortex/shared/errors";

import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IState } from "@/types/IState";
import { laterT } from "@/util/i18n";

import { downloadsForGame } from "../../../download_management/selectors";
import type { IPluginNeed } from "../../../gamebryo_plugin_management/util/pluginNeeds";
import { getGame } from "../../../gamemode_management/util/getGame";
import type { IModRequirementExt } from "../../../health_check/types";
import { findUnmetNexusRequirements } from "../../../health_check/utils/modRequirements/unmetRequirements";
import { nexusGameId } from "../../../nexus_integration/util/convertGameId";
import { installPathForGame } from "../../selectors";
import type { IMod, IModRule } from "../../types/IMod";
import { getManifest } from "../activationStore";
import allTypesSupported from "../allTypesSupported";
import { findDownloadByRef } from "../dependencies";
import { getCurrentActivator, getSelectedActivator } from "../deploymentMethods";
import { findModByRef } from "../findModByRef";
import modName, { renderModReference } from "../modName";
import sortMods from "../sort";
import { testModReference } from "../testModReference";

/** Two enabled mods hold the same files and nobody has said whose win. */
export interface IConflictProblem {
  kind: "conflict";
  id: string;
  modIds: [string, string];
  files: string[];
}

/** An enabled mod needs one that isn't enabled. */
export interface IRequirementProblem {
  kind: "requirement";
  id: string;
  modId: string;
  rule: IModRule;
  /** What's missing, by name. */
  name: string;
  /** An installed mod that would meet it once switched on. */
  installedId?: string;
  /** A download that would meet it once installed. */
  downloadId?: string;
  /** Set for one from the mod's page on Nexus Mods rather than from a rule stored with the mod. */
  nexus?: {
    /** The page of the mod that needs it, and the entry there, as Health check hides them. */
    modId: number;
    requirementId: string;
    /** What the author wrote about it. */
    notes?: string;
  };
}

/** A switched-on plugin only works with another plugin, which the game won't have. */
export interface IPluginProblem extends IPluginNeed {
  kind: "plugin";
  id: string;
}

/** An enabled mod's own files are gone from the mods folder. */
export interface IStagedProblem {
  kind: "staged";
  id: string;
  modId: string;
}

/** Two enabled mods are marked as not working together. */
export interface IIncompatibleProblem {
  kind: "incompatible";
  id: string;
  modIds: [string, string];
  /** The rule saying so, and the mod that has it. */
  ruleOwner: string;
  rule: IModRule;
}

/** Load order rules that lead back to where they started. */
export interface ICycleProblem {
  kind: "cycle";
  id: string;
  modIds: string[];
  rules: Array<{ modId: string; otherId: string; rule: IModRule }>;
}

/** Something about the game or the app rather than a mod. */
export interface ISetupProblem {
  kind: "running" | "method" | "folder" | "check";
  id: string;
  detail: string;
}

export type IDeployProblem =
  | IConflictProblem
  | IRequirementProblem
  | IPluginProblem
  | IStagedProblem
  | IIncompatibleProblem
  | ICycleProblem
  | ISetupProblem;

/** What the dependency manager answers "check-deploy" with. */
interface IDeployCheck {
  conflicts?: Array<{ modId: string; otherId: string; files: string[] }>;
  requirements?: Array<{ modId: string; rule: IModRule }>;
  error?: string;
}

/** The problems a deploy can go ahead with, once the owner says so. The engine can't do the rest. */
const ACCEPTABLE = new Set<IDeployProblem["kind"]>([
  "conflict",
  "requirement",
  "plugin",
  "staged",
  "check",
]);

export const isAcceptable = (problem: IDeployProblem): boolean => ACCEPTABLE.has(problem.kind);

/** The mods a problem is about. */
export const problemMods = (problem: IDeployProblem): string[] => {
  switch (problem.kind) {
    case "conflict":
    case "incompatible":
    case "cycle":
      return problem.modIds;
    case "requirement":
    case "plugin":
    case "staged":
      return [problem.modId];
    default:
      return [];
  }
};

const isMissing = (err: unknown) => (err as { code?: string })?.code === "ENOENT";

/** Whether a folder has a file anywhere in it; undefined when the folder isn't there. */
const hasFiles = async (folder: string): Promise<boolean | undefined> => {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (err) {
    if (isMissing(err)) {
      return undefined;
    }
    throw err;
  }
  if (entries.some((entry) => !entry.isDirectory())) {
    return true;
  }
  for (const entry of entries) {
    if (await hasFiles(path.join(folder, entry.name))) {
      return true;
    }
  }
  return false;
};

/**
 * The enabled mods whose files are gone: their folder isn't there, or it's empty while the last
 * deployment had files from it. An empty folder alone is how some mods are made.
 */
const stagedProblems = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  mods: IMod[],
): Promise<IStagedProblem[]> => {
  const staging = installPathForGame(api.getState(), gameId);
  const installed = mods.filter((mod) => mod.state === "installed" && !!mod.installationPath);
  const states = await Promise.all(
    installed.map((mod) => hasFiles(path.join(staging, mod.installationPath))),
  );
  if (states.every((state) => state === true)) {
    return [];
  }
  const types = [...new Set(["", ...installed.map((mod) => mod.type ?? "")])];
  const manifests = await Promise.all(types.map((type) => getManifest(api, type, gameId)));
  const deployed = new Set(
    manifests.flatMap((manifest) => (manifest?.files ?? []).map((file) => file.source)),
  );
  return installed
    .filter(
      (mod, index) =>
        states[index] === undefined ||
        (states[index] === false && deployed.has(mod.installationPath)),
    )
    .map((mod) => ({ kind: "staged", id: `staged:${mod.id}`, modId: mod.id }));
};

const incompatibleProblems = (enabled: { [id: string]: IMod }): IIncompatibleProblem[] => {
  const found = new Map<string, IIncompatibleProblem>();
  for (const mod of Object.values(enabled)) {
    for (const rule of (mod.rules ?? []).filter(({ type }) => type === "conflicts")) {
      const other = findModByRef(rule.reference, enabled);
      if (other !== undefined && other.id !== mod.id) {
        const id = `incompatible:${[mod.id, other.id].sort().join("|")}`;
        found.set(id, {
          kind: "incompatible",
          id,
          modIds: [mod.id, other.id],
          ruleOwner: mod.id,
          rule,
        });
      }
    }
  }
  return [...found.values()];
};

const cycleProblems = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  enabled: { [id: string]: IMod },
): Promise<ICycleProblem[]> => {
  try {
    await sortMods(gameId, Object.values(enabled), api);
    return [];
  } catch (err) {
    if (!(err instanceof CycleError)) {
      throw err;
    }
    return err.cycles.map((modIds) => ({
      kind: "cycle",
      id: `cycle:${[...modIds].sort().join("|")}`,
      modIds,
      rules: modIds.flatMap((modId) =>
        (enabled[modId]?.rules ?? [])
          .filter((rule) => rule.type === "before" || rule.type === "after")
          .flatMap((rule) => {
            const otherId = modIds.find(
              (id) => id !== modId && testModReference(enabled[id], rule.reference),
            );
            return otherId === undefined ? [] : [{ modId, otherId, rule }];
          }),
      ),
    }));
  }
};

const setupProblems = async (
  api: IExtensionApi,
  gameId: VortexGameId,
): Promise<ISetupProblem[]> => {
  const state = api.getState();
  const found: ISetupProblem[] = [];
  const tools = Object.keys(state.session.base.toolsRunning ?? {});
  if (tools.length > 0) {
    found.push({
      kind: "running",
      id: "running",
      detail: tools.map((tool) => path.basename(tool)).join(", "),
    });
  }

  const game = getGame(gameId);
  const gamePath = state.settings.gameMode.discovered?.[gameId]?.path;
  const folderThere =
    gamePath !== undefined &&
    (await stat(gamePath).then(
      () => true,
      () => false,
    ));
  if (game === undefined || !folderThere) {
    found.push({ kind: "folder", id: "folder", detail: gamePath ?? "" });
    return found;
  }

  if (getCurrentActivator(state, gameId, true) === undefined) {
    const selected = getSelectedActivator(state, gameId);
    const modPaths = game.getModPaths(gamePath);
    const types = Object.keys(modPaths).filter((type) => !!modPaths[type]);
    const reason = allTypesSupported(selected, state, gameId, types).errors[0];
    found.push({
      kind: "method",
      id: "method",
      detail: reason?.description(api.translate ?? laterT) ?? "",
    });
  }
  return found;
};

const requirementProblem = (
  state: IState,
  gameId: VortexGameId,
  mods: { [id: string]: IMod },
  { modId, rule }: { modId: string; rule: IModRule },
): IRequirementProblem => {
  const installed = Object.values(mods).find(
    (mod) => mod.id !== modId && mod.state === "installed" && testModReference(mod, rule.reference),
  );
  const name = String(renderModReference(rule.reference, installed, { version: false }));
  const { reference } = rule;
  const key =
    reference.id ??
    reference.repo?.modId ??
    reference.fileMD5 ??
    reference.logicalFileName ??
    reference.fileExpression ??
    name;
  return {
    kind: "requirement",
    id: `requirement:${modId}|${key}`,
    modId,
    rule,
    name,
    installedId: installed?.id,
    downloadId:
      installed === undefined
        ? findDownloadByRef(
            { ...reference, gameId: reference.gameId ?? gameId },
            downloadsForGame(state, gameId),
          )
        : undefined,
  };
};

/** A requirement from Nexus Mods; undefined when a rule of the mod is about the same one. */
const nexusRequirementProblem = (
  state: IState,
  gameId: VortexGameId,
  mods: { [id: string]: IMod },
  known: IDeployProblem[],
  { modId, requirement }: { modId: string; requirement: IModRequirementExt },
): IRequirementProblem | undefined => {
  const installed = mods[requirement.installedModId ?? ""];
  const nexusModId = String(requirement.modId);
  // stored with the mod it's reported already, or it was ignored
  const rules = [
    ...(mods[modId]?.rules ?? []),
    ...known.flatMap((problem) =>
      problem.kind === "requirement" && problem.modId === modId ? [problem.rule] : [],
    ),
  ].filter(({ type }) => type === "requires");
  if (
    rules.some(
      ({ reference }) =>
        (reference.repo?.repository === "nexus" && reference.repo.modId === nexusModId) ||
        testModReference(installed, reference),
    )
  ) {
    return undefined;
  }

  const reference: IModRule["reference"] = {
    repo: {
      repository: "nexus",
      gameId: nexusGameId(getGame(requirement.gameId), requirement.gameId),
      modId: nexusModId,
      fileId: String(requirement.mainFile?.fileId ?? ""),
    },
    versionMatch: "*",
    description: requirement.modName,
  };
  return {
    kind: "requirement",
    id: `requirement:${modId}|nexus:${requirement.uid}`,
    modId,
    rule: { type: "requires", reference },
    name: installed === undefined ? requirement.modName : modName(installed),
    installedId: installed?.id,
    downloadId:
      installed === undefined
        ? findDownloadByRef({ ...reference, gameId }, downloadsForGame(state, gameId))
        : undefined,
    nexus: {
      modId: requirement.requiredBy.modId,
      requirementId: requirement.id,
      notes: requirement.notes?.trim() || undefined,
    },
  };
};

/**
 * AuraForge: everything that stands in the way of deploying a profile, worked out from scratch,
 * whether it's the active one or about to be. The conflicts and stored requirements come from the
 * dependency manager, and those listed on Nexus Mods from Health check. When a check fails, that's a problem too: it never counts as none found.
 */
export async function findDeployProblems(
  api: IExtensionApi,
  profileId: string,
): Promise<IDeployProblem[]> {
  const state = api.getState();
  const profile = state.persistent.profiles[profileId];
  if (profile === undefined) {
    return [];
  }
  const gameId = VortexGameId(profile.gameId);
  const problems: IDeployProblem[] = [];
  const failures: string[] = [];
  const attempt = async (check: () => Promise<IDeployProblem[]>) => {
    try {
      problems.push(...(await check()));
    } catch (err) {
      failures.push(getErrorMessageOrDefault(err));
    }
  };

  await attempt(() => setupProblems(api, gameId));
  // without the game's folder there's nothing to compare the mods against
  if (problems.some(({ kind }) => kind === "folder")) {
    return problems;
  }

  const mods = state.persistent.mods[gameId] ?? {};
  const enabled = Object.fromEntries(
    Object.entries(mods).filter(([id]) => profile.modState?.[id]?.enabled === true),
  );

  // online, so it starts while the rest is looked at
  const online = findUnmetNexusRequirements(api, profileId);

  await attempt(() => cycleProblems(api, gameId, enabled));
  await attempt(() => Promise.resolve(incompatibleProblems(enabled)));

  // the extension that finds conflicts can be switched off, and then nothing in the app has them
  if ((state.session as { dependencies?: unknown }).dependencies !== undefined) {
    await attempt(async () => {
      const [check] = await api.emitAndAwait<IDeployCheck>("check-deploy", profileId);
      if (check === undefined || check.error !== undefined) {
        throw new Error(check?.error ?? "The conflict check gave no answer");
      }
      return [
        ...(check.conflicts ?? []).map(
          ({ modId, otherId, files }): IConflictProblem => ({
            kind: "conflict",
            id: `conflict:${[modId, otherId].sort().join("|")}`,
            modIds: [modId, otherId],
            files,
          }),
        ),
        ...(check.requirements ?? []).map((unmet) =>
          requirementProblem(state, gameId, mods, unmet),
        ),
      ];
    });
  }
  await attempt(async () =>
    (await online).flatMap(
      (unmet) => nexusRequirementProblem(state, gameId, mods, problems, unmet) ?? [],
    ),
  );
  await attempt(async () => {
    // only answered for games with plugins
    const answers = await api.emitAndAwait<IPluginNeed[]>("check-plugin-needs", profileId);
    return answers.flat().map(
      (need): IPluginProblem => ({
        kind: "plugin",
        id: `plugin:${need.plugin}|${need.needs}|${need.state}`.toLowerCase(),
        ...need,
      }),
    );
  });
  await attempt(() => stagedProblems(api, gameId, Object.values(enabled)));

  if (failures.length > 0) {
    problems.push({
      kind: "check",
      id: `check:${failures.join("|")}`,
      detail: failures.join("\n"),
    });
  }
  return problems;
}

/** A mod's name with its version, as the list and the description say it. */
export const nameWithVersion = (mod: IMod | undefined, id: string): string =>
  mod === undefined
    ? id
    : [modName(mod) || id, mod.attributes?.version].filter((part) => !!part).join(" ");
