import type { LargestAccounts, OnchainMint, SolanaNetworkStatus, TokenAccountShare } from "@/lib/types";

/**
 * Pure parsers for Solana JSON-RPC answers (`jsonParsed` encoding).
 *
 * Rules, as for the other sources: anything malformed or missing becomes
 * null (never 0), and an account that is not a token mint is not a mint.
 * Token-2022 extensions are read only from the chain's own parsed state;
 * creator-written metadata (name, symbol, URI) is ignored.
 */

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const UNSIGNED = /^\d{1,40}$/;

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonNegativeInt(value: unknown): number | null {
  const number = finite(value);
  return number !== null && Number.isInteger(number) && number >= 0 ? number : null;
}

/** An address, null for "none", undefined when the value is neither (malformed). */
function authority(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && ADDRESS.test(value) ? value : undefined;
}

function address(value: unknown): string | null {
  return typeof value === "string" && ADDRESS.test(value) ? value : null;
}

/** Slot from an RPC `context`, when present. */
function slotOf(result: Json | null): number | null {
  return nonNegativeInt(record(result?.context)?.slot);
}

/** Whole tokens from base units (display precision; exact values stay in the raw string). */
export function toUiAmount(raw: string, decimals: number): number | null {
  if (!UNSIGNED.test(raw)) return null;
  const value = Number(raw) / 10 ** decimals;
  return Number.isFinite(value) ? value : null;
}

/** `part / whole` in percent with four decimals, computed on integers; null when the whole is 0. */
export function sharePct(part: string, whole: string): number | null {
  if (!UNSIGNED.test(part) || !UNSIGNED.test(whole)) return null;
  const total = BigInt(whole);
  if (total === BigInt(0)) return null;
  return Number((BigInt(part) * BigInt(1_000_000)) / total) / 10_000;
}

function percentText(basisPoints: number): string {
  return `${Number((basisPoints / 100).toFixed(2))}%`;
}

/** Token-2022 extensions that matter to a holder: confirmed risks (warnings) and settings worth knowing (notes). */
function readExtensions(list: unknown): { warnings: string[]; notes: string[] } {
  const warnings: string[] = [];
  const notes: string[] = [];
  if (!Array.isArray(list)) return { warnings, notes };
  for (const item of list) {
    const entry = record(item);
    const name = typeof entry?.extension === "string" ? entry.extension : "";
    const state = record(entry?.state) ?? {};
    switch (name) {
      case "transferFeeConfig": {
        const newer = nonNegativeInt(record(state.newerTransferFee)?.transferFeeBasisPoints);
        if (newer !== null && newer > 0) warnings.push(`Transfer fee of ${percentText(newer)} on every transfer`);
        else if (authority(state.transferFeeConfigAuthority)) notes.push("A transfer fee can be switched on (currently 0%)");
        break;
      }
      case "permanentDelegate":
        if (authority(state.delegate)) warnings.push("Permanent delegate: one address can move or burn anyone's tokens");
        break;
      case "transferHook":
        if (authority(state.programId)) warnings.push("Transfer hook: a program runs on every transfer and can block sells");
        else if (authority(state.authority)) notes.push("A transfer hook program can be added later");
        break;
      case "defaultAccountState":
        if (state.accountState === "frozen") warnings.push("New token accounts start frozen");
        break;
      case "nonTransferable":
        warnings.push("Tokens cannot be transferred");
        break;
      case "pausableConfig":
        if (state.paused === true) warnings.push("Transfers are paused");
        else if (authority(state.authority)) notes.push("Transfers can be paused by an authority");
        break;
      case "mintCloseAuthority":
        if (authority(state.closeAuthority)) notes.push("The mint account can be closed by an authority");
        break;
      case "confidentialTransferMint":
        notes.push("Confidential transfers are enabled: some balances can be hidden");
        break;
      case "interestBearingConfig":
      case "scaledUiAmountConfig":
        if (!notes.includes("Balances shown in wallets are scaled by a rate or multiplier")) {
          notes.push("Balances shown in wallets are scaled by a rate or multiplier");
        }
        break;
      default:
        break;
    }
  }
  return { warnings, notes };
}

/**
 * A mint account from `getAccountInfo` (jsonParsed). Null when the account
 * does not exist, is not owned by a token program, is not a mint, or is
 * malformed.
 */
