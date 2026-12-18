import * as path from "path";

import { getErrorMessageOrDefault } from "@vortex/shared";
import React, { useEffect, useState } from "react";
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
  clearRecovery,
  interrupted,
  isSameInstall,
  listRecovery,
  MAX_BACKUP_BYTES,
  MAX_BACKUPS,
  recover,
  recoverAll,
  rollbackUpdate,
  type RecoveryBatch,
} from "./recoveryStore";
import { MAX_OPERATIONS } from "./timeline";

function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KiB";
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " MiB";
  return (bytes / 1073741824).toFixed(1) + " GiB";
}

export default function RecoveryPanel({ api }: { api: IExtensionApi }) {
  const store = useStore<IState>();
  const root = path.join(getVortexPath("userData"), "Recovery");
  const [records, setRecords] = useState<RecoveryBatch[]>([]);
  const [damaged, setDamaged] = useState<string[]>([]);
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    const load = () => {
      void listRecovery(root)
        .then((value) => {
          if (current) {
            setPending("");
            setRecords(value.records);
            setDamaged(value.damaged);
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
  const entries = records.flatMap((record) => record.items);
  const bytes = entries.reduce((sum, item) => sum + item.bytes, 0);
  const unfinished = new Set(interrupted(records).map((record) => record.id));
  const available = records.flatMap((record) =>
    record.items.filter((item) => !record.restored.includes(item.mod.id)),
  );

  async function run(action: () => Promise<string | void>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      setMessage((await action()) || success);
    } catch (error) {
      setMessage(getErrorMessageOrDefault(error));
    } finally {
      setPending("");
      setBusy(false);
      refresh((v) => v + 1);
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

  return (
    <details className="rounded-xl border border-neutral-700 p-4" data-testid="recovery-cache">
      <summary className="cursor-pointer">
        Recovery cache · {size(bytes)} of mod files · {records.length} batches
      </summary>
      <p className="my-3">
        A backup is kept while its removal is one of History&apos;s last {MAX_OPERATIONS} changes.
        Enabling, disabling, installing and deploying count as changes. At most {MAX_BACKUPS}{" "}
        backups and {size(MAX_BACKUP_BYTES)} are kept; older ones are deleted first, and you are
        notified. Interrupted ones stay until you restore or delete them.
      </p>
      {unfinished.size > 0 && (
        <p
          className="my-3 rounded-lg border border-amber-500 p-3"
          role="alert"
          data-testid="recovery-interrupted"
        >
          {unfinished.size} operations did not finish. Restore puts the files and enabled state back
          as they were. Delete the backup if you meant to remove the mod.
        </p>
      )}
      {damaged.length > 0 && (
        <p
          className="my-3 rounded-lg border border-amber-500 p-3"
          role="alert"
          data-testid="recovery-damaged"
        >
          {damaged.length} backups can&apos;t be read and can&apos;t be restored here. Their files
          are still in {root}.
        </p>
      )}
      <div className="flex gap-4">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setPending("");
            refresh((v) => v + 1);
          }}
        >
          Refresh
        </button>
        <button
          type="button"
          disabled={busy || !(records.length + damaged.length)}
          onClick={() => setPending("clear")}
        >
          Clear cache
        </button>
      </div>
      {pending === "clear" && (
        <div className="my-3 rounded-lg border border-amber-500 p-3" role="alert">
          Delete {size(bytes)} of backups? These restores will no longer be possible from this
          cache. You may need to download the mods again. History and installed files stay in place.
          <div className="my-2 max-h-32 overflow-auto">
            {available.map((item) => item.mod.id).join(", ")}
          </div>
          <button
            type="button"
            className="mr-4"
            disabled={busy}
            onClick={() =>
              run(
                () => clearRecovery(root, [...records.map((r) => r.id), ...damaged]),
                "Cache cleared.",
              )
            }
          >
            Delete backups
          </button>
          <button type="button" disabled={busy} onClick={() => setPending("")}>
            Cancel
          </button>
        </div>
      )}
      <p role="status">{busy ? "Verifying recovery files…" : message}</p>
      {records.map((record) => (
        <details key={record.id} className="mt-3 border-t border-neutral-700 pt-2">
          <summary className="cursor-pointer">
            {new Date(record.created).toLocaleString()} · {record.game} ·{" "}
            {record.replacement ? "Replacement" : "Removal"} · {record.items.length} mods{" "}
            {unfinished.has(record.id) && "· Did not finish"}
          </summary>
          {pending === record.id ? (
            <div className="my-2 flex gap-4">
              <span>Delete this backup? Installed files stay in place.</span>
              <button
                type="button"
                disabled={busy}
                data-testid="recovery-confirm-delete"
                onClick={() => run(() => clearRecovery(root, [record.id]), "Backup deleted.")}
              >
                Delete backup
              </button>
              <button type="button" disabled={busy} onClick={() => setPending("")}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="my-2"
              disabled={busy}
              data-testid="recovery-delete"
              onClick={() => setPending(record.id)}
            >
              Delete backup
            </button>
          )}
          {record.items.length - record.restored.length > 1 &&
            (pending === record.id + "/all" ? (
              <div className="my-2 flex gap-4">
                <span>
                  Restore {record.items.length - record.restored.length} mods and their enabled
                  state? Every mod is checked first. Review deployment afterward.
                </span>
                <button
                  type="button"
                  disabled={busy}
                  data-testid="recovery-confirm-restore-all"
                  onClick={() => run(() => restoreAll(record), "")}
                >
                  Confirm restore all
                </button>
                <button type="button" disabled={busy} onClick={() => setPending("")}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="my-2 ml-4"
                disabled={busy || !!record.successor}
                data-testid="recovery-restore-all"
                onClick={() => setPending(record.id + "/all")}
              >
                Restore all
              </button>
            ))}
          {record.items.map((item, index) => {
            const id = record.id + "/" + index;
            const rollback =
              !!record.successor && !!store.getState().persistent.mods[record.game]?.[item.mod.id];
            return (
              <div key={id} className="my-2 flex flex-wrap items-center justify-between gap-3">
                <span>
                  {item.mod.attributes?.modName ?? item.mod.id} {item.mod.attributes?.version} ·{" "}
                  {size(item.bytes)}
                </span>
                {record.restored.includes(item.mod.id) ? (
                  "Restored"
                ) : pending === id ? (
                  <div>
                    {rollback && (
                      <p>
                        Back up and remove version{" "}
                        {record.successor?.version ?? "currently installed"}, then restore{" "}
                        {item.mod.attributes?.version ?? "the previous version"}?
                      </p>
                    )}
                    <p>
                      Restore staged files and enabled state in {item.enabledIn.length} profiles?
                      Review deployment afterward.
                    </p>
                    <button
                      type="button"
                      className="mr-4"
                      disabled={busy}
                      data-testid="recovery-confirm-restore"
                      onClick={() =>
                        run(async () => {
                          await restore(record, index, rollback);
                          offerDeploy(api, 1);
                        }, "Restored. Review pending deployment changes.")
                      }
                    >
                      Confirm restore
                    </button>
                    <button type="button" disabled={busy} onClick={() => setPending("")}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    data-testid="recovery-restore"
                    onClick={() => setPending(id)}
                  >
                    {rollback ? "Revert update" : "Restore files"}
                  </button>
                )}
              </div>
            );
          })}
        </details>
      ))}
    </details>
  );
}
