import React, { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Search } from "@/ui/components/search/Search";
import { Typography } from "@/ui/components/typography/Typography";

import type { IDeploymentManifest } from "../../types/IDeploymentManifest";
import type { IMod } from "../../types/IMod";
import modName from "../../util/modName";
import type { IDeployFileChange, IDeployFiles } from "../../util/planDeployFiles";
import { DeployFileList, DeployModList, DeployPathList } from "./DeployFileLists";

/** The kinds of change, as they're counted. */
const KINDS: Array<IDeployFileChange["kind"]> = ["add", "replace", "update", "remove"];

const NO_CHANGES: IDeployFileChange[] = [];

/** What a deploy would change in the game folder, worked out from the last deployment. */
export interface IDeployPlan {
  /** Enabled mods with nothing in the game folder yet. */
  add: string[];
  /** Enabled mods already deployed, but installed or updated since the last deployment. */
  refresh: string[];
  /** What the last deployment put in the game folder that's no longer enabled: mod ids, or the
   * staging folder's name for a mod that's gone altogether. */
  remove: string[];
  /** Files the last deployment put in the game folder. */
  deployedFiles: number;
  /** When the last deployment finished, in ms; undefined if there's no record of one. */
  deploymentTime?: number;
}

const installedAt = (mod: IMod): number => {
  const time = mod.attributes?.installTime;
  return time === undefined ? 0 : new Date(time as string | number | Date).getTime();
};

/**
 * AuraForge: compares the enabled mods with the deployment manifests, by each mod's staging
 * folder, which is what the manifests record as a file's source.
 */
export const planDeploy = (
  mods: { [id: string]: IMod },
  enabled: ReadonlySet<string>,
  manifests: IDeploymentManifest[],
): IDeployPlan => {
  const deployed = new Set(
    manifests.flatMap((manifest) => manifest.files.map((file) => file.source)),
  );
  const times = manifests
    .map((manifest) => manifest.deploymentTime)
    .filter((time): time is number => time !== undefined);
  const deploymentTime = times.length > 0 ? Math.max(...times) : undefined;
  const byFolder = new Map(
    Object.values(mods)
      .filter((mod) => mod.installationPath)
      .map((mod) => [mod.installationPath, mod.id]),
  );
  const plan: IDeployPlan = {
    add: [],
    refresh: [],
    remove: [],
    deployedFiles: manifests.reduce((sum, manifest) => sum + manifest.files.length, 0),
    deploymentTime,
  };

  for (const mod of Object.values(mods)) {
    if (!enabled.has(mod.id) || mod.state !== "installed" || !mod.installationPath) {
      continue;
    }
    if (!deployed.has(mod.installationPath)) {
      plan.add.push(mod.id);
    } else if (deploymentTime !== undefined && installedAt(mod) > deploymentTime) {
      plan.refresh.push(mod.id);
    }
  }
  for (const folder of deployed) {
    const id = byFolder.get(folder);
    if (id === undefined || !enabled.has(id)) {
      plan.remove.push(id ?? folder);
    }
  }
  return plan;
};

/** How many mods a deploy would add, refresh or remove. */
export const planSize = (plan: IDeployPlan) =>
  plan.add.length + plan.refresh.length + plan.remove.length;

interface IDeployPreviewProps {
  /** The game's mods, to name the ones listed. */
  mods: { [id: string]: IMod };
  /** What a deploy would change; undefined while it's read, or if it couldn't be. */
  plan: IDeployPlan | undefined;
  /** Why the plan couldn't be worked out, if it couldn't. */
  error?: string;
  /** The files it would change; undefined until they're worked out. */
  files: IDeployFiles | undefined;
  /** Why the files couldn't be worked out, if they couldn't. */
  filesError?: string;
  /** Changes are waiting to be deployed. */
  pending: boolean;
  /** Files changed outside the app are listed beside it, so it isn't without effect. */
  hasOutside?: boolean;
}

/**
 * AuraForge: what Deploy is about to do, before it does it: the mods it will add, refresh and
 * remove, each with its files once those are worked out, first the files worth a second look.
 */
