import { cn } from "@/lib/utils";

export function PageIntro({
  eyebrow,
  title,
  description,
  actions,
  glow,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Hero treatment: a glowing planet behind the intro and a gradient title. */
  glow?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex animate-[fade-up_0.6s_cubic-bezier(0.2,0.7,0.3,1)_both] flex-col gap-3 pb-1 sm:flex-row sm:items-end sm:justify-between",
        glow && "isolate -mx-1 overflow-hidden rounded-[20px] border border-line/70 px-4 py-5 sm:px-5 sm:py-6",
        className,
      )}
    >
      {glow ? (
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden>
          <div className="absolute inset-0 bg-[radial-gradient(90%_120%_at_50%_120%,color-mix(in_srgb,var(--color-brand)_16%,transparent),transparent_70%)]" />
          <div className="glow-orb" />
        </div>
      ) : null}
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.2em] text-accent">{eyebrow}</p>
        ) : null}
        <h2
          className={cn(
            "font-semibold tracking-[-0.02em] text-ink",
            glow ? "text-gradient text-[22px] sm:text-[28px]" : "text-[19px] sm:text-[21px]",
          )}
        >
          {title}
        </h2>
        {description ? <p className="mt-1 max-w-2xl text-[11.5px] leading-relaxed text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dim">{children}</h3>
      {action}
    </div>
  );
}
