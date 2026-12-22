import * as path from "path";

import { getErrorMessageOrDefault } from "@vortex/shared";
import { useCallback, useEffect, useState } from "react";
import { useStore } from "react-redux";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import getVortexPath from "../../util/getVortexPath";
import { installPathForGame } from "../mod_management/selectors";
import modName from "../mod_management/util/modName";
import { activeGameId } from "../profile_management/selectors";
import { offerDeploy, progressNotice } from "./progressNotice";
import {
  listRecovery,
  recover,
  recoverAll,
  rollbackUpdate,
  type RecoveryBatch,
} from "./recoveryStore";
import { restoreChecks } from "./restoreChecks";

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
    const { validate, register } = restoreChecks(store, record, staging);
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
    const { validate, register } = restoreChecks(store, record, staging);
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
