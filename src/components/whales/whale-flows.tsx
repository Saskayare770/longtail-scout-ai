import { TokenMark } from "@/components/market/token-mark";
import { formatInt, formatMoneyCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Currency } from "@/lib/types";
import { netFlow, sortFlows, type WhaleFlow, type WhaleToken } from "@/lib/whales";

export function signedMoney(value: number, currency: Currency): string {
  if (value === 0) return formatMoneyCompact(0, currency);
  return `${value > 0 ? "+" : "−"}${formatMoneyCompact(Math.abs(value), currency)}`;
}

/**
 * Each followed token's whale buys (right, mint) and sells (left, rose) on one shared scale around a centre
 * line, with the net written beside it (text in ink, never in the bar colour). A row is a button that filters
 * the list to that token; its accessible name says the token, both sides and the net.
 */
export function WhaleFlows({
  flows,
  tokens,
  currency,
  selected,
  onSelect,
}: {
  flows: readonly WhaleFlow[];
  tokens: ReadonlyMap<string, WhaleToken>;
  currency: Currency;
  selected: string | null;
  onSelect: (mint: string) => void;
}) {
  const rows = sortFlows(flows).filter((flow) => tokens.has(flow.mint));
  if (rows.length === 0) return <p className="py-6 text-center text-[11px] text-muted">No whale trades at this size in the last 24 hours.</p>;
  const scale = Math.max(...rows.map((flow) => Math.max(flow.buyUsd, flow.sellUsd)), 1);

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-end gap-3 text-[9.5px] text-dim" aria-hidden>
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-[2px] bg-rose/80" /> Sells
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-[2px] bg-mint/80" /> Buys
        </span>
      </div>
      <ul className="space-y-0.5">
        {rows.map((flow) => {
          const token = tokens.get(flow.mint) as WhaleToken;
          const net = netFlow(flow);
          const label = `${token.symbol}: ${formatInt(flow.buys)} ${flow.buys === 1 ? "buy" : "buys"} worth ${formatMoneyCompact(flow.buyUsd, currency)}, ${formatInt(flow.sells)} ${
            flow.sells === 1 ? "sell" : "sells"
          } worth ${formatMoneyCompact(flow.sellUsd, currency)}, net ${signedMoney(net, currency)}`;
          return (
            <li key={flow.mint}>
              <button
                type="button"
                onClick={() => onSelect(flow.mint)}
                aria-pressed={selected === flow.mint}
                aria-label={`${label}. Show only ${token.symbol}`}
                title={label}
                className={cn(
                  "grid w-full grid-cols-[4.5rem_minmax(0,1fr)_4.25rem] items-center gap-2 rounded-md px-1 py-1 text-left transition-colors hover:bg-glass/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-9",
                  selected === flow.mint && "bg-glass/[0.07] ring-1 ring-inset ring-accent/40",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <TokenMark symbol={token.symbol} accent="var(--color-accent)" size={18} image={token.image} />
                  <span className="truncate text-[10.5px] font-semibold text-ink">{token.symbol}</span>
                </span>
                <span className="grid grid-cols-2 items-center" aria-hidden>
                  <span className="flex h-3 justify-end border-r border-line">
                    <span className="h-full rounded-l-[3px] bg-rose/80" style={{ width: `${(flow.sellUsd / scale) * 100}%`, marginRight: 1 }} />
                  </span>
                  <span className="flex h-3 justify-start">
                    <span className="h-full rounded-r-[3px] bg-mint/80" style={{ width: `${(flow.buyUsd / scale) * 100}%`, marginLeft: 1 }} />
                  </span>
                </span>
                <span className="num text-right font-mono text-[10px] text-ink">{signedMoney(net, currency)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[9.5px] leading-snug text-dim">Tap a token to list only its trades.</p>
    </div>
  );
}
