"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useSessionUser } from "@/components/providers/session-provider";
import { ResearchHistoryProvider, useResearchHistory } from "@/components/providers/research-history-provider";
import { ResearchComposer, type RunFeedback } from "@/components/research/research-composer";
import { AiRunCard } from "@/components/research/run-card";
import { withStartTokens, type ResearchPickerToken, type ResearchPrefill } from "@/components/research/composer-logic";
import { usePickerTokens } from "@/components/research/picker-tokens";
import { HISTORY_LIMIT, parseError, parseResponse, resolveLanguage, retryAfterHeader } from "@/components/research/run-guard";
import { DEFAULT_LIMITS } from "@/lib/ai/limits";
import { AI_TEMPLATES, type AiResearchRequest } from "@/lib/ai/types";

/** Mirrors researchAvailability() in src/lib/ai/service.ts (server-only). */
export interface ResearchAvailability {
  available: boolean;
  /** Not shown in the UI: provider and model names stay out of user-visible text. */
  model: string;
  reason: string | null;
}

interface LiveResearchProps {
  availability: ResearchAvailability;
  /** The tokens the form starts with (the picker loads the whole list after render). */
  tokens: ResearchPickerToken[];
  prefill: ResearchPrefill;
}

/** AI research on live data: composer, results and this browser's run history. */
export function LiveResearch(props: LiveResearchProps) {
  return (
    <ResearchHistoryProvider>
      <LiveResearchBody {...props} />
    </ResearchHistoryProvider>
  );
}

function PendingCard({ label }: { label: string }) {
  return (
    <Card tone="raised">
      <div className="flex items-center gap-2.5 p-3.5">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-violet/12 text-violet ring-1 ring-inset ring-violet/25" aria-hidden>
          <svg viewBox="0 0 16 16" className="size-3 animate-spin" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="8" cy="8" r="5.5" strokeOpacity="0.3" />
            <path d="M8 2.5A5.5 5.5 0 0 1 13.5 8" strokeLinecap="round" />
          </svg>
        </span>
        <div className="min-w-0">
          <p className="truncate text-[12px] font-medium text-ink">{label}</p>
          <p className="text-[10.5px] text-dim">Collecting verified data and waiting for the AI…</p>
        </div>
      </div>
    </Card>
  );
}

