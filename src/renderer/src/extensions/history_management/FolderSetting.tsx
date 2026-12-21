import type { VortexGameId } from "@vortex/shared";
import React from "react";
import { useSelector } from "react-redux";

import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";

import { currentFolder, type MovableFolder } from "./folderMove";
import { MoveFolder } from "./MoveFolder";

interface IFolderSettingProps {
  kind: MovableFolder;
  /** Downloads belong to all games, so they can be moved without one. */
  gameId: VortexGameId | undefined;
}

/** AuraForge: a folder on a settings page, moved the same way as from the Storage page. */
export function FolderSetting({ kind, gameId }: IFolderSettingProps) {
  const folder = useSelector((state: IState) => currentFolder(state, kind, gameId));

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2" data-testid={`folder-${kind}`}>
      <code
        className="min-w-0 flex-1 basis-40 truncate rounded-md bg-surface-low px-2 py-1 text-xs text-neutral-moderate select-all"
        title={folder}
      >
        {folder}
      </code>
      <Button
        appearance="moderate"
        brand="neutral"
        leftIcon="folder_open"
        size="sm"
        onClick={() => window.api.shell.openFile(folder)}
      >
        Open folder
      </Button>
      <MoveFolder
        gameId={gameId}
        kind={kind}
        title={kind === "downloads" ? "Downloads" : "Installed mods"}
      />
    </div>
  );
}
