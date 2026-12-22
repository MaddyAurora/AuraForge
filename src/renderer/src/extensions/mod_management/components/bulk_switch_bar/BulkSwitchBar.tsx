import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";

import { showInHistory } from "../../../history_management/showInHistory";
import type { IBulkSwitch, ISwitchedMod } from "../../hooks/use_bulk_switch/useBulkSwitch.hook";

/** How many of the mods that didn't change the bar names before saying how many more. */
const NAMES_SHOWN = 2;

const Names = ({ title, mods, testId }: { title: string; mods: ISwitchedMod[]; testId: string }) =>
  mods.length === 0 ? null : (
    <div className="flex flex-col gap-y-1" data-testid={testId}>
      <Typography className="font-medium" typographyType="body-sm">
        {title}
      </Typography>
      <ul className="flex flex-col gap-y-0.5">
        {mods.map(({ id, name }) => (
          <li className="text-xs break-words text-neutral-subdued" key={id}>
            {name}
          </li>
        ))}
      </ul>
    </div>
  );

/**
 * AuraForge: the bar under the Mods table after switching several mods at once: what changed, the
 * mods that didn't, an undo there and then, and a way to the change in History.
 */
export const BulkSwitchBar = ({
  result,
  onUndo,
  onDismiss,
}: {
  result: IBulkSwitch;
  onUndo: () => void;
  onDismiss: () => void;
}) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const store = useStore<IState>();
  const [isOpen, setIsOpen] = useState(false);
  const { changed, failed, enabled, undone } = result;
  const total = changed.length + failed.length;
  const verb = undone ? "undone" : enabled ? "enabled" : "disabled";

  const message =
    failed.length === 0
      ? t(`modsTable::bulkUndo::${verb}`, { count: changed.length })
      : t(`modsTable::bulkUndo::${verb}Some`, { replace: { changed: changed.length, total } });
  const more = failed.length - NAMES_SHOWN;
  const names = failed
    .slice(0, NAMES_SHOWN)
    .map(({ name }) => name)
    .join(", ");

  return (
    <>
      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-stroke-weak bg-surface-mid py-2 pr-14 pl-4 text-sm"
        data-testid="mods-bulk-undo"
      >
        {/* by the buttons, as open notifications cover the other end */}
        <span className="min-w-48 flex-1 text-right text-balance break-words" role="status">
          {message}
          {failed.length > 0 && (
            <span className="text-warning-strong" data-testid="mods-bulk-failed">
              {" "}
              {more > 0
                ? t("modsTable::bulkUndo::notChangedMore", { replace: { names, more } })
                : t("modsTable::bulkUndo::notChanged", { replace: { names } })}
            </span>
          )}
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {failed.length > 0 && (
            <Button
              appearance="moderate"
              brand="neutral"
              data-testid="mods-bulk-details"
              size="sm"
              onClick={() => setIsOpen(true)}
            >
              {t("modsTable::bulkUndo::details")}
            </Button>
          )}
          {changed.length > 0 && !undone && (
            <>
              <Button
                appearance="moderate"
                brand="neutral"
                data-testid="mods-bulk-history"
                size="sm"
                onClick={() => {
                  showInHistory(api, store.getState(), {
                    profileId: result.profileId,
                    modIds: changed.map(({ id }) => id),
                    since: result.startedAt,
                  });
                }}
              >
                {t("modsTable::bulkUndo::history")}
              </Button>
              <Button
                appearance="moderate"
                brand="primary"
                data-testid="mods-bulk-undo-button"
                size="sm"
                onClick={onUndo}
              >
                {t("modsTable::bulkUndo::undo")}
              </Button>
            </>
          )}
          <Button appearance="weak" brand="neutral" size="sm" onClick={onDismiss}>
            {t("modsTable::bulkUndo::dismiss")}
          </Button>
        </div>
      </div>

      <Modal isOpen={isOpen} size="sm" title={message} onClose={() => setIsOpen(false)}>
        <div
          className="flex max-h-[60vh] flex-col gap-y-4 overflow-y-auto"
          data-testid="mods-bulk-result"
        >
          <Names
            mods={failed}
            testId="bulk-result-failed"
            title={t("modsTable::bulkUndo::failedTitle", { replace: { mods: failed.length } })}
          />
          <Typography appearance="subdued" typographyType="body-sm">
            {t("modsTable::bulkUndo::why")}
          </Typography>
          <Names
            mods={changed}
            testId="bulk-result-changed"
            title={t("modsTable::bulkUndo::changedTitle", { replace: { mods: changed.length } })}
          />
        </div>
      </Modal>
    </>
  );
};
