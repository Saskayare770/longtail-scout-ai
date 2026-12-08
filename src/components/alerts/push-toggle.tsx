"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { currentPushState, disablePush, enablePush, PushError, sendTestPush, type PushState } from "@/components/alerts/push-client";
import { useSessionUser } from "@/components/providers/session-provider";
import { useToast } from "@/components/providers/toast-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STATUS: Record<PushState, { label: string; tone: string }> = {
  on: { label: "On", tone: "text-mint" },
  off: { label: "Off", tone: "text-muted" },
  denied: { label: "Blocked in the browser", tone: "text-amber" },
  "needs-install": { label: "Add to Home Screen first", tone: "text-amber" },
  unsupported: { label: "Not available here", tone: "text-dim" },
};

const HELP: Partial<Record<PushState, string>> = {
  "needs-install":
    "On iPhone or iPad: tap Share → Add to Home Screen, open Longtail Scout from the home screen, then turn notifications on there (iOS 16.4 or newer).",
  denied: "Notifications are blocked for this site. Allow them in the browser's site settings (the icon next to the address), then reload.",
  unsupported:
    "This browser can't show notifications from websites, or the page is not on a secure (https) address. Phones need the site's public https address.",
};

/** "Notifications on this device": shows the state and turns Web Push on or off for this browser. */
export function PushToggle({ className }: { className?: string }) {
  const user = useSessionUser();
  const { push } = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After an action, keyboard focus goes back to the clicked control, or to the one that replaced it.
  const [focusRequest, setFocusRequest] = useState<{ action: string } | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let cancelled = false;
    void currentPushState().then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    const actions = actionsRef.current;
    const target =
      actions?.querySelector<HTMLButtonElement>(`button[data-action="${focusRequest.action}"]:not(:disabled)`) ??
      actions?.querySelector<HTMLButtonElement>("button:not(:disabled)") ??
      statusRef.current;
    target?.focus();
  }, [focusRequest]);

  async function run(name: string, action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof PushError ? caught.message : "Something went wrong. Try again.");
    } finally {
      setState(await currentPushState());
      setBusy(false);
      setFocusRequest({ action: name });
    }
  }

  if (!user) {
    return (
      <div className={cn("rounded-xl bg-glass/[0.03] p-3.5 ring-1 ring-inset ring-line", className)}>
        <p className="text-[12px] font-semibold text-ink">Notifications on your devices</p>
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
          Alerts are checked on the server for your account, so they reach your phone and laptop even when the app is closed.{" "}
          <Link href="/login?next=/alerts" className="text-accent hover:underline">
            Sign in
          </Link>{" "}
          to turn them on. No email is needed for alerts.
        </p>
      </div>
    );
  }

  const status = state ? STATUS[state] : { label: "Checking…", tone: "text-dim" };
  const help = state ? HELP[state] : undefined;
  return (
    <div className={cn("flex flex-col gap-2.5 rounded-xl bg-glass/[0.03] p-3.5 ring-1 ring-inset ring-line", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold text-ink">Notifications on this device</p>
          <p ref={statusRef} tabIndex={-1} role="status" className={cn("text-[11px] font-medium outline-none", status.tone)}>
            {status.label}
          </p>
        </div>
        <div ref={actionsRef} className="flex flex-wrap gap-2">
          {state === "off" ? (
            <Button variant="primary" size="sm" data-action="on" disabled={busy} onClick={() => void run("on", () => enablePush(user.id))}>
              {busy ? "Turning on…" : "Turn on"}
            </Button>
          ) : null}
          {state === "on" ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                data-action="test"
                disabled={busy}
                onClick={() =>
                  void run("test", async () => {
                    const result = await sendTestPush();
                    push({
                      tone: result.sent > 0 ? "success" : "warning",
                      title: result.sent > 0 ? "Test notification sent" : "No device received it",
                      description: result.sent > 0 ? `Sent to ${result.sent} ${result.sent === 1 ? "device" : "devices"}.` : undefined,
                    });
                  })
                }
              >
                Send a test
              </Button>
              <Button variant="ghost" size="sm" data-action="off" disabled={busy} onClick={() => void run("off", () => disablePush())}>
                Turn off
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {help ? <p className="text-[11px] leading-relaxed text-muted">{help}</p> : null}
      {error ? (
        <p role="alert" className="text-[11.5px] text-rose">
          {error}
        </p>
      ) : null}
      <p className="text-[10.5px] leading-relaxed text-dim">
        Each phone or computer is turned on separately. Alerts also appear in the Alerts list on every device where you sign in.
      </p>
    </div>
  );
}
