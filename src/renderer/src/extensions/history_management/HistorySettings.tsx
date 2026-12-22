import React, { useState } from "react";
import { ControlLabel, FormGroup, HelpBlock } from "react-bootstrap";
import { useDispatch, useSelector } from "react-redux";

import { Button } from "@/ui/components/button/Button";
import { SelectField } from "@/ui/components/form/select_field/SelectField";

import type { IState } from "../../types/IState";
import { setHistoryLimit } from "./actions";
import { HISTORY_LIMITS, historyLimit } from "./historyLimit";
import { expireBeyond, groupTimeline } from "./timeline";

/** What a lower limit would end: changes as History shows them, and the backups among them. */
const losses = (stacks: Parameters<typeof expireBeyond>[0], limit: number) => {
  const after = expireBeyond(stacks, limit);
  const ended = ["mods", "plugins"].flatMap((kind) =>
    (after[kind] ?? []).filter((event, index) => event !== stacks[kind][index]),
  );
  // what was undone already has nothing left to lose but its backup
  const groups = groupTimeline(ended);
  return {
    changes: groups.filter(({ events }) => events.some((event) => !event.reverted)).length,
    backups: groups.some(({ recoveryId }) => recoveryId !== undefined),
  };
};

const endsAny = ({ changes, backups }: ReturnType<typeof losses>) => changes > 0 || backups;

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

/** AuraForge: how many changes History can undo. Lowering it asks first when that ends any. */
export default function HistorySettings() {
  const dispatch = useDispatch();
  const limit = useSelector(historyLimit);
  const stacks = useSelector((state: IState) => state.persistent.history?.historyStacks);
  const [asked, setAsked] = useState<number>();
  const lost = asked === undefined ? undefined : losses(stacks ?? {}, asked);

  const choose = (next: number) => {
    if (next < limit && endsAny(losses(stacks ?? {}, next))) {
      setAsked(next);
    } else {
      setAsked(undefined);
      dispatch(setHistoryLimit(next));
    }
  };

  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <FormGroup>
        <ControlLabel>History</ControlLabel>

        <HelpBlock>
          How many recent changes to each game can be undone. Backups of removed and replaced mods
          are kept just as long, so a higher number can use more disk space, up to 20 GiB.
        </HelpBlock>

        <SelectField
          data-testid="history-limit"
          fieldClassName="max-w-xs"
          label="Changes to keep"
          value={asked ?? limit}
          onChange={(event) => choose(Number(event.target.value))}
        >
          {HISTORY_LIMITS.map((value) => (
            <option key={value} value={value}>
              {`Last ${value} changes per game`}
            </option>
          ))}
        </SelectField>

        {asked !== undefined && lost !== undefined && (
          <div
            className="mt-3 rounded-lg border border-amber-500 p-3"
            data-testid="history-limit-confirm"
            role="alert"
          >
            <p>
              {`This ends undo for ${count(lost.changes, "older change")}`}
              {lost.backups && " and deletes their backups"}
              {". Raising the limit again won't bring them back."}
            </p>

            <div className="mt-2 flex gap-3">
              <Button
                brand="danger"
                size="sm"
                onClick={() => {
                  setAsked(undefined);
                  dispatch(setHistoryLimit(asked));
                }}
              >
                {`Keep only ${asked}`}
              </Button>

              <Button
                appearance="moderate"
                brand="neutral"
                size="sm"
                onClick={() => setAsked(undefined)}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </FormGroup>
    </form>
  );
}
