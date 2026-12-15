"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FollowWalletButton } from "@/components/alerts/whale-follow";
import { CopyButton } from "@/components/ui/copy-button";
import { PageIntro } from "@/components/ui/page-intro";
import { usePreferences } from "@/components/providers/preferences-provider";
import { readProfile, useWhaleResource } from "@/components/whales/whale-feed";
import { signedMoney } from "@/components/whales/whale-flows";
import { WalletLabelList } from "@/components/whales/wallet-labels";
import { minutesAgo, SOLSCAN_ACCOUNT, TokenCell, TxLink, utc, WHALE_NOTE, WhaleTradeList } from "@/components/whales/whale-trades";
import type { WalletLookupAnswer, WalletLookupPart } from "@/lib/data/whales/answers";
import { formatAgo, formatCompact, formatInt, formatMoneyCompact, formatPrice, shortAddress } from "@/lib/format";
import type { Currency, DataSourceId } from "@/lib/types";
import type { WalletLookup, WhaleToken } from "@/lib/whales";

const DAY_MS = 86_400_000;
const PART_NAMES: Record<WalletLookupPart, string> = { pnl: "profit", balances: "holdings", trades: "latest trades" };

function money(value: number | null, currency: Currency): string {
  return value === null ? "—" : formatMoneyCompact(value, currency);
}

function signed(value: number | null, currency: Currency): string {
  return value === null ? "—" : signedMoney(value, currency);
}

function ageText(firstTxAt: number | null, oldestSeenAt: number | null, checkedAt: number | null, nowMs: number): string {
  if (firstTxAt !== null) {
    const days = Math.floor((nowMs - firstTxAt) / DAY_MS);
    return `First transaction ${days <= 0 ? "today" : days === 1 ? "1 day ago" : `${formatInt(days)} days ago`} (${utc(firstTxAt).slice(0, 10)}).`;
  }
  if (oldestSeenAt !== null) {
    return `Over 1,000 transactions; the oldest of its latest 1,000 is from ${utc(oldestSeenAt).slice(0, 10)}, so it is at least that old.`;
  }
  if (checkedAt !== null) return "The blockchain gave no transaction times for this wallet.";
  return "Not read yet: the age is read for wallets behind trades of $50K and more.";
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg bg-glass/[0.04] px-2.5 py-2">
      <p className="text-[9.5px] uppercase tracking-[0.1em] text-dim">{label}</p>
      <p className="num mt-0.5 font-mono text-[14px] font-semibold text-ink">{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-dim">{hint}</p> : null}
    </div>
  );
}

