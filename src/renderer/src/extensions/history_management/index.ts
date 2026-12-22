import * as path from "path";

import type { Action } from "redux";
import { generate as shortid } from "shortid";

import type { IExtensionApi, IExtensionContext } from "../../types/IExtensionContext";
import { getCollectionActiveSession } from "../../util/collectionInstallSessionSelectors";
import { ProcessCanceled, UserCanceled } from "../../util/CustomErrors";
import Debouncer from "../../util/Debouncer";
import getVortexPath from "../../util/getVortexPath";
import local from "../../util/local";
import { activeGameId } from "../../util/selectors";
import { batchDispatch } from "../../util/util";
import { addHistoryEvent, markHistoryReverted, setHistoryEvent, showHistory } from "./actions";
import HistoryDialog from "./HistoryDialog";
import { historyLimit } from "./historyLimit";
import HistoryPage from "./HistoryPage";
import HistorySettings from "./HistorySettings";
import { expiredNotice } from "./progressNotice";
import { expireBackups, interrupted, listRecovery, tidyRecovery } from "./recoveryStore";
import { persistentReducer, sessionReducer, settingsReducer } from "./reducers";
import StoragePage from "./StoragePage";
import type { IHistoryEvent, IHistoryStack } from "./types";

interface IHistoryStacks {
  [id: string]: IHistoryStack;
}

const stacks: IHistoryStacks = local<IHistoryStacks>("history-stacks", {});

function registerHistoryStack(id: string, options: IHistoryStack) {
  stacks[id] = options;
}

/** The changes that come with every mod of a collection. */
const COLLECTION_STEPS = new Set(["mod-installed", "mod-enabled", "plugin-enabled"]);

function makeAddToHistory(api: IExtensionApi) {
  let actions: Action[] = [];

  const debouncer = new Debouncer(
    () => {
      batchDispatch(api.store, actions);
      actions = [];
      return Promise.resolve();
    },
    100,
    false,
    false,
  );

  return (stack: string, entry: IHistoryEvent) => {
    // what a collection installs is one change by the user, however many mods it has
    const session = COLLECTION_STEPS.has(entry.type)
      ? getCollectionActiveSession(api.getState())
      : undefined;
    const data =
      session != null && session.gameId === entry.gameId
        ? { ...entry.data, collectionInstall: `collection:${session.sessionId}` }
        : entry.data;
    actions.push(
      addHistoryEvent(
        stack,
        {
          ...entry,
          data,
          reverted: false,
          id: shortid(),
          timestamp: Date.now(),
        },
        stack === "mods" || stack === "plugins" ? historyLimit(api.getState()) : stacks[stack].size,
      ),
    );
    debouncer.schedule();
  };
}

function onErrorImpl(api: IExtensionApi, err: Error, evt: IHistoryEvent, stackId: string) {
  if (err instanceof ProcessCanceled) {
    // says why in words meant for the user, so it needs no error window
    api.sendNotification({
      id: "history-not-undone",
      type: "warning",
      title: "Not fully undone",
      message: err.message,
    });
  } else {
    api.showErrorNotification("Failed to revert event", err, {
      allowReport: !(err instanceof UserCanceled),
    });
  }
  if (evt.reverted) {
    api.store.dispatch(setHistoryEvent(stackId, { ...evt, reverted: false }));
  }
  api.store.dispatch(showHistory(undefined));
}

/** Points out backups that an interrupted removal or restore left behind. */
export async function reportInterrupted(api: IExtensionApi, root: string) {
  await tidyRecovery(root);
  const { records, damaged } = await listRecovery(root);
  const count = interrupted(records).length + damaged.length;
  if (count === 0) return;
  api.sendNotification({
    id: "auraforge-interrupted-recovery",
    type: "warning",
    title: "A mod change did not finish",
    message: `${count} backups need a look before you deploy`,
    actions: [
      {
        title: "Review",
        action: (dismiss) => {
          api.events.emit("show-main-page", "auraforge-history");
          dismiss();
        },
      },
    ],
  });
}

function init(context: IExtensionContext): boolean {
  context.registerReducer(["persistent", "history"], persistentReducer);
  context.registerReducer(["session", "history"], sessionReducer);
  context.registerReducer(["settings", "history"], settingsReducer);
  context.registerSettings("Mods", HistorySettings, undefined, undefined, 80);

  context.once(() => {
    const root = path.join(getVortexPath("userData"), "Recovery");
    void reportInterrupted(context.api, root).catch((error: unknown) =>
      context.api.showErrorNotification("Recovery cache unavailable", error, {
        allowReport: false,
      }),
    );
    context.api.onStateChange<IHistoryEvent[]>(
      ["persistent", "history", "historyStacks", "mods"],
      (before, after) => {
        if (!before || !after) return;
        const live = new Set(
          before.filter((e) => !e.expired && e.type === "recovery-batch").map((e) => e.id),
        );
        const expired = after
          .filter((e) => e.expired && live.has(e.id) && e.type === "recovery-batch")
          .map((e) => e.data.recoveryId);
        if (!expired.length) return;
        void expireBackups(root, expired)
          .then((removed) => {
            if (removed.length > 0)
              context.api.sendNotification?.(
                expiredNotice(
                  removed,
                  `History keeps backups for the last ${historyLimit(context.api.getState())} changes to each game.`,
                ),
              );
            window.dispatchEvent(new Event("auraforge-recovery"));
          })
          .catch((error) =>
            context.api.showErrorNotification("Recovery cache cleanup failed", error, {
              allowReport: false,
            }),
          );
      },
    );
  });
  context.registerHistoryStack = registerHistoryStack;
  context.registerAPI("addToHistory", makeAddToHistory(context.api), {});
  context.registerAPI(
    "showHistory",
    (stackId: string) => {
      context.api.store.dispatch(showHistory(stackId));
    },
    {},
  );

  const onClose = () => context.api.store.dispatch(showHistory(undefined));

  const onReverted = (stackId: string, evt: IHistoryEvent) =>
    context.api.store.dispatch(markHistoryReverted(stackId, evt));

  const onError = (err: Error, stackId: string, evt: IHistoryEvent) =>
    onErrorImpl(context.api, err, evt, stackId);

  context.registerMainPage("timer", "History", HistoryPage, {
    id: "auraforge-history",
    // AuraForge: between Extensions (20) and Settings (30), so History sits above Settings
    priority: 25,
    group: "global",
    menuIcon: "timer",
    newLayout: true,
    props: () => ({ api: context.api, stacks, onReverted, onError }),
  });

  // AuraForge: where this game's archives, installed mods and backups are kept, and their size.
  context.registerMainPage("storage", "Storage", StoragePage, {
    id: "auraforge-storage",
    priority: 65,
    group: "per-game",
    menuIcon: "storage",
    newLayout: true,
    visible: () => activeGameId(context.api.getState()) !== undefined,
    props: () => ({}),
  });

  context.registerDialog("history-dialog", HistoryDialog, () => {
    return {
      api: context.api,
      onClose,
      onReverted,
      onError,
      stacks,
    };
  });

  return true;
}

export default init;
