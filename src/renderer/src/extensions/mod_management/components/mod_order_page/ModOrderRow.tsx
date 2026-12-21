import { getErrorMessageOrDefault } from "@vortex/shared";
import React, { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";
import { Typography } from "@/ui/components/typography/Typography";

import type { IModOrderRow, IOrderTarget, ISharingPair } from "../../util/mod_order/modOrder";
import {
  acceptIfIdentical,
  decideWinner,
  withdrawAcceptance,
} from "../../util/mod_order/modOrderFixes";

/** How many of a pair's files are listed before it only counts them. */
export const PAIR_FILES_SHOWN = 20;

/** How many mods a closed row names. */
const NAMES_SHOWN = 3;

interface IPairProps {
  row: IModOrderRow;
  pair: ISharingPair;
  target: IOrderTarget;
  /** The enabled mods' names, by id. */
  names: ReadonlyMap<string, string>;
}

/** What two mods share, whose copy of each file the game gets, and the ways to settle it. */
const SharingPair = ({ row, pair, target, names }: IPairProps) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const gamePath = useSelector(
    (state: IState) => state.settings.gameMode?.discovered?.[target.gameId]?.path,
  );
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [differing, setDiffering] = useState<ReadonlySet<string>>();
  const nameOf = (id: string) => names.get(id) ?? id;
  const inGame = (file: string) =>
    gamePath !== undefined && file.toLowerCase().startsWith(gamePath.toLowerCase())
      ? file.slice(gamePath.length).replace(/^[\\/]+/, "")
      : file;

  const run = (id: string, action: () => Promise<void> | void) => {
    setBusy(id);
    setError(undefined);
    void Promise.resolve()
      .then(action)
      .catch((err: unknown) => setError(getErrorMessageOrDefault(err)))
      .finally(() => setBusy(undefined));
  };

  const { otherId, state } = pair;
  const stateText = {
    wins: t("modOrder::state::settled", { replace: { mod: row.name } }),
    loses: t("modOrder::state::settled", { replace: { mod: nameOf(otherId) } }),
    split: t("modOrder::state::split"),
    accepted: t("modOrder::state::accepted"),
    undecided: t("modOrder::state::undecided"),
  }[state];

  // once single files were chosen, those choices stand over any rule between the mods
  const choices: Array<[string, string]> = [
    ...(state === "wins" ? [] : [[row.id, otherId] as [string, string]]),
    ...(state === "loses" ? [] : [[otherId, row.id] as [string, string]]),
  ];
  const canChoose = state === "undecided" || !pair.byFile;

  return (
    <div
      className="flex flex-col gap-y-2 rounded-lg border border-stroke-weak bg-surface-low/60 p-3"
      data-testid="mod-order-pair"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <Typography className="min-w-0 font-medium break-words" typographyType="body-sm">
          {nameOf(otherId)}
        </Typography>

        <Typography
          appearance="subdued"
          className={state === "undecided" ? "text-warning-strong" : undefined}
          typographyType="body-sm"
        >
          {stateText}
        </Typography>
      </div>

      {state === "undecided" && (
        <Typography appearance="subdued" typographyType="body-sm">
          {t("modOrder::undecidedNow")}
        </Typography>
      )}

      <div className="flex flex-wrap gap-2">
        {canChoose &&
          choices.map(([winnerId, loserId]) => (
            <Button
              appearance="moderate"
              aria-label={t("modOrder::useLabel", {
                replace: { mod: nameOf(winnerId), other: nameOf(loserId) },
              })}
              brand="neutral"
              data-testid={`mod-order-use-${winnerId}`}
              disabled={busy !== undefined}
              isLoading={busy === winnerId}
              key={winnerId}
              size="sm"
              onClick={() => run(winnerId, () => decideWinner(api, target, winnerId, loserId))}
            >
              {t("modOrder::use", { replace: { mod: nameOf(winnerId) } })}
            </Button>
          ))}

        {state === "undecided" && (
          <Button
            appearance="weak"
            brand="neutral"
            data-testid="mod-order-accept"
            disabled={busy !== undefined}
            isLoading={busy === "accept"}
            size="sm"
            title={t("modOrder::acceptHint")}
            onClick={() =>
              run("accept", async () => {
                const found = await acceptIfIdentical(
                  api,
                  target,
                  row.id,
                  otherId,
                  pair.files.map(({ path }) => path),
                );
                setDiffering(new Set(found));
              })
            }
          >
            {busy === "accept" ? t("modOrder::comparing") : t("modOrder::accept")}
          </Button>
        )}

        {state === "accepted" && (
          <Button
            appearance="weak"
            brand="neutral"
            data-testid="mod-order-withdraw"
            size="sm"
            onClick={() => run("withdraw", () => withdrawAcceptance(api, target, row.id, otherId))}
          >
            {t("modOrder::withdraw")}
          </Button>
        )}

        <Button
          appearance="weak"
          brand="neutral"
          disabled={busy !== undefined}
          size="sm"
          onClick={() => api.events.emit("edit-file-conflicts", target.gameId, row.id)}
        >
          {t("modOrder::byFile")}
        </Button>
      </div>

      {error !== undefined && (
        <Typography className="text-danger-strong" role="alert" typographyType="body-sm">
          {error}
        </Typography>
      )}

      {state === "undecided" && differing !== undefined && differing.size > 0 && (
        <Typography
          className="text-warning-strong"
          data-testid="mod-order-differ"
          role="status"
          typographyType="body-sm"
        >
          {t("modOrder::differ", {
            replace: { differing: differing.size, files: pair.files.length },
          })}
        </Typography>
      )}

      <Typography appearance="weak" typographyType="body-sm">
        {pair.files.length === 1
          ? t("modOrder::file")
          : t("modOrder::files", { replace: { files: pair.files.length } })}
      </Typography>

      <ul className="flex flex-col gap-y-0.5">
        {pair.files.slice(0, PAIR_FILES_SHOWN).map(({ path, winner }) => (
          <li className="flex flex-wrap justify-between gap-x-3 text-xs" key={path}>
            <span className="min-w-0 break-all text-neutral-subdued select-text">
              {inGame(path)}
            </span>

            <span className="shrink-0 text-neutral-moderate">
              {t("modOrder::from", { replace: { mod: nameOf(winner) } })}

              {differing?.has(path) === true && ` · ${t("modOrder::different")}`}
            </span>
          </li>
        ))}

        {pair.files.length > PAIR_FILES_SHOWN && (
          <li className="text-xs text-neutral-weak">
            {t("modOrder::moreFiles", {
              replace: { files: pair.files.length - PAIR_FILES_SHOWN },
            })}
          </li>
        )}
      </ul>
    </div>
  );
};

