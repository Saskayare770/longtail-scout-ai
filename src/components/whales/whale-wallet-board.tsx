"use client";

import { FollowWalletButton } from "@/components/alerts/whale-follow";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { signedMoney } from "@/components/whales/whale-flows";
import { readBoard, useWhaleResource } from "@/components/whales/whale-feed";
import { minutesAgo, utc, WalletCell } from "@/components/whales/whale-trades";
import type { WalletSummary } from "@/lib/data/whales/wallets";
import { formatAgo, formatInt, formatMoneyCompact } from "@/lib/format";
import type { Currency, DataSourceId } from "@/lib/types";
import type { WalletLabel } from "@/lib/whale-labels";
import type { WhaleToken } from "@/lib/whales";

function Symbols({ mints, tokens }: { mints: readonly string[]; tokens: ReadonlyMap<string, WhaleToken> }) {
  const symbols = mints.flatMap((mint) => tokens.get(mint)?.symbol ?? []);
  return <span className="text-[10px] text-muted">{symbols.length > 0 ? symbols.join(", ") : "—"}</span>;
}

function BoardTable({
  rows,
  labels,
  tokens,
  currency,
  nowMs,
  mode,
}: {
  rows: readonly WalletSummary[];
  labels: Readonly<Record<string, readonly WalletLabel[]>>;
  tokens: ReadonlyMap<string, WhaleToken>;
  currency: Currency;
  nowMs: number;
  mode: "active" | "smart";
}) {
  if (rows.length === 0) {
    return (
      <p className="py-6 text-center text-[11px] text-muted">
        {mode === "active" ? "No whale trades stored yet." : "No top-trader lists read yet: they fill in over the first hours."}
      </p>
    );
  }
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="w-full min-w-[560px] text-left">
        <thead>
          <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
            <th className="pb-1.5 font-semibold">#</th>
            <th className="pb-1.5 font-semibold">Wallet</th>
            <th className="pb-1.5 pl-3 text-right font-semibold">{mode === "active" ? "Whale volume" : "Realized profit"}</th>
            <th className="pb-1.5 pl-3 text-right font-semibold">{mode === "active" ? "Net" : "Tokens"}</th>
            <th className="pb-1.5 pl-3 text-right font-semibold">{mode === "active" ? "Trades" : "Whale volume"}</th>
            <th className="pb-1.5 pl-3 font-semibold">{mode === "active" ? "Traded most" : "Profit in"}</th>
            <th className="pb-1.5 pl-3 text-right font-semibold">Last</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.wallet} className="border-b border-line/50 align-top last:border-0">
              <td className="num py-1.5 font-mono text-[10px] text-dim">{index + 1}</td>
              <td className="py-1.5">
                <div className="flex items-start gap-1">
                  <FollowWalletButton address={row.wallet} compact className="-ml-1 -mt-0.5" />
                  <WalletCell wallet={row.wallet} labels={labels[row.wallet]} max={3} align="start" />
                </div>
              </td>
              <td className="num py-1.5 pl-3 text-right font-mono text-[11px] font-semibold text-ink">
                {mode === "active" ? formatMoneyCompact(row.volumeUsd, currency) : row.realizedPnl === null ? "—" : signedMoney(row.realizedPnl, currency)}
              </td>
              <td className="num py-1.5 pl-3 text-right font-mono text-[10.5px] text-muted">
                {mode === "active" ? signedMoney(row.buyUsd - row.sellUsd, currency) : formatInt(row.profitableTokens)}
              </td>
              <td className="num py-1.5 pl-3 text-right font-mono text-[10.5px] text-muted">
                {mode === "active" ? formatInt(row.trades) : row.volumeUsd > 0 ? formatMoneyCompact(row.volumeUsd, currency) : "—"}
              </td>
              <td className="py-1.5 pl-3">
                <Symbols mints={mode === "active" ? row.topMints : row.profitMints} tokens={tokens} />
              </td>
              <td className="num py-1.5 pl-3 text-right font-mono text-[10px] text-dim" title={row.lastAt === null ? undefined : utc(row.lastAt)}>
                {row.lastAt === null ? "—" : formatAgo(minutesAgo(row.lastAt, nowMs))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The wallet leaderboards: most whale trading in the followed tokens over 7 days, and most realized profit in
 * their top-trader lists. Both come from the app database (GET /api/whales/wallets).
 */
export function WhaleWalletBoard({ source, currency, nowMs }: { source: DataSourceId; currency: Currency; nowMs: number }) {
  const { value: board, failed, retry } = useWhaleResource(`/api/whales/wallets?source=${source}`, readBoard);
  if (!board) {
    return failed ? (
      <Card className="flex flex-col items-center gap-2 p-10 text-center">
        <p className="text-[12.5px] text-muted">Whale wallets could not be loaded right now.</p>
        <Button size="sm" variant="secondary" onClick={retry}>
          Try again
        </Button>
      </Card>
    ) : (
      <div className="shimmer h-[420px] rounded-xl" role="status" aria-label="Loading whale wallets" />
    );
  }
  const tokens = new Map(board.tokens.map((token) => [token.mint, token]));
  return (
    <div className="grid items-start gap-2.5 2xl:grid-cols-2">
      <Card className="p-3 sm:p-3.5">
        <CardHeader title="Most active whale wallets" hint="Trades of $10K and more in the followed tokens · last 7 days" />
        <div className="mt-2">
          <BoardTable rows={board.active} labels={board.labels} tokens={tokens} currency={currency} nowMs={nowMs} mode="active" />
        </div>
      </Card>
      <Card className="p-3 sm:p-3.5">
        <CardHeader
          title="Most profitable wallets"
          hint="Realized profit summed over the followed tokens' top-trader lists (only wallets with $10K+ in a token) · tokens = how many with $10K+"
        />
        <div className="mt-2">
          <BoardTable rows={board.smart} labels={board.labels} tokens={tokens} currency={currency} nowMs={nowMs} mode="smart" />
        </div>
      </Card>
    </div>
  );
}
