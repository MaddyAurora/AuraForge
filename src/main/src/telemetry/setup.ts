import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import { SanitizingSpanExporter } from "@vortex/shared/telemetry";

import { log } from "../logging";
import { createVortexResource } from "./resources";
import { RingBufferSpanProcessor, type RingBufferOptions } from "./RingBufferSpanProcessor";
import {
  isTelemetryEnabled,
  isUnconsentedReportingEnabled,
  lateResourceAttributes,
  setProcessor,
} from "./state";

/**
 * Where error and crash reports are sent. Unset unless a developer sets it, so nothing is sent:
 * Vortex's own collector belongs to Nexus Mods, who don't support AuraForge.
 */
export const COLLECTOR_URL: string | undefined = process.env.VORTEX_COLLECTOR_URL;

export const OTLP_HEADERS: Record<string, string> = {};

/**
 * Create and register the main-process TracerProvider.
 * Call once early in main process startup.
 */
export const createMainTelemetryProvider = (options?: RingBufferOptions): void => {
  const resource = createVortexResource("main");

  // the exporter refuses to start without a valid address
  const exporter =
    COLLECTOR_URL === undefined
      ? undefined
      : new SanitizingSpanExporter(
          new OTLPTraceExporter({
            url: `${COLLECTOR_URL}/v1/traces`,
            headers: OTLP_HEADERS,
          }),
          isTelemetryEnabled,
          lateResourceAttributes,
        );

  const processor = new RingBufferSpanProcessor({
    ...options,
    onExportSpans: (spans) => {
      if (exporter === undefined) return;
      if (!isTelemetryEnabled() && !isUnconsentedReportingEnabled()) return;
      exporter.export(spans, (result) => {
        if (result.error) {
          const { message, code } = result.error as Error & {
            code?: string | number;
          };
          log("warn", "OTLP export failed", { message, code });
        }
      });
    },
  });
  setProcessor(processor);

  const provider = new BasicTracerProvider({
    resource,
    spanProcessors: [processor],
  });

  const contextManager = new AsyncLocalStorageContextManager();
  contextManager.enable();
  trace.setGlobalTracerProvider(provider);
  context.setGlobalContextManager(contextManager);
};
