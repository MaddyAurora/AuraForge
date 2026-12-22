import React from "react";
import { useSelector } from "react-redux";

import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";

import { setOpenMainPage, setSettingsPage } from "../../actions/session";
import type { IExtensionApi } from "../../types/IExtensionContext";
import { BackupItem, RestoreAllButton } from "./BackupActions";
import { historyLimit } from "./historyLimit";
import { clearRecovery, interrupted, MAX_BACKUP_BYTES } from "./recoveryStore";
import { size, useRecovery } from "./useRecovery";

/**
 * The recovery cache: its size, deleting backups, and anything that didn't finish. Restores
 * also sit on their History rows; this keeps them reachable for every backup in the cache.
 */
export default function RecoveryPanel({ api }: { api: IExtensionApi }) {
  const limit = useSelector(historyLimit);
  const recovery = useRecovery(api);
  const { root, records, damaged, pending, setPending, working, message, run } = recovery;
  const bytes = records.flatMap((record) => record.items).reduce((sum, i) => sum + i.bytes, 0);
  const unfinished = new Set(interrupted(records).map((record) => record.id));
  const available = records.flatMap((record) =>
    record.items.filter((item) => !record.restored.includes(item.mod.id)),
  );

  return (
    <details
      className="group/backups rounded-xl border border-stroke-weak bg-surface-mid/60 px-4 py-3"
      data-testid="recovery-cache"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-500/15 text-primary-200">
          <Icon name="history" size="sm" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-neutral-strong">
            {records.length} {records.length === 1 ? "backup" : "backups"} · {size(bytes)}
          </span>
          <span className="block text-xs text-neutral-subdued">
            Removed and replaced mods are kept so you can bring them back.
          </span>
        </span>
        <span className="flex items-center gap-1 text-xs font-semibold text-neutral-moderate">
          Manage backups
          <Icon
            className="transition-transform group-open/backups:rotate-180"
            name="keyboard_arrow_down"
            size="sm"
          />
        </span>
      </summary>
      <p className="my-3">
        A backup is kept while its removal is one of the last {limit} changes to its game. Enabling,
        disabling, installing and deploying count as changes. At most {limit} backups per game and{" "}
        {size(MAX_BACKUP_BYTES)} are kept; older ones are deleted first, and you are notified.
        Interrupted ones stay until you restore or delete them.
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
      <div className="flex gap-3">
        <Button
          appearance="moderate"
          brand="neutral"
          disabled={!!working}
          leftIcon="refresh"
          size="sm"
          onClick={() => {
            setPending("");
            recovery.refresh();
          }}
        >
          Refresh
        </Button>
        <Button
          appearance="moderate"
          brand="danger"
          disabled={!!working || !(records.length + damaged.length)}
          leftIcon="delete"
          size="sm"
          onClick={() => setPending("clear")}
        >
          Clear cache
        </Button>
        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="history-change-limit"
          leftIcon="settings"
          size="sm"
          onClick={() => {
            // "show-main-page" would lead to the settings of the current game
            api.store.dispatch(setOpenMainPage("application_settings", false));
            api.store.dispatch(setSettingsPage("Mods"));
          }}
        >
          Change the limit
        </Button>
      </div>
      {(pending === "clear" || working === "clear") && (
        <div className="my-3 rounded-lg border border-amber-500 p-3" role="alert">
          Delete {size(bytes)} of backups? These restores will no longer be possible from this
          cache. You may need to download the mods again. History and installed files stay in place.
          <div className="my-2 max-h-32 overflow-auto">
            {available.map((item) => item.mod.id).join(", ")}
          </div>
          <div className="flex gap-3">
            <Button
              brand="danger"
              disabled={!!working}
              isLoading={working === "clear"}
              size="sm"
              onClick={() =>
                void run(
                  "clear",
                  () => clearRecovery(root, [...records.map((r) => r.id), ...damaged]),
                  "Cache cleared.",
                )
              }
            >
              Delete backups
            </Button>
            <Button
              appearance="moderate"
              brand="neutral"
              disabled={!!working}
              size="sm"
              onClick={() => setPending("")}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      <p role="status">{working ? "Verifying recovery files…" : message}</p>
      {records.map((record) => {
        const deleteId = record.id + "/delete";
        const waiting = record.items.length > record.restored.length;
        return (
          <details key={record.id} className="mt-3 border-t border-neutral-700 pt-2" open={waiting}>
            <summary className="cursor-pointer">
              {new Date(record.created).toLocaleString()} · {record.game} ·{" "}
              {record.replacement ? "Update" : "Removal"} ·{" "}
              {record.items.length === 1 ? "1 mod" : `${record.items.length} mods`}{" "}
              {unfinished.has(record.id) && "· Did not finish"}
              {!waiting && "· All restored"}
            </summary>
            <div className="my-2 flex flex-wrap gap-3">
              <RestoreAllButton api={api} record={record} recovery={recovery} />
              {pending === deleteId || working === deleteId ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span>Delete this backup? Installed files stay in place.</span>
                  <Button
                    brand="danger"
                    data-testid="recovery-confirm-delete"
                    disabled={!!working}
                    isLoading={working === deleteId}
                    size="sm"
                    onClick={() =>
                      void run(deleteId, () => clearRecovery(root, [record.id]), "Backup deleted.")
                    }
                  >
                    Delete backup
                  </Button>
                  <Button
                    appearance="moderate"
                    brand="neutral"
                    disabled={!!working}
                    size="sm"
                    onClick={() => setPending("")}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  appearance="weak"
                  brand="danger"
                  data-testid="recovery-delete"
                  disabled={!!working}
                  leftIcon="delete"
                  size="sm"
                  onClick={() => setPending(deleteId)}
                >
                  Delete backup
                </Button>
              )}
            </div>
            {record.items.map((item, index) => (
              <BackupItem
                key={item.mod.id}
                api={api}
                index={index}
                record={record}
                recovery={recovery}
              />
            ))}
          </details>
        );
      })}
    </details>
  );
}