export function parseMintAccount(mint: string, result: unknown, fetchedAt: string): OnchainMint | null {
  const root = record(result);
  const value = record(root?.value);
  if (!value) return null;
  const owner = value.owner;
  const program = owner === TOKEN_PROGRAM ? "spl-token" : owner === TOKEN_2022_PROGRAM ? "spl-token-2022" : null;
  if (!program) return null;
  const parsed = record(record(value.data)?.parsed);
  if (parsed?.type !== "mint") return null;
  const info = record(parsed.info);
  if (!info || info.isInitialized !== true) return null;
  const mintAuthority = authority(info.mintAuthority);
  const freezeAuthority = authority(info.freezeAuthority);
  const decimals = nonNegativeInt(info.decimals);
  const supplyRaw = typeof info.supply === "string" && UNSIGNED.test(info.supply) ? info.supply : null;
  if (mintAuthority === undefined || freezeAuthority === undefined || decimals === null || decimals > 255 || supplyRaw === null) {
    return null;
  }
  const extensions = program === "spl-token-2022" ? readExtensions(info.extensions) : { warnings: [], notes: [] };
  return {
    address: mint,
    program,
    mintAuthority,
    freezeAuthority,
    supplyRaw,
    decimals,
    supply: toUiAmount(supplyRaw, decimals),
    warnings: extensions.warnings,
    notes: extensions.notes,
    slot: slotOf(root),
    fetchedAt,
  };
}

/** `getTokenLargestAccounts`: the ten largest accounts with their share of the mint's supply. */
export function parseLargestAccounts(result: unknown, mint: OnchainMint, fetchedAt: string): LargestAccounts | null {
  const root = record(result);
  if (!Array.isArray(root?.value)) return null;
  const accounts: TokenAccountShare[] = [];
  const raws: string[] = [];
  for (const item of root.value) {
    const entry = record(item);
    const account = address(entry?.address);
    const raw = typeof entry?.amount === "string" && UNSIGNED.test(entry.amount) ? entry.amount : null;
    if (!account || raw === null) continue;
    accounts.push({ address: account, amount: toUiAmount(raw, mint.decimals), sharePct: sharePct(raw, mint.supplyRaw) });
    raws.push(raw);
    if (accounts.length === 10) break;
  }
  const top10 = raws.reduce((sum, raw) => sum + BigInt(raw), BigInt(0));
  return {
    accounts,
    top10Pct: accounts.length > 0 ? sharePct(top10.toString(), mint.supplyRaw) : null,
    slot: slotOf(root),
    fetchedAt,
  };
}

/**
 * `getRecentPerformanceSamples` + `getEpochInfo`. Either may be missing
 * (that call failed); null only when neither gave anything usable.
 */
export function parseNetworkStatus(samples: unknown, epochInfo: unknown, fetchedAt: string): SolanaNetworkStatus | null {
  let transactions = 0;
  let seconds = 0;
  let slots = 0;
  let latestSlot: number | null = null;
  if (Array.isArray(samples)) {
    for (const item of samples) {
      const sample = record(item);
      const count = nonNegativeInt(sample?.numNonVoteTransactions);
      const period = nonNegativeInt(sample?.samplePeriodSecs);
      const slotCount = nonNegativeInt(sample?.numSlots);
      if (count === null || period === null || period === 0 || slotCount === null || slotCount === 0) continue;
      transactions += count;
      seconds += period;
      slots += slotCount;
      const slot = nonNegativeInt(sample?.slot);
      if (slot !== null) latestSlot = Math.max(latestSlot ?? 0, slot);
    }
  }
  const tps = seconds > 0 ? transactions / seconds : null;
  const slotTimeMs = slots > 0 ? (seconds * 1000) / slots : null;

  const epoch = record(epochInfo);
  const epochNumber = nonNegativeInt(epoch?.epoch);
  const slotIndex = nonNegativeInt(epoch?.slotIndex);
  const slotsInEpoch = nonNegativeInt(epoch?.slotsInEpoch);
  const absoluteSlot = nonNegativeInt(epoch?.absoluteSlot);
  const blockHeight = nonNegativeInt(epoch?.blockHeight);
  const epochValid = slotIndex !== null && slotsInEpoch !== null && slotsInEpoch > 0 && slotIndex <= slotsInEpoch;
  const epochProgressPct = epochValid ? (slotIndex / slotsInEpoch) * 100 : null;
  const epochEndsInMs = epochValid && slotTimeMs !== null ? (slotsInEpoch - slotIndex) * slotTimeMs : null;

  if (tps === null && epochNumber === null) return null;
  return {
    tps,
    slotTimeMs,
    sampleMinutes: seconds > 0 ? seconds / 60 : null,
    slot: absoluteSlot ?? latestSlot,
    blockHeight,
    epoch: epochNumber,
    epochProgressPct,
    epochEndsInMs,
    fetchedAt,
  };
}
