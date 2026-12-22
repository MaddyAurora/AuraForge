import { getErrorMessageOrDefault } from "@vortex/shared";

import { setProgress, startActivity, stopActivity } from "@/actions";
import { log } from "@/logging";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { getCollectionActiveSession } from "@/util/collectionInstallSessionSelectors";

import { setDeploymentNecessary } from "../../actions/deployment";
import type { IDeployOptions } from "../../types/IDeployOptions";
import type { FileAction, IFileEntry } from "../../types/IFileEntry";
import { DeployBlocked } from "../exceptions";
import { changeKey } from "../externalChanges";
import type { IOutsideChange } from "../outsideChanges";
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
  /** Files changed outside the app, with what to do about each; undefined until they're found. */
  outside?: IOutsideChange[];
  /** Why they couldn't be looked for. The deploy looks again itself. */
  outsideError?: string;
}

/** What only a review does, provided by whoever runs the deploy. */
export interface IReviewSteps {
  /** Holds back the check until mods being installed are complete. */
  ready?: () => PromiseLike<void>;
  findOutside?: () => Promise<IOutsideChange[]>;
  /** Told what to do about the changes that were on screen when Deploy was pressed. */
  onDecided?: (entries: IFileEntry[]) => void;
}

let current: IBlockedDeploy | undefined;
let answer: { deploy: (accepted: IDeployProblem[]) => void; cancel: () => void } | undefined;
let recheckId = 0;
let steps: IReviewSteps = {};
/** The outside changes as they were shown when Deploy was pressed. */
let decided: IOutsideChange[] = [];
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

let outsideId = 0;

/** Per profile, the problems last accepted and last turned down, by id. */
const accepted = new Map<string, Set<string>>();
const refused = new Map<string, Set<string>>();

const covered = (known: Set<string> | undefined, problems: IDeployProblem[]) =>
  known !== undefined && problems.every(({ id }) => known.has(id));

const idsOf = (problems: IDeployProblem[]) => new Set(problems.map(({ id }) => id));

/** Looks for files changed outside the app, keeping what was chosen for the ones known already. */
const lookOutside = async () => {
  if (steps.findOutside === undefined) {
    return;
  }
  const id = ++outsideId;
  let found: Pick<IBlockedDeploy, "outside" | "outsideError">;
  try {
    await steps.ready?.();
    found = { outside: await steps.findOutside(), outsideError: undefined };
  } catch (err) {
    found = { outside: undefined, outsideError: getErrorMessageOrDefault(err) };
  }
  if (id !== outsideId || current === undefined) {
    return;
  }
  const chosen = new Map(
    (current.outside ?? []).map(({ entry }) => [changeKey(entry), entry.action]),
  );
  update({
    ...current,
    ...found,
    outside: found.outside?.map((change) => {
      const action = chosen.get(changeKey(change.entry));
      return action === undefined ? change : { ...change, entry: { ...change.entry, action } };
    }),
  });
};

/** Sets what to do about files changed outside the app; `pick` leaves one alone with undefined. */
export const chooseOutside = (pick: (change: IOutsideChange) => FileAction | undefined) => {
  if (current?.outside !== undefined) {
    update({
      ...current,
      outside: current.outside.map((change) => {
        const action = pick(change);
        return action === undefined ? change : { ...change, entry: { ...change.entry, action } };
      }),
    });
  }
};

const look = async (api: IExtensionApi, request: IBlockedDeploy, keep: Partial<IBlockedDeploy>) => {
  const id = ++recheckId;
  update({ ...request, ...keep, checking: true });
  let problems: IDeployProblem[];
  try {
    await steps.ready?.();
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
    const looking = look(api, current, {
      grew: false,
      tried: tried === undefined ? current.tried : [...current.tried, tried],
    });
    await Promise.all([looking, lookOutside()]);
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
    if (shown.review && !shown.wanted) {
      decided = shown.outside ?? [];
      update({ ...shown, wanted: true });
    }
    return;
  }
  decided = shown.outside ?? [];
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
      ++outsideId;
      update(undefined);
    };
    answer = {
      deploy: (remaining) => {
        close();
        steps.onDecided?.(decided.map(({ entry }) => entry));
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
 * DeployBlocked when the deploy is called off. A review always waits for the owner, and
 * `reviewSteps` adds what it shows besides.
 */
export const passDeployGate = async (
  api: IExtensionApi,
  profileId: string,
  options: IDeployOptions = {},
  onProgress?: (text: string, percent: number) => void,
  reviewSteps: IReviewSteps = {},
): Promise<IDeployProblem[]> => {
  if (options.review === true) {
    steps = reviewSteps;
    decided = [];
    const reviewed = waitForAnswer(profileId, [], true);
    if (current !== undefined) {
      void look(api, current, {});
      void lookOutside();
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
  steps = {};
  try {
    return await waitForAnswer(profileId, problems);
  } catch (err) {
    stillPending();
    throw err;
  } finally {
    clearInterval(heartbeat);
  }
};
