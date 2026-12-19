import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useMainContext } from "@/contexts";
import { Typography } from "@/ui/components/typography/Typography";

import { BackupItem } from "../../../history_management/BackupActions";
import type { RecoveryBatch } from "../../../history_management/recoveryStore";
import { useRecovery } from "../../../history_management/useRecovery";
import type { IModWithState } from "../../types/IModProps";

/**
 * The newest backup taken as this mod was updated whose successor is the version installed now,
 * so reverting puts back exactly the version it replaced. Anything else, a mod restored already,
 * updated again, or reinstalled from another archive, has no compatible backup.
 */
export const revertableBackup = (
  records: RecoveryBatch[],
  mod: IModWithState,
  gameId: string,
): RecoveryBatch | undefined =>
  mod.state !== "installed"
    ? undefined
    : records
        .filter(
          (record) =>
            record.game === gameId &&
            record.replacement &&
            record.status === "removed" &&
            record.restored.length === 0 &&
            record.items.length === 1 &&
            record.items[0].mod.id === mod.id &&
            record.successor !== undefined &&
            record.successor.version === mod.attributes?.version &&
            record.successor.archive === mod.archiveId,
        )
        .sort((lhs, rhs) => rhs.created - lhs.created)[0];

/**
 * AuraForge: Revert update on a mod's status card, only while a compatible backup exists. The
 * button and its confirmation are History's own, which say the current and target versions, the
 * profiles it's enabled in and that a deploy follows, and recheck the backup against the installed
 * files before anything is replaced.
 */
export const ModRevertUpdate = ({ mod, gameId }: { mod: IModWithState; gameId: string }) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const recovery = useRecovery(api);
  const record = useMemo(
    () => revertableBackup(recovery.records, mod, gameId),
    [gameId, mod, recovery.records],
  );

  if (record === undefined) {
    return null;
  }

  return (
    <div className="flex flex-col gap-y-1" data-testid="mod-revert-update">
      <Typography appearance="moderate" className="font-medium" typographyType="body-sm">
        {t("modsTable::revert::title")}
      </Typography>
      <Typography appearance="subdued" typographyType="body-sm">
        {t("modsTable::revert::backedUp", {
          replace: { version: record.items[0].mod.attributes?.version ?? "?" },
        })}
      </Typography>
      <BackupItem api={api} buttonOnly index={0} record={record} recovery={recovery} />
      {!!recovery.message && (
        <Typography appearance="subdued" typographyType="body-sm">
          {recovery.message}
        </Typography>
      )}
    </div>
  );
};
