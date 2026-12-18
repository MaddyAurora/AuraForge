import React from "react";

import { Button } from "@/ui/components/button/Button";

import type { IExtensionApi } from "../../types/IExtensionContext";
import modName from "../mod_management/util/modName";
import { offerDeploy } from "./progressNotice";
import type { RecoveryBatch } from "./recoveryStore";
import { size, type IRecovery } from "./useRecovery";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** A question with its Confirm and Cancel buttons, beside the thing it acts on. */
function Confirmation(props: {
  text: React.ReactNode;
  confirm: string;
  testId: string;
  recovery: IRecovery;
  working: boolean;
  onConfirm: () => void;
}) {
  return (
    <div
      className="my-2 flex flex-wrap items-center gap-3 rounded-lg border border-warning-weak p-3"
      role="group"
    >
      <span className="grow">{props.text}</span>
      <Button
        data-testid={props.testId}
        disabled={!!props.recovery.working}
        isLoading={props.working}
        size="sm"
        onClick={props.onConfirm}
      >
        {props.confirm}
      </Button>
      <Button
        appearance="moderate"
        brand="neutral"
        disabled={!!props.recovery.working}
        size="sm"
        onClick={() => props.recovery.setPending("")}
      >
        Cancel
      </Button>
    </div>
  );
}

/** Restore all for a backup with more than one mod waiting, with its confirmation. */
export function RestoreAllButton(props: {
  api: IExtensionApi;
  record: RecoveryBatch;
  recovery: IRecovery;
}) {
  const { record, recovery } = props;
  const waiting = record.items.length - record.restored.length;
  const id = record.id + "/all";
  if (waiting < 2) return null;
  if (recovery.pending === id || recovery.working === id) {
    return (
      <Confirmation
        confirm="Confirm restore all"
        recovery={recovery}
        testId="recovery-confirm-restore-all"
        text={`Restore ${waiting} mods and their enabled state? Every mod is checked first. Deploy afterward to put them in the game.`}
        working={recovery.working === id}
        onConfirm={() => void recovery.run(id, () => recovery.restoreAll(record), "")}
      />
    );
  }
  return (
    <Button
      data-testid="recovery-restore-all"
      disabled={!!recovery.working || !!record.successor}
      leftIcon="settings_backup_restore"
      size="sm"
      onClick={() => recovery.setPending(id)}
    >
      {`Restore all (${waiting})`}
    </Button>
  );
}

/** One mod of a backup: its name, version and size, and its own restore or Revert update. */
export function BackupItem(props: {
  api: IExtensionApi;
  record: RecoveryBatch;
  index: number;
  recovery: IRecovery;
  /** Only its button, for the right of a History row that already names the mod. */
  buttonOnly?: boolean;
}) {
  const { api, record, index, recovery, buttonOnly } = props;
  const item = record.items[index];
  const id = record.id + "/" + index;
  const rollback = recovery.isRollback(record, index);
  const restored = record.restored.includes(item.mod.id);
  const label = [modName(item.mod), item.mod.attributes?.version].filter(Boolean).join(" ");

  return (
    <div
      className="my-1 flex flex-wrap items-center justify-between gap-3"
      data-testid="backup-item"
    >
      {!buttonOnly && (
        <span>
          {label} · {size(item.bytes)}
        </span>
      )}
      {restored ? (
        <span className="text-success-moderate">Restored</span>
      ) : recovery.pending === id || recovery.working === id ? (
        <Confirmation
          confirm={rollback ? "Confirm revert" : "Confirm restore"}
          recovery={recovery}
          testId="recovery-confirm-restore"
          text={
            <>
              {rollback &&
                `Back up and remove version ${record.successor?.version ?? "currently installed"}, then restore ${item.mod.attributes?.version ?? "the previous version"}. `}
              {`Restore its files and enabled state in ${plural(item.enabledIn.length, "profile", "profiles")}? Deploy afterward to put it in the game.`}
            </>
          }
          working={recovery.working === id}
          onConfirm={() =>
            void recovery.run(
              id,
              async () => {
                await recovery.restore(record, index, rollback);
                offerDeploy(api, 1);
              },
              "Restored. Deploy to put it back in the game.",
            )
          }
        />
      ) : (
        <Button
          appearance="moderate"
          brand={rollback ? "warning" : "primary"}
          data-testid="recovery-restore"
          disabled={!!recovery.working}
          leftIcon={rollback ? "undo" : "settings_backup_restore"}
          size="sm"
          onClick={() => recovery.setPending(id)}
        >
          {rollback ? "Revert update" : "Restore files"}
        </Button>
      )}
    </div>
  );
}
