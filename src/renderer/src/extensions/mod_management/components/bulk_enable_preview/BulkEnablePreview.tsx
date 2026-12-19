import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";

import type { IModWithState } from "../../types/IModProps";
import modName from "../../util/modName";

/** How many names each part of the preview lists before saying how many more. */
export const NAMES_SHOWN = 8;

/** Why a selected mod can't be switched now. */
export type BlockedReason = "notInstalled" | "busy";

export interface IBulkEnablePlan {
  /** Mods that will change. */
  eligible: string[];
  /** Mods already in the state asked for. */
  skipped: string[];
  /** Mods that can't change now, each with why. */
  blocked: Array<{ id: string; reason: BlockedReason }>;
}

/**
 * Sorts the selected mods by what enabling or disabling them would do: change them, leave them as
 * they are, or not be able to, as one isn't installed or is busy.
 */
export const planBulkEnable = (
  ids: string[],
  enable: boolean,
  mods: { [id: string]: IModWithState },
  isEnabled: (mod: IModWithState) => boolean,
  changing: { has: (id: string) => boolean },
): IBulkEnablePlan => {
  const plan: IBulkEnablePlan = { eligible: [], skipped: [], blocked: [] };
  for (const id of ids) {
    const mod = mods[id];
    // As the table's filters count them: only a mod that's just downloaded isn't installed.
    if (mod === undefined || mod.state === "downloaded") {
      plan.blocked.push({ id, reason: "notInstalled" });
    } else if (changing.has(id) || mod.state === "installing") {
      plan.blocked.push({ id, reason: "busy" });
    } else if (isEnabled(mod) === enable) {
      plan.skipped.push(id);
    } else {
      plan.eligible.push(id);
    }
  }
  return plan;
};

interface IBulkEnablePreviewProps {
  /** Whether the selection is being enabled or disabled. */
  enable: boolean;
  plan: IBulkEnablePlan;
  mods: { [id: string]: IModWithState };
  /** Changes the eligible mods. */
  onConfirm: (ids: string[]) => void;
  /** Leaves every mod as it is. */
  onClose: () => void;
}

/**
 * AuraForge: what enabling or disabling several selected mods would do, before it does it: how
 * many will change, how many already are as asked, and which can't change and why, with names.
 * Cancel changes nothing.
 */
export const BulkEnablePreview = ({
  enable,
  plan,
  mods,
  onConfirm,
  onClose,
}: IBulkEnablePreviewProps) => {
  const { t } = useTranslation("mod_management");
  const nameOf = (id: string) => (mods[id] ? (modName(mods[id]) ?? id) : id);

  const Part = ({
    title,
    ids,
    testId,
    note,
  }: {
    title: string;
    ids: string[];
    testId: string;
    note?: (id: string) => string;
  }) =>
    ids.length === 0 ? null : (
      <div className="flex flex-col gap-y-1" data-testid={testId}>
        <Typography className="font-medium" typographyType="body-sm">
          {title}
        </Typography>
        <ul className="flex flex-col gap-y-0.5">
          {ids.slice(0, NAMES_SHOWN).map((id) => (
            <li className="flex justify-between gap-x-3 text-xs text-neutral-subdued" key={id}>
              <span className="min-w-0 break-words">{nameOf(id)}</span>
              {!!note && <span className="shrink-0">{note(id)}</span>}
            </li>
          ))}
        </ul>
        {ids.length > NAMES_SHOWN && (
          <Typography appearance="weak" typographyType="body-sm">
            {t("modsTable::bulkPreview::more", { replace: { more: ids.length - NAMES_SHOWN } })}
          </Typography>
        )}
      </div>
    );

  const reasons = Object.fromEntries(plan.blocked.map(({ id, reason }) => [id, reason]));
  const reasonText: Record<BlockedReason, string> = {
    notInstalled: t("modsTable::bulkPreview::notInstalled"),
    busy: t("modsTable::bulkPreview::busy"),
  };
  const total = plan.eligible.length + plan.skipped.length + plan.blocked.length;

  return (
    <Modal
      isOpen
      size="sm"
      title={t(
        enable ? "modsTable::bulkPreview::enableTitle" : "modsTable::bulkPreview::disableTitle",
        {
          replace: { selected: total },
        },
      )}
      onClose={onClose}
    >
      <div className="flex flex-col gap-y-4" data-testid="bulk-enable-preview">
        <Part
          ids={plan.eligible}
          testId="bulk-preview-eligible"
          title={t(
            enable ? "modsTable::bulkPreview::willEnable" : "modsTable::bulkPreview::willDisable",
            {
              replace: { mods: plan.eligible.length },
            },
          )}
        />
        <Part
          ids={plan.skipped}
          testId="bulk-preview-skipped"
          title={t(
            enable
              ? "modsTable::bulkPreview::alreadyEnabled"
              : "modsTable::bulkPreview::alreadyDisabled",
            {
              replace: { mods: plan.skipped.length },
            },
          )}
        />
        <Part
          ids={plan.blocked.map(({ id }) => id)}
          note={(id) => reasonText[reasons[id] as BlockedReason]}
          testId="bulk-preview-blocked"
          title={t("modsTable::bulkPreview::blocked", { replace: { mods: plan.blocked.length } })}
        />
      </div>

      <div className="mt-5 grid gap-y-2">
        <Button
          className="w-full"
          disabled={plan.eligible.length === 0}
          onClick={() => onConfirm(plan.eligible)}
        >
          {t(
            enable
              ? "modsTable::bulkPreview::confirmEnable"
              : "modsTable::bulkPreview::confirmDisable",
            {
              replace: { mods: plan.eligible.length },
            },
          )}
        </Button>
        <Button appearance="weak" brand="neutral" className="w-full" onClick={onClose}>
          {t("modsTable::cancel")}
        </Button>
      </div>
    </Modal>
  );
};
