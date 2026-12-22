import { trace } from "@opentelemetry/api";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getVersion: () => "1.0.0", getPath: () => "" } }));
vi.mock("../logging", () => ({ log: vi.fn() }));

describe("createMainTelemetryProvider", () => {
  afterEach(() => {
    trace.disable();
    vi.unstubAllEnvs();
  });

  it("starts without a collector, as AuraForge normally does", async () => {
    vi.stubEnv("VORTEX_COLLECTOR_URL", undefined);
    const { COLLECTOR_URL, createMainTelemetryProvider } = await import("./setup");

    expect(COLLECTOR_URL).toBeUndefined();
    expect(() => createMainTelemetryProvider()).not.toThrow();
  });
});
