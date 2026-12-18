import React from "react";
import type { WithTranslation } from "react-i18next";
import { withTranslation } from "react-i18next";
import { connect } from "react-redux";

import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import { HistoryRows } from "./HistoryGroup";
import type { IHistoryEvent, IHistoryStack } from "./types";
import { useRecovery } from "./useRecovery";

interface IDialogProps {
  api: IExtensionApi;
  onClose: () => void;
  onReverted: (stack: string, event: IHistoryEvent) => void;
  onError: (err: Error, stack: string, event: IHistoryEvent) => void;
  stackToShow: string;
  stacks: { [key: string]: IHistoryStack };
  events: IHistoryEvent[];
}

export function HistoryDialog(props: IDialogProps & WithTranslation) {
  const { t, api, events, onClose, onReverted, onError, stacks, stackToShow } = props;
  const recovery = useRecovery(api);

  const stack = stacks[stackToShow];

  return (
    <Modal
      isOpen={stack !== undefined}
      showCloseButton={false}
      size="xl"
      title={t("Event history")}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full">
            <tbody>
              <HistoryRows
                api={api}
                entries={(events ?? []).map((event) => ({ key: stackToShow, event }))}
                recovery={recovery}
                stacks={stacks}
                onError={onError}
                onReverted={onReverted}
              />
            </tbody>
          </table>
        </div>
        {recovery.message && <p role="status">{recovery.message}</p>}
        <p className="p-2">
          {t(
            "Restoring a removal or reverting an update puts the mod's files and enabled state " +
              "back from its backup; deploy afterward to update the game. Undoing an enable or " +
              "disable reverses only that change. Each button says what it will change before " +
              "you confirm. Saves, settings and files changed outside AuraForge are not put back.",
          )}
        </p>
      </div>

      <div className="mt-4 flex justify-end">
        <Button appearance="moderate" brand="neutral" data-testid="history-close" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
    </Modal>
  );
}

function mapPropsToState(state: IState) {
  const { stackToShow } = state.session.history;

  return {
    stackToShow,
    events:
      stackToShow !== undefined ? state.persistent.history.historyStacks[stackToShow] : undefined,
  };
}

export default connect(mapPropsToState)(withTranslation(["common"])(HistoryDialog as any));
