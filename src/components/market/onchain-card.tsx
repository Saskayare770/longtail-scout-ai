import { Suspense, use } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCompact, formatInt, formatScanTime, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LargestAccounts, OnchainMint } from "@/lib/types";

/** Addresses come from the parser, which only accepts base58, so they are safe in a URL path. */
const SOLSCAN_ACCOUNT = "https://solscan.io/account/";

function AddressLink({ address, label }: { address: string; label: string }) {
  return (
    <a
      href={`${SOLSCAN_ACCOUNT}${address}`}
      target="_blank"
      rel="noopener noreferrer nofollow"
      aria-label={`${label} ${address} on Solscan (opens in a new tab)`}
      className="num font-mono text-[10px] text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
    >
      {shortAddress(address)} ↗
    </a>
  );
}

function share(pct: number | null): string {
  if (pct === null) return "—";
  return pct > 0 && pct < 0.01 ? "<0.01%" : `${pct.toFixed(2)}%`;
}

function AuthorityRow({ label, address }: { label: string; address: string | null }) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5 text-[10.5px]">
      <span className="text-muted">{label}</span>
      {address ? (
        <span className="flex items-center gap-1.5">
          <span className="font-medium text-amber">Active</span>
          <AddressLink address={address} label={label} />
        </span>
      ) : (
        <span className="font-medium text-mint">Renounced</span>
      )}
    </div>
  );
}

/**
 * What the Solana blockchain itself says about a token: who can still mint
 * or freeze, which token program it uses, Token-2022 settings, the on-chain
 * supply and (with a dedicated RPC) the largest token accounts, which stream
 * in after the page renders because that call is slow on widely held tokens.
 */
export function OnchainCard({ mint, holders }: { mint: OnchainMint; holders: Promise<LargestAccounts | null> | null }) {
  return (
    <Card>
      <div className="p-3.5">
        <CardHeader
          title="On-chain checks"
          hint="Read from the Solana blockchain"
          action={
            <Badge tone="outline" size="xs" mono>
              {mint.program === "spl-token-2022" ? "Token-2022" : "SPL Token"}
            </Badge>
          }
        />
        <div className="mt-2.5 space-y-1.5">
          <AuthorityRow label="Mint authority" address={mint.mintAuthority} />
          <AuthorityRow label="Freeze authority" address={mint.freezeAuthority} />
          <div className="flex items-center justify-between px-0.5 text-[10.5px]">
            <span className="text-muted">Supply on-chain</span>
            <span className="num font-mono text-ink">
              {mint.supply === null ? "—" : formatCompact(mint.supply)}{" "}
              <span className="text-dim">· {mint.decimals} decimals</span>
            </span>
          </div>
        </div>

        {mint.warnings.length > 0 || mint.notes.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {mint.warnings.map((warning) => (
              <li key={warning} className="flex items-start gap-1.5 text-[10px] leading-snug text-rose">
                <span aria-hidden className="mt-[5px] size-1 shrink-0 rounded-full bg-rose" />
                {warning}
              </li>
            ))}
            {mint.notes.map((note) => (
              <li key={note} className="flex items-start gap-1.5 text-[10px] leading-snug text-muted">
                <span aria-hidden className="mt-[5px] size-1 shrink-0 rounded-full bg-dim" />
                {note}
              </li>
            ))}
          </ul>
        ) : null}

        {holders ? (
          <Suspense fallback={<HoldersLoading />}>
            <HoldersList holders={holders} />
          </Suspense>
        ) : null}

        <p className="num mt-2.5 font-mono text-[9.5px] text-dim">
          {mint.slot === null ? "" : `slot ${formatInt(mint.slot)} · `}
          {formatScanTime(mint.fetchedAt)}
        </p>
      </div>
    </Card>
  );
}

function HoldersLoading() {
  return (
    <div className="mt-3 border-t border-line pt-2.5" role="status">
      <span className="text-[10.5px] font-medium text-ink">Largest token accounts</span>
      <p className="mt-0.5 text-[9.5px] leading-snug text-dim">Reading from the Solana blockchain…</p>
      <div className="mt-1.5 space-y-1.5" aria-hidden>
        {[0, 1, 2].map((row) => (
          <div key={row} className="h-1 animate-pulse rounded-full bg-glass/[0.06]" />
        ))}
      </div>
    </div>
  );
}

function HoldersList({ holders: pending }: { holders: Promise<LargestAccounts | null> }) {
  const holders = use(pending);
  if (!holders || holders.accounts.length === 0) {
    return (
      <p className="mt-3 border-t border-line pt-2.5 text-[9.5px] leading-snug text-dim">
        Largest token accounts could not be read right now. Reload the page to try again.
      </p>
    );
  }
  return (
    <div className="mt-3 border-t border-line pt-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10.5px] font-medium text-ink">Largest token accounts</span>
        <span className="num font-mono text-[10px] text-muted">top 10: {share(holders.top10Pct)}</span>
      </div>
      <p className="mt-0.5 text-[9.5px] leading-snug text-dim">
        Includes liquidity pools, exchanges and burn addresses, so a high share is not always one owner.
      </p>
      <ol className="mt-1.5 space-y-1">
        {holders.accounts.map((account, index) => (
          <li key={account.address} className="flex items-center gap-2">
            <span className="num w-3.5 shrink-0 text-right font-mono text-[9.5px] text-dim">{index + 1}</span>
            <AddressLink address={account.address} label={`Token account ${index + 1}`} />
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-glass/[0.06]">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-brand),var(--color-cyan))]"
                style={{ width: `${Math.min(100, account.sharePct ?? 0)}%` }}
              />
            </div>
            <span className={cn("num w-12 shrink-0 text-right font-mono text-[10px]", account.sharePct === null ? "text-dim" : "text-ink")}>
              {share(account.sharePct)}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
