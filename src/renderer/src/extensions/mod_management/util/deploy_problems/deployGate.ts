import { getErrorMessageOrDefault } from "@vortex/shared";

import { setProgress, startActivity, stopActivity } from "@/actions";
import { log } from "@/logging";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { getCollectionActiveSession } from "@/util/collectionInstallSessionSelectors";

import { setDeploymentNecessary } from "../../actions/deployment";
import type { IDeployOptions } from "../../types/IDeployOptions";
import { DeployBlocked } from "../exceptions";
import { type IDeployProblem, findDeployProblems, isAcceptable } from "./deployProblems";

/** A deploy that's waiting for a yes, or for its problems to be solved or accepted. */
export interface IBlockedDeploy {
  profileId: string;
  problems: IDeployProblem[];
  /** The problems are being looked for again. */
  checking: boolean;
  /** Fixes run from the window, in words, for the description. */
  tried: string[];
  /** Deploy was asked for and something new turned up instead. */
  grew: boolean;
  /** The owner asked to see what it does, so there may be no problems at all. */
  review: boolean;
  /** Deploy was pressed before the check was done; it goes ahead if that finds nothing. */
  wanted: boolean;
}

let current: IBlockedDeploy | undefined;
let answer: { deploy: (accepted: IDeployProblem[]) => void; cancel: () => void } | undefined;
let recheckId = 0;
const listeners = new Set<() => void>();

const update = (next: IBlockedDeploy | undefined) => {
  current = next;
  listeners.forEach((listener) => listener());
};

export const subscribeToBlockedDeploy = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const blockedDeploy = () => current;

/** Per profile, the problems last accepted and last turned down, by id. */
const accepted = new Map<string, Set<string>>();
const refused = new Map<string, Set<string>>();

const covered = (known: Set<string> | undefined, problems: IDeployProblem[]) =>
  known !== undefined && problems.every(({ id }) => known.has(id));

const idsOf = (problems: IDeployProblem[]) => new Set(problems.map(({ id }) => id));

const look = async (
  api: IExtensionApi,
  request: IBlockedDeploy,
  keep: Partial<IBlockedDeploy>,
  ready: () => PromiseLike<void> = () => Promise.resolve(),
) => {
  const id = ++recheckId;
  update({ ...request, ...keep, checking: true });
  let problems: IDeployProblem[];
  try {
    await ready();
    problems = await findDeployProblems(api, request.profileId);
  } catch (err) {
    const detail = getErrorMessageOrDefault(err);
    problems = [{ kind: "check", id: `check:${detail}`, detail }];
  }
  // closed meanwhile, or a later check has taken over
  if (id !== recheckId || current === undefined) {
    return undefined;
  }
  const { wanted, grew } = current;
  update({
    ...current,
    problems,
    checking: false,
    wanted: false,
    grew: grew || (wanted && problems.length > 0),
  });
  if (wanted && problems.length === 0) {
    answer?.deploy([]);
  }
  return problems;
};

/** Looks again, after a fix or when asked. `tried` says what was done, for the description. */
export const recheckBlockedDeploy = async (api: IExtensionApi, tried?: string): Promise<void> => {
  if (current !== undefined) {
    await look(api, current, {
      grew: false,
      tried: tried === undefined ? current.tried : [...current.tried, tried],
    });
  }
};

/**
 * Deploys with what's listed, if that's still all there is: the problems are looked for once more,
 * and one that wasn't on the list keeps the deploy waiting. In a review it can be asked for while
 * the problems are still being looked for.
 */
export const releaseBlockedDeploy = async (api: IExtensionApi): Promise<void> => {
  const shown = current;
  if (shown === undefined) {
    return;
  }
  if (shown.checking) {
    if (shown.review) {
      update({ ...shown, wanted: true });
    }
    return;
  }
  const known = idsOf(shown.problems);
  const problems = await look(api, shown, { grew: false });
  if (problems === undefined || current === undefined) {
    return;
  }
  if (problems.every((problem) => known.has(problem.id) && isAcceptable(problem))) {
    answer?.deploy(problems);
  } else {
    update({ ...current, grew: problems.some(({ id }) => !known.has(id)) });
  }
};

export const cancelBlockedDeploy = () => answer?.cancel();

