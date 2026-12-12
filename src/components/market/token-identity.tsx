"use client";

import { CopyButton } from "@/components/ui/copy-button";
import { shortAddress } from "@/lib/format";
import { copyTarget, TOKENIZED_KIND_LABEL, type IdentitySource, type TokenizedAsset } from "@/lib/identity";
import { cn } from "@/lib/utils";

/**
 * A token's address with a copy icon. Lists show it shortened (full text on
 * hover); the token page shows it in full. When the copied value is not the
 * token's own Solana mint (native SOL, a token without a Solana mint, the
 * simulated dataset), a warning says what it is, and the copy still works.
 */
export function MintLine({
  token,
  symbol,
  variant = "short",
  className,
  textOnPhone = true,
  onchainProgram = null,
}: {
  token: IdentitySource;
  symbol: string;
  variant?: "short" | "full";
  className?: string;
  /** False: below the sm breakpoint only the copy icon shows (tight rows). */
  textOnPhone?: boolean;
  /** Token page: the program that owns the mint account, when the blockchain answered. */
  onchainProgram?: "spl-token" | "spl-token-2022" | null;
}) {
  const target = copyTarget(token);
  if (!target) return null;
  const label = `Copy ${symbol} ${target.what}`;
  // In lists, the simulated dataset's warning lives in the hover text only (the page is labelled simulated).
  const tag =
    target.what === "mint" ? null : target.what === "wrapped SOL mint" ? "native SOL · wSOL" : "no Solana mint";

  if (variant === "full") {
    return (
      <div className={cn("min-w-0", className)}>
        {target.warning ? (
          <p className="mb-1 flex items-start gap-1.5 text-[10.5px] leading-snug text-amber" role="note">
            <span aria-hidden>⚠</span>
            <span>{target.warning}</span>
          </p>
        ) : null}
        <div className="flex min-w-0 items-center gap-1">
          <span className="text-[9.5px] uppercase tracking-[0.12em] text-dim">{target.what === "CoinGecko id" ? "id" : target.what}</span>
          <span className="num min-w-0 break-all font-mono text-[11px] text-muted">{target.value}</span>
          <CopyButton text={target.value} label={label} />
          {onchainProgram && target.what === "mint" ? (
            <span
              className="shrink-0 rounded bg-mint/10 px-1 text-[9px] font-medium text-mint ring-1 ring-inset ring-mint/25"
              title={`Read from the Solana blockchain: this address is a token mint of the ${onchainProgram === "spl-token-2022" ? "Token-2022" : "SPL Token"} program. It says the address is real, not that the token is safe.`}
            >
              ✓ on-chain
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1", className)}>
      {tag ? (
        <span className={cn("shrink-0 text-[9px] font-medium text-amber", !textOnPhone && "hidden sm:inline")} title={target.warning ?? undefined}>
          {tag}
        </span>
      ) : null}
      <span
        className={cn("num truncate font-mono text-[9.5px] text-dim", !textOnPhone && "hidden sm:inline")}
        title={target.warning ? `${target.value} · ${target.warning}` : target.value}
      >
        {target.what === "CoinGecko id" ? target.value : shortAddress(target.value)}
      </span>
      <CopyButton text={target.value} label={label} className="-my-1" />
    </span>
  );
}

/** "×2" next to a symbol another listed token also uses. */
export function SharedSymbolBadge({ symbol, count }: { symbol: string; count: number | undefined }) {
  if (!count || count < 2) return null;
  return (
    <span
      className="num shrink-0 rounded bg-amber/10 px-1 font-mono text-[9px] font-medium text-amber ring-1 ring-inset ring-amber/25"
      title={`${count} listed tokens use the symbol ${symbol}. Tell them apart by the mint address.`}
      aria-label={`${count} listed tokens use the symbol ${symbol}`}
    >
      ×{count}
    </span>
  );
}

/** "Backpack" chip for a tokenized stock or fund; the hover text says what it is. */
export function IssuerChip({ asset, className }: { asset: TokenizedAsset; className?: string }) {
  return (
    <span
      className={cn("shrink-0 rounded bg-glass/[0.06] px-1 text-[9px] font-medium text-muted ring-1 ring-inset ring-line", className)}
      title={`${TOKENIZED_KIND_LABEL[asset.kind]} of ${asset.underlying}, issued by ${asset.issuer}`}
    >
      {asset.issuer}
    </span>
  );
}
