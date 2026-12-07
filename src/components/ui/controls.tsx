"use client";

import { cn } from "@/lib/utils";

interface RangeInputProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  accent?: string;
  ariaLabel: string;
}

/**
 * Range slider with a full-size hit area.
 *
 * The visual track stays a hairline, but the input itself occupies a 22px band
 * and every pointer event is captured across it, so dragging works on touch
 * without changing desktop density. Previously the input was only 6px tall,
 * which made it nearly impossible to grab on a phone.
 */
export function RangeInput({
  value,
  min,
  max,
  step = 1,
  onChange,
  accent = "var(--color-brand)",
  ariaLabel,
}: RangeInputProps) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="relative flex h-6 w-full items-center pointer-coarse:h-8">
      {/* Visual track — purely decorative, the input above handles input. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full"
        style={{
          background: `linear-gradient(90deg, ${accent} ${pct}%, color-mix(in srgb, var(--color-glass) 9%, transparent) ${pct}%)`,
        }}
      />
      <input
        type="range"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className={cn(
          "relative z-10 h-6 w-full cursor-pointer appearance-none bg-transparent outline-none pointer-coarse:h-8",
          "[&::-webkit-slider-runnable-track]:h-full [&::-webkit-slider-runnable-track]:bg-transparent",
          "[&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full",
          "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-void [&::-webkit-slider-thumb]:shadow",
          "[&::-webkit-slider-thumb]:mt-[0.3rem]",
          "[&::-moz-range-track]:h-full [&::-moz-range-track]:bg-transparent",
          "[&::-moz-range-thumb]:size-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2",
          "[&::-moz-range-thumb]:border-void [&::-moz-range-thumb]:bg-brand",
        )}
        style={{ accentColor: accent }}
      />
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4 py-2.5",
        disabled && "opacity-50",
      )}
    >
      <span className="min-w-0">
        <span className="block text-[12.5px] font-medium text-ink">{label}</span>
        {description ? <span className="mt-0.5 block text-[11px] leading-relaxed text-dim">{description}</span> : null}
      </span>
      {/* The 20px pill sits inside a 32px tap target. */}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative -my-1.5 grid h-8 w-[46px] shrink-0 place-items-center disabled:cursor-not-allowed",
        )}
      >
        <span
          className={cn(
            "relative inline-flex h-[20px] w-[36px] items-center rounded-full transition-colors",
            disabled ? "cursor-not-allowed" : "cursor-pointer",
            checked ? "bg-brand" : "bg-glass/[0.14]",
          )}
        >
          <span
            className={cn(
              "absolute size-[15px] rounded-full shadow transition-transform",
              checked ? "translate-x-[18px] bg-white" : "translate-x-[3px] bg-panel ring-1 ring-line-strong",
            )}
          />
        </span>
      </button>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-[12.5px] font-medium text-ink">
          {label}
        </label>
        {hint ? <span className="num text-[10.5px] text-dim">{hint}</span> : null}
      </div>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

export function TextInput({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-8 w-full rounded-lg bg-glass/[0.04] px-2.5 text-[12px] text-ink outline-none ring-1 ring-inset ring-line transition-colors placeholder:text-dim",
        "focus:bg-glass/[0.06] focus-visible:ring-2 focus-visible:ring-accent",
        className,
      )}
      {...props}
    />
  );
}

export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full appearance-none rounded-lg bg-glass/[0.04] pl-2.5 pr-7 text-[12px] text-ink outline-none ring-1 ring-inset ring-line transition-colors hover:bg-glass/[0.06] focus-visible:ring-2 focus-visible:ring-accent"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-panel text-ink">
            {option.label}
          </option>
        ))}
      </select>
      <svg
        viewBox="0 0 12 12"
        className="pointer-events-none absolute right-2 top-1/2 size-2.5 -translate-y-1/2 text-dim"
        aria-hidden
      >
        <path d="M2 4.5 L6 8.5 L10 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}
