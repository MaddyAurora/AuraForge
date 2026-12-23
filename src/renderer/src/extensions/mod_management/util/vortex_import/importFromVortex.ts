import { readdir, readFile, stat } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, unknownToError, VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "../../../../types/IExtensionContext";
import { IGNORABLE_PREFIXES } from "../../../../util/getFileList";
import getNormalizeFunc from "../../../../util/getNormalizeFunc";
import { log } from "../../../../util/log";
import { activeProfile, discoveryByGame, installPathForGame } from "../../../../util/selectors";
import { batchDispatch } from "../../../../util/util";
import { getGame } from "../../../gamemode_management/util/getGame";
import { setModEnabled } from "../../../profile_management/actions/profiles";
import { setDeploymentNecessary } from "../../actions/deployment";
import { addMods } from "../../actions/mods";
import { setActivator, setInstallPath } from "../../actions/settings";
import { STAGING_DIR_TAG, writeStagingTag } from "../../stagingDirectory";
import type { IMod } from "../../types/IMod";
import {
  manifestFromElsewhere,
  takeOverDeployment,
  withActivationLock,
  type TakeOverResult,
} from "../activationStore";
import { getCurrentActivator, getSupportedActivators } from "../deploymentMethods";
import { planImport, type FoundFolders, type IImportPlan } from "./importPlan";
import { ModListError, parseVortexModList, type IListedMod } from "./vortexModList";

const TITLE = "Import from Vortex";
const OFFER_ID = "auraforge-import-from-vortex";

/** Something the user has to put right before their mods can be imported. */
class ImportProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportProblem";
  }
}

async function hasFiles(folder: string): Promise<boolean> {
  const entries = await readdir(folder, { withFileTypes: true });
  if (entries.some((entry) => !entry.isDirectory())) {
    return true;
  }
  for (const entry of entries) {
    if (await hasFiles(path.join(folder, entry.name))) {
      return true;
    }
  }
  return false;
}

async function modFolderNames(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter(
        (name) => !IGNORABLE_PREFIXES.some((prefix) => name.toLowerCase().startsWith(prefix)),
      );
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return [];
    }
    throw err;
  }
}

/** The mods' own folder: the chosen one, or the one in it that Vortex names after the game. */
export async function findModFolder(
  chosen: string,
  gameId: VortexGameId,
  listed: readonly IListedMod[],
): Promise<{ folder: string; found: FoundFolders } | undefined> {
  const wanted = new Set(listed.map(({ mod }) => mod.installationPath.toLowerCase()));
  for (const folder of [chosen, path.join(chosen, gameId), path.join(chosen, gameId, "mods")]) {
    const names = await modFolderNames(folder);
    if (names.some((name) => wanted.has(name.toLowerCase()))) {
      const found = await Promise.all(
        names.map(
          async (name) => [name, { hasFiles: await hasFiles(path.join(folder, name)) }] as const,
        ),
      );
      return { folder, found: new Map(found) };
    }
  }
  return undefined;
}

const nameOf = (mod: IMod) => mod.attributes?.name ?? mod.id;

const MAX_NAMES = 30;

function section(heading: string, mods: readonly IMod[]): string[] {
  if (mods.length === 0) {
    return [];
  }
  const names = mods.slice(0, MAX_NAMES).map((mod) => `  - ${nameOf(mod)}`);
  const more = mods.length - names.length;
  return ["", heading, ...names, ...(more > 0 ? [`  - and ${more} more`] : [])];
}

/** What the import does, for the user to agree to. */
export function describePlan(plan: IImportPlan, folder: string): string {
  return [
    `Mods to add: ${plan.mods.length}. Switched on: ${plan.enabled.length}.`,
    "",
    `They stay where they are, in ${folder}. AuraForge uses that folder for this game from now on, ` +
      "so don't rename or delete it afterwards.",
    "",
    "Mods that Vortex put in the game stay there. Nothing is removed or downloaded.",
    ...section("Switched off, because their folder has no files. Install these again:", plan.empty),
    ...section(
      "Switched off, because the list doesn't have them. Check these before you use them:",
      plan.unlisted,
    ),
    ...section("Left out, because they have no folder:", plan.missing),
  ].join("\n");
}

