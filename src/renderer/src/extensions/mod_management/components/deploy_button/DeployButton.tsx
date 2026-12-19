import React, { useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";
import { Button, type IButtonBrand } from "@/ui/components/button/Button";
import type { IIconSource } from "@/ui/components/icon/Icon";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import type { TFunction } from "@/util/i18n";
import * as selectors from "@/util/selectors";

import { useActivator, useDeployMods } from "../../hooks/useDeployMods.hook";
import type { IMod } from "../../types/IMod";
import { getManifest } from "../../util/activationStore";
import { DeployPreview, type IDeployPlan, planDeploy, planSize } from "./DeployPreview";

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
  state: Omit<ReturnType<typeof useDeployMods>, "deploy">,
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

const NO_MODS: { [id: string]: IMod } = {};

/**
 * AuraForge: what a deploy would change, reread from the deployment manifests a moment after the
 * mods or the profile change, and while the button isn't busy.
 */
const useDeployPlan = (idle: boolean, refresh: number) => {
  const { api } = useMainContext();
  const gameId = useSelector(selectors.activeGameId);
  const mods = useSelector((state: IState) => state.persistent.mods[gameId] ?? NO_MODS);
  const modState = useSelector((state: IState) => selectors.activeProfile(state)?.modState);
  const [result, setResult] = useState<{ plan?: IDeployPlan; error?: string }>({});

  useEffect(() => {
    if (!idle || !gameId) {
      return undefined;
    }
    let current = true;
    const timer = setTimeout(() => {
      const enabled = new Set(Object.keys(modState ?? {}).filter((id) => modState?.[id]?.enabled));
      const types = [...new Set(["", ...Object.values(mods).map((mod) => mod.type ?? "")])];
      Promise.all(types.map((type) => getManifest(api, type, gameId)))
        .then((manifests) => {
          if (current) {
            setResult({ plan: planDeploy(mods, enabled, manifests) });
          }
        })
        .catch((err: Error) => {
          if (current) {
            setResult({ error: err.message });
          }
        });
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, gameId, idle, modState, mods, refresh]);

  return { ...result, mods };
};

/**
 * Always on the Mods page header: yellow with a count while changes wait to be deployed, red while
 * they wait with issues open, green once the game folder matches the enabled mods, busy with
 * progress while deploying or purging. A click previews what a deploy will do before it's done.
 */
export const DeployButton = ({ t }: { t: TFunction }) => {
  const { deploy, ...state } = useDeployMods();
  const activator = useActivator();
  const issues = useSelector(issueIds, (lhs, rhs) => lhs.join() === rhs.join());
  const busy = state.isDeploying || state.isPurging;
  const [previewing, setPreviewing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const { plan, error, mods } = useDeployPlan(!busy, refresh);
  const pending = state.needToDeploy || state.isPurged;
  const look = deployLook(t, state, {
    changes: pending && plan !== undefined ? planSize(plan) : undefined,
    issues: issues.length,
    noMethod: activator === undefined,
  });
  const shownIssues = useMemo(() => (pending ? issues : []), [issues, pending]);

  return (
    <>
      <Tooltip content={look.tooltip}>
        <Button
          appearance="strong"
          brand={look.brand}
          data-testid="auraforge-deploy"
          data-state={look.busy ? "busy" : look.brand}
          disabled={look.busy}
          leftIcon={look.icon}
          size="md"
          onClick={() => {
            if (activator === undefined) {
              deploy();
              return;
            }
            setRefresh((value) => value + 1);
            setPreviewing(true);
          }}
        >
          {look.label}
        </Button>
      </Tooltip>
      {previewing && (
        <DeployPreview
          error={error}
          issues={shownIssues}
          method={activator?.name}
          mods={mods}
          pending={state.needToDeploy}
          plan={plan}
          purged={state.isPurged}
          onClose={() => setPreviewing(false)}
          onDeploy={() => {
            setPreviewing(false);
            deploy();
          }}
        />
      )}
    </>
  );
};
