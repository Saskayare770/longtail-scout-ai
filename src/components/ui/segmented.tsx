"use client";

import { cn } from "@/lib/utils";

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string; hint?: string }>;
  value: T;
  onChange: (value: T) => void;
  size?: "xs" | "sm";
  className?: string;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "sm",
  className,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg bg-white/[0.035] p-0.5 ring-1 ring-inset ring-line",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            role="tab"
            type="button"
            aria-selected={selected}
            title={option.hint}
            onClick={() => onChange(option.value)}
            className={cn(
              "rounded-md font-medium transition-colors",
              // min-h keeps touch targets usable on phones without changing desktop rhythm.
              size === "xs" ? "min-h-6 px-2 py-1 text-[10.5px]" : "min-h-7 px-2.5 py-1 text-[11.5px]",
              "pointer-coarse:min-h-9 pointer-coarse:px-3",
              selected
                ? "bg-white/[0.09] text-ink shadow-sm ring-1 ring-inset ring-white/10"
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
