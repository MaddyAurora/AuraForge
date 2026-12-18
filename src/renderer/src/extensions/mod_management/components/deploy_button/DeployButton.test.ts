import { describe, expect, it } from "vitest";

import type { TFunction } from "@/util/i18n";

import automationReducer from "../../../settings_interface/reducers/automation";
import { deployLook } from "./DeployButton";

// returns the key with its values filled in, as i18next does without translations
const t = ((key: string, values?: Record<string, string | number>) =>
  key.replace(/{{(\w+)}}/g, (_, name: string) => String(values?.[name]))) as unknown as TFunction;

const idle = {
  needToDeploy: false,
  autoDeploy: false,
  isPurged: false,
  isDeploying: false,
  deployProgress: undefined,
  deployStep: undefined,
  isPurging: false,
  purgeProgress: undefined,
};

describe("deployLook", () => {
  it("is green when the game folder matches the enabled mods", () => {
    expect(deployLook(t, idle)).toMatchObject({ brand: "success", label: "Deployed", busy: false });
  });

  it("is yellow while changes wait to be deployed", () => {
    expect(deployLook(t, { ...idle, needToDeploy: true })).toMatchObject({
      brand: "warning",
      label: "Deploy changes",
      busy: false,
    });
  });

  it("is yellow after a purge, which only a deployment undoes", () => {
    expect(deployLook(t, { ...idle, isPurged: true }).label).toBe("Deploy (purged)");
  });

  it("shows progress and can't be pressed while deploying, even with changes waiting", () => {
    const look = deployLook(t, {
      ...idle,
      needToDeploy: true,
      isDeploying: true,
      deployProgress: 41.6,
      deployStep: "TweakXL",
    });
    expect(look).toMatchObject({ label: "Deploying… 42%", tooltip: "TweakXL", busy: true });
  });

  it("puts a running purge ahead of everything else", () => {
    const look = deployLook(t, { ...idle, isDeploying: true, isPurging: true, purgeProgress: 10 });
    expect(look).toMatchObject({ label: "Purging… 10%", busy: true });
  });
});

it("leaves automatic deployment off for a new profile, so changes wait for Deploy", () => {
  expect(automationReducer.defaults.deploy).toBe(false);
});
