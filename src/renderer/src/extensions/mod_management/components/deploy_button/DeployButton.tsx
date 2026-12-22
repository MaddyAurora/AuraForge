import React from "react";
import { useSelector } from "react-redux";

import type { IState } from "@/types/IState";
import { Button, type IButtonBrand } from "@/ui/components/button/Button";
import type { IIconSource } from "@/ui/components/icon/Icon";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import type { TFunction } from "@/util/i18n";
import * as selectors from "@/util/selectors";

import { useActivator, useDeployMods } from "../../hooks/useDeployMods.hook";
import { planSize } from "./DeployPreview";
import { useDeployPlan } from "./useDeployPlan.hook";

interface IDeployLook {
  brand: IButtonBrand;
  icon: IIconSource;
  label: string;
  tooltip: string;
  busy: boolean;
}

/** What the button knows beyond the deploy state: AuraForge's counts and the method. */
export interface IDeployExtras {
  /** Mods a deploy would add, refresh or remove; undefined until worked out. */
  changes?: number;
  /** Mods with an unresolved conflict or a missing requirement. */
  issues?: number;
  /** The game has no deployment method set, so nothing can be said about its folder. */
  noMethod?: boolean;
}

/** What the button says and how it looks, from the most urgent state down. */
export const deployLook = (
  t: TFunction,
  state: Omit<ReturnType<typeof useDeployMods>, "deploy" | "reviewDeploy">,
  extras: IDeployExtras = {},
): IDeployLook => {
  const count = extras.changes ? ` (${extras.changes})` : "";
  if (state.isPurging) {
    return {
      brand: "neutral",
      icon: "autorenew",
      label: t("Purging… {{percent}}%", { percent: Math.round(state.purgeProgress ?? 0) }),
      tooltip: t("Removing deployed mod files from the game folder."),
      busy: true,
    };
  }
  if (state.isDeploying) {
    return {
      brand: "neutral",
      icon: "autorenew",
      label: t("Deploying… {{percent}}%", { percent: Math.round(state.deployProgress ?? 0) }),
      tooltip: state.deployStep ?? t("Putting the enabled mods into the game folder."),
      busy: true,
    };
  }
  if (extras.noMethod) {
    return {
      brand: "neutral",
      icon: "help",
      label: t("Deploy"),
      tooltip: t(
        "No deployment method is set for this game, so its folder can't be checked. Click to choose one.",
      ),
      busy: false,
    };
  }
  if ((state.needToDeploy || state.isPurged) && extras.issues) {
    return {
      brand: "danger",
      icon: "error",
      label: t("Review issues ({{count}})", { count: extras.issues }),
      tooltip: t(
        "Changes are waiting, and some mods have unresolved conflicts or missing requirements. " +
          "Review them before deploying.",
      ),
      busy: false,
    };
  }
  if (state.isPurged) {
    return {
      brand: "warning",
      icon: "warning",
      label: t("Deploy (purged)"),
      tooltip: t(
        "The mods were removed from the game folder by a purge. Deploy to put the enabled ones back.",
      ),
      busy: false,
    };
  }
  if (state.needToDeploy) {
    return {
      brand: "warning",
      icon: "warning",
      label: t("Deploy changes") + count,
      tooltip: t(
        "Mod changes are waiting. Deploy links the enabled mods into the game folder and removes " +
          "the rest. Staging and archives are not changed.",
      ),
      busy: false,
    };
  }
  return {
    brand: "success",
    icon: "check_circle",
    label: t("Deployed"),
    tooltip: t("The game folder matches the enabled mods. Click to see the last deployment."),
    busy: false,
  };
};

/** The ids of the active game's mods with an unresolved conflict or a missing requirement. */
const issueIds = (state: IState): string[] => {
  const issues = (
    state.session as {
      dependencies?: { issueMods?: { conflicts?: string[]; requirements?: string[] } };
    }
  ).dependencies?.issueMods;
  return [...new Set([...(issues?.conflicts ?? []), ...(issues?.requirements ?? [])])];
};

/**
 * Always on the Mods page header: yellow with a count while changes wait to be deployed, red while
 * they wait with issues open, green once the game folder matches the enabled mods, busy with
 * progress while deploying or purging. A click shows what a deploy will do and what stands in its way, before it's done.
 */
export const DeployButton = ({ t }: { t: TFunction }) => {
  const { deploy: _deploy, reviewDeploy, ...state } = useDeployMods();
  const activator = useActivator();
  const profileId = useSelector((current: IState) => selectors.activeProfile(current)?.id);
  const issues = useSelector(issueIds, (lhs, rhs) => lhs.join() === rhs.join());
  const { plan } = useDeployPlan(profileId, !(state.isDeploying || state.isPurging));
  const pending = state.needToDeploy || state.isPurged;
  const look = deployLook(t, state, {
    changes: pending && plan !== undefined ? planSize(plan) : undefined,
    issues: issues.length,
    noMethod: activator === undefined,
  });

  return (
    <Tooltip content={look.tooltip}>
      <Button
        appearance="strong"
        brand={look.brand}
        data-testid="auraforge-deploy"
        data-state={look.busy ? "busy" : look.brand}
        disabled={look.busy}
        leftIcon={look.icon}
        size="md"
        onClick={reviewDeploy}
      >
        {look.label}
      </Button>
    </Tooltip>
  );
};
