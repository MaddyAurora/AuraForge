import * as path from "path";

import { getErrorMessageOrDefault } from "@vortex/shared";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "react-redux";
import { batch } from "redux-act";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import getVortexPath from "../../util/getVortexPath";
import { setDeploymentNecessary } from "../mod_management/actions/deployment";
import { addMod } from "../mod_management/actions/mods";
import { installPathForGame } from "../mod_management/selectors";
import modName from "../mod_management/util/modName";
import { setModEnabled } from "../profile_management/actions/profiles";
import { activeGameId } from "../profile_management/selectors";
import { offerDeploy, progressNotice } from "./progressNotice";
import {
  isSameInstall,
  listRecovery,
  recover,
  recoverAll,
  rollbackUpdate,
  type RecoveryBatch,
} from "./recoveryStore";

export function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KiB";
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " MiB";
  return (bytes / 1073741824).toFixed(1) + " GiB";
}

/** What the History page and the recovery panel share: the backups and how to restore them. */
export interface IRecovery {
  root: string;
  /** False until the cache has been read once, so nothing is reported missing before then. */
  loaded: boolean;
  records: RecoveryBatch[];
  damaged: string[];
  /** The action running, such as a record ID with "/all" or an item index; "" when idle. */
  working: string;
  /** The confirmation open, in the same form; "" when none. */
  pending: string;
  setPending: (id: string) => void;
  message: string;
  refresh: () => void;
  /** Runs an action as `id`, then shows its message, or `success` when it returns none. */
  run: (id: string, action: () => Promise<string | void>, success: string) => Promise<void>;
  /** Restores one mod; for a replaced mod whose successor is installed, reverts the update. */
  restore: (record: RecoveryBatch, index: number, rollback?: boolean) => Promise<void>;
  /** Restores every mod of a backup that isn't back yet. Returns the message to show. */
  restoreAll: (record: RecoveryBatch) => Promise<string>;
  /** Whether restoring this item replaces an installed newer version. */
  isRollback: (record: RecoveryBatch, index: number) => boolean;
}

