import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/ui/copy-button";
import { TokenMark } from "@/components/market/token-mark";
import { WalletLabelChips } from "@/components/whales/wallet-labels";
import { formatAgo, formatCompact, formatMoneyCompact, formatPrice, shortAddress } from "@/lib/format";
import type { Currency } from "@/lib/types";
import type { WalletLabel } from "@/lib/whale-labels";
import type { WhaleToken, WhaleTrade } from "@/lib/whales";

/** Wallets, pools and signatures come from the parser, which only accepts base58, so they are safe in a URL path. */
export const SOLSCAN_ACCOUNT = "https://solscan.io/account/";
export const SOLSCAN_TX = "https://solscan.io/tx/";

/** The app's own page about a wallet (addresses come from the parser: base58 only). */
export function walletHref(wallet: string): string {
  return `/whales/wallet/${wallet}`;
}

/** Shown wherever whale trades are: what the wallet is and is not, and that a big trade is not a signal. */
export const WHALE_NOTE =
  "The wallet is the transaction's sender: it can be a bot, a router or an exchange, not one person. A large trade is not a signal to buy or sell. Not financial advice.";

type Row = WhaleTrade & { mint?: string };

export function minutesAgo(at: number, nowMs: number): number {
  return Math.max(0.1, (nowMs - at) / 60_000);
}

export function utc(at: number): string {
  return `${new Date(at).toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

export function SideBadge({ side }: { side: WhaleTrade["side"] }) {
  return (
    <Badge tone={side === "buy" ? "mint" : "rose"} size="xs" mono>
      {side}
    </Badge>
  );
}

/** A wallet: its short address linking to its page here, a copy button, and its labels. */
export function WalletCell({ wallet, labels, max = 2, align = "end" }: { wallet: string | null; labels?: readonly WalletLabel[]; max?: number; align?: "start" | "end" }) {
  if (!wallet) return <span className="text-dim">—</span>;
  return (
    <span className={`inline-flex flex-col gap-0.5 ${align === "end" ? "items-end" : "items-start"}`}>
      <span className="inline-flex items-center gap-1">
        <Link
          href={walletHref(wallet)}
          aria-label={`Wallet ${wallet}`}
          title={wallet}
          prefetch={false}
          className="num font-mono text-[10px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
        >
          {shortAddress(wallet)}
        </Link>
        <CopyButton text={wallet} label="Copy wallet address" />
      </span>
      <WalletLabelChips labels={labels} max={max} />
    </span>
  );
}

export function TxLink({ txHash }: { txHash: string }) {
  return (
    <a
      href={`${SOLSCAN_TX}${txHash}`}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={`Transaction ${txHash} on Solscan (opens in a new tab)`}
      className="num font-mono text-[10px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
    >
      tx ↗
    </a>
  );
}

export function TokenCell({ token }: { token: WhaleToken | undefined }) {
  if (!token) return <span className="text-dim">—</span>;
  return (
    <Link href={`/token/${encodeURIComponent(token.slug)}`} className="group inline-flex min-w-0 items-center gap-1.5">
      <TokenMark symbol={token.symbol} accent="var(--color-accent)" size={20} image={token.image} name={token.name} />
      <span className="truncate text-[11px] font-semibold text-ink group-hover:text-accent">{token.symbol}</span>
    </Link>
  );
}

/**
 * Whale trades as a table (from `sm` up) or as cards (phones), newest first. With `tokens`, each row names
 * its token and links to its page (the feed); without, the rows belong to the page's own token. `labels`
 * adds each wallet's label chips (reason on hover).
 */
export function WhaleTradeList({
  trades,
  tokens,
  nowMs,
  currency,
  symbol,
  empty,
  labels,
}: {
  trades: readonly Row[];
  /** Token of each row by mint; omit when every row is the page's own token. */
  tokens?: ReadonlyMap<string, WhaleToken>;
  nowMs: number;
  currency: Currency;
  /** The page token's symbol, for amounts. */
  symbol?: string;
  empty: string;
  /** Labels by wallet. */
  labels?: Readonly<Record<string, readonly WalletLabel[]>>;
}) {
  if (trades.length === 0) return <p className="py-6 text-center text-[11px] text-muted">{empty}</p>;
  const tokenOf = (trade: Row) => (tokens && trade.mint ? tokens.get(trade.mint) : undefined);
  const unit = (trade: Row) => tokenOf(trade)?.symbol ?? symbol ?? "";

  return (
    <>
      <div className="hidden overflow-x-auto scroll-thin sm:block">
        <table className="w-full min-w-[560px] text-left">
          <thead>
            <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
              <th className="pb-1.5 font-semibold">When</th>
              {tokens ? <th className="pb-1.5 font-semibold">Token</th> : null}
              <th className="pb-1.5 font-semibold">Side</th>
              <th className="pb-1.5 text-right font-semibold">Value</th>
              <th className="pb-1.5 text-right font-semibold">Amount</th>
              <th className="pb-1.5 text-right font-semibold">Price</th>
              <th className="pb-1.5 text-right font-semibold">Wallet</th>
              <th className="pb-1.5 text-right font-semibold">
                <span className="sr-only">Transaction</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {trades.map((trade) => (
              <tr key={trade.id} className="border-b border-line/50 last:border-0">
                <td className="num py-1.5 font-mono text-[10px] text-dim" title={utc(trade.at)}>
                  {formatAgo(minutesAgo(trade.at, nowMs))}
                </td>
                {tokens ? (
                  <td className="py-1.5">
                    <TokenCell token={tokenOf(trade)} />
                  </td>
                ) : null}
                <td className="py-1.5">
                  <SideBadge side={trade.side} />
                </td>
                <td className="num py-1.5 text-right font-mono text-[11px] font-semibold text-ink">
                  {formatMoneyCompact(trade.volumeUsd, currency)}
                </td>
                <td className="num py-1.5 text-right font-mono text-[10.5px] text-muted">
                  {trade.tokenAmount === null ? "—" : `${formatCompact(trade.tokenAmount)} ${unit(trade)}`.trim()}
                </td>
                <td className="num py-1.5 text-right font-mono text-[10.5px] text-muted">
                  {trade.priceUsd === null ? "—" : formatPrice(trade.priceUsd, currency)}
                </td>
                <td className="py-1.5 text-right">
                  <WalletCell wallet={trade.wallet} labels={trade.wallet ? labels?.[trade.wallet] : undefined} />
                </td>
                <td className="py-1.5 pl-2 text-right">
                  <TxLink txHash={trade.txHash} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-line/60 sm:hidden">
        {trades.map((trade) => (
          <li key={trade.id} className="py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                {tokens ? <TokenCell token={tokenOf(trade)} /> : null}
                <SideBadge side={trade.side} />
              </span>
              <span className="num font-mono text-[12px] font-semibold text-ink">{formatMoneyCompact(trade.volumeUsd, currency)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] text-muted">
              <span className="num font-mono">
                {trade.tokenAmount === null ? "—" : `${formatCompact(trade.tokenAmount)} ${unit(trade)}`.trim()}
                {trade.priceUsd === null ? null : <span className="text-dim"> @ {formatPrice(trade.priceUsd, currency)}</span>}
              </span>
              <span className="num font-mono text-dim" title={utc(trade.at)}>
                {formatAgo(minutesAgo(trade.at, nowMs))}
              </span>
            </div>
            <div className="mt-0.5 flex items-start justify-between gap-2">
              <WalletCell wallet={trade.wallet} labels={trade.wallet ? labels?.[trade.wallet] : undefined} max={3} align="start" />
              <TxLink txHash={trade.txHash} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
