import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi, IRunParameters } from "../../types/IExtensionContext";
import { UserCanceled } from "../../util/CustomErrors";
import preStartDeployHook from "./preStartDeployHook";
import { DeployBlocked } from "./util/exceptions";

vi.mock("./selectors", () => ({ needToDeploy: () => true }));

const input = { options: { suggestDeploy: true } } as IRunParameters;

/** Answers "Deploy" to the question, and the deploy with `outcome`. */
const makeApi = (outcome: Error | null) => {
  const emit = vi.fn((_event: string, callback: (err: Error | null) => void) => callback(outcome));
  const api = {
    store: { getState: () => ({}) },
    translate: (text: string) => text,
    showDialog: () => Promise.resolve({ action: "Deploy", input: {} }),
    events: { emit },
  } as unknown as IExtensionApi;
  return { api, emit };
};

describe("preStartDeployHook", () => {
  it("starts the game once its pending changes are deployed", async () => {
    const { api, emit } = makeApi(null);

    await expect(preStartDeployHook(api, input)).resolves.toBe(input);
    expect(emit).toHaveBeenCalledWith(
      "deploy-mods",
      expect.any(Function),
      undefined,
      undefined,
      expect.objectContaining({ failOnError: true }),
    );
  });

  it.each([
    ["is blocked", new DeployBlocked()],
    ["fails", new Error("disk full")],
  ])("doesn't start the game when the deploy %s", async (_name, error) => {
    await expect(preStartDeployHook(makeApi(error).api, input)).rejects.toBeInstanceOf(
      UserCanceled,
    );
  });
});
