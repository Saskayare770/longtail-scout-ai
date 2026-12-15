import { Button } from "@/components/ui/button";
import { signedMoney } from "@/components/whales/whale-flows";
import { minutesAgo, utc, WalletCell } from "@/components/whales/whale-trades";
import type { TokenWhaleAnswer } from "@/lib/data/whales/answers";
import { formatAgo, formatCompact, formatMoneyCompact } from "@/lib/format";
import type { Currency } from "@/lib/types";

const ROWS = 10;

/**
 * A followed token's top traders (by realized profit) and top holders, with wallet labels, from the stored
 * lists (GET /api/whales/token/{mint}). Tokens the whale page does not follow have no lists.
 */
export function TokenWhaleLists({
  answer,
  failed,
  onRetry,
  symbol,
  currency,
  nowMs,
}: {
  answer: TokenWhaleAnswer | null;
  failed: boolean;
  onRetry: () => void;
  symbol: string;
  currency: Currency;
  nowMs: number;
}) {
  if (!answer) {
    return failed ? (
      <div className="mt-3 flex items-center gap-2 text-[11px] text-muted">
        Top traders and holders could not be loaded right now.
        <Button size="sm" variant="ghost" onClick={onRetry}>
          Try again
        </Button>
      </div>
    ) : (
      <div className="shimmer mt-3 h-24 rounded-lg" role="status" aria-label="Loading top traders and holders" />
    );
  }
  if (!answer.followed || (answer.traders.length === 0 && answer.holders.length === 0)) {
    return (
      <p className="mt-3 text-[10.5px] text-dim">
        {answer.followed
          ? `${symbol}'s top traders and holders have not been read yet; they appear within a few hours.`
          : `Top traders and holders are read for the tokens the whale page follows; ${symbol} is not one of them right now.`}
      </p>
    );
  }
  const readAt = Math.max(0, ...answer.traders.map((row) => row.checkedAt), ...answer.holders.map((row) => row.checkedAt));
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <div>
        <h4 className="text-[11.5px] font-semibold text-ink">
          Top traders <span className="text-[10px] font-normal text-dim">by realized profit in {symbol}</span>
        </h4>
        {answer.traders.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted">Not available for this token.</p>
        ) : (
          <table className="mt-1 w-full text-left">
            <thead>
              <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
                <th className="pb-1 font-semibold">Wallet</th>
                <th className="pb-1 text-right font-semibold">Realized</th>
                <th className="pb-1 text-right font-semibold">Unrealized</th>
              </tr>
            </thead>
            <tbody>
              {answer.traders.slice(0, ROWS).map((row) => (
                <tr key={row.wallet} className="border-b border-line/50 align-top last:border-0">
                  <td className="py-1">
                    <WalletCell wallet={row.wallet} labels={answer.labels[row.wallet]} max={2} align="start" />
                  </td>
                  <td className="num py-1 text-right font-mono text-[10.5px] font-semibold text-ink">
                    {row.realizedPnl === null ? "—" : signedMoney(row.realizedPnl, currency)}
                  </td>
                  <td className="num py-1 text-right font-mono text-[10.5px] text-muted">
                    {row.unrealizedPnl === null ? "—" : signedMoney(row.unrealizedPnl, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div>
        <h4 className="text-[11.5px] font-semibold text-ink">
          Top holders <span className="text-[10px] font-normal text-dim">share of supply (pools and exchanges included)</span>
        </h4>
        {answer.holders.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted">Not available for this token.</p>
        ) : (
          <table className="mt-1 w-full text-left">
            <thead>
              <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
                <th className="pb-1 font-semibold">Wallet</th>
                <th className="pb-1 text-right font-semibold">Share</th>
                <th className="pb-1 text-right font-semibold">Value</th>
              </tr>
            </thead>
            <tbody>
              {answer.holders.slice(0, ROWS).map((row) => (
                <tr key={row.wallet} className="border-b border-line/50 align-top last:border-0">
                  <td className="py-1">
                    <WalletCell wallet={row.wallet} labels={answer.labels[row.wallet]} max={2} align="start" />
                  </td>
                  <td className="num py-1 text-right font-mono text-[10.5px] font-semibold text-ink">
                    {row.percentage === null ? "—" : `${formatCompact(row.percentage, 2)}%`}
                  </td>
                  <td className="num py-1 text-right font-mono text-[10.5px] text-muted">{row.valueUsd === null ? "—" : formatMoneyCompact(row.valueUsd, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {readAt > 0 ? (
        <p className="text-[10px] text-dim lg:col-span-2" title={utc(readAt)}>
          Lists read {formatAgo(minutesAgo(readAt, nowMs))}. A top trader or holder can be a pool, an exchange or a bot.
        </p>
      ) : null}
    </div>
  );
}
