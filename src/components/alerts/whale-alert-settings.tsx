"use client";

import Link from "next/link";
import { FollowedRow, followedWalletReach, useWhaleAlerts, useWhaleRealtime } from "@/components/alerts/whale-follow";
import { Field, Switch } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { MAX_FOLLOWED_WALLETS, MAX_WHALE_ALERT_TOKENS, usdShort, WHALE_ALERT_MINS, type WhaleAlertMin } from "@/lib/alerts/whale-prefs";
import { REALTIME_MAX_WALLETS, REALTIME_WALLET_DAY_EVENTS } from "@/lib/whale-realtime";

const SIZE_OPTIONS = WHALE_ALERT_MINS.map((value) => ({ value: String(value) as `${WhaleAlertMin}`, label: `${usdShort(value)}+` }));

/** Settings → Alerts: whale alert switches, trade size and the followed wallets and tokens. */
export function WhaleAlertSettings() {
  const { whales, set, toggle } = useWhaleAlerts();
  const realtime = useWhaleRealtime();
  const size = usdShort(whales.minUsd);

  return (
    <div className="mt-1 border-t border-line pt-1">
      <p className="pt-2.5 text-[12.5px] font-semibold text-ink">Whale alerts</p>
      <p className="pt-1 text-[11px] leading-relaxed text-muted">
        Large single trades in the tokens the{" "}
        <Link href="/whales" className="text-accent hover:underline">
          whale tracker
        </Link>{" "}
        follows: about 40 tokens, the most traded on Solana plus up to 20 that people turn whale alerts on for (the most watched
        first). Each token is read every 10 to 60 minutes (tokens with alerts at least every 20), so an alert can arrive some minutes
        after the trade.{" "}
        {realtime
          ? `Wallets you follow are watched in real time instead: their swaps of $10K or more in any token alert within about a minute (up to ${REALTIME_MAX_WALLETS} wallets across the site, the most followed first; a wallet with more than ${REALTIME_WALLET_DAY_EVENTS} swaps in a day goes back to the regular reads for a week). `
          : ""}
        A large trade is not a signal, and a wallet can be a bot, a router or an exchange.
      </p>
      <Switch
        checked={whales.enabled}
        onChange={(value) => set({ enabled: value })}
        label="Enable whale alerts"
        description="Uses the same devices and Alerts list as price alerts; “Enable alerts” above must be on too."
      />
      <Field label="Trade size" hint={`${size} or more`}>
        <SegmentedControl
          options={SIZE_OPTIONS}
          value={String(whales.minUsd) as `${WhaleAlertMin}`}
          onChange={(value) => set({ minUsd: Number(value) })}
          ariaLabel="Smallest trade a whale alert is sent for"
        />
      </Field>
      <Switch
        checked={whales.watchlist}
        onChange={(value) => set({ watchlist: value })}
        label="Tokens on my watchlist"
        description={`A trade of ${size} or more in a token on your watchlist. The tracker adds watchlist tokens within minutes, up to 20 across the site (the most watched first; stablecoins and staked SOL are left out). Single tokens can also be turned on from their page (Trade flow tab).`}
      />
      <Switch
        checked={whales.accumulation}
        onChange={(value) => set({ accumulation: value })}
        label="Several wallets buying"
        description={`Any followed token where 3 or more wallets each bought ${size} or more within an hour, and whale buys were at least twice the sells. At most once per token every 6 hours.`}
      />

      <div className="grid gap-3 py-2.5 sm:grid-cols-2">
        <div>
          <p className="text-[11.5px] font-medium text-ink">
            Followed wallets <span className="num font-mono text-[10.5px] text-dim">{whales.wallets.length}/{MAX_FOLLOWED_WALLETS}</span>
          </p>
          {whales.wallets.length === 0 ? (
            <p className="mt-1 text-[11px] leading-relaxed text-dim">
              None yet. Follow a wallet with the bell on the{" "}
              <Link href="/whales" className="text-accent hover:underline">
                Whales
              </Link>{" "}
              leaderboards or on a wallet&apos;s page: you get an alert for each of its whale trades ($10K+) {followedWalletReach(realtime)}.
            </p>
          ) : (
            <ul className="mt-1 divide-y divide-line/60">
              {whales.wallets.map((wallet) => (
                <FollowedRow key={wallet} address={wallet} href={`/whales/wallet/${wallet}`} onRemove={() => toggle("wallets", wallet)} />
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="text-[11.5px] font-medium text-ink">
            Tokens <span className="num font-mono text-[10.5px] text-dim">{whales.tokens.length}/{MAX_WHALE_ALERT_TOKENS}</span>
          </p>
          {whales.tokens.length === 0 ? (
            <p className="mt-1 text-[11px] leading-relaxed text-dim">None picked on a token page.</p>
          ) : (
            <ul className="mt-1 divide-y divide-line/60">
              {whales.tokens.map((mint) => (
                <FollowedRow key={mint} address={mint} href={`/token/${mint}`} onRemove={() => toggle("tokens", mint)} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
