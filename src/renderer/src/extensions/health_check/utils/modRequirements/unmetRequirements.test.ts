import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";

import { checkModRequirements } from "../../checks/modRequirementsCheck";
import { findUnmetNexusRequirements } from "./unmetRequirements";

vi.mock("../../checks/modRequirementsCheck", () => ({ checkModRequirements: vi.fn() }));

const check = vi.mocked(checkModRequirements);

const makeApi = (healthCheck: object = {}) =>
  ({
    getState: () => ({ persistent: { healthCheck: { hiddenRequirements: {}, ...healthCheck } } }),
  }) as unknown as IExtensionApi;

const answer = {
  metadata: {
    modRequirements: {
      a: { modId: "a", nexusModId: 100, missingMods: [{ id: "one" }, { id: "two" }] },
    },
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  check.mockReset();
  check.mockResolvedValue(answer as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("findUnmetNexusRequirements", () => {
  it("asks about the profile given and leaves out what's hidden in Health check", async () => {
    const found = await findUnmetNexusRequirements(
      makeApi({ hiddenRequirements: { 100: ["one"] } }),
      "other-profile",
    );

    expect(found).toEqual([{ modId: "a", requirement: { id: "two" } }]);
    expect(check.mock.calls[0][2]).toBe("other-profile");
  });

  it("finds nothing while the check is switched off", async () => {
    expect(
      await findUnmetNexusRequirements(makeApi({ modRequirementsEnabled: false }), "p"),
    ).toEqual([]);
    expect(check).not.toHaveBeenCalled();
  });

  it("finds nothing without a list, as when logged out", async () => {
    check.mockResolvedValue({} as never);

    expect(await findUnmetNexusRequirements(makeApi(), "p")).toEqual([]);
  });

  it("gives up on a slow answer and stops the check", async () => {
    check.mockReturnValue(new Promise(() => undefined));
    const found = findUnmetNexusRequirements(makeApi(), "p");
    await vi.advanceTimersByTimeAsync(5000);

    expect(await found).toEqual([]);
    expect(check.mock.calls[0][1]?.aborted).toBe(true);
  });

  it("goes on when the check fails", async () => {
    check.mockRejectedValue(new Error("offline"));

    expect(await findUnmetNexusRequirements(makeApi(), "p")).toEqual([]);
  });
});
