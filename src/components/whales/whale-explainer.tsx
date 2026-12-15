import { LABEL_GLOSSARY, MISSING_LABELS_NOTE } from "@/lib/whale-labels";
import { WHALE_TOKEN_COUNT, WHALE_WATCH_MAX } from "@/lib/whales";

/**
 * "How it works" for the whale page, closed by default: where the trades come from, how often, what the
 * labels mean (each with its rule), what the site does not guess, and that nothing here is a signal.
 */
export function WhaleExplainer() {
  return (
    <details className="group rounded-xl border border-line bg-panel/60 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-muted [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[12px] font-semibold text-ink pointer-coarse:min-h-9">
        How whale tracking works
        <span aria-hidden className="text-dim transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="mt-2 grid gap-4 lg:grid-cols-2">
        <ol className="list-decimal space-y-1.5 pl-4">
          <li>
            Every 15 minutes the site picks up to {WHALE_TOKEN_COUNT} tokens with the most 24h trading in Solana&apos;s busiest pools that have real
            liquidity and are listed in the main market index. Up to {WHALE_WATCH_MAX} of those places go first to tokens people turned whale
            alerts on for (the most watched first). Stablecoins and wrapped or staked SOL are left out.
          </li>
          <li>
            It reads each token&apos;s trades from the blockchain&apos;s trade records: busy tokens every 10 minutes, quieter ones every 20 to 60 (tokens with alerts at least every 20).
            Single trades of $10K and more are kept for 7 days.
          </li>
          <li>
            Every 6 hours it reads each token&apos;s top traders (realized profit per wallet), every 12 hours its top holders, and for wallets
            behind trades of $50K and more it asks the blockchain when they made their first transaction.
          </li>
          <li>
            From those facts each wallet gets labels, worked out by this site. Every label shows its reason: tap or hover a label, or open the
            wallet&apos;s page.
          </li>
          <li>
            A wallet&apos;s page shows what is stored about it; &quot;Load full PnL &amp; holdings&quot; asks for its profit, holdings and latest
            trades across Solana.
          </li>
        </ol>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-dim">Labels</p>
          <dl className="mt-1 space-y-1">
            {LABEL_GLOSSARY.map((entry) => (
              <div key={entry.kind}>
                <dt className="inline font-semibold text-ink">{entry.text}: </dt>
                <dd className="inline">{entry.rule}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-dim">{MISSING_LABELS_NOTE} A label describes past trades; it is not a signal to buy or sell.</p>
        </div>
      </div>
    </details>
  );
}
