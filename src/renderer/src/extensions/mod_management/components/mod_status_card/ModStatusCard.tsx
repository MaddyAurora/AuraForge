import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Typography } from "@/ui/components/typography/Typography";
import * as fs from "@/util/fs";
import local from "@/util/local";
import { userFriendlyTime } from "@/util/relativeTime";

import { getGame } from "../../../gamemode_management/util/getGame";
import type { IHistoryEvent, IHistoryStack } from "../../../history_management/types";
import { nexusGameId } from "../../../nexus_integration/util/convertGameId";
import { nexusModPageUrl } from "../../../nexus_integration/util/nexus_urls/nexusUrls";
import { activeGameId } from "../../../profile_management/selectors";
import { installPathForGame } from "../../selectors";
import type { IModWithState } from "../../types/IModProps";
import { downloadArchives } from "../../util/mod_archives/downloadArchives";
import { missingArchive } from "../../util/mod_archives/modArchives";
import { modHasUpdate } from "../../util/mod_has_update/modHasUpdate";
import { updateUnknown } from "../../util/modUpdateState";
import { ModRelations } from "./ModRelations";
import { ModRevertUpdate } from "./ModRevertUpdate";

/** How many of the mod's latest History entries the card lists. */
export const RECENT_HISTORY = 3;

/** Whether the mod's staged files are there: unknown while checking, or for a mod not installed. */
export type StagedFiles = "present" | "missing" | "unknown";

const exists = (target: string): Promise<boolean> =>
  Promise.resolve(fs.statAsync(target)).then(
    () => true,
    () => false,
  );

/**
 * Whether the mod's staged folder exists, checked once as the mod is shown, not as the list
 * changes. A result that comes back after another mod is shown is dropped.
 */
export const useStagedFiles = (
  stagingFolder: string | undefined,
  pathExists: (target: string) => Promise<boolean> = exists,
): StagedFiles => {
  const [result, setResult] = useState<{ folder: string; present: boolean }>();

  useEffect(() => {
    if (stagingFolder === undefined) {
      return undefined;
    }
    let current = true;
    void pathExists(stagingFolder).then((present) => {
      if (current) {
        setResult({ folder: stagingFolder, present });
      }
    });
    return () => {
      current = false;
    };
  }, [pathExists, stagingFolder]);

  if (stagingFolder === undefined || result?.folder !== stagingFolder) {
    return "unknown";
  }
  return result.present ? "present" : "missing";
};

/** Whether a History entry is about this mod: by its id, or as one of a group's changes. */
export const isAboutMod = (event: IHistoryEvent, modId: string): boolean =>
  event.data?.id === modId ||
  (Array.isArray(event.data?.changes) &&
    event.data.changes.some((change: { id?: string }) => change?.id === modId));

const NO_EVENTS: IHistoryEvent[] = [];

const modEvents = (state: IState) =>
  (state.persistent as { history?: { historyStacks?: { mods?: IHistoryEvent[] } } }).history
    ?.historyStacks?.mods ?? NO_EVENTS;

/** The page on Nexus Mods a mod came from, or undefined for one from elsewhere. */
export const nexusPage = (mod: IModWithState, gameId: string): string | undefined => {
  const { modId, source, downloadGame } = mod.attributes ?? {};
  if (source !== "nexus" || modId === undefined) {
    return undefined;
  }
  const vortexGameId = (typeof downloadGame === "string" && downloadGame) || gameId;
  try {
    return nexusModPageUrl(nexusGameId(getGame(vortexGameId), vortexGameId), modId);
  } catch {
    return undefined;
  }
};

const Row = ({ label, value, warn }: { label: string; value: string; warn?: boolean }) => (
  <div className="flex items-baseline justify-between gap-x-3">
    <Typography appearance="subdued" typographyType="body-sm">
      {label}
    </Typography>

    <Typography
      appearance={warn ? "moderate" : "subdued"}
      className={warn ? "text-right text-warning-strong" : "text-right"}
      typographyType="body-sm"
    >
      {value}
    </Typography>
  </div>
);

/**
 * AuraForge: what a mod's in, under its card on the Properties panel's General tab. Whether it's
 * enabled, its installed version and any update, whether its staged files and its archive are
 * there, the action its state calls for, and its latest History entries with a way to the rest.
 */
