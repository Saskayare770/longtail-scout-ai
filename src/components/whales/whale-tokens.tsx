import Link from "next/link";
import { TokenMark } from "@/components/market/token-mark";
import { signedMoney } from "@/components/whales/whale-flows";
import { formatInt, formatMoneyCompact } from "@/lib/format";
import type { Currency } from "@/lib/types";
import { netFlow, sortFlows, type WhaleFlow, type WhaleToken } from "@/lib/whales";

function plural(count: number, one: string, many: string): string {
  return `${formatInt(count)} ${count === 1 ? one : many}`;
}

/**
 * One card per followed token with whale trades: buys and sells in money, trades and different wallets
 * (several wallets buying one token says more than one wallet buying often), the net, and what profitable
 * wallets did. "Show trades" filters the trade list to the token.
 */
export function WhaleTokenCards({
  flows,
  tokens,
  currency,
  onShowTrades,
}: {
  flows: readonly WhaleFlow[];
  tokens: ReadonlyMap<string, WhaleToken>;
  currency: Currency;
  onShowTrades: (mint: string) => void;
}) {
  const rows = sortFlows(flows).filter((flow) => tokens.has(flow.mint));
  if (rows.length === 0) return <p className="py-6 text-center text-[11px] text-muted">No whale trades at this size in the last 24 hours.</p>;
  return (
    <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((flow) => {
        const token = tokens.get(flow.mint) as WhaleToken;
        const net = netFlow(flow);
        const smartNet = flow.smartBuyUsd - flow.smartSellUsd;
        return (
          <li key={flow.mint} className="flex flex-col gap-2 rounded-xl border border-line bg-panel/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <Link href={`/token/${encodeURIComponent(token.slug)}`} className="group flex min-w-0 items-center gap-2">
                <TokenMark symbol={token.symbol} accent="var(--color-accent)" size={24} image={token.image} name={token.name} />
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px] font-semibold text-ink group-hover:text-accent">{token.symbol}</span>
                  <span className="block truncate text-[10px] text-dim">{token.name}</span>
                </span>
              </Link>
              <span className="text-right">
                <span className="block text-[9px] uppercase tracking-[0.1em] text-dim">Net</span>
                <span className="num font-mono text-[12.5px] font-semibold text-ink">{signedMoney(net, currency)}</span>
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[10.5px]">
              <div className="rounded-lg bg-glass/[0.04] px-2 py-1.5">
                <dt className="flex items-center gap-1 text-dim">
                  <span aria-hidden className="size-2 rounded-[2px] bg-mint/80" /> Buys
                </dt>
                <dd className="num font-mono text-[12px] font-semibold text-ink">{formatMoneyCompact(flow.buyUsd, currency)}</dd>
                <dd className="text-dim">
                  {plural(flow.buys, "trade", "trades")} · {plural(flow.buyers, "wallet", "wallets")}
                </dd>
              </div>
              <div className="rounded-lg bg-glass/[0.04] px-2 py-1.5">
                <dt className="flex items-center gap-1 text-dim">
                  <span aria-hidden className="size-2 rounded-[2px] bg-rose/80" /> Sells
                </dt>
                <dd className="num font-mono text-[12px] font-semibold text-ink">{formatMoneyCompact(flow.sellUsd, currency)}</dd>
                <dd className="text-dim">
                  {plural(flow.sells, "trade", "trades")} · {plural(flow.sellers, "wallet", "wallets")}
                </dd>
              </div>
            </dl>
            <p className="text-[10.5px] text-muted">
              {flow.smartBuyUsd + flow.smartSellUsd > 0 ? (
                <>
                  Profitable wallets: <span className="num font-mono text-ink">{signedMoney(smartNet, currency)}</span> net (
                  {formatMoneyCompact(flow.smartBuyUsd, currency)} bought, {formatMoneyCompact(flow.smartSellUsd, currency)} sold)
                </>
              ) : (
                "No trades by profitable wallets at this size."
              )}
            </p>
            <button
              type="button"
              onClick={() => onShowTrades(flow.mint)}
              className="mt-auto self-start text-[10.5px] font-medium text-accent hover:underline pointer-coarse:min-h-9"
            >
              Show {token.symbol} trades →
            </button>
          </li>
        );
      })}
    </ul>
  );
}
