"use client";

import type { KeyboardEvent } from "react";
import { useFieldLabel, type FieldControlKind } from "@/components/ui/controls";
import { cn } from "@/lib/utils";

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string; hint?: string }>;
  value: T;
  onChange: (value: T) => void;
  size?: "xs" | "sm";
  className?: string;
  /** Accessible name; inside a Field the Field's visible label is used instead. */
  ariaLabel?: string;
}

/**
 * A single choice between a few options (theme, currency, chart window…).
 *
 * Exposed as a radio group: one Tab stop on the checked option (roving
 * tabindex), and Left/Right/Up/Down/Home/End move both focus and selection.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  className,
  ariaLabel,
}: SegmentedControlProps<T>) {
  const field = useFieldLabel();
  const checkedIndex = options.findIndex((option) => option.value === value);
  // With no checked option the first one is the Tab stop, so the group stays reachable.
  const tabStop = checkedIndex === -1 ? 0 : checkedIndex;

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = options.length - 1;
    let next: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const radios = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[next]?.focus();
    const option = options[next];
    if (option && option.value !== value) onChange(option.value);
  };

  return (
    <div
      role="radiogroup"
      aria-label={field ? undefined : ariaLabel}
      aria-labelledby={field?.labelId}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg bg-glass/[0.035] p-0.5 ring-1 ring-inset ring-line",
        className,
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            role="radio"
            type="button"
            aria-checked={selected}
            tabIndex={index === tabStop ? 0 : -1}
            title={option.hint}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "rounded-md font-medium transition-colors",
              // min-h keeps touch targets usable on phones without changing desktop rhythm.
              size === "xs" ? "min-h-6 px-2 py-1 text-[10.5px]" : "min-h-7 px-2.5 py-1 text-[11.5px]",
              "pointer-coarse:min-h-9 pointer-coarse:px-3",
              selected
                ? "bg-glass/[0.09] text-ink shadow-sm ring-1 ring-inset ring-glass/10"
                : "text-dim hover:text-muted",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
SegmentedControl.fieldControl = "aria" satisfies FieldControlKind;
