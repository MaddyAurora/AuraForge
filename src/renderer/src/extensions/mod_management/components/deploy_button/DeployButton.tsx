import React from "react";

import { Button, type IButtonBrand } from "@/ui/components/button/Button";
import type { IIconSource } from "@/ui/components/icon/Icon";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import type { TFunction } from "@/util/i18n";

import { useDeployMods } from "../../hooks/useDeployMods.hook";

interface IDeployLook {
  brand: IButtonBrand;
  icon: IIconSource;
  label: string;
  tooltip: string;
  busy: boolean;
}

/** What the button says and how it looks, from the most urgent state down. */
export const deployLook = (
  t: TFunction,
  state: Omit<ReturnType<typeof useDeployMods>, "deploy">,
): IDeployLook => {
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
      label: t("Deploy changes"),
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
    tooltip: t("The game folder matches the enabled mods. Click to deploy again anyway."),
    busy: false,
  };
};

/**
 * Always on the Mods page header: yellow while changes wait to be deployed, green once the game
 * folder matches the enabled mods, and busy with progress while deploying or purging.
 */
export const DeployButton = ({ t }: { t: TFunction }) => {
  const { deploy, ...state } = useDeployMods();
  const look = deployLook(t, state);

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
        onClick={deploy}
      >
        {look.label}
      </Button>
    </Tooltip>
  );
};
