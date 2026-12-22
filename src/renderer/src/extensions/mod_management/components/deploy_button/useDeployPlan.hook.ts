import { getErrorMessageOrDefault } from "@vortex/shared";
import { useEffect, useState } from "react";
import { useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import type { IState } from "@/types/IState";

import type { IMod } from "../../types/IMod";
import { getManifest } from "../../util/activationStore";
import { type IDeployFiles, PlanAbandoned, planDeployFiles } from "../../util/planDeployFiles";
import { type IDeployPlan, planDeploy } from "./DeployPreview";

const NO_MODS: { [id: string]: IMod } = {};

/** Mods change in bursts, so work on them waits this long for the last one. */
const SETTLE_MS = 400;

const useProfileMods = (profileId: string | undefined) => {
  const profile = useSelector((state: IState) => state.persistent.profiles[profileId ?? ""]);
  const gameId = profile?.gameId;
  const mods = useSelector((state: IState) => state.persistent.mods[gameId ?? ""] ?? NO_MODS);
  return { gameId, mods, modState: profile?.modState };
};

/**
 * AuraForge: what a deploy would change, reread from the deployment manifests a moment after the
 * mods or the profile change, and while `idle`.
 */
export const useDeployPlan = (profileId: string | undefined, idle = true, refresh = 0) => {
  const { api } = useMainContext();
  const { gameId, mods, modState } = useProfileMods(profileId);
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
        .catch((err: unknown) => {
          if (current) {
            setResult({ error: getErrorMessageOrDefault(err) });
          }
        });
    }, SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, gameId, idle, modState, mods, refresh]);

  return { ...result, mods };
};

/** AuraForge: the files a deploy would change, worked out again whenever the mods change. */
export const useDeployFiles = (profileId: string) => {
  const { api } = useMainContext();
  const { mods, modState } = useProfileMods(profileId);
  const [result, setResult] = useState<{ files?: IDeployFiles; error?: string }>({});

  useEffect(() => {
    let current = true;
    setResult({});
    const timer = setTimeout(() => {
      planDeployFiles(api, profileId, () => current)
        .then((files) => {
          if (current) {
            setResult({ files });
          }
        })
        .catch((err: unknown) => {
          if (current && !(err instanceof PlanAbandoned)) {
            setResult({ error: getErrorMessageOrDefault(err) });
          }
        });
    }, SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, modState, mods, profileId]);

  return result;
};