export const DeployPreview = ({
  mods,
  plan,
  error,
  files,
  filesError,
  pending,
  hasOutside = false,
}: IDeployPreviewProps) => {
  const { t } = useTranslation("mod_management");
  const [query, setQuery] = useState("");
  const nameOf = useCallback((id: string) => (mods[id] ? (modName(mods[id]) ?? id) : id), [mods]);

  const byMod = useMemo(() => {
    if (files === undefined) {
      return undefined;
    }
    const map = new Map<string, IDeployFileChange[]>();
    const add = (id: string, change: IDeployFileChange) => {
      const list = map.get(id);
      if (list === undefined) {
        map.set(id, [change]);
      } else {
        list.push(change);
      }
    };
    const removed = new Set(plan?.remove);
    for (const change of files.changes) {
      add(change.mod, change);
      // a mod that goes also loses the files another one takes over
      if (change.previousMod !== undefined && removed.has(change.previousMod)) {
        add(change.previousMod, change);
      }
    }
    return map;
  }, [files, plan]);

  const changes = files?.changes ?? NO_CHANGES;
  const wanted = query.trim().toLowerCase();
  const found = useMemo(
    () =>
      wanted === ""
        ? NO_CHANGES
        : changes.filter(({ path, mod, previousMod }) =>
            [path, nameOf(mod), previousMod === undefined ? "" : nameOf(previousMod)].some((text) =>
              text.toLowerCase().includes(wanted),
            ),
          ),
    [changes, nameOf, wanted],
  );

  if (plan === undefined) {
    return (
      <Typography appearance="subdued" typographyType="body-sm">
        {error === undefined
          ? t("modsTable::deploy::reading")
          : t("modsTable::deploy::unknown", { replace: { error } })}
      </Typography>
    );
  }

  const count = (kind: IDeployFileChange["kind"]) =>
    changes.filter((change) => change.kind === kind).length;
  const listed = new Set([...plan.add, ...plan.refresh, ...plan.remove]);
  // the mods are known before their files are, which show some of them to change nothing
  const changing = (ids: string[]) =>
    byMod === undefined ? ids : ids.filter((id) => byMod.has(id));
  const add = changing(plan.add);
  const refresh = changing(plan.refresh);
  const remove = changing(plan.remove);
  const idle = byMod === undefined ? [] : [...listed].filter((id) => !byMod.has(id));
  const others = [...(byMod?.keys() ?? [])].filter((id) => !listed.has(id));
  const backsUp = changes.filter((change) => change.backsUp);
  const replaced = changes.filter((change) => change.kind === "replace");
  const combined = files?.combined ?? [];

  const modParts = (
    <>
      <DeployModList
        byMod={byMod}
        ids={add}
        nameOf={nameOf}
        testId="deploy-preview-add"
        title={t("modsTable::deploy::add", { replace: { mods: add.length } })}
      />

      <DeployModList
        byMod={byMod}
        ids={refresh}
        nameOf={nameOf}
        testId="deploy-preview-refresh"
        title={t("modsTable::deploy::refresh", { replace: { mods: refresh.length } })}
      />

      <DeployModList
        byMod={byMod}
        ids={remove}
        nameOf={nameOf}
        testId="deploy-preview-remove"
        title={t("modsTable::deploy::remove", { replace: { mods: remove.length } })}
      />

      <DeployModList
        byMod={byMod}
        ids={others}
        nameOf={nameOf}
        testId="deploy-preview-other"
        title={t("modsTable::deploy::files::other", { replace: { mods: others.length } })}
      />

      {pending && (
        <DeployModList
          byMod={undefined}
          hint={t("modsTable::deploy::files::idleHint")}
          ids={idle}
          nameOf={nameOf}
          testId="deploy-preview-idle"
          title={t("modsTable::deploy::files::idle", { replace: { mods: idle.length } })}
        />
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-y-4" data-testid="deploy-preview">
      {!hasOutside && (files === undefined ? planSize(plan) === 0 : changes.length === 0) && (
        <Typography appearance="subdued" data-testid="deploy-preview-none" typographyType="body-sm">
          {t(pending ? "modsTable::deploy::otherChanges" : "modsTable::deploy::inStep")}
        </Typography>
      )}

      {files === undefined ? (
        <Typography
          appearance="subdued"
          data-testid="deploy-preview-files-pending"
          typographyType="body-sm"
        >
          {filesError === undefined
            ? t("modsTable::deploy::files::reading")
            : t("modsTable::deploy::files::failed", { replace: { error: filesError } })}
        </Typography>
      ) : (
        <div className="flex flex-col gap-y-2">
          <Typography className="font-medium" typographyType="body-sm">
            {t("modsTable::deploy::files::title")}
          </Typography>

          <Typography
            appearance="subdued"
            data-testid="deploy-preview-counts"
            typographyType="body-sm"
          >
            {changes.length === 0
              ? t("modsTable::deploy::files::none")
              : KINDS.map((kind) => [kind, count(kind)] as const)
                  .filter(([, files]) => files > 0)
                  .map(([kind, files]) =>
                    t(`modsTable::deploy::files::counts::${kind}`, { replace: { files } }),
                  )
                  .join(", ")}
          </Typography>

          {changes.length > 0 && (
            <Search
              placeholder={t("modsTable::deploy::files::search")}
              testId="deploy-preview-search"
              value={query}
              onChange={setQuery}
            />
          )}
        </div>
      )}

      {wanted !== "" ? (
        <DeployFileList
          changes={found}
          key={wanted}
          nameOf={nameOf}
          testId="deploy-preview-found"
          title={t("modsTable::deploy::files::found", { replace: { files: found.length } })}
          withMod
        />
      ) : (
        <>
          {backsUp.length > 0 && (
            <DeployFileList
              changes={backsUp}
              hint={t("modsTable::deploy::files::backsUpHint")}
              nameOf={nameOf}
              testId="deploy-preview-backs-up"
              title={t("modsTable::deploy::files::backsUp", { replace: { files: backsUp.length } })}
              warning
              withMod
            />
          )}

          {replaced.length > 0 && (
            <DeployFileList
              changes={replaced}
              nameOf={nameOf}
              testId="deploy-preview-replace"
              title={t("modsTable::deploy::files::replace", {
                replace: { files: replaced.length },
              })}
              withMod
            />
          )}

          {combined.length > 0 && (
            <DeployPathList
              hint={t("modsTable::deploy::files::combinedHint")}
              paths={combined}
              testId="deploy-preview-combined"
              title={t("modsTable::deploy::files::combined", {
                replace: { files: combined.length },
              })}
            />
          )}

          {modParts}
        </>
      )}
    </div>
  );
};
