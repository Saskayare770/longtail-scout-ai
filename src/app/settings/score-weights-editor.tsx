"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, RangeInput } from "@/components/ui/controls";
import { useSessionUser } from "@/components/providers/session-provider";
import { DEFAULT_WEIGHTS, FACTOR_META, FACTOR_ORDER, isDefaultWeights, validateWeights } from "@/lib/score";
import type { ScoreWeights } from "@/lib/types";

/**
 * Edits the Longtail Score weights as a draft and only saves a set that adds
 * up to 100%. Mount it with `key` set to the saved weights so the draft resets
 * when stored preferences load after hydration.
 */
export function ScoreWeightsEditor({
  saved,
  onApply,
}: {
  saved: ScoreWeights;
  onApply: (weights: ScoreWeights) => void;
}) {
  const [draft, setDraft] = useState<ScoreWeights>(saved);
  // Weights live in preferences, which account sync saves when signed in (null outside the provider, e.g. tests).
  const signedIn = useSessionUser() !== null;
  const validation = validateWeights(draft);
  const changed = FACTOR_ORDER.some((key) => draft[key] !== saved[key]);

  return (
    <div>
      {FACTOR_ORDER.map((key) => (
        <Field key={key} label={FACTOR_META[key].label} hint={`${draft[key]}%`}>
          <RangeInput
            ariaLabel={`${FACTOR_META[key].label} weight`}
            min={0}
            max={100}
            step={5}
            value={draft[key]}
            onChange={(value) => setDraft((current) => ({ ...current, [key]: value }))}
            accent="var(--color-violet)"
          />
          <p className="mt-1 text-[10px] leading-snug text-dim">{FACTOR_META[key].hint}</p>
        </Field>
      ))}

      <div className="flex flex-wrap items-center gap-2 py-3">
        {/* Only the total is live: announcing the whole row (buttons, status text) on every slider step was noisy. */}
        <span aria-live="polite" aria-atomic="true">
          <Badge tone={validation.valid ? "mint" : "rose"} size="sm" mono>
            total {Number(validation.total.toFixed(2))}%
          </Badge>
        </span>
        {validation.valid ? (
          <span className="text-[10.5px] text-muted">
            {changed ? "Ready to apply." : isDefaultWeights(saved) ? "Using the default weights." : "Using your custom weights."}
          </span>
        ) : (
          <span className="text-[10.5px] text-rose">{validation.errors.join(" ")}</span>
        )}
        <div className="ml-auto flex gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            disabled={isDefaultWeights(draft)}
            onClick={() => setDraft({ ...DEFAULT_WEIGHTS })}
          >
            Defaults
          </Button>
          <Button size="sm" variant="primary" disabled={!validation.valid || !changed} onClick={() => onApply(draft)}>
            Apply weights
          </Button>
        </div>
      </div>

      <p className="pb-3 text-[10px] leading-snug text-dim">
        Weights must add up to 100%. They change how tokens are scored and ranked on every screen{" "}
        {signedIn
          ? "in this browser, and are saved to your account so every device where you sign in uses them."
          : "in this browser. Sign in to keep them in your account on every device."}{" "}
        Factors without data are left out and the score is rescaled; below 60% coverage a token is not scored. The
        Longtail Score is a research indicator, not a probability of profit or an investment recommendation.
      </p>
    </div>
  );
}
