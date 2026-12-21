import React, { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";

import { NAMESPACE } from "../statics";
import {
  applySortPreview,
  discardSortPreview,
  type IPluginMove,
  type ISortPlan,
  isPlanCurrent,
  sortPreview,
  subscribeToSortPreview,
} from "../util/sortPreview";

const MoveRow = ({ move }: { move: IPluginMove }) => {
  const { t } = useTranslation(NAMESPACE);
  return (
    <li className="flex items-baseline justify-between gap-x-4 rounded-lg border border-stroke-weak px-3 py-2">
      <div className="min-w-0">
        <Typography className="break-words" typographyType="body-md">
          {move.name}
        </Typography>

        <Typography appearance="subdued" className="break-words" typographyType="body-sm">
          {move.after === undefined
            ? t("sortPreview::first")
            : t("sortPreview::after", { replace: { plugin: move.after } })}
        </Typography>
      </div>

      <Typography className="shrink-0 tabular-nums" typographyType="body-sm">
        {move.from === undefined
          ? t("sortPreview::new", { replace: { to: move.to } })
          : t("sortPreview::fromTo", { replace: { from: move.from, to: move.to } })}
      </Typography>
    </li>
  );
};

const SortPreview = ({ plan }: { plan: ISortPlan }) => {
  const { t } = useTranslation(NAMESPACE);
  const { api } = useMainContext();
  const isCurrent = useSelector((state: IState) => isPlanCurrent(state, plan));

  return (
    <Modal
      isOpen={true}
      size="lg"
      title={t("sortPreview::title", { count: plan.moves.length })}
      onClose={discardSortPreview}
    >
      <div className="flex flex-col gap-y-4" data-testid="sort-preview">
        <Typography
          brand="warning"
          data-testid="sort-preview-status"
          role="status"
          typographyType="body-sm"
        >
          {isCurrent ? t("sortPreview::notApplied") : t("sortPreview::outdated")}
        </Typography>

        <ul className="flex max-h-[50vh] flex-col gap-y-2 overflow-y-auto">
          {plan.moves.map((move) => (
            <MoveRow key={move.id} move={move} />
          ))}
        </ul>

        <Typography appearance="subdued" typographyType="body-sm">
          {t("sortPreview::rest", { count: plan.total - plan.moves.length })}
        </Typography>

        <div className="flex flex-wrap justify-end gap-2">
          <Button
            appearance="moderate"
            brand="neutral"
            data-testid="sort-preview-discard"
            size="sm"
            onClick={discardSortPreview}
          >
            {t("sortPreview::discard")}
          </Button>

          {isCurrent ? (
            <Button
              data-testid="sort-preview-apply"
              size="sm"
              onClick={() => applySortPreview(api)}
            >
              {t("sortPreview::apply")}
            </Button>
          ) : (
            <Button
              data-testid="sort-preview-again"
              size="sm"
              onClick={() => {
                discardSortPreview();
                api.events.emit("preview-plugin-sort");
              }}
            >
              {t("sortPreview::again")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};

/**
 * AuraForge: the order LOOT wants, before it's taken on. Mounted once as an extension dialog; it
 * ignores the `visible` and `onHide` props and shows only while a sort waits for an answer.
 */
export const SortPreviewDialog = () => {
  const plan = useSyncExternalStore(subscribeToSortPreview, sortPreview);
  return plan === undefined ? null : <SortPreview plan={plan} />;
};
