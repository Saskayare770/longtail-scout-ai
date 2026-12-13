"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { TokenPicker, type PickerListStatus } from "@/components/research/token-picker";
import {
  LANGUAGE_OPTIONS,
  TEMPLATE_ORDER,
  addSelection,
  isMintAddress,
  selectionProblem,
  tokenRule,
  unmatchedNotes,
  type ResearchPickerToken,
  type ResearchPrefill,
} from "@/components/research/composer-logic";
import { shortAddress } from "@/lib/format";
import { retryHint } from "@/components/research/run-guard";
import { AI_QUESTION_MAX, AI_TEMPLATES, type AiLanguage, type AiResearchRequest, type AiTemplate } from "@/lib/ai/types";
import { cn } from "@/lib/utils";

/** What the last run attempt left to say: a server error, or a neutral note (e.g. cancelled). */
export interface RunFeedback {
  tone: "error" | "info";
  message: string;
  retryAfterSeconds?: number;
}

const TEMPLATE_OPTIONS = TEMPLATE_ORDER.map((template) => ({
  value: template,
  label: AI_TEMPLATES[template].label,
  hint: AI_TEMPLATES[template].hint,
}));

/** Seconds since `since`, ticking once a second while mounted. */
function ElapsedSeconds({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="num font-mono">{Math.max(0, Math.floor((now - since) / 1000))}s</span>;
}

interface ResearchComposerProps {
  tokens: readonly ResearchPickerToken[];
  /** Whether the picker's whole list has arrived (it loads after the page's first screen). */
  listStatus?: PickerListStatus;
  onRetryList?: () => void;
  prefill: ResearchPrefill;
  /** Settings › AI research › default answer language. */
  defaultLanguage: AiLanguage;
  /** Set while a request is in flight. */
  running: { startedAt: number } | null;
  /** Runs left this hour, as reported by the last answer (null before the first run). */
  remaining: number | null;
  feedback: RunFeedback | null;
  onRun: (request: AiResearchRequest) => void;
  onCancel: () => void;
}

export function ResearchComposer({
  tokens,
  listStatus = "ready",
  onRetryList,
  prefill,
  defaultLanguage,
  running,
  remaining,
  feedback,
  onRun,
  onCancel,
}: ResearchComposerProps) {
  const [template, setTemplate] = useState<AiTemplate>(prefill.template ?? "risk_review");
  const [selected, setSelected] = useState<string[]>(prefill.tokenIds);
  const [question, setQuestion] = useState("");
  // null = follow the saved preference (which loads after hydration).
  const [languageChoice, setLanguageChoice] = useState<AiLanguage | null>(null);
  const language = languageChoice ?? defaultLanguage;

  const ruleId = useId();
  const questionId = useId();
  const questionHelpId = useId();

  const rules = AI_TEMPLATES[template];
  const problem = selectionProblem(template, selected.length);
  const tooMany = selected.length > rules.maxTokens;
  const trimmedQuestion = question.trim();
  const canRun = !running && problem === null && trimmedQuestion.length <= AI_QUESTION_MAX;
  const retry = feedback?.tone === "error" ? retryHint(feedback.retryAfterSeconds) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canRun) return;
    onRun({
      template,
      tokenIds: selected,
      ...(trimmedQuestion ? { question: trimmedQuestion } : {}),
      language,
    });
  };

  return (
    <Card tone="ai">
      <form onSubmit={submit} aria-label="New AI research run" aria-busy={running !== null}>
        <div className="p-3.5 pb-1">
          <CardHeader
            title="New research run"
            hint="Live market data · answered by an AI model"
            action={
              <Badge tone="mint" size="xs" mono>
                <ToneDot tone="mint" />
                live data
              </Badge>
            }
          />
        </div>

        <fieldset disabled={running !== null} className="min-w-0 divide-y divide-line/70 px-3.5">
          <Field label="Template">
            <SegmentedControl
              options={TEMPLATE_OPTIONS}
              value={template}
              onChange={setTemplate}
              ariaLabel="Template"
              className="max-w-full flex-wrap"
            />
            <p className="mt-1.5 text-[10.5px] leading-relaxed text-dim">
              {rules.hint} · {tokenRule(template)}
            </p>
          </Field>

          <Field label="Tokens">
            <TokenPicker
              tokens={tokens}
              listStatus={listStatus}
              onRetryList={onRetryList}
              selected={selected}
              max={rules.maxTokens}
              onAdd={(id) => setSelected((current) => addSelection(current, id, template))}
              onRemove={(id) => setSelected((current) => current.filter((item) => item !== id))}
              disabled={running !== null}
              describedBy={ruleId}
              // AI research runs on live data only.
              source="coingecko"
            />
            <p id={ruleId} className={cn("mt-1.5 text-[10.5px] leading-relaxed", tooMany ? "text-amber" : "text-dim")}>
              {problem ?? `${selected.length} of ${rules.maxTokens === 1 ? "1" : `up to ${rules.maxTokens}`} selected · ready to run.`}
            </p>
            {unmatchedNotes(prefill.unmatched, (id) => (isMintAddress(id) ? shortAddress(id) : id)).map((note) => (
              <p key={note} className="mt-1 text-[10.5px] leading-relaxed text-amber">
                {note}
              </p>
            ))}
          </Field>

          <Field label="Question (optional)" htmlFor={questionId}>
            <textarea
              id={questionId}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength={AI_QUESTION_MAX}
              rows={2}
              aria-describedby={questionHelpId}
              placeholder="e.g. Is the pool deep enough for its trading volume?"
              className="block w-full resize-y rounded-lg bg-glass/[0.04] px-2.5 py-2 text-[12px] leading-relaxed text-ink outline-none ring-1 ring-inset ring-line transition-colors placeholder:text-dim focus:bg-glass/[0.06] focus-visible:ring-2 focus-visible:ring-accent"
            />
            <div className="mt-1 flex items-start justify-between gap-3 text-[10px] leading-relaxed">
              <p id={questionHelpId} className="text-dim">
                Up to {AI_QUESTION_MAX} characters, sent to the AI with the data. Don&apos;t include personal details.
              </p>
              <span
                className={cn(
                  "num shrink-0 font-mono",
                  question.length >= AI_QUESTION_MAX ? "text-rose" : question.length >= AI_QUESTION_MAX - 20 ? "text-amber" : "text-dim",
                )}
                aria-hidden
              >
                {question.length}/{AI_QUESTION_MAX}
              </span>
            </div>
          </Field>

          <Field label="Answer language">
            <SegmentedControl
              options={LANGUAGE_OPTIONS}
              value={language}
              onChange={setLanguageChoice}
              ariaLabel="Answer language"
            />
            <p className="mt-1.5 text-[10.5px] leading-relaxed text-dim">
              Default comes from Settings › AI research. The answer is written in this language; labels stay in English.
            </p>
          </Field>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2 border-t border-violet/15 px-3.5 py-2.5">
          <Button type="submit" variant="primary" size="sm" disabled={!canRun}>
            {running ? "Running…" : "Run research"}
          </Button>
          {running ? (
            <>
              {/* Only "Working" is a live status: the per-second counter is visual, so screen readers don't read "1s, 2s, 3s…". */}
              <span className="text-[11px] text-muted">
                <span role="status">Working</span>
                <span aria-hidden>
                  {" · "}
                  <ElapsedSeconds since={running.startedAt} />
                </span>
              </span>
              <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
                Cancel run
              </Button>
            </>
          ) : null}
          {remaining !== null ? (
            <span className="ml-auto text-[10.5px] text-dim">
              <span className="num font-mono text-ink">{remaining}</span> {remaining === 1 ? "run" : "runs"} left this hour
            </span>
          ) : null}
        </div>

        {feedback ? (
          <div
            role={feedback.tone === "error" ? "alert" : "status"}
            className={cn(
              "mx-3.5 mb-3 rounded-lg border px-2.5 py-2 text-[11px] leading-relaxed",
              feedback.tone === "error" ? "border-rose/25 bg-rose/[0.06] text-rose" : "border-line bg-glass/[0.035] text-muted",
            )}
          >
            {feedback.message}
            {retry ? <span className="font-medium"> — {retry}.</span> : null}
          </div>
        ) : null}
      </form>
    </Card>
  );
}