/** What became of the files Vortex had put in the game. */
export function describeTakeOver(results: readonly TakeOverResult[]): string {
  const taken = results.filter((result) => result.kind === "taken");
  const files = taken.reduce((sum, result) => sum + result.files, 0);
  const left = taken.reduce((sum, result) => sum + result.left, 0);
  const lines = [
    taken.length > 0
      ? `AuraForge now manages the mod files that Vortex put in the game: ${files}.`
      : "No files from Vortex were taken over in the game folder.",
  ];
  if (left > 0) {
    lines.push(
      `Files missing from the game or from their mod: ${left}. AuraForge doesn't count them as ` +
        "deployed, and the next deploy adds the ones the mods still have.",
    );
  }
  if (results.some((result) => result.kind === "refused")) {
    lines.push(
      "Some files in the game folder still belong to Vortex, because its record of them doesn't " +
        "match these mods or this deployment method. AuraForge asks before it removes them.",
    );
  }
  return [...lines, "", "Deploy when you're ready."].join("\n\n").replace(/\n{3,}/g, "\n\n");
}

/** Finds out what an import would do, without changing anything. */
async function prepare(api: IExtensionApi, gameId: VortexGameId, list: string, chosen: string) {
  const state = api.getState();
  const gamePath = discoveryByGame(state, gameId)?.path;
  const game = getGame(gameId);
  if (gamePath === undefined || game === undefined) {
    throw new ImportProblem("AuraForge doesn't know where this game is. Set its folder first.");
  }

  const listed = parseVortexModList(await readFile(list, "utf8"), gameId);
  const place = await findModFolder(chosen, gameId, listed);
  if (place === undefined) {
    throw new ImportProblem(
      "None of the listed mods are in this folder. Choose the one that holds a folder for each mod.",
    );
  }

  const modPaths = game.getModPaths(gamePath);
  const plan = planImport(listed, place.found, new Set(Object.keys(modPaths)));
  if (plan.unknownTypes.length > 0) {
    throw new ImportProblem(
      "AuraForge can't tell yet where some of these mods' files go in the game: " +
        `${plan.unknownTypes.join(", ")}. Support for this game may still have to be downloaded ` +
        "or updated on the Extensions page.",
    );
  }

  // mods already on the list are only in the way if they'd lose their folder
  const known = Object.keys(state.persistent.mods[gameId] ?? {});
  const normalize = await getNormalizeFunc(place.folder);
  const sameFolder =
    normalize(installPathForGame(state, gameId)) === normalize(path.normalize(place.folder));
  if (known.length > 0 && !sameFolder) {
    throw new ImportProblem(
      `AuraForge already has mods for this game, in another folder: ${known.length}. Importing ` +
        "works only for a game without mods.",
    );
  }

  return { folder: path.normalize(place.folder), plan, modPaths, isNew: known.length === 0 };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

/**
 * Chooses the deployment method Vortex used, if it works here, as only then can its files be taken
 * over. Nothing of this copy's own is in the game yet that another method had put there.
 */
async function useSameMethod(
  api: IExtensionApi,
  gameId: VortexGameId,
  folder: string,
  modPaths: Prepared["modPaths"],
): Promise<void> {
  const used = await Promise.all(
    Object.entries(modPaths)
      .filter(([, deployPath]) => deployPath)
      .map(([modType, deployPath]) => manifestFromElsewhere(api, modType, deployPath, folder)),
  );
  const method = getSupportedActivators(api.getState()).find(({ id }) =>
    used.some((manifest) => manifest?.deploymentMethod === id),
  );
  if (method !== undefined && api.getState().settings.mods.activator[gameId] !== method.id) {
    api.store.dispatch(setActivator(gameId, method.id));
  }
}

async function apply(
  api: IExtensionApi,
  gameId: VortexGameId,
  profileId: string,
  { folder, plan, modPaths, isNew }: Prepared,
): Promise<TakeOverResult[]> {
  await writeStagingTag(api, path.join(folder, STAGING_DIR_TAG), gameId);
  const enabled = new Set(plan.enabled);
  // the mods come first: a new mod folder is compared with the list at once
  batchDispatch(api.store, [
    addMods(gameId, plan.mods),
    ...plan.mods.map((mod) => setModEnabled(profileId, mod.id, enabled.has(mod.id))),
    setInstallPath(gameId, folder),
    setDeploymentNecessary(gameId, true),
  ]);

  if (isNew) {
    await useSameMethod(api, gameId, folder, modPaths);
  }
  const methodId = getCurrentActivator(api.getState(), gameId, true)?.id;
  const folders = new Set(plan.mods.map((mod) => mod.installationPath));
  const results: TakeOverResult[] = [];
  await withActivationLock(async () => {
    for (const [modType, deployPath] of Object.entries(modPaths)) {
      if (deployPath) {
        const target = { gameId, modType, deployPath, stagingPath: folder };
        results.push(await takeOverDeployment(api, target, folders, methodId));
      }
    }
  });
  log("info", "imported mods from Vortex", {
    gameId,
    mods: plan.mods.length,
    enabled: plan.enabled.length,
    results,
  });
  return results;
}

/** Asks for Vortex's list of mods and its mod folder, then takes the mods over where they are. */
export async function importFromVortex(api: IExtensionApi): Promise<void> {
  const profile = activeProfile(api.getState());
  if (profile === undefined) {
    return;
  }
  const gameId = VortexGameId(profile.gameId);
  try {
    const intro = await api.showDialog(
      "question",
      TITLE,
      {
        text:
          "This brings over the mods you had in Vortex, without downloading them again.\n\n" +
          "First choose the list of mods: one saved for this game, or a backup of Vortex's " +
          "settings from its state_backups_full folder. Then choose the folder Vortex kept this " +
          "game's mods in.\n\n" +
          "You'll see what happens before anything changes. Close Vortex and the game first.",
      },
      [{ label: "Cancel" }, { label: "Choose list" }],
    );
    if (intro.action !== "Choose list") {
      return;
    }
    const list = await api.selectFile({
      title: "Choose the list of mods",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!list) {
      return;
    }
    const chosen = await api.selectDir({ title: "Choose Vortex's mod folder for this game" });
    if (!chosen || !(await stat(chosen)).isDirectory()) {
      return;
    }

    const prepared = await prepare(api, gameId, list, chosen);
    const answer = await api.showDialog(
      "question",
      TITLE,
      { text: describePlan(prepared.plan, prepared.folder) },
      [{ label: "Cancel" }, { label: "Import" }],
    );
    // the windows above can be open for a while
    if (answer.action !== "Import" || activeProfile(api.getState())?.id !== profile.id) {
      return;
    }

    const results = await apply(api, gameId, profile.id, prepared);
    api.dismissNotification?.(OFFER_ID);
    await api.showDialog("success", "Mods imported", { text: describeTakeOver(results) }, [
      { label: "Close" },
    ]);
  } catch (err) {
    if (err instanceof ImportProblem || err instanceof ModListError) {
      await api.showDialog("info", "Nothing was imported", { text: err.message }, [
        { label: "Close" },
      ]);
      return;
    }
    api.showErrorNotification("The import from Vortex didn't finish", unknownToError(err), {
      allowReport: false,
    });
  }
}

/** Says that Vortex's mods are still in a game that has no mods here yet, and offers the import. */
export function offerImport(api: IExtensionApi): void {
  api.sendNotification?.({
    id: OFFER_ID,
    type: "info",
    title: "Vortex still has mods in this game",
    message: "They were left alone. Import them to manage them here.",
    actions: [
      {
        title: "Import",
        action: () => {
          void importFromVortex(api);
        },
      },
    ],
  });
}
