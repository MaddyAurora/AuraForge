import { getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { useMainContext } from "@/contexts";
import { Button } from "@/ui/components/button/Button";

import type { IHeldArea, IHeldItem } from "../mod_management/util/leftovers/heldFiles";
import {
  deleteCleanup,
  describeFailed,
  HELD_CHANGED_EVENT,
  heldBatches,
  putBackCleanup,
} from "../mod_management/util/leftovers/leftovers";
import { size } from "./useRecovery";

interface ICleanup {
  id: string;
  created: number;
  items: IHeldItem[];
}

const NAMES_SHOWN = 20;

const bytesOf = (items: IHeldItem[]) => items.reduce((sum, { bytes }) => sum + bytes, 0);
const filesText = (count: number) => (count === 1 ? "1 item" : `${count} items`);

/** One entry per cleanup, which can hold files from more than one folder. */
const byCleanup = (batches: IHeldArea[]): ICleanup[] => {
  const cleanups = new Map<string, ICleanup>();
  for (const { id, created, items } of batches) {
    const known = cleanups.get(id);
    cleanups.set(id, { id, created, items: [...(known?.items ?? []), ...items] });
  }
  return [...cleanups.values()];
};

/**
 * AuraForge: what cleanups of this game's files still hold, on the Storage page, with a way to put
 * each back or delete it for good. Nothing shows while nothing is held.
 */
export function HeldFiles({ gameId }: { gameId: VortexGameId }) {
  const { api } = useMainContext();
  const [cleanups, setCleanups] = useState<ICleanup[]>([]);
  const [confirming, setConfirming] = useState<string>();
  const [working, setWorking] = useState<string>();
  const [message, setMessage] = useState<string>();
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++latest.current;
    try {
      const found = byCleanup(await heldBatches(api.getState(), gameId));
      if (latest.current === current) setCleanups(found);
    } catch (err) {
      if (latest.current === current) setMessage(getErrorMessageOrDefault(err));
    }
  }, [api, gameId]);

  useEffect(() => {
    const onChange = () => void refresh();
    setCleanups([]);
    setMessage(undefined);
    onChange();
    window.addEventListener(HELD_CHANGED_EVENT, onChange);
    return () => {
      ++latest.current;
      window.removeEventListener(HELD_CHANGED_EVENT, onChange);
    };
  }, [refresh]);

  const run = async (id: string, action: () => Promise<string>) => {
    setWorking(id);
    setMessage(undefined);
    try {
      setMessage(await action());
    } catch (err) {
      setMessage(getErrorMessageOrDefault(err));
    } finally {
      setWorking(undefined);
      setConfirming(undefined);
    }
  };

  const putBack = (id: string) =>
    run(id, async () => {
      const { restored, failed } = await putBackCleanup(api, gameId, id);
      const done = `${filesText(restored)} put back.`;
      return failed.length === 0 ? done : `${done} Not put back:\n${describeFailed(failed)}`;
    });

  const remove = (id: string) =>
    run(id, async () => {
      await deleteCleanup(api, gameId, id);
      return "Deleted for good.";
    });

  if (cleanups.length === 0 && message === undefined) {
    return null;
  }

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-stroke-weak bg-surface-mid/60 p-4"
      data-testid="storage-held"
    >
      <div className="flex items-start gap-x-4">
        <div className="flex min-w-0 grow flex-col gap-1">
          <h2 className="text-base font-semibold text-neutral-strong">Holding folder</h2>
          <p className="text-sm text-neutral-subdued">
            Files you cleaned up. They take up space until you delete them for good, and can be put
            back until then.
          </p>
        </div>
        <span className="shrink-0 text-lg font-semibold text-neutral-strong">
          {size(cleanups.reduce((sum, { items }) => sum + bytesOf(items), 0))}
        </span>
      </div>

      {message !== undefined && (
        <p className="text-sm break-words whitespace-pre-line text-neutral-moderate" role="status">
          {message}
        </p>
      )}

      {cleanups.map(({ id, created, items }) => (
        <div
          className="flex flex-col gap-2 border-t border-stroke-weak pt-3"
          data-testid="held-cleanup"
          key={id}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="grow text-sm text-neutral-moderate">
              {new Date(created).toLocaleString()} · {filesText(items.length)} ·{" "}
              {size(bytesOf(items))}
            </span>

            {confirming === id ? (
              <>
                <span className="text-sm text-neutral-moderate">
                  Delete for good? This can&apos;t be undone.
                </span>
                <Button
                  brand="danger"
                  data-testid="held-delete-confirm"
                  disabled={working !== undefined}
                  isLoading={working === id}
                  size="sm"
                  onClick={() => void remove(id)}
                >
                  {`Delete ${filesText(items.length)}`}
                </Button>
                <Button
                  appearance="moderate"
                  brand="neutral"
                  disabled={working !== undefined}
                  size="sm"
                  onClick={() => setConfirming(undefined)}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <>
                <Button
                  appearance="moderate"
                  brand="neutral"
                  data-testid="held-put-back"
                  disabled={working !== undefined}
                  isLoading={working === id}
                  size="sm"
                  onClick={() => void putBack(id)}
                >
                  Put back
                </Button>
                <Button
                  appearance="weak"
                  brand="danger"
                  data-testid="held-delete"
                  disabled={working !== undefined}
                  leftIcon="delete"
                  size="sm"
                  onClick={() => setConfirming(id)}
                >
                  Delete for good
                </Button>
              </>
            )}
          </div>

          <details className="text-xs text-neutral-subdued">
            <summary className="cursor-pointer">Show files</summary>
            <ul className="mt-1 flex flex-col gap-0.5">
              {items.slice(0, NAMES_SHOWN).map(({ kind, name, bytes }) => (
                <li className="flex justify-between gap-x-3" key={`${kind}/${name}`}>
                  <span className="min-w-0 break-all">{name}</span>
                  <span className="shrink-0">{size(bytes)}</span>
                </li>
              ))}
              {items.length > NAMES_SHOWN && <li>and {items.length - NAMES_SHOWN} more</li>}
            </ul>
          </details>
        </div>
      ))}
    </section>
  );
}
