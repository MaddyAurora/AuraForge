import { VORTEX_VERSION } from "@vortex/shared";
import { afterEach, expect, it } from "vitest";

import { appReducer } from "../reducers/app";
import { getApplication, getApplicationForExtensions, setApplication } from "./application";

const original = getApplication();
afterEach(() => setApplication(original));

it("shows extensions the Vortex version AuraForge matches, and the rest as it is", () => {
  setApplication({ ...original, name: "auraforge", version: "1.0.0", isFocused: false });

  expect(getApplicationForExtensions().version).toBe(VORTEX_VERSION);
  expect(getApplicationForExtensions().name).toBe("auraforge");
  expect(getApplicationForExtensions().isFocused).toBe(false);
  expect(getApplication().version).toBe("1.0.0");
});

it("keeps both versions in the state", () => {
  const set = Object.entries(appReducer.reducers).find(([type]) =>
    type.includes("SET_APPLICATION_VERSION"),
  )?.[1];

  expect(set?.({ appVersion: "" } as never, "1.0.0")).toMatchObject({
    appVersion: VORTEX_VERSION,
    auraForgeVersion: "1.0.0",
  });
});
