import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Select } from "@/ui/components/form/select/Select";

import type { FileAction } from "../../types/IFileEntry";
import { changeKey } from "../../util/externalChanges";
import { type IOutsideChange, OUTSIDE_ACTIONS } from "../../util/outsideChanges";
import { ShortList } from "./DeployFileLists";

type OutsideType = keyof typeof OUTSIDE_ACTIONS;

const TYPES: OutsideType[] = ["refchange", "deleted", "srcdeleted"];

interface IOutsideChangesProps {
  changes: IOutsideChange[];
  /** A mod's name by its id. */
  nameOf: (id: string) => string;
  /** The choices can't be changed any more, as Deploy was pressed. */
  disabled: boolean;
  /** Sets the action of the changes `pick` gives one for. */
  onChoose: (pick: (change: IOutsideChange) => FileAction | undefined) => void;
}

/**
 * AuraForge: the files changed outside the app since the last deploy, by what happened to them, with
 * the choice to keep each change or undo it.
 */
export const OutsideChanges = ({ changes, nameOf, disabled, onChoose }: IOutsideChangesProps) => {
  const { t } = useTranslation("mod_management");

  return (
    <>
      {TYPES.map((type) => {
        const ofType = changes.filter(({ entry }) => entry.type === type);
        const actions = OUTSIDE_ACTIONS[type];
        const label = (action: FileAction) =>
          t(`modsTable::deploy::outside::${type}::actions::${action}`);

        return ofType.length === 0 ? null : (
          <div className="flex flex-col gap-y-2" key={type}>
            <ShortList
              entries={ofType}
              hint={t(`modsTable::deploy::outside::${type}::hint`)}
              render={(change) => (
                <li
                  className="flex items-center justify-between gap-x-3 text-xs text-neutral-subdued"
                  key={changeKey(change.entry)}
                >
                  <span className="min-w-0 select-text">
                    <span className="break-all">{change.path}</span>

                    <span className="block break-words text-neutral-weak">
                      {nameOf(change.mod)}

                      {type === "refchange" &&
                        `, ${t("modsTable::deploy::outside::times", {
                          replace: {
                            game: change.entry.destModified.toLocaleString(),
                            mod: change.entry.sourceModified.toLocaleString(),
                          },
                        })}`}
                    </span>
                  </span>

                  <div className="w-56 shrink-0">
                    <Select
                      aria-label={t("modsTable::deploy::outside::choose", {
                        replace: { file: change.path },
                      })}
                      data-testid="deploy-outside-choice"
                      disabled={disabled}
                      value={change.entry.action}
                      onChange={(evt) => {
                        const action = actions.find((known) => known === evt.target.value);
                        onChoose((other) => (other === change ? action : undefined));
                      }}
                    >
                      {actions.map((action) => (
                        <option key={action} value={action}>
                          {label(action)}
                        </option>
                      ))}
                    </Select>
                  </div>
                </li>
              )}
              testId={`deploy-outside-${type}`}
              title={t(`modsTable::deploy::outside::${type}::title`, {
                replace: { files: ofType.length },
              })}
              warning
            />

            {ofType.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {actions.map((action) => (
                  <Button
                    appearance="moderate"
                    brand="neutral"
                    data-testid={`deploy-outside-${type}-all-${action}`}
                    disabled={disabled}
                    key={action}
                    size="sm"
                    onClick={() =>
                      onChoose(({ entry }) => (entry.type === type ? action : undefined))
                    }
                  >
                    {t("modsTable::deploy::outside::all", { replace: { action: label(action) } })}
                  </Button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
};