export const ModStatusCard = ({ mod }: { mod: IModWithState }) => {
  const { t, i18n } = useTranslation("mod_management");
  const { api } = useMainContext();
  const gameId = useSelector(activeGameId);
  const installPath = useSelector((state: IState) =>
    gameId ? installPathForGame(state, gameId) : undefined,
  );
  const download = useSelector((state: IState) =>
    mod.archiveId ? state.persistent.downloads.files[mod.archiveId] : undefined,
  );
  const events = useSelector(modEvents);

  const installed = mod.state === "installed";
  const stagingFolder =
    installed && installPath && mod.installationPath
      ? path.join(installPath, mod.installationPath)
      : undefined;
  const staged = useStagedFiles(stagingFolder);
  const archiveKept = download?.state === "finished" && !!download.localPath;
  const page = nexusPage(mod, gameId);

  const recent = useMemo(
    () =>
      events
        .filter((event) => !event.reverted && event.gameId === gameId && isAboutMod(event, mod.id))
        .slice(-RECENT_HISTORY)
        .reverse(),
    [events, gameId, mod.id],
  );
  const stack = local<{ [id: string]: IHistoryStack }>("history-stacks", {}).mods;

  const status = !installed
    ? t("modsTable::status::notInstalled")
    : mod.enabled
      ? t("modsTable::status::enabled")
      : t("modsTable::status::disabled");
  const version = mod.attributes?.version ?? t("modsTable::status::unknownVersion");
  const newest = modHasUpdate(mod) ? mod.attributes?.newestVersion : undefined;
  const unknown = installed ? updateUnknown(mod) : undefined;

  const canDownloadAgain = useSelector(
    (state: IState) => missingArchive(state, VortexGameId(gameId ?? ""), mod) !== undefined,
  );

  const install = () => {
    if (mod.archiveId) {
      api.events.emit("start-install-download", mod.archiveId);
    }
  };

  return (
    <div className="flex flex-col gap-y-3 py-4" data-testid="mod-status-card">
      <div className="flex flex-col gap-y-1.5">
        <Row label={t("modsTable::status::state")} value={status} />
        <Row label={t("modsTable::status::installedVersion")} value={version} />
        {!!newest && (
          <Row label={t("modsTable::status::available")} value={String(newest)} warn={true} />
        )}
        {unknown !== undefined && (
          <Row
            label={t("modsTable::status::update")}
            value={
              unknown === "failed"
                ? t("modsTable::status::updateFailed")
                : t("modsTable::status::updateUnchecked")
            }
            warn={unknown === "failed"}
          />
        )}
        {installed && (
          <Row
            label={t("modsTable::status::stagedFiles")}
            value={t(`modsTable::status::staged_${staged}`)}
            warn={staged === "missing"}
          />
        )}
        <Row
          label={t("modsTable::status::archive")}
          value={
            archiveKept
              ? t("modsTable::status::archiveKept")
              : t("modsTable::status::archiveMissing")
          }
          warn={!installed && !archiveKept}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        {!installed && archiveKept && (
          <Button size="sm" onClick={install}>
            {t("modsTable::status::install")}
          </Button>
        )}
        {canDownloadAgain && (
          <Button
            appearance="moderate"
            brand="neutral"
            data-testid="mod-download-archive"
            leftIcon="download"
            size="sm"
            title={t("modsTable::archives::downloadHint")}
            onClick={() => void downloadArchives(api, VortexGameId(gameId), [mod.id])}
          >
            {t("modsTable::actions::downloadArchive")}
          </Button>
        )}
        {/* AuraForge: Open on Nexus Mods sits beside Show description, on the mod's card */}
        {!!page && !installed && !archiveKept && (
          <Button
            appearance="moderate"
            brand="neutral"
            leftIcon="open_in_new"
            size="sm"
            onClick={() => window.api.shell.openUrl(page)}
          >
            {t("modsTable::status::downloadOnNexus")}
          </Button>
        )}
      </div>

      {!installed && !archiveKept && !page && (
        <Typography appearance="subdued" typographyType="body-sm">
          {t("modsTable::status::noSource")}
        </Typography>
      )}

      {installed && <ModRevertUpdate gameId={gameId} mod={mod} />}

      <ModRelations mod={mod} pathExists={staged === "present"} stagingFolder={stagingFolder} />

      <div className="flex flex-col gap-y-1.5" data-testid="mod-status-history">
        <div className="flex items-center justify-between">
          <Typography appearance="moderate" className="font-medium" typographyType="body-sm">
            {t("modsTable::status::recentHistory")}
          </Typography>

          <Button
            appearance="weak"
            brand="neutral"
            size="sm"
            onClick={() =>
              (api.ext as { showHistory?: (stack: string) => void }).showHistory?.("mods")
            }
          >
            {t("modsTable::status::showHistory")}
          </Button>
        </div>

        {recent.length === 0 ? (
          <Typography appearance="subdued" typographyType="body-sm">
            {t("modsTable::status::noHistory")}
          </Typography>
        ) : (
          recent.map((event, index) => (
            <div className="flex items-baseline justify-between gap-x-3" key={event.id ?? index}>
              <Typography
                appearance="subdued"
                className="min-w-0 break-words"
                typographyType="body-sm"
              >
                {stack?.describe(event) ?? event.type}
              </Typography>

              {event.timestamp !== undefined && (
                <Typography
                  appearance="weak"
                  className="shrink-0"
                  title={new Date(event.timestamp).toLocaleString(i18n.language)}
                  typographyType="body-sm"
                >
                  {userFriendlyTime(new Date(event.timestamp), t, i18n.language)}
                </Typography>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
