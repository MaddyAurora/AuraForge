import { getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useMainContext } from "@/contexts";
import { Button } from "@/ui/components/button/Button";
import { Checkbox } from "@/ui/components/form/checkbox/Checkbox";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";
import { log } from "@/util/log";
import { bytesToString } from "@/util/util";

import type { GameSearchNote } from "../../util/leftovers/gameLeftovers";
import {
  cleanLeftovers,
  FIND_LEFTOVERS_EVENT,
  findInGameFolder,
  findLeftovers,
  type ICleanupResult,
  type ILeftover,
  type LeftoverReason,
} from "../../util/leftovers/leftovers";
import { ShortList } from "../deploy_button/DeployFileLists";

const REASONS: LeftoverReason[] = [
  "uninstalled",
  "otherVersion",
  "unfinished",
  "neverInstalled",
  "noMod",
  "gameCopy",
  "gameMade",
  "gameUnknown",
];

const WARNINGS: LeftoverReason[] = ["noMod", "gameMade", "gameUnknown"];

/** Why the game folder wasn't searched, or not all of it. */
type GameNote = GameSearchNote | "failed";

type Step =
  | { at: "looking" }
  | { at: "choose"; found: ILeftover[]; note?: GameNote }
  | { at: "working"; found: ILeftover[] }
  | { at: "done"; result: ICleanupResult }
  | { at: "failed"; error: string };

const keyOf = ({ kind, name }: ILeftover) => `${kind}/${name}`;
const bytesOf = (items: Array<{ bytes: number }>) =>
  bytesToString(items.reduce((sum, { bytes }) => sum + bytes, 0));

/**
 * AuraForge: finds a game's unused downloads and mod folders, and what mods left in the game
 * folder, by why they're thought unused, and moves those the user ticks to the holding folder. Looking changes nothing.
 */
