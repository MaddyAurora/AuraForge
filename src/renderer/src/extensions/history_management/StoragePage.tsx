import * as fs from "fs/promises";
import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import React, { useCallback, useEffect, useState } from "react";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import calculateFolderSize from "@/util/calculateFolderSize";
import { activeGameId } from "@/util/selectors";
import { Page } from "@/views/components/Page/Page";
import { PageHeader } from "@/views/components/Page/PageHeader";
import { PageScroll } from "@/views/components/Page/PageScroll";

import getVortexPath from "../../util/getVortexPath";
import { downloadPathForGame } from "../download_management/selectors";
import { installPathForGame } from "../mod_management/selectors";
import { heldBytes } from "../mod_management/util/leftovers/heldFiles";
import {
  FIND_LEFTOVERS_EVENT,
  HELD_CHANGED_EVENT,
} from "../mod_management/util/leftovers/leftovers";
import {
  DELETE_ARCHIVES_EVENT,
  hasInstalledArchives,
} from "../mod_management/util/mod_archives/modArchives";
import { HeldFiles } from "./HeldFiles";
import { MoveFolder } from "./MoveFolder";
import { size } from "./useRecovery";

/** One of the folders AuraForge keeps files in, as the Storage page lists it. */
export interface IStorageArea {
  id: "downloads" | "staging" | "backups";
  title: string;
  /** What it holds, and whether it's safe to clear by hand. */
  description: string;
  folder: string;
  /** How many items AuraForge knows of in it: archives, installed mods or backups. */
  count: number;
  countLabel: string;
}

/** What a folder takes up and what's left on its drive, once measured. */
interface IMeasure {
  bytes?: number;
  free?: number;
  missing?: boolean;
}

export async function measure(folder: string): Promise<IMeasure> {
  try {
    await fs.stat(folder);
  } catch {
    return { missing: true };
  }
  const [bytes, held, free] = await Promise.all([
    calculateFolderSize(folder),
    // has a card of its own
    heldBytes(folder),
    fs
      .statfs(folder)
      .then(({ bavail, bsize }) => bavail * bsize)
      .catch(() => undefined),
  ]);
  return { bytes: bytes - held, free };
}

const countOf = (value: object | undefined) => Object.keys(value ?? {}).length;

/**
 * AuraForge: where the active game's files are kept, and how much room each takes: its
 * downloaded archives, its installed mods' staging folder, and the backups History restores from.
 * Downloads and installed mods can be moved from here; the archives of installed mods can be
 * deleted, and unused files, also in the game folder, can be found and cleaned up.
 */
export default function StoragePage(props: { active?: boolean; pageId?: string }) {
  const { api } = useMainContext();
  const activeId = useSelector(activeGameId);
  const gameId = activeId === undefined ? undefined : VortexGameId(activeId);
  const areas = useSelector((state: IState): IStorageArea[] => {
    if (gameId === undefined) {
      return [];
    }
    const downloads = Object.values(state.persistent.downloads.files ?? {}).filter(
      (download) => download.game?.includes(gameId) && download.state === "finished",
    );
    return [
      {
        id: "downloads",
        title: "Downloads",
        description:
          "The archives you've downloaded for this game. Mods can be installed again from them.",
        folder: downloadPathForGame(state, gameId),
        count: downloads.length,
        countLabel: downloads.length === 1 ? "archive" : "archives",
      },
      {
        id: "staging",
        title: "Installed mods",
        description:
          "Each installed mod's files, kept here and deployed to the game. Don't change them by hand.",
        folder: installPathForGame(state, gameId),
        count: countOf(state.persistent.mods[gameId]),
        countLabel: countOf(state.persistent.mods[gameId]) === 1 ? "mod" : "mods",
      },
      {
        id: "backups",
        title: "Backups",
        description:
          "Copies kept when you remove or update a mod, so History can restore it. Managed from History.",
        folder: path.join(getVortexPath("userData"), "Recovery"),
        count: -1,
        countLabel: "",
      },
    ];
  }, shallowAreas);

  return (
    <Page
      active={props.active}
      data-testid="auraforge-storage"
      isFullWidth
      pageId={props.pageId}
      scrollable={false}
    >
      <PageHeader
        isFullWidth
        subtitle="Where this game's files are kept, and how much room they take."
        title="Storage"
      >
        {gameId !== undefined && (
          <Button
            appearance="moderate"
            brand="neutral"
            data-testid="storage-find-leftovers"
            leftIcon="search"
            size="sm"
            onClick={() => api.events.emit(FIND_LEFTOVERS_EVENT, gameId)}
          >
            Find unused files…
          </Button>
        )}
      </PageHeader>
      <PageScroll isFullWidth>
        <div className="flex flex-col gap-4 px-6 py-5">
          {areas.map((area) => (
            <StorageCard area={area} gameId={gameId} key={area.id} />
          ))}
          {gameId !== undefined && <HeldFiles gameId={gameId} />}
        </div>
      </PageScroll>
    </Page>
  );
}

