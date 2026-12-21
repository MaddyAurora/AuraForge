import type { VortexGameId } from "@vortex/shared";
import React, { useState } from "react";
import { ProgressBar } from "react-bootstrap";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { ModalPanel, ModalWrapper } from "@/ui/components/modal/Modal";
import calculateFolderSize from "@/util/calculateFolderSize";

import {
  currentFolder,
  defaultFolder,
  describeMoveError,
  type IFolderMove,
  type MovableFolder,
  moveBlocked,
  moveFolder,
  planMove,
  sameFolder,
} from "./folderMove";
import { size } from "./useRecovery";

type Step =
  | { at: "refused"; reason: string }
  | { at: "confirm"; move: IFolderMove; bytes?: number }
  | { at: "moving"; text: string; percent: number }
  | { at: "failed"; reason: string; kind: MovableFolder }
  | { at: "done"; move: IFolderMove; leftover?: string };

const Folder = ({ label, value }: { label: string; value: string }) => (
  <div className="flex flex-col gap-1">
    <span className="text-xs text-neutral-subdued">{label}</span>
    <code className="rounded-md bg-surface-low px-2 py-1 text-xs break-all text-neutral-moderate select-all">
      {value}
    </code>
  </div>
);

interface IMoveFolderProps {
  kind: MovableFolder;
  gameId: VortexGameId | undefined;
  title: string;
}

/** AuraForge: moves a folder on the Storage page somewhere else, after saying what that does. */
export function MoveFolder({ kind, gameId, title }: IMoveFolderProps) {
  const { api } = useMainContext();
  const [step, setStep] = useState<Step>();
  const blocked = useSelector((state: IState) => moveBlocked(state, kind));
  const current = useSelector((state: IState) => currentFolder(state, kind, gameId));
  // anything else that asks during a move would wait unseen under this window
  const somethingAsks = useSelector(
    (state: IState) => (state.session.notifications?.dialogs?.length ?? 0) > 0,
  );
  const original = defaultFolder(kind, gameId);
  const what = title.toLowerCase();

  const plan = async (chosen: string) => {
    try {
      const move = await planMove(api.getState(), kind, gameId, chosen);
      setStep({ at: "confirm", move });
      const bytes = await calculateFolderSize(move.from).catch(() => undefined);
      setStep((now) => (now?.at === "confirm" && now.move === move ? { ...now, bytes } : now));
    } catch (err) {
      setStep({ at: "refused", reason: describeMoveError(err) });
    }
  };

  const choose = async () => {
    const chosen = await api.selectDir({ title: `Choose a folder for ${what}` });
    if (chosen) {
      await plan(chosen);
    }
  };

  const start = async (move: IFolderMove) => {
    setStep({ at: "moving", text: "Getting ready", percent: 0 });
    try {
      const leftover = await moveFolder(api, move, (text, percent) =>
        setStep({ at: "moving", text, percent }),
      );
      setStep({ at: "done", move, leftover });
    } catch (err) {
      setStep({ at: "failed", reason: describeMoveError(err), kind });
    }
  };

  const close = () => setStep(undefined);
  const titles: Record<Step["at"], string> = {
    refused: "That folder can't be used",
    confirm: `Move ${what}?`,
    moving: `Moving ${what}`,
    failed: `${title} not moved`,
    done: `${title} moved`,
  };

  return (
    <>
      <Button
        appearance="moderate"
        aria-label={`Move ${what}`}
        brand="neutral"
        data-testid={`move-${kind}`}
        disabled={blocked !== undefined}
        size="sm"
        title={blocked}
        onClick={() => void choose()}
      >
        Move…
      </Button>

      {!sameFolder(current, original) && (
        <Button
          appearance="weak"
          brand="neutral"
          data-testid={`move-${kind}-back`}
          disabled={blocked !== undefined}
          size="sm"
          title={blocked ?? original}
          onClick={() => void plan(original)}
        >
          Use default folder
        </Button>
      )}

      {step !== undefined && (
        <ModalWrapper
          isOpen={!somethingAsks}
          size="md"
          onClose={step.at === "moving" ? undefined : close}
        >
          <ModalPanel
            showCloseButton={step.at !== "moving"}
            title={titles[step.at]}
            onClose={close}
          >
            <div className="flex flex-col gap-4 text-sm" data-testid="move-folder">
              {step.at === "refused" && <p>{step.reason}</p>}

              {step.at === "confirm" && (
                <>
                  <Folder label="From" value={step.move.from} />
                  <Folder label="To" value={step.move.to} />
                  <p>
                    {kind === "downloads"
                      ? "The downloads of all games move together, and stay linked to their mods."
                      : "Your mods are taken out of the game first. Deploy again after the move."}
                    {step.bytes !== undefined && ` ${size(step.bytes)} will be moved.`}
                  </p>
                  <p className="text-neutral-subdued">
                    The old folder is deleted once every file is in the new one. Keep AuraForge open
                    until then.
                  </p>
                </>
              )}

              {step.at === "moving" && (
                <>
                  <p>{step.text}</p>
                  <ProgressBar max={100} now={step.percent} />
                </>
              )}

              {step.at === "failed" && (
                <>
                  <p>{step.reason}</p>
                  <p className="text-neutral-subdued">
                    Your files are still in the old folder, and AuraForge still uses it.
                    {step.kind === "staging" && " If Deploy is highlighted, deploy again."}
                  </p>
                </>
              )}

              {step.at === "done" && (
                <>
                  <Folder label="Now in" value={step.move.to} />
                  {kind === "staging" && <p>Deploy to put your mods back into the game.</p>}
                  {step.leftover !== undefined && (
                    <Folder
                      label="The old folder couldn't be deleted completely. You can delete it yourself:"
                      value={step.leftover}
                    />
                  )}
                </>
              )}

              {step.at !== "moving" && (
                <div className="flex justify-end gap-3">
                  <Button appearance="moderate" brand="neutral" size="sm" onClick={close}>
                    {step.at === "confirm" ? "Cancel" : "Close"}
                  </Button>
                  {step.at === "refused" && (
                    <Button size="sm" onClick={() => void choose()}>
                      Choose another
                    </Button>
                  )}
                  {step.at === "confirm" && (
                    <Button size="sm" onClick={() => void start(step.move)}>
                      Move
                    </Button>
                  )}
                </div>
              )}
            </div>
          </ModalPanel>
        </ModalWrapper>
      )}
    </>
  );
}
