import React, { type PropsWithChildren } from "react";
import { useSelector } from "react-redux";

import { activeGameId } from "@/extensions/profile_management/selectors";
import type { IState } from "@/types/IState";

import { isDownloadFromNexus, showsManualTag } from "../../util/fromNexus";
import { ManualTag } from "./ManualTag";

interface IModNameWithTagProps {
  /** The row's mod, or its download while it isn't installed. */
  rowId: string;
}

/** AuraForge: the classic Mods table's name cell, with the tag the new table shows. */
export const ModNameWithTag = ({ rowId, children }: PropsWithChildren<IModNameWithTagProps>) => {
  const isManual = useSelector((state: IState) => {
    const mod = state.persistent.mods[activeGameId(state)]?.[rowId];
    if (mod !== undefined) {
      return showsManualTag(mod);
    }
    const download = state.persistent.downloads.files[rowId];
    return download !== undefined && !isDownloadFromNexus(download);
  });

  return (
    <div className="flex items-center">
      {children}

      {isManual && <ManualTag />}
    </div>
  );
};