const waitForAnswer = (profileId: string, problems: IDeployProblem[], review = false) =>
  new Promise<IDeployProblem[]>((resolve, reject) => {
    const close = () => {
      answer = undefined;
      ++recheckId;
      update(undefined);
    };
    answer = {
      deploy: (remaining) => {
        close();
        accepted.set(profileId, idsOf(remaining));
        refused.delete(profileId);
        resolve(remaining);
      },
      cancel: () => {
        // closing a review says nothing about a deploy that comes by itself later
        if (!review) {
          refused.set(profileId, idsOf(current?.problems ?? problems));
        }
        close();
        reject(new DeployBlocked());
      },
    };
    update({
      profileId,
      problems,
      checking: false,
      tried: [],
      grew: false,
      review,
      wanted: false,
    });
  });

/** The engine answers for these itself, with a notice, unless the owner pressed Deploy. */
const ENGINE_KINDS = new Set<IDeployProblem["kind"]>(["running", "method", "folder"]);

/**
 * AuraForge: lets a deploy through once nothing stands in its way, or the owner has accepted what
 * does. It runs before the deployment takes its lock, so mods can be fixed meanwhile, and before
 * anything is written. Resolves with the problems accepted, none for most deploys; rejects with
 * DeployBlocked when the deploy is called off. A review always waits for the owner; `ready` holds
 * back its check until mods being installed are complete, as the window is up already.
 */
export const passDeployGate = async (
  api: IExtensionApi,
  profileId: string,
  options: IDeployOptions = {},
  onProgress?: (text: string, percent: number) => void,
  ready?: () => PromiseLike<void>,
): Promise<IDeployProblem[]> => {
  if (options.review === true) {
    const reviewed = waitForAnswer(profileId, [], true);
    if (current !== undefined) {
      void look(api, current, {}, ready);
    }
    return reviewed;
  }

  const manual = options.manual === true;
  // a collection's mods arrive in stages, so only the deploy that ends its installation is checked
  const collectionStage =
    !manual &&
    options.isCollectionPostprocessCall !== true &&
    getCollectionActiveSession(api.getState()) != null;
  if (options.skipProblemCheck === true || collectionStage) {
    return [];
  }

  const { store, translate: t } = api;
  const checking = t("Checking for problems");
  onProgress?.(checking, 0);
  store.dispatch(startActivity("mods", "deployment"));
  store.dispatch(setProgress("mods", "deployment", checking, 0));
  let problems: IDeployProblem[];
  try {
    problems = (await findDeployProblems(api, profileId)).filter(
      ({ kind }) => manual || !ENGINE_KINDS.has(kind),
    );
  } finally {
    store.dispatch(stopActivity("mods", "deployment"));
    store.dispatch(setProgress("mods", "deployment", undefined, 0));
  }
  if (problems.length === 0) {
    return [];
  }

  const { gameId } = api.getState().persistent.profiles[profileId] ?? {};
  const pending = api.getState().persistent.deployment.needToDeploy[gameId] === true;
  if (!manual && !pending && problems.every(isAcceptable)) {
    // nothing changed since these were accepted, so another deploy puts in nothing new
    if (covered(accepted.get(profileId), problems)) {
      return problems;
    }
  }
  // an automatic deploy never marked its changes as pending, and turned down, they are
  const stillPending = () => store.dispatch(setDeploymentNecessary(gameId, true));
  if (
    options.skipIfBlocked === true ||
    (options.automatic === true && covered(refused.get(profileId), problems))
  ) {
    // already turned down: the button stays red instead of the same window coming back
    stillPending();
    throw new DeployBlocked();
  }

  log("info", "deploy blocked", {
    profileId,
    kinds: problems.map(({ kind }) => kind),
  });
  // it isn't deploying while it waits, and fixes such as restoring a backup need it not to be
  store.dispatch(stopActivity("mods", "deployment_pending"));
  // whoever asked may take silence for being stuck
  const waiting = t("Waiting for your decision");
  const heartbeat = setInterval(() => onProgress?.(waiting, 0), 5000);
  onProgress?.(waiting, 0);
  try {
    return await waitForAnswer(profileId, problems);
  } catch (err) {
    stillPending();
    throw err;
  } finally {
    clearInterval(heartbeat);
  }
};
