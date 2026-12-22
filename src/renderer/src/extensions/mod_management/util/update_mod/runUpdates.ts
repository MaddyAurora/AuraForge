import type { VortexGameId } from "@vortex/shared";
import { getErrorMessageOrDefault } from "@vortex/shared";

import { startActivity, stopActivity } from "@/actions/session";
import { setModsEnabled } from "@/extensions/profile_management/actions/profiles";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { ProcessCanceled, UserCanceled } from "@/util/CustomErrors";
import onceCB from "@/util/onceCB";
import { activeProfile, profileById } from "@/util/selectors";

import { log } from "../../../../logging";
import { restoreReplaced } from "../../../history_management/restoreReplaced";
import type { IMod } from "../../types/IMod";
import modName from "../modName";
import { updatableModIds, UPDATING_ACTIVITY } from "./updatableMods";

const PROGRESS_ID = "mods-updating";
const RESULT_ID = "mods-updated";

/** An update failed, and the version it was replacing couldn't be put back. */
class OldVersionLost extends Error {}

/** The updates of one game that are under way together, which are deployed together. */
interface IRun {
  profileId: string;
  /** Whether Update all started any of them, so it's done with its own, whatever else is found. */
  all: boolean;
  total: number;
  settled: number;
  /** The names of the mods that were updated. */
  updated: string[];
  /** The names of the mods that weren't, which keep their old version. */
  failed: string[];
  /** The names of the mods that weren't, and whose old version couldn't be put back. */
  lost: string[];
}

const runs = new Map<VortexGameId, IRun>();

// One install at a time, so the questions installers ask come one by one.
let lastInstall: Promise<unknown> = Promise.resolve();

const modsOf = (api: IExtensionApi, gameId: VortexGameId): { [modId: string]: IMod } =>
  api.getState().persistent.mods[gameId] ?? {};

const isUpdating = (api: IExtensionApi, modId: string) =>
  (api.getState().session.base.activity[UPDATING_ACTIVITY] ?? []).includes(modId);

/**
 * Downloads a mod's newest file, or finds it among the downloads. Undefined when the file's page was
 * opened in the browser instead, as only Premium members can download from here.
 */
const downloadUpdate = (api: IExtensionApi, gameId: VortexGameId, { attributes }: IMod) =>
  new Promise<string | undefined>((resolve, reject) => {
    const heard = api.events.emit(
      "mod-update",
      attributes?.downloadGame ?? gameId,
      attributes?.modId,
      attributes?.newestFileId,
      attributes?.source,
      (err: Error | null, downloadId?: string) => {
        if (err instanceof ProcessCanceled) {
          resolve(undefined);
        } else if (err) {
          reject(err);
        } else if (downloadId === undefined) {
          reject(new Error("The update wasn't downloaded"));
        } else {
          resolve(downloadId);
        }
      },
    );
    if (heard === false) {
      reject(new Error("Nexus Mods support isn't running"));
    }
  });

/**
 * Installs a downloaded update in place of the mod. The new version is enabled exactly when the
 * old one was, and nothing is deployed yet.
 */
const installUpdate = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  profileId: string,
  oldId: string,
  downloadId: string,
): Promise<string> => {
  const isEnabled = () =>
    profileById(api.getState(), profileId)?.modState?.[oldId]?.enabled === true;
  const wasEnabled = isEnabled();

  const startedAt = Date.now();
  const newId = await new Promise<string>((resolve, reject) => {
    api.events.emit(
      "start-install-download",
      downloadId,
      { allowAutoEnable: false },
      (err: Error | null, id: string) => (err ? reject(err) : resolve(id)),
    );
  }).catch(async (err: unknown) => {
    // the old version is taken out before the new one goes in, so put it back
    try {
      await restoreReplaced(api, gameId, oldId, startedAt);
    } catch (restoreErr) {
      throw new OldVersionLost(getErrorMessageOrDefault(restoreErr));
    }
    throw err;
  });

  if (wasEnabled) {
    const options = { allowAutoDeploy: false, installed: true, skipStateChangeEvent: true };
    if (newId !== oldId && modsOf(api, gameId)[oldId] !== undefined) {
      await setModsEnabled(api, profileId, [oldId], false, options);
    }
    await setModsEnabled(api, profileId, [newId], true, options);
  }
  return newId;
};

const showProgress = (api: IExtensionApi, run: IRun) =>
  api.sendNotification({
    id: PROGRESS_ID,
    type: "activity",
    message:
      run.total === 1 ? "Updating 1 mod" : `Updating mods: ${run.settled} of ${run.total} done`,
    progress: run.total === 1 ? undefined : (run.settled * 100) / run.total,
    noDismiss: true,
    allowSuppress: false,
  });

