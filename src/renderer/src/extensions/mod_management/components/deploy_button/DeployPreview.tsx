import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";

import type { IDeploymentManifest } from "../../types/IDeploymentManifest";
import type { IMod } from "../../types/IMod";
import modName from "../../util/modName";

/** How many names each part of the preview lists before "and N more". */
export const NAMES_SHOWN = 8;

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
  /** The active game's mods, to name the ones listed. */
  mods: { [id: string]: IMod };
  /** What a deploy would change; undefined while it's read, or if it couldn't be. */
  plan: IDeployPlan | undefined;
  /** Why the plan couldn't be worked out, if it couldn't. */
  error?: string;
  /** Mods with an unresolved conflict or a missing requirement. */
  issues: string[];
  /** Changes are waiting to be deployed. */
  pending: boolean;
  /** The mods were purged and haven't been deployed since. */
  purged: boolean;
  /** The deployment method in use, by name. */
  method?: string;
  onDeploy: () => void;
  onClose: () => void;
}

/**
 * AuraForge: what Deploy is about to do, before it does it. For pending changes, the mods it will
 * add, refresh and remove, and any issues still open; once in step, the last deployment. Deploying
 * changes only the game folder: staging and archives stay as they are.
 */
export const DeployPreview = ({
  mods,
  plan,
  error,
  issues,
  pending,
  purged,
  method,
  onDeploy,
  onClose,
}: IDeployPreviewProps) => {
  const { t } = useTranslation("mod_management");
  const nameOf = (id: string) => (mods[id] ? (modName(mods[id]) ?? id) : id);

  const Part = ({ title, ids, testId }: { title: string; ids: string[]; testId: string }) =>
    ids.length === 0 ? null : (
      <div className="flex flex-col gap-y-1" data-testid={testId}>
        <Typography className="font-medium" typographyType="body-sm">
          {title}
        </Typography>
        <ul className="flex flex-col gap-y-0.5">
          {ids.slice(0, NAMES_SHOWN).map((id) => (
            <li className="text-xs break-words text-neutral-subdued" key={id}>
              {nameOf(id)}
            </li>
          ))}
        </ul>
        {ids.length > NAMES_SHOWN && (
          <Typography appearance="weak" typographyType="body-sm">
            {t("modsTable::bulkPreview::more", { replace: { more: ids.length - NAMES_SHOWN } })}
          </Typography>
        )}
      </div>
    );

  const changes = plan === undefined ? 0 : planSize(plan);
  const last =
    plan?.deploymentTime === undefined
      ? t("modsTable::deploy::never")
      : t("modsTable::deploy::last", {
          replace: {
            time: new Date(plan.deploymentTime).toLocaleString(),
            files: plan.deployedFiles,
          },
        });

  return (
    <Modal
      isOpen
      size="sm"
      title={t(
        pending || purged ? "modsTable::deploy::titlePending" : "modsTable::deploy::titleDone",
      )}
      onClose={onClose}
    >
      <div className="flex flex-col gap-y-4" data-testid="deploy-preview">
        <div className="flex flex-col gap-y-1">
          <Typography
            appearance="subdued"
            data-testid="deploy-preview-last"
            typographyType="body-sm"
          >
            {last}
          </Typography>
          {!!method && (
            <Typography appearance="subdued" typographyType="body-sm">
              {t("modsTable::deploy::method", { replace: { method } })}
            </Typography>
          )}
          {purged && (
            <Typography appearance="subdued" typographyType="body-sm">
              {t("modsTable::deploy::purged")}
            </Typography>
          )}
        </div>

        <Part
          ids={issues}
          testId="deploy-preview-issues"
          title={t("modsTable::deploy::issues", { replace: { mods: issues.length } })}
        />
        {plan !== undefined && (
          <>
            <Part
              ids={plan.add}
              testId="deploy-preview-add"
              title={t("modsTable::deploy::add", { replace: { mods: plan.add.length } })}
            />
            <Part
              ids={plan.refresh}
              testId="deploy-preview-refresh"
              title={t("modsTable::deploy::refresh", { replace: { mods: plan.refresh.length } })}
            />
            <Part
              ids={plan.remove}
              testId="deploy-preview-remove"
              title={t("modsTable::deploy::remove", { replace: { mods: plan.remove.length } })}
            />
          </>
        )}
        {plan !== undefined && changes === 0 && (
          <Typography
            appearance="subdued"
            data-testid="deploy-preview-none"
            typographyType="body-sm"
          >
            {t(pending ? "modsTable::deploy::otherChanges" : "modsTable::deploy::inStep")}
          </Typography>
        )}
        {plan === undefined && (
          <Typography appearance="subdued" typographyType="body-sm">
            {error === undefined
              ? t("modsTable::deploy::reading")
              : t("modsTable::deploy::unknown", { replace: { error } })}
          </Typography>
        )}

        <Typography appearance="weak" typographyType="body-sm">
          {t("modsTable::deploy::effect")}
        </Typography>

        <div className="flex flex-col gap-y-2">
          <Button data-testid="deploy-preview-confirm" size="sm" onClick={onDeploy}>
            {t(pending || purged ? "modsTable::deploy::confirm" : "modsTable::deploy::again")}
          </Button>
          <Button appearance="weak" brand="neutral" size="sm" onClick={onClose}>
            {t("modsTable::cancel")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