function LiveResearchBody({ availability, tokens: startTokens, prefill }: LiveResearchProps) {
  const { preferences } = usePreferences();
  const { runs, add, clear } = useResearchHistory();
  const user = useSessionUser();
  const [pending, setPending] = useState<{ startedAt: number; label: string } | null>(null);
  const [feedback, setFeedback] = useState<RunFeedback | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const resultsHeadingId = useId();

  const { available, reason } = availability;
  // AI research runs on live data only, so the picker always lists the live tokens.
  const pickerList = usePickerTokens(available ? "coingecko" : null);
  const tokens = useMemo(() => withStartTokens(startTokens, pickerList.items), [startTokens, pickerList.items]);
  const symbolById = useMemo(() => new Map(tokens.map((token) => [token.id, token.symbol])), [tokens]);
  const defaultLanguage = resolveLanguage(preferences.ai.language);

  // Leaving the page cancels a run that is still waiting.
  useEffect(() => {
    const ref = controllerRef;
    return () => ref.current?.abort();
  }, []);

  const run = useCallback(
    async (request: AiResearchRequest) => {
      if (controllerRef.current) return;
      const controller = new AbortController();
      controllerRef.current = controller;
      const symbols = request.tokenIds.map((id) => symbolById.get(id) ?? id).join(", ");
      const label = `${AI_TEMPLATES[request.template].label} · ${symbols}`;
      setFeedback(null);
      setAnnouncement("");
      setPending({ startedAt: Date.now(), label });
      try {
        const response = await fetch("/api/research", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
          cache: "no-store",
          credentials: "same-origin",
        });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const error = parseError(body);
          if (error?.kind === "rate_limited") setRemaining(0);
          setFeedback({
            tone: "error",
            message: error?.error ?? `Research failed (HTTP ${response.status}). Try again in a moment.`,
            retryAfterSeconds: error?.retryAfterSeconds ?? retryAfterHeader(response.headers.get("retry-after")),
          });
          return;
        }
        const parsed = parseResponse(body);
        if (!parsed) {
          setFeedback({ tone: "error", message: "The server's answer was incomplete, so nothing is shown. Try again." });
          return;
        }
        add(parsed.run);
        if (parsed.remainingThisHour !== null) setRemaining(parsed.remainingThisHour);
        setAnnouncement(`Research complete: ${label}${parsed.run.cached ? " (cached)" : ""}. ${parsed.run.summary}`);
      } catch {
        if (controller.signal.aborted) {
          setFeedback({
            tone: "info",
            message: "Run cancelled. The server may still finish it, and it may count toward your hourly limit.",
          });
        } else {
          setFeedback({ tone: "error", message: "Could not reach the server. Check your connection and try again." });
        }
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
        setPending(null);
      }
    },
    [add, symbolById],
  );

  const cancel = useCallback(() => controllerRef.current?.abort(), []);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="AI research"
        title="Sourced answers about live Solana tokens"
        description={
          available
            ? "Pick a template and tokens. The server sends verified market data to an AI service; every statement in the answer must cite the facts it used, and statements without a valid source are removed."
            : "AI research needs an AI service and live market data on the server. Nothing is generated or simulated while it is unavailable."
        }
        actions={
          <>
            <Badge tone={available ? "mint" : "amber"} size="sm" mono>
              <ToneDot tone={available ? "mint" : "amber"} />
              {available ? "available" : "unavailable"}
            </Badge>
            <Badge tone="outline" size="sm" mono>
              {runs.length} saved
            </Badge>
          </>
        }
      />

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_290px]">
        <div className="flex min-w-0 flex-col gap-2.5">
          {available ? (
            <ResearchComposer
              // Opening /research with other ?template / ?tokens starts a fresh form.
              key={JSON.stringify(prefill)}
              tokens={tokens}
              listStatus={pickerList.items ? "ready" : pickerList.failed ? "failed" : "loading"}
              onRetryList={pickerList.retry}
              prefill={prefill}
              defaultLanguage={defaultLanguage}
              running={pending}
              remaining={remaining}
              feedback={feedback}
              onRun={run}
              onCancel={cancel}
            />
          ) : (
            <Card>
              <div className="p-3.5">
                <CardHeader
                  title="AI research is unavailable"
                  hint="No answer is generated or simulated for live tokens"
                  action={
                    <Badge tone="amber" size="xs" mono>
                      off
                    </Badge>
                  }
                />
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink/85">{reason ?? "AI research is unavailable right now."}</p>
                <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
                  Market data, scores and risk indicators on the other screens are live. Runs saved earlier in this browser
                  are listed below.
                </p>
              </div>
            </Card>
          )}

          <section aria-labelledby={resultsHeadingId} aria-busy={pending !== null} className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-end justify-between gap-2 px-0.5 pt-1">
              <div>
                <h3 id={resultsHeadingId} className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dim">
                  Results
                </h3>
                <p className="mt-0.5 text-[10.5px] text-dim">
                  Newest first · the last {HISTORY_LIMIT} runs are kept {user ? "in your account" : "in this browser only"}
                </p>
              </div>
              {runs.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {confirmClear ? (
                    <>
                      <span className="text-[10.5px] text-muted">
                        Delete {runs.length} saved {runs.length === 1 ? "run" : "runs"} {user ? "from your account" : "from this browser"}?
                      </span>
                      <Button
                        size="xs"
                        variant="danger"
                        onClick={() => {
                          clear();
                          setConfirmClear(false);
                          setAnnouncement("Research history cleared.");
                        }}
                      >
                        Delete history
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setConfirmClear(false)}>
                        Keep
                      </Button>
                    </>
                  ) : (
                    <Button size="xs" variant="ghost" onClick={() => setConfirmClear(true)}>
                      Clear history
                    </Button>
                  )}
                </div>
              ) : null}
            </div>

            {/* Announces each finished run (template, tokens and summary) without re-reading the list. */}
            <p className="sr-only" aria-live="polite" aria-atomic="true">
              {announcement}
            </p>

            {pending ? <PendingCard label={pending.label} /> : null}
            {runs.map((item, index) => (
              <AiRunCard key={item.id} run={item} defaultOpen={index === 0} />
            ))}
            {runs.length === 0 && !pending ? (
              <div className="rounded-lg border border-dashed border-line px-3.5 py-6 text-center text-[11px] leading-relaxed text-dim">
                {available
                  ? "No runs yet. Pick a template and tokens above, then run research."
                  : user ? "No runs saved in your account yet." : "No runs saved in this browser."}
              </div>
            ) : null}
          </section>
        </div>

        <aside className="flex flex-col gap-2.5" aria-label="About AI research">
          <Card className="h-fit">
            <div className="p-3.5">
              <CardHeader title="How it works" hint="Every statement is sourced" />
              <ul className="mt-2 space-y-1.5 text-[10.5px] leading-relaxed text-muted">
                {[
                  "The server collects verified market data plus the app's own score and risk checks for the tokens you pick.",
                  "An AI model writes a summary and short statements; each one must cite the facts it used.",
                  "The AI is told never to give advice or predictions. Statements without a valid source, and common advice or prediction phrases (English and Somali), are filtered out before you see them — on a best-effort basis, so always check the cited facts.",
                  "Missing values are sent as unknown, never as zero, and listed under Unknown inputs.",
                ].map((line) => (
                  <li key={line} className="flex gap-1.5">
                    <span className="text-accent" aria-hidden>
                      ›
                    </span>
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </Card>

          <Card className="h-fit">
            <div className="p-3.5">
              <CardHeader title="Limits" hint="The daily limit is shared by every visitor" />
              <dl className="mt-2.5 space-y-2 text-[10.5px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Per visitor</dt>
                  <dd className="num font-mono text-ink">{DEFAULT_LIMITS.perVisitorPerHour} runs / hour</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Whole site</dt>
                  <dd className="num font-mono text-ink">{DEFAULT_LIMITS.perDay} runs / day</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-muted">Same request again</dt>
                  <dd className="num font-mono text-ink">cached 15 min</dd>
                </div>
                {remaining !== null ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Left this hour</dt>
                    <dd className="num font-mono text-accent">{remaining}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="mt-2.5 border-t border-line pt-2 text-[9.5px] leading-relaxed text-dim">
                A cached answer is marked “cached” and does not use one of your runs.
              </p>
            </div>
          </Card>

          <Card className="h-fit">
            <div className="p-3.5">
              <CardHeader title="Privacy" hint="What leaves the browser" />
              <ul className="mt-2 space-y-1.5 text-[10.5px] leading-relaxed text-muted">
                <li>Only public market data for the tokens you pick is sent to the AI service.</li>
                <li>Your question is sent to an AI service to write the answer — don&apos;t include personal details.</li>
                <li>The AI service may use what it receives to improve its own products.</li>
                <li>
                  {user
                    ? "Signed in, your last runs (including your questions) are saved to your account so they appear on your other devices; clear them any time."
                    : "Run history stays in this browser and is never uploaded; clear it any time."}
                </li>
              </ul>
            </div>
          </Card>
        </aside>
      </div>

      <div className="rounded-lg border border-line bg-surface/50 px-3.5 py-2.5 text-[9.5px] leading-relaxed text-dim">
        <span className="font-semibold uppercase tracking-[0.12em] text-muted">Note · </span>
        AI answers interpret the data shown with them. They are not financial advice and can be wrong; check the cited
        facts before acting.
      </div>
    </div>
  );
}
