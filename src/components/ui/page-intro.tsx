import { cn } from "@/lib/utils";

export function PageIntro({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-3 pb-1 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.2em] text-lime/80">{eyebrow}</p>
        ) : null}
        <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-ink sm:text-[21px]">{title}</h2>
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
