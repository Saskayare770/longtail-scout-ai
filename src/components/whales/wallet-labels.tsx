import { Badge } from "@/components/ui/badge";
import type { WalletLabel, WalletLabelKind } from "@/lib/whale-labels";

type Tone = NonNullable<React.ComponentProps<typeof Badge>["tone"]>;

/** Mint and rose stay for buys and sells; labels use the other tones. */
const TONE: Record<WalletLabelKind, Tone> = {
  entity: "cyan",
  smart: "accent",
  profitable: "violet",
  whale: "outline",
  new: "amber",
  bot: "amber",
  repeat: "neutral",
  holder: "outline",
};

/**
 * A wallet's labels as small chips, most telling first; each chip's reason is its tooltip and is read out
 * after it by screen readers. `max` chips, then "+N" (the wallet page lists every reason).
 */
export function WalletLabelChips({ labels, max = 3, className }: { labels: readonly WalletLabel[] | undefined; max?: number; className?: string }) {
  if (!labels || labels.length === 0) return null;
  const shown = labels.slice(0, max);
  const hidden = labels.length - shown.length;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className ?? ""}`}>
      {shown.map((label) => (
        <Badge key={label.kind} tone={TONE[label.kind]} size="xs" title={label.reason} className="max-w-[9rem] truncate">
          {label.text}
          <span className="sr-only">: {label.reason}</span>
        </Badge>
      ))}
      {hidden > 0 ? (
        <span className="text-[9.5px] text-dim" title={labels.slice(max).map((label) => `${label.text}: ${label.reason}`).join("\n")}>
          +{hidden}
          <span className="sr-only"> more labels: {labels.slice(max).map((label) => label.text).join(", ")}</span>
        </span>
      ) : null}
    </span>
  );
}

/** Every label with its reason, for the wallet page. */
export function WalletLabelList({ labels }: { labels: readonly WalletLabel[] }) {
  if (labels.length === 0) return <p className="text-[11px] text-muted">No labels: nothing in the stored data stands out for this wallet.</p>;
  return (
    <ul className="space-y-1.5">
      {labels.map((label) => (
        <li key={label.kind} className="flex flex-wrap items-baseline gap-2">
          <Badge tone={TONE[label.kind]} size="sm">
            {label.text}
          </Badge>
          <span className="text-[11px] leading-snug text-muted">{label.reason}</span>
        </li>
      ))}
    </ul>
  );
}