export const LeftoversDialog = () => {
  const { t, i18n } = useTranslation("mod_management");
  const { api } = useMainContext();
  const [gameId, setGameId] = useState<VortexGameId>();
  const [step, setStep] = useState<Step>({ at: "looking" });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  // a search that ends after the window was closed, or opened again, is dropped
  const search = useRef(0);

  useEffect(() => {
    const open = (game: VortexGameId) => {
      const current = ++search.current;
      setGameId(game);
      setChosen(new Set());
      setStep({ at: "looking" });
      Promise.all([
        findLeftovers(api, game),
        // the rest is still worth showing when this fails
        findInGameFolder(api, game).catch((err: unknown) => {
          log("warn", "failed to search the game folder", { err: getErrorMessageOrDefault(err) });
          return { found: [], note: "failed" as const };
        }),
      ]).then(
        ([files, inGame]) => {
          if (search.current === current) {
            setStep({ at: "choose", found: [...files, ...inGame.found], note: inGame.note });
          }
        },
        (err: unknown) => {
          if (search.current === current) {
            setStep({ at: "failed", error: getErrorMessageOrDefault(err) });
          }
        },
      );
    };
    api.events.on(FIND_LEFTOVERS_EVENT, open);
    return () => {
      api.events.removeListener(FIND_LEFTOVERS_EVENT, open);
    };
  }, [api]);

  if (gameId === undefined) {
    return null;
  }

  const working = step.at === "working";
  const found = step.at === "choose" || step.at === "working" ? step.found : [];
  const note = step.at === "choose" ? step.note : undefined;
  const picked = found.filter((item) => chosen.has(keyOf(item)));

  const close = () => {
    if (!working) {
      ++search.current;
      setGameId(undefined);
    }
  };

  const choose = (items: ILeftover[], on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      items.map(keyOf).forEach((key) => (on ? next.add(key) : next.delete(key)));
      return next;
    });

  const run = async () => {
    setStep({ at: "working", found });
    try {
      setStep({ at: "done", result: await cleanLeftovers(api, gameId, picked) });
    } catch (err) {
      setStep({ at: "failed", error: getErrorMessageOrDefault(err) });
    }
  };

  const group = (reason: LeftoverReason) => {
    const items = found.filter((item) => item.reason === reason);
    const replace = { files: items.length };
    return items.length === 0 ? null : (
      <div className="flex flex-col gap-y-2" key={reason}>
        <ShortList
          entries={items}
          hint={t(`modsTable::leftovers::reasons::${reason}::hint`)}
          render={(item) => (
            <li className="flex items-start gap-x-3 text-xs text-neutral-subdued" key={keyOf(item)}>
              <Checkbox
                aria-label={t("modsTable::leftovers::choose", { replace: { file: item.name } })}
                checked={chosen.has(keyOf(item))}
                disabled={working}
                onChange={(on) => choose([item], on)}
              />

              <span className="min-w-0 grow select-text">
                <span className="break-all text-neutral-moderate">{item.title ?? item.name}</span>

                <span className="block break-all text-neutral-weak">
                  {[
                    item.title === undefined ? undefined : item.name,
                    new Date(item.time).toLocaleDateString(i18n.language),
                    item.installed === undefined
                      ? undefined
                      : t("modsTable::leftovers::installed", { replace: { mod: item.installed } }),
                    item.mod === undefined
                      ? undefined
                      : t("modsTable::leftovers::mod", { replace: { mod: item.mod } }),
                    (item.files ?? 1) > 1
                      ? t("modsTable::leftovers::files", { replace: { files: item.files } })
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>

              <span className="shrink-0">{bytesToString(item.bytes)}</span>
            </li>
          )}
          testId={`leftovers-${reason}`}
          title={t(`modsTable::leftovers::reasons::${reason}::title`, { replace })}
          warning={WARNINGS.includes(reason)}
        />

        {items.length > 1 && (
          <div className="flex gap-2">
            <Button
              appearance="moderate"
              brand="neutral"
              data-testid={`leftovers-${reason}-all`}
              disabled={working}
              size="sm"
              onClick={() => choose(items, true)}
            >
              {t("modsTable::leftovers::selectAll", { replace })}
            </Button>

            <Button
              appearance="moderate"
              brand="neutral"
              disabled={working}
              size="sm"
              onClick={() => choose(items, false)}
            >
              {t("modsTable::leftovers::selectNone")}
            </Button>
          </div>
        )}
      </div>
    );
  };

  const title =
    step.at !== "done"
      ? t("modsTable::leftovers::title")
      : step.result.held.length > 0
        ? t("modsTable::leftovers::doneTitle")
        : t("modsTable::leftovers::doneNoneTitle");

  return (
    <Modal isOpen size="lg" title={title} onClose={close}>
      <div className="flex max-h-[60vh] flex-col gap-y-4 overflow-auto" data-testid="leftovers">
        {step.at === "looking" && (
          <Typography appearance="subdued" role="status" typographyType="body-sm">
            {t("modsTable::leftovers::looking")}
          </Typography>
        )}

        {step.at === "failed" && (
          <Typography brand="warning" role="alert" typographyType="body-sm">
            {t("modsTable::leftovers::failed", { replace: { error: step.error } })}
          </Typography>
        )}

        {(step.at === "choose" || working) && (
          <>
            <Typography appearance="subdued" typographyType="body-sm">
              {found.length === 0
                ? t("modsTable::leftovers::none")
                : t("modsTable::leftovers::intro")}
            </Typography>

            {REASONS.map(group)}

            {note !== undefined && (
              <Typography
                appearance="subdued"
                data-testid="leftovers-note"
                typographyType="body-sm"
              >
                {t(`modsTable::leftovers::notes::${note}`)}
              </Typography>
            )}
          </>
        )}

        {step.at === "done" && (
          <>
            {step.result.held.length > 0 && (
              <Typography role="status" typographyType="body-sm">
                {t("modsTable::leftovers::done", {
                  replace: { files: step.result.held.length, size: bytesOf(step.result.held) },
                })}
              </Typography>
            )}

            {step.result.failed.length > 0 && (
              <ShortList
                entries={step.result.failed}
                render={({ name, reason }) => (
                  <li className="text-xs text-neutral-subdued" key={name}>
                    <span className="break-all text-neutral-moderate">{name}</span>

                    <span className="block text-neutral-weak">
                      {t(`modsTable::leftovers::keptReasons::${reason}`)}
                    </span>
                  </li>
                )}
                testId="leftovers-kept"
                title={t("modsTable::leftovers::kept", {
                  replace: { files: step.result.failed.length },
                })}
                warning
              />
            )}
          </>
        )}
      </div>

      {found.length > 0 && (
        <Typography appearance="moderate" className="mt-4" typographyType="body-sm">
          {t("modsTable::leftovers::effect")}
        </Typography>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <Button
          appearance="moderate"
          brand="neutral"
          data-testid="leftovers-close"
          disabled={working}
          size="sm"
          onClick={close}
        >
          {found.length > 0 ? t("modsTable::cancel") : t("modsTable::archives::close")}
        </Button>

        {found.length > 0 && (
          <Button
            data-testid="leftovers-confirm"
            disabled={working || picked.length === 0}
            size="sm"
            onClick={() => void run()}
          >
            {working
              ? t("modsTable::leftovers::working")
              : picked.length === 0
                ? t("modsTable::leftovers::nothingChosen")
                : t("modsTable::leftovers::confirm", {
                    replace: { files: picked.length, size: bytesOf(picked) },
                  })}
          </Button>
        )}
      </div>
    </Modal>
  );
};
