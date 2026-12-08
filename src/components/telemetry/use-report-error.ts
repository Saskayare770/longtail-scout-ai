import { useEffect } from "react";
import { reportClientError } from "@/components/telemetry/send";

/** Reports the error an error boundary is showing to the app's own telemetry, once. */
export function useReportError(error: unknown): void {
  useEffect(() => {
    reportClientError(error);
  }, [error]);
}
