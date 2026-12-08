import type { Instrumentation } from "next";

/**
 * Runs once per server process. Starts the alert check in long-running Node
 * servers (`next start` / `next dev`); serverless hosts use the cron route
 * instead (see src/lib/alerts/worker.ts).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startAlertWorker } = await import("@/lib/alerts/worker");
  startAlertWorker();
}

/** Server errors are counted by the app's own telemetry (no third-party service). */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { recordServerError } = await import("@/lib/telemetry/server");
    await recordServerError(error, request, context);
  } catch {
    // Telemetry must never turn one error into two.
  }
};
