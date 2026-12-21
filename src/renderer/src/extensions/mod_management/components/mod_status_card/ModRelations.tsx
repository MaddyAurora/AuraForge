import { readdir } from "node:fs/promises";
import * as path from "path";

import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button } from "@/ui/components/button/Button";
import { Typography } from "@/ui/components/typography/Typography";

import { activeGameId, activeProfile } from "../../../profile_management/selectors";
import type { IMod } from "../../types/IMod";
import type { IModWithState } from "../../types/IModProps";
import { MOD_ORDER_PAGE } from "../../util/mod_order/modOrder";
import {
  type IConflictInfo,
  modConflicts,
  modRequirements,
} from "../../util/mod_relations/modRelations";

/** How many staged files the list shows before saying how many more there are. */
export const FILES_SHOWN = 100;

const NO_MODS: { [id: string]: IMod } = {};

const conflictsOf = (state: IState, modId: string) =>
  (state.session as { dependencies?: { conflicts?: { [id: string]: IConflictInfo[] } } })
    .dependencies?.conflicts?.[modId];

/** The files under a folder, relative to it, sorted; read once, when asked for. */
export const listFiles = async (folder: string): Promise<string[]> =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .sort((lhs, rhs) => lhs.localeCompare(rhs));

const Heading = ({ children }: { children: string }) => (
  <Typography appearance="moderate" className="font-medium" typographyType="body-sm">
    {children}
  </Typography>
);

const Line = ({ text, note, warn }: { text: string; note: string; warn?: boolean }) => (
  <div className="flex items-baseline justify-between gap-x-3">
    <Typography appearance="subdued" className="min-w-0 break-words" typographyType="body-sm">
      {text}
    </Typography>
    <Typography
      appearance="subdued"
      className={warn ? "shrink-0 text-warning-strong" : "shrink-0"}
      typographyType="body-sm"
    >
      {note}
    </Typography>
  </div>
);

/**
 * AuraForge: a mod's file conflicts and who provides the shared files, its requirements and
 * whether they're met, and its staged files, listed only when asked for, as reading them is the
 * one thing here that touches the disk. A section with nothing to say is left out.
 */
export const ModRelations = ({
  mod,
  stagingFolder,
  pathExists = true,
  listStagedFiles = listFiles,
}: {
  mod: IModWithState;
  stagingFolder: string | undefined;
  pathExists?: boolean;
  listStagedFiles?: (folder: string) => Promise<string[]>;
}) => {
  const { t } = useTranslation("mod_management");
  const { api } = useMainContext();
  const gameId = useSelector(activeGameId);
  const mods = useSelector(
    (state: IState) => (gameId ? state.persistent.mods[gameId] : undefined) ?? NO_MODS,
  );
  const profile = useSelector(activeProfile);
  const conflicts = useSelector((state: IState) => conflictsOf(state, mod.id));
  const [shown, setShown] = useState<{ folder: string; files: string[] | "error" }>();
  const [listing, setListing] = useState(false);

  const conflictRows = useMemo(() => modConflicts(mod, conflicts, mods), [conflicts, mod, mods]);
  const requirements = useMemo(
    () => modRequirements(mod, mods, (id) => !!profile?.modState?.[id]?.enabled),
    [mod, mods, profile],
  );

  // A list read for another mod, or another folder, isn't this one's.
  useEffect(() => {
    setListing(false);
  }, [stagingFolder]);
  const fileList = shown?.folder === stagingFolder ? shown?.files : undefined;

  const showFiles = () => {
    if (stagingFolder === undefined) {
      return;
    }
    const folder = stagingFolder;
    setListing(true);
    void listStagedFiles(folder).then(
      (found) => setShown({ folder, files: found }),
      () => setShown({ folder, files: "error" }),
    );
  };

  const outcomeText = {
    wins: t("modsTable::relations::wins"),
    loses: t("modsTable::relations::loses"),
    unresolved: t("modsTable::relations::unresolved"),
    accepted: t("modsTable::relations::accepted"),
  };
  const requirementText = {
    met: t("modsTable::relations::met"),
    disabled: t("modsTable::relations::requirementDisabled"),
    missing: t("modsTable::relations::requirementMissing"),
  };

  return (
    <div className="flex flex-col gap-y-4 pb-4" data-testid="mod-relations">
      {conflictRows.length > 0 && (
        <div className="flex flex-col gap-y-1.5" data-testid="mod-conflicts">
          <div className="flex items-center justify-between">
            <Heading>{t("modsTable::relations::conflicts")}</Heading>
            <Button
              appearance="weak"
              brand="neutral"
              size="sm"
              onClick={() => api.events.emit("show-main-page", MOD_ORDER_PAGE)}
            >
              {t("modsTable::relations::openOrder")}
            </Button>
          </div>
          {conflictRows.map((row) => (
            <Line
              key={row.otherId}
              note={`${outcomeText[row.outcome]} · ${t("modsTable::relations::files", { replace: { files: row.files } })}`}
              text={row.name}
              warn={row.outcome === "unresolved"}
            />
          ))}
        </div>
      )}

      {requirements.length > 0 && (
        <div className="flex flex-col gap-y-1.5" data-testid="mod-requirements">
          <Heading>{t("modsTable::relations::requirements")}</Heading>
          {requirements.map((requirement, index) => (
            <Line
              key={index}
              note={
                requirement.kind === "recommends"
                  ? `${t("modsTable::relations::recommended")} · ${requirementText[requirement.state]}`
                  : requirementText[requirement.state]
              }
              text={requirement.name}
              warn={requirement.kind === "requires" && requirement.state !== "met"}
            />
          ))}
        </div>
      )}

      {stagingFolder !== undefined && pathExists && (
        <div className="flex flex-col gap-y-1.5" data-testid="mod-files">
          <div className="flex items-center justify-between">
            <Heading>{t("modsTable::relations::stagedFiles")}</Heading>
            {fileList === undefined && (
              <Button
                appearance="weak"
                brand="neutral"
                disabled={listing}
                size="sm"
                onClick={showFiles}
              >
                {t("modsTable::relations::showFiles")}
              </Button>
            )}
          </div>

          <Typography
            appearance="weak"
            className="break-all select-text"
            data-testid="mod-staging-folder"
            typographyType="body-sm"
          >
            {stagingFolder}
          </Typography>

          {fileList === "error" && (
            <Typography appearance="subdued" typographyType="body-sm">
              {t("modsTable::relations::filesFailed")}
            </Typography>
          )}

          {Array.isArray(fileList) && (
            <>
              <Typography appearance="subdued" typographyType="body-sm">
                {t("modsTable::relations::fileCount", { replace: { files: fileList.length } })}
              </Typography>
              <ul className="flex flex-col gap-y-0.5 select-text">
                {fileList.slice(0, FILES_SHOWN).map((file) => (
                  <li className="text-xs break-all text-neutral-subdued" key={file}>
                    {file}
                  </li>
                ))}
              </ul>
              {fileList.length > FILES_SHOWN && (
                <Typography appearance="weak" typographyType="body-sm">
                  {t("modsTable::relations::moreFiles", {
                    replace: { files: fileList.length - FILES_SHOWN },
                  })}
                </Typography>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