export function useRecovery(api: IExtensionApi): IRecovery {
  const store = useStore<IState>();
  const root = path.join(getVortexPath("userData"), "Recovery");
  const [records, setRecords] = useState<RecoveryBatch[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [damaged, setDamaged] = useState<string[]>([]);
  const [pending, setPending] = useState("");
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    let current = true;
    const load = () => {
      void listRecovery(root)
        .then((value) => {
          if (current) {
            setPending("");
            setRecords(value.records);
            setDamaged(value.damaged);
            setLoaded(true);
          }
        })
        .catch((error: unknown) => {
          if (current) setMessage(getErrorMessageOrDefault(error));
        });
    };
    load();
    window.addEventListener("auraforge-recovery", load);
    return () => {
      current = false;
      window.removeEventListener("auraforge-recovery", load);
    };
  }, [root, revision]);

  async function run(id: string, action: () => Promise<string | void>, success: string) {
    setWorking(id);
    setMessage("");
    try {
      setMessage((await action()) || success);
    } catch (error) {
      setMessage(getErrorMessageOrDefault(error));
    } finally {
      setPending("");
      setWorking("");
      // every view of the cache reloads, this one and the panel or rows beside it
      window.dispatchEvent(new Event("auraforge-recovery"));
    }
  }

  async function restore(record: RecoveryBatch, index: number, rollback = false): Promise<void> {
    const modId = record.items[index].mod.id;
    const current = () => store.getState().persistent.mods[record.game]?.[modId];
    const { activity, toolsRunning } = store.getState().session.base;
    if (activity?.mods?.length || Object.keys(toolsRunning ?? {}).length) {
      throw new Error("Close running tools and wait for mod operations to finish.");
    }
    if (rollback) {
      if (activeGameId(store.getState()) !== record.game)
        throw new Error("Switch to the original game first.");
      const folder = installPathForGame(store.getState(), record.game);
      await rollbackUpdate(
        root,
        record.id,
        folder,
        current,
        (digest) =>
          new Promise<void>((resolve, reject) => {
            if (
              activeGameId(store.getState()) !== record.game ||
              installPathForGame(store.getState(), record.game) !== folder
            ) {
              reject(new Error("Active game or staging folder changed."));
              return;
            }
            const handled = api.events.emit(
              "remove-mod",
              record.game,
              modId,
              (error: Error) => (error ? reject(error) : resolve()),
              { expectedRecoveryDigest: digest, willBeReplaced: true },
            );
            if (!handled) reject(new Error("Removal service unavailable"));
          }),
        () => restore(record, index),
      );
      return;
    }
    const staging = installPathForGame(store.getState(), record.game);
    const { validate, register } = checks(record, staging);
    const notice = progressNotice(api, names(record));
    await recover(root, record.id, index, staging, validate, register, notice.report).finally(
      notice.done,
    );
  }

  /** Restores every mod of a backup that isn't back yet. Returns the message to show. */
  async function restoreAll(record: RecoveryBatch): Promise<string> {
    const { activity, toolsRunning } = store.getState().session.base;
    if (activity?.mods?.length || Object.keys(toolsRunning ?? {}).length) {
      throw new Error("Close running tools and wait for mod operations to finish.");
    }
    const staging = installPathForGame(store.getState(), record.game);
    const { validate, register } = checks(record, staging);
    const notice = progressNotice(api, names(record));
    const result = await recoverAll(
      root,
      record.id,
      staging,
      validate,
      register,
      notice.report,
    ).finally(notice.done);
    if (result.restored.length > 0) offerDeploy(api, result.restored.length);
    const label = names(record);
    const left = result.failed.map((entry) => `${label[entry.id] ?? entry.id}: ${entry.reason}`);
    return (
      `Restored ${result.restored.length} of ${result.restored.length + result.failed.length}.` +
      (left.length > 0
        ? " Not restored: " + left.join("; ")
        : " Review pending deployment changes.")
    );
  }

  function names(record: RecoveryBatch): Record<string, string> {
    return Object.fromEntries(record.items.map((item) => [item.mod.id, modName(item.mod)]));
  }

  // The checks a restore repeats just before it changes staging, and how it registers the mod.
  function checks(record: RecoveryBatch, staging: string) {
    return {
      validate: (batch: RecoveryBatch, { mod }: RecoveryBatch["items"][number]) => {
        const state = store.getState();
        if (
          record.game !== batch.game ||
          activeGameId(state) !== batch.game ||
          installPathForGame(state, batch.game) !== staging
        ) {
          throw new Error("Switch to the original game and confirm its staging location first.");
        }
        const mods = state.persistent.mods[batch.game] ?? {};
        if (
          (mods[mod.id] && !isSameInstall(mods[mod.id], mod)) ||
          Object.values(mods).some(
            (other) =>
              other.id !== mod.id &&
              other.installationPath?.toLowerCase() === mod.installationPath.toLowerCase(),
          )
        ) {
          throw new Error("A mod already occupies this ID or folder. No files replaced.");
        }
      },
      register: ({ mod, enabledIn }: RecoveryBatch["items"][number]) => {
        const profiles = Object.values(store.getState().persistent.profiles).filter(
          (profile) => profile.gameId === record.game,
        );
        store.dispatch(
          batch([
            addMod(record.game, mod),
            ...profiles.map((profile) =>
              setModEnabled(profile.id, mod.id, enabledIn.includes(profile.id)),
            ),
            setDeploymentNecessary(record.game, true),
          ]),
        );
        if (!store.getState().persistent.mods[record.game]?.[mod.id]) {
          throw new Error("Files restored, but registration failed. Inspect the staging folder.");
        }
      },
    };
  }

  function isRollback(record: RecoveryBatch, index: number) {
    return (
      !!record.successor &&
      !!store.getState().persistent.mods[record.game]?.[record.items[index].mod.id]
    );
  }

  return {
    root,
    loaded,
    records,
    damaged,
    working,
    pending,
    setPending,
    message,
    refresh,
    run,
    restore,
    restoreAll,
    isRollback,
  };
}