/** The full lookup's figures: totals, holdings, profit per token and latest trades. */
function LookupView({ lookup, missing, currency, nowMs }: { lookup: WalletLookup; missing: readonly WalletLookupPart[]; currency: Currency; nowMs: number }) {
  const symbols = new Map<string, string>([
    ...lookup.pnlTokens.map((row) => [row.mint, row.symbol] as const),
    ...lookup.holdings.map((row) => [row.mint, row.symbol] as const),
  ]);
  const symbolOf = (mint: string) => symbols.get(mint) ?? shortAddress(mint);
  return (
    <div className="mt-3 space-y-4">
      {missing.length > 0 ? (
        <p className="text-[10.5px] text-amber">Could not load the {missing.map((part) => PART_NAMES[part]).join(" and ")} right now.</p>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Realized profit" value={signed(lookup.realizedPnl, currency)} />
        <Stat label="Unrealized" value={signed(lookup.unrealizedPnl, currency)} />
        <Stat label="Holdings" value={money(lookup.totalValueUsd, currency)} />
        <Stat label="Tokens traded" value={lookup.tokenCount === null ? "—" : formatInt(lookup.tokenCount)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-dim">Largest holdings</p>
          {lookup.holdings.length === 0 ? (
            <p className="mt-1 text-[11px] text-muted">None listed.</p>
          ) : (
            <table className="mt-1 w-full text-left">
              <tbody>
                {lookup.holdings.slice(0, 12).map((row) => (
                  <tr key={row.mint} className="border-b border-line/50 last:border-0">
                    <td className="py-1 text-[11px] font-semibold text-ink" title={row.name}>
                      {row.symbol}
                    </td>
                    <td className="num py-1 text-right font-mono text-[10.5px] text-muted">{row.balance === null ? "—" : formatCompact(row.balance)}</td>
                    <td className="num py-1 text-right font-mono text-[10.5px] text-muted">{row.priceUsd === null ? "—" : formatPrice(row.priceUsd, currency)}</td>
                    <td className="num py-1 text-right font-mono text-[11px] font-semibold text-ink">{money(row.valueUsd, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-dim">Profit by token</p>
          {lookup.pnlTokens.length === 0 ? (
            <p className="mt-1 text-[11px] text-muted">None listed.</p>
          ) : (
            <table className="mt-1 w-full text-left">
              <thead>
                <tr className="text-[9px] uppercase tracking-[0.1em] text-dim">
                  <th className="pb-1 font-semibold">Token</th>
                  <th className="pb-1 text-right font-semibold">Realized</th>
                  <th className="pb-1 text-right font-semibold">Unrealized</th>
                  <th className="pb-1 text-right font-semibold">Bought</th>
                </tr>
              </thead>
              <tbody>
                {lookup.pnlTokens.slice(0, 12).map((row) => (
                  <tr key={row.mint} className="border-b border-line/50 last:border-0">
                    <td className="py-1 text-[11px] font-semibold text-ink" title={row.name}>
                      {row.symbol}
                    </td>
                    <td className="num py-1 text-right font-mono text-[10.5px] text-ink">{signed(row.realizedPnl, currency)}</td>
                    <td className="num py-1 text-right font-mono text-[10.5px] text-muted">{signed(row.unrealizedPnl, currency)}</td>
                    <td className="num py-1 text-right font-mono text-[10.5px] text-muted">{money(row.buyUsd, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-dim">Latest trades (any size)</p>
        {lookup.trades.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted">None in the last 7 days.</p>
        ) : (
          <ul className="mt-1 divide-y divide-line/50">
            {lookup.trades.slice(0, 15).map((trade) => (
              <li key={trade.txHash} className="flex items-center justify-between gap-2 py-1 text-[10.5px]">
                <span className="text-muted">
                  <span className="num font-mono text-ink">{trade.fromAmount === null ? "" : formatCompact(trade.fromAmount)}</span> {symbolOf(trade.fromMint)} →{" "}
                  <span className="num font-mono text-ink">{trade.toAmount === null ? "" : formatCompact(trade.toAmount)}</span> {symbolOf(trade.toMint)}
                  {trade.volumeUsd === null ? null : <span className="text-dim"> · {formatMoneyCompact(trade.volumeUsd, currency)}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="num font-mono text-dim" title={utc(trade.at)}>
                    {formatAgo(minutesAgo(trade.at, nowMs))}
                  </span>
                  <TxLink txHash={trade.txHash} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-[10px] text-dim">
        Looked up {formatAgo(minutesAgo(lookup.fetchedAt, nowMs))}; kept for 30 minutes, so opening it again soon costs nothing.
      </p>
    </div>
  );
}

export function WalletClient({ address, source }: { address: string; source: DataSourceId }) {
  const { preferences } = usePreferences();
  const currency = preferences.currency;
  const simulated = source === "mock";
  const { value: answer, failed, retry } = useWhaleResource(simulated ? null : `/api/whales/wallet/${address}?source=${source}`, readProfile);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lookup, setLookup] = useState<WalletLookupAnswer | null>(null);
  const [lookupState, setLookupState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const profile = answer?.profile ?? null;
  const tokens = useMemo(() => new Map<string, WhaleToken>((profile?.tokens ?? []).map((token) => [token.mint, token])), [profile]);
  const shown = lookup ?? (answer?.lookup ? { lookup: answer.lookup, missing: [], reused: true } : null);

  async function runLookup() {
    setLookupState({ busy: true, error: null });
    try {
      const response = await fetch(`/api/whales/wallet/${address}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source }),
      });
      const body = (await response.json().catch(() => null)) as (WalletLookupAnswer & { error?: string }) | null;
      if (!response.ok || !body || !body.lookup) {
        setLookupState({ busy: false, error: body?.error ?? "The wallet could not be looked up right now." });
        return;
      }
      setLookup(body);
      setLookupState({ busy: false, error: null });
    } catch {
      setLookupState({ busy: false, error: "The wallet could not be looked up right now." });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Whales"
        title={`Wallet ${shortAddress(address)}`}
        description={<span className="hidden sm:inline">What this site knows about one Solana wallet from its whale trades and the followed tokens&apos; lists.</span>}
        actions={<FollowWalletButton address={address} />}
      />

      <Card className="p-3 sm:p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="num break-all font-mono text-[11.5px] text-ink">{address}</span>
          <CopyButton text={address} label="Copy wallet address" />
          <a
            href={`${SOLSCAN_ACCOUNT}${address}`}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="text-[10.5px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
          >
            Solscan ↗
          </a>
          <Link href="/whales" className="ml-auto text-[10.5px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center">
            All whale trades
          </Link>
        </div>
      </Card>

      {simulated ? (
        <Card className="p-6 text-center">
          <p className="text-[12.5px] text-ink">Wallets need live data.</p>
          <p className="mt-1 text-[11px] text-muted">The simulated dataset has none, and nothing simulated is shown as a real wallet.</p>
        </Card>
      ) : !answer ? (
        failed ? (
          <Card className="flex flex-col items-center gap-2 p-10 text-center">
            <p className="text-[12.5px] text-muted">This wallet could not be loaded right now.</p>
            <Button size="sm" variant="secondary" onClick={retry}>
              Try again
            </Button>
          </Card>
        ) : (
          <div className="shimmer h-[360px] rounded-xl" role="status" aria-label="Loading wallet" />
        )
      ) : (
        <>
          <div className="grid items-start gap-2.5 lg:grid-cols-2">
            <Card className="p-3 sm:p-3.5">
              <CardHeader title="Labels" hint="Worked out by this site from stored facts; each says why" />
              <div className="mt-2">
                <WalletLabelList labels={profile?.labels ?? []} />
              </div>
              <p className="mt-3 text-[10.5px] text-muted">
                <span className="font-semibold text-ink">Age: </span>
                {profile ? ageText(profile.firstTxAt, profile.oldestSeenAt, profile.ageCheckedAt, nowMs) : "—"}
              </p>
            </Card>

            <Card className="p-3 sm:p-3.5">
              <CardHeader title="In followed tokens' lists" hint="Top traders by realized profit, and top 40 holders" />
              {profile && (profile.traders.length > 0 || profile.holders.length > 0) ? (
                <div className="mt-2 overflow-x-auto scroll-thin">
                  <table className="w-full min-w-[420px] text-left">
                    <thead>
                      <tr className="border-b border-line text-[9px] uppercase tracking-[0.1em] text-dim">
                        <th className="pb-1.5 font-semibold">Token</th>
                        <th className="pb-1.5 text-right font-semibold">Realized</th>
                        <th className="pb-1.5 text-right font-semibold">Unrealized</th>
                        <th className="pb-1.5 text-right font-semibold">Holds</th>
                        <th className="pb-1.5 text-right font-semibold">Read</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...new Set([...profile.traders.map((row) => row.mint), ...profile.holders.map((row) => row.mint)])].map((mint) => {
                        const trader = profile.traders.find((row) => row.mint === mint);
                        const holder = profile.holders.find((row) => row.mint === mint);
                        const read = Math.max(trader?.checkedAt ?? 0, holder?.checkedAt ?? 0);
                        return (
                          <tr key={mint} className="border-b border-line/50 last:border-0">
                            <td className="py-1.5">
                              {tokens.get(mint) ? <TokenCell token={tokens.get(mint)} /> : <span className="num font-mono text-[10px] text-dim">{shortAddress(mint)}</span>}
                            </td>
                            <td className="num py-1.5 text-right font-mono text-[11px] font-semibold text-ink">{signed(trader?.realizedPnl ?? null, currency)}</td>
                            <td className="num py-1.5 text-right font-mono text-[10.5px] text-muted">{signed(trader?.unrealizedPnl ?? null, currency)}</td>
                            <td className="num py-1.5 text-right font-mono text-[10.5px] text-muted">
                              {holder?.percentage == null ? "—" : `${formatCompact(holder.percentage, 2)}%`}
                            </td>
                            <td className="num py-1.5 text-right font-mono text-[10px] text-dim" title={read > 0 ? utc(read) : undefined}>
                              {read > 0 ? formatAgo(minutesAgo(read, nowMs)) : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-2 text-[11px] text-muted">Not in the top-trader or top-holder lists of the followed tokens.</p>
              )}
            </Card>
          </div>

          <Card className="p-3 sm:p-3.5">
            <CardHeader title="Whale trades" hint="Trades of $10K and more in the followed tokens · last 7 days · newest first" />
            <div className="mt-2">
              <WhaleTradeList
                trades={profile?.trades ?? []}
                tokens={tokens}
                nowMs={nowMs}
                currency={currency}
                empty="No whale trades by this wallet in the followed tokens in the last 7 days."
              />
            </div>
          </Card>

          <Card className="p-3 sm:p-3.5">
            <CardHeader
              title="Full profit & holdings"
              hint="Profit, holdings and latest trades across Solana, looked up when you ask"
              action={
                shown ? null : (
                  <Button size="sm" variant="secondary" onClick={runLookup} disabled={lookupState.busy}>
                    {lookupState.busy ? "Loading…" : "Load full PnL & holdings"}
                  </Button>
                )
              }
            />
            {lookupState.error ? (
              <p className="mt-2 text-[11px] text-rose" role="alert">
                {lookupState.error}
              </p>
            ) : null}
            {shown ? (
              <LookupView lookup={shown.lookup} missing={shown.missing} currency={currency} nowMs={nowMs} />
            ) : (
              <p className="mt-2 text-[11px] text-muted">
                Only this public address is sent; nothing about you. Lookups are limited per day for the whole site.
              </p>
            )}
          </Card>
        </>
      )}

      <p className="text-[10.5px] leading-snug text-dim">{WHALE_NOTE}</p>
    </div>
  );
}