function shallowAreas(left: IStorageArea[], right: IStorageArea[]) {
  return (
    left.length === right.length &&
    left.every(
      (area, index) => area.folder === right[index].folder && area.count === right[index].count,
    )
  );
}

function StorageCard({ area, gameId }: { area: IStorageArea; gameId: VortexGameId }) {
  const [measured, setMeasured] = useState<IMeasure>();
  const [revision, setRevision] = useState(0);
  const { api } = useMainContext();
  const deletable = useSelector(
    (state: IState) =>
      area.id === "downloads" && gameId !== undefined && hasInstalledArchives(state, gameId),
  );
  const remeasure = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    window.addEventListener(HELD_CHANGED_EVENT, remeasure);
    return () => window.removeEventListener(HELD_CHANGED_EVENT, remeasure);
  }, [remeasure]);

  useEffect(() => {
    let current = true;
    setMeasured(undefined);
    void measure(area.folder).then((value) => {
      if (current) {
        setMeasured(value);
      }
    });
    return () => {
      current = false;
    };
  }, [area.folder, area.count, revision]);

  const sizeText =
    measured === undefined
      ? "Measuring…"
      : measured.missing
        ? "Folder not created yet"
        : size(measured.bytes ?? 0);

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-stroke-weak bg-surface-mid/60 p-4"
      data-testid={`storage-${area.id}`}
    >
      <div className="flex items-start gap-x-4">
        <div className="flex min-w-0 grow flex-col gap-1">
          <h2 className="text-base font-semibold text-neutral-strong">{area.title}</h2>
          <p className="text-sm text-neutral-subdued">{area.description}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span className="text-lg font-semibold text-neutral-strong" data-testid="storage-size">
            {sizeText}
          </span>
          {area.count >= 0 && (
            <span className="text-xs text-neutral-subdued">
              {area.count} {area.countLabel}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code
          className="min-w-0 flex-1 basis-40 truncate rounded-md bg-surface-low px-2 py-1 text-xs text-neutral-moderate select-all"
          title={area.folder}
        >
          {area.folder}
        </code>
        {measured?.free !== undefined && (
          <span className="text-xs text-neutral-subdued">{size(measured.free)} free on drive</span>
        )}
        <Button
          appearance="moderate"
          brand="neutral"
          disabled={measured?.missing === true}
          leftIcon="folder_open"
          size="sm"
          onClick={() => window.api.shell.openFile(area.folder)}
        >
          Open folder
        </Button>
        {area.id === "downloads" && gameId !== undefined && (
          <Button
            appearance="moderate"
            brand="neutral"
            data-testid="storage-delete-archives"
            disabled={!deletable}
            leftIcon="folder_delete"
            size="sm"
            onClick={() => api.events.emit(DELETE_ARCHIVES_EVENT, gameId)}
          >
            Delete archives…
          </Button>
        )}
        {area.id !== "backups" && <MoveFolder gameId={gameId} kind={area.id} title={area.title} />}
        <Button
          appearance="weak"
          brand="neutral"
          aria-label={`Measure ${area.title} again`}
          leftIcon="refresh"
          size="sm"
          onClick={remeasure}
        />
      </div>
    </section>
  );
}