interface IRowProps {
  row: IModOrderRow;
  /** The place of the last mod, to label it. */
  last: number;
  open: boolean;
  target: IOrderTarget;
  names: ReadonlyMap<string, string>;
  onToggle: (id: string) => void;
}

/** One mod's place in the order; opened, it lists the mods it shares files with. */
export const ModOrderRow = memo(({ row, last, open, target, names, onToggle }: IRowProps) => {
  const { t } = useTranslation("mod_management");
  const undecided = row.pairs.some(({ state }) => state === "undecided");
  const others = row.pairs.map(({ otherId }) => names.get(otherId) ?? otherId);
  const summary =
    others.length === 0
      ? t("modOrder::noneShared")
      : t("modOrder::sharedWith", {
          replace: {
            mods:
              others.length > NAMES_SHOWN
                ? `${others.slice(0, NAMES_SHOWN).join(", ")} +${others.length - NAMES_SHOWN}`
                : others.join(", "),
          },
        });
  const edge =
    row.position === last && last > 1
      ? t("modOrder::last")
      : row.position === 1
        ? t("modOrder::first")
        : undefined;

  const head = (
    <>
      <span className="w-10 shrink-0 text-right text-sm text-neutral-subdued tabular-nums">
        {row.position}
      </span>

      <span className="flex min-w-0 grow flex-col">
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="min-w-0 text-sm font-semibold break-words text-neutral-strong">
            {row.name}
          </span>

          {row.version !== undefined && (
            <span className="text-xs text-neutral-subdued">{row.version}</span>
          )}

          {edge !== undefined && (
            <span className="rounded-full border border-stroke-weak px-2 text-xs text-neutral-moderate">
              {edge}
            </span>
          )}
        </span>

        <span className="text-xs break-words text-neutral-subdued">{summary}</span>
      </span>

      {others.length > 0 && (
        <span
          className={`shrink-0 text-right text-xs ${undecided ? "text-warning-strong" : "text-neutral-moderate"}`}
        >
          {undecided
            ? t("modOrder::state::undecided")
            : t("modOrder::won", { replace: { won: row.won, shared: row.shared } })}
        </span>
      )}
    </>
  );

  return (
    <li
      className="rounded-xl border border-stroke-weak bg-surface-mid/60"
      data-testid={`mod-order-${row.id}`}
    >
      {others.length === 0 ? (
        <div className="flex items-center gap-x-3 px-3 py-2">{head}</div>
      ) : (
        <button
          aria-expanded={open}
          className="flex w-full items-center gap-x-3 rounded-xl px-3 py-2 text-left hover:bg-surface-mid"
          type="button"
          onClick={() => onToggle(row.id)}
        >
          {head}

          <Icon name={open ? "keyboard_arrow_up" : "keyboard_arrow_down"} />
        </button>
      )}

      {open && others.length > 0 && (
        <div className="flex flex-col gap-2 px-3 pt-1 pb-3">
          {row.pairs.map((pair) => (
            <SharingPair key={pair.otherId} names={names} pair={pair} row={row} target={target} />
          ))}
        </div>
      )}
    </li>
  );
});

ModOrderRow.displayName = "ModOrderRow";
