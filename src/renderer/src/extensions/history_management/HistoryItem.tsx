import { unknownToError } from "@vortex/shared";
import React from "react";

import { Button } from "@/ui/components/button/Button";

import { HistoryRow } from "./HistoryRow";
import { MAX_OPERATIONS } from "./timeline";
import type { IHistoryEvent, IHistoryStack } from "./types";

interface IHistoryItemProps {
  evt: IHistoryEvent;
  stackId: string;
  stack: IHistoryStack;
  onReverted: (stackId: string, evt: IHistoryEvent) => void;
  onError: (err: Error, stack: string, event: IHistoryEvent) => void;
}

export function HistoryItem(props: IHistoryItemProps) {
  const { evt, onReverted, onError, stack, stackId } = props;
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const pending = React.useRef(false);
  const canRevert = evt.reverted || evt.expired ? "invalid" : stack.canRevert(evt);

  const onClick = async () => {
    if (pending.current || canRevert !== "yes") return;
    if (
      !confirm &&
      ["mod-installed", "plugins-sorted", "mods-toggled", "deployment-checkpoint"].includes(
        evt.type,
      )
    ) {
      setConfirm(true);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      if (stack.canRevert(evt) !== "yes") return;
      await stack.revert(evt);
      onReverted(stackId, evt);
    } catch (error) {
      onError(unknownToError(error), stackId, evt);
    } finally {
      pending.current = false;
      setBusy(false);
      setConfirm(false);
    }
  };

  const revertDescription = evt.data?.recoveryId ? undefined : stack.describeRevert(evt);

  let action: React.ReactNode = null;
  if (evt.reverted) {
    action = <span className="text-sm text-neutral-subdued">Reverted</span>;
  } else if (evt.expired) {
    // AuraForge: says why, not just that it can't be undone
    action = (
      <span className="text-sm text-neutral-subdued" data-testid="history-reason">
        {`Expired: older than the last ${MAX_OPERATIONS} changes`}
      </span>
    );
  } else if (revertDescription && canRevert === "invalid" && !busy) {
    action = (
      <span className="text-sm text-neutral-subdued" data-testid="history-reason">
        {"Can't undo: changed since"}
      </span>
    );
  } else if (revertDescription) {
    action = (
      <>
        {confirm && !busy && (
          <Button appearance="weak" brand="neutral" size="sm" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        )}
        <Button
          appearance={confirm ? "strong" : "moderate"}
          brand={confirm ? "primary" : "neutral"}
          data-testid="history-revert"
          disabled={busy || canRevert !== "yes"}
          size="sm"
          onClick={onClick}
        >
          {busy ? "Working…" : confirm ? "Confirm " + revertDescription : revertDescription}
        </Button>
      </>
    );
  }

  return (
    <HistoryRow
      action={action}
      dimmed={canRevert === "invalid"}
      event={evt}
      key={evt.id}
      testId="history-event"
      title={stack.describe(evt)}
    >
      {confirm && evt.type === "deployment-checkpoint" && evt.data.before && (
        <div className="ml-5 rounded-lg border border-amber-500/60 bg-amber-500/5 p-3 text-sm">
          {evt.data.before.purged ? "Purge managed files" : "Deploy the previous selection"} in{" "}
          {evt.data.profileName}?
          <div>
            Enable:{" "}
            {evt.data.before.enabled
              .filter((id: string) => !evt.data.after.enabled.includes(id))
              .join(", ") || "None"}
          </div>
          <div>
            Disable:{" "}
            {evt.data.after.enabled
              .filter((id: string) => !evt.data.before.enabled.includes(id))
              .join(", ") || "None"}
          </div>
        </div>
      )}
      {evt.type === "mods-toggled" && (
        <details className="ml-5 text-sm" open={confirm}>
          <summary className="cursor-pointer text-neutral-moderate">View changes</summary>
          {evt.data.changes.map((change: { id: string; enabled: boolean; name: string }) => (
            <div key={change.id} className="text-neutral-moderate">
              {change.enabled ? "Enabled" : "Disabled"} · {change.name}
            </div>
          ))}
        </details>
      )}
    </HistoryRow>
  );
}