const deploy = (api: IExtensionApi, profileId: string, done: string) => {
  api.events.emit(
    "deploy-mods",
    onceCB((err: Error | null) => {
      if (err === null) {
        api.sendNotification({
          id: RESULT_ID,
          type: "success",
          message: `${done} and deployed`,
          displayMS: 5000,
        });
        return;
      }
      // stopped at a question or a problem that was shown already
      if (err instanceof UserCanceled || err instanceof ProcessCanceled) {
        api.sendNotification({
          id: RESULT_ID,
          type: "warning",
          message: `${done}, but not deployed yet. Press Deploy when you're ready.`,
        });
        return;
      }
      api.showErrorNotification(`${done}, but the deploy failed`, err, { allowReport: false });
    }),
    profileId,
    undefined,
    { manual: true },
  );
};

/** Deploys once the last update is in, or says why that has to wait. */
const finish = (api: IExtensionApi, gameId: VortexGameId, run: IRun) => {
  const { all, failed, lost, profileId, updated } = run;
  const problems = [
    ...(failed.length > 0
      ? [`Not updated, so still on the old version: ${failed.join(", ")}.`]
      : []),
    ...(lost.length > 0
      ? [`Not updated, and no longer installed: ${lost.join(", ")}. Restore it from History.`]
      : []),
  ];
  if (updated.length === 0 && problems.length === 0) {
    return;
  }

  const state = api.getState();
  const done = updated.length === 1 ? `${updated[0]} updated` : `${updated.length} mods updated`;
  if (updated.length === 0) {
    api.sendNotification({ id: RESULT_ID, type: "warning", message: problems.join(" ") });
    return;
  }

  const needsDeploy = state.persistent.deployment.needToDeploy[gameId] === true;
  const isActive = activeProfile(state)?.id === profileId;
  const waiting = all || !isActive ? 0 : updatableModIds(state).length;

  if (needsDeploy && isActive && problems.length === 0 && waiting === 0) {
    api.dismissNotification(RESULT_ID);
    deploy(api, profileId, done);
    return;
  }

  const reasons = [
    ...problems,
    ...(waiting > 0
      ? [
          `${waiting} more ${waiting === 1 ? "update is" : "updates are"} waiting. ` +
            "AuraForge deploys after the last one. Until then, what you updated isn't in the game.",
        ]
      : []),
    ...(needsDeploy && waiting === 0 ? ["Nothing is deployed yet."] : []),
  ];
  api.sendNotification({
    id: RESULT_ID,
    type: problems.length > 0 ? "warning" : "success",
    message: [`${done}.`, ...reasons].join(" "),
    displayMS: reasons.length === 0 ? 5000 : undefined,
    actions:
      needsDeploy && isActive
        ? [
            {
              title: "Deploy now",
              action: (dismiss) => {
                dismiss();
                deploy(api, profileId, done);
              },
            },
          ]
        : undefined,
  });
};

const updateOne = async (api: IExtensionApi, gameId: VortexGameId, run: IRun, mod: IMod) => {
  try {
    const downloadId = await downloadUpdate(api, gameId, mod);
    if (downloadId === undefined) {
      return;
    }
    const install = lastInstall.then(() =>
      installUpdate(api, gameId, run.profileId, mod.id, downloadId),
    );
    lastInstall = install.catch(() => undefined);
    const newId = await install;
    run.updated.push(modName(modsOf(api, gameId)[newId] ?? mod));
  } catch (err) {
    log("warn", "mod not updated", { modId: mod.id, error: getErrorMessageOrDefault(err) });
    (err instanceof OldVersionLost ? run.lost : run.failed).push(modName(mod));
  }
};

/**
 * Updates the given mods, each to its newest file, then deploys once the last update is in.
 * Updates started while others are still running join them. An update on its own doesn't deploy
 * while the last check's other updates are waiting, unless `all` says these are all there are.
 */
export const runUpdates = async (
  api: IExtensionApi,
  gameId: VortexGameId,
  modIds: string[],
  { all }: { all: boolean },
): Promise<void> => {
  const profileId = activeProfile(api.getState())?.id;
  const mods = modIds
    .filter((modId) => !isUpdating(api, modId))
    .map((modId) => modsOf(api, gameId)[modId])
    .filter((mod) => mod !== undefined);
  if (profileId === undefined || mods.length === 0) {
    return;
  }

  const run = runs.get(gameId) ?? {
    profileId,
    all: false,
    total: 0,
    settled: 0,
    updated: [],
    failed: [],
    lost: [],
  };
  runs.set(gameId, run);
  run.all ||= all;
  run.total += mods.length;
  api.dismissNotification(RESULT_ID);
  showProgress(api, run);

  await Promise.all(
    mods.map(async (mod) => {
      api.store?.dispatch(startActivity(UPDATING_ACTIVITY, mod.id));
      await updateOne(api, gameId, run, mod);
      api.store?.dispatch(stopActivity(UPDATING_ACTIVITY, mod.id));
      run.settled += 1;
      if (run.settled < run.total) {
        showProgress(api, run);
        return;
      }
      runs.delete(gameId);
      api.dismissNotification(PROGRESS_ID);
      finish(api, gameId, run);
    }),
  );
};
