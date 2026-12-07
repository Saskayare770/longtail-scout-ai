import { safeImageUrl } from "@/lib/data/coingecko/images";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { emptyRisk, toNumber, type LiveTokenSnapshot } from "@/lib/data/coingecko/normalize";
import { computeScore, listingScoreInput } from "@/lib/score";
import type { ListingSource, NewListing, TokenLink } from "@/lib/types";

/**
 * Pure normalisers for DexScreener responses and the "New on Solana" feed.
 * Untrusted strings (URLs, descriptions) are sanitised; missing numbers stay
 * null; nothing is invented.
 */

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function positive(value: unknown): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function nonNegative(value: unknown): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function httpsUrl(value: unknown): URL | null {
  const text = asString(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Upper bound for plausible timestamps (2100-01-01): anything later is treated as unknown. */
const MAX_TIMESTAMP_MS = 4_102_444_800_000;

/** Epoch milliseconds → ISO string; null for missing, non-positive or out-of-range values. */
function isoFromMs(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0 || ms >= MAX_TIMESTAMP_MS) return null;
  return new Date(ms).toISOString();
}

/** Plain text, collapsed whitespace, tags removed, capped. */
function plainText(value: unknown, max: number): string | null {
  const text = asString(value);
  if (!text) return null;
  const clean = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : null;
}

// ---------------------------------------------------------------- links

interface Platform {
  label: string;
  /** Names DexScreener uses for the platform in `type` / `platform` / `label`. */
  kinds: readonly string[];
  /** Registrable hosts; "www." and "mobile." variants are accepted too. */
  hosts: readonly string[];
  /** Canonical URL for a bare handle, when the platform has one. */
  fromHandle?: (handle: string) => string;
}

const PLATFORMS: readonly Platform[] = [
  { label: "X / Twitter", kinds: ["twitter", "x"], hosts: ["x.com", "twitter.com"], fromHandle: (handle) => `https://x.com/${handle}` },
  { label: "Telegram", kinds: ["telegram"], hosts: ["t.me", "telegram.me"], fromHandle: (handle) => `https://t.me/${handle}` },
  { label: "Discord", kinds: ["discord"], hosts: ["discord.gg", "discord.com"] },
  { label: "TikTok", kinds: ["tiktok"], hosts: ["tiktok.com"] },
  { label: "Instagram", kinds: ["instagram"], hosts: ["instagram.com"] },
  { label: "YouTube", kinds: ["youtube"], hosts: ["youtube.com", "youtu.be"] },
];

function platformForHost(url: URL): Platform | undefined {
  const host = url.hostname.toLowerCase();
  return PLATFORMS.find((platform) =>
    platform.hosts.some((known) => host === known || host === `www.${known}` || host === `mobile.${known}`),
  );
}

/**
 * One link from DexScreener's various shapes ({label,url}, {type,url},
 * {platform,handle}); https only. The label comes from the URL's real host,
 * never from upstream text: a link that claims to be X or Telegram but points
 * elsewhere is dropped, and every other link is labelled "Website".
 */
export function linkFrom(raw: unknown): TokenLink | null {
  const item = asRecord(raw);
  if (!item) return null;
  const kind = (asString(item.type) ?? asString(item.platform) ?? asString(item.label) ?? "website").toLowerCase();
  const claimed = PLATFORMS.find((platform) => platform.kinds.includes(kind));
  let url = httpsUrl(item.url);
  if (!url) {
    const handle = asString(item.handle);
    if (handle && /^[A-Za-z0-9_]{1,32}$/.test(handle) && claimed?.fromHandle) url = new URL(claimed.fromHandle(handle));
  }
  if (!url || url.username || url.password) return null;
  const actual = platformForHost(url);
  if (claimed && claimed !== actual) return null;
  return { label: actual?.label ?? "Website", url: url.toString() };
}

export function dedupeLinks(links: Array<TokenLink | null>, max = 6): TokenLink[] {
  const seen = new Set<string>();
  const out: TokenLink[] = [];
  for (const link of links) {
    if (!link || seen.has(link.url)) continue;
    seen.add(link.url);
    out.push(link);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------- profiles

export interface DexProfile {
  address: string;
  source: Exclude<ListingSource, "new_pool">;
  icon: string | null;
  description: string | null;
  links: TokenLink[];
  /** Total boosts bought (paid promotion), when the source is "boosted". */
  boostAmount: number | null;
}

/** /token-profiles/latest/v1, /token-boosts/latest/v1, /community-takeovers/latest/v1 → Solana entries. */
export function dexProfilesFrom(body: unknown, source: DexProfile["source"]): DexProfile[] {
  if (!Array.isArray(body)) return [];
  const out: DexProfile[] = [];
  for (const raw of body) {
    const item = asRecord(raw);
    const address = asString(item?.tokenAddress);
    if (!item || item.chainId !== "solana" || !address || !isSolanaAddress(address)) continue;
    out.push({
      address,
      source,
      icon: safeImageUrl(item.icon),
      description: plainText(item.description, 400),
      links: dedupeLinks(Array.isArray(item.links) ? item.links.map(linkFrom) : []),
      boostAmount: source === "boosted" ? positive(item.totalAmount ?? item.amount) : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------- pairs

export interface DexPair {
  address: string;
  symbol: string | null;
  name: string | null;
  quoteSymbol: string | null;
  dexId: string | null;
  url: string | null;
  imageUrl: string | null;
  priceUsd: number | null;
  change5m: number | null;
  change1h: number | null;
  change24h: number | null;
  volume1h: number | null;
  volume24h: number | null;
  liquidityUsd: number | null;
  fdv: number | null;
  marketCap: number | null;
  createdAt: string | null;
  buys1h: number | null;
  sells1h: number | null;
  links: TokenLink[];
}

/** /tokens/v1/solana/{addresses} → the most liquid Solana pair per base token. */
export function dexPairsByToken(body: unknown): Map<string, DexPair> {
  const best = new Map<string, DexPair>();
  if (!Array.isArray(body)) return best;
  for (const raw of body) {
    const pair = asRecord(raw);
    const base = asRecord(pair?.baseToken);
    const quote = asRecord(pair?.quoteToken);
    const address = asString(base?.address);
    if (!pair || pair.chainId !== "solana" || !address || !isSolanaAddress(address)) continue;
    const info = asRecord(pair.info);
    const change = asRecord(pair.priceChange);
    const volume = asRecord(pair.volume);
    const txns1h = asRecord(asRecord(pair.txns)?.h1);
    const created = toNumber(pair.pairCreatedAt);
    const url = httpsUrl(pair.url);
    const candidate: DexPair = {
      address,
      symbol: asString(base?.symbol),
      name: asString(base?.name),
      quoteSymbol: asString(quote?.symbol),
      dexId: asString(pair.dexId),
      url: url && (url.hostname === "dexscreener.com" || url.hostname.endsWith(".dexscreener.com")) ? url.toString() : null,
      imageUrl: safeImageUrl(info?.imageUrl),
      priceUsd: positive(pair.priceUsd),
      change5m: toNumber(change?.m5),
      change1h: toNumber(change?.h1),
      change24h: toNumber(change?.h24),
      volume1h: nonNegative(volume?.h1),
      volume24h: nonNegative(volume?.h24),
      liquidityUsd: nonNegative(asRecord(pair.liquidity)?.usd),
      fdv: positive(pair.fdv),
      marketCap: positive(pair.marketCap),
      createdAt: isoFromMs(created),
      buys1h: nonNegative(txns1h?.buys),
      sells1h: nonNegative(txns1h?.sells),
      links: dedupeLinks([
        ...(Array.isArray(info?.websites) ? info.websites.map((site) => linkFrom({ type: "website", ...asRecord(site) })) : []),
        ...(Array.isArray(info?.socials) ? info.socials.map(linkFrom) : []),
      ]),
    };
    const existing = best.get(address);
    if (!existing || (candidate.liquidityUsd ?? -1) > (existing.liquidityUsd ?? -1)) best.set(address, candidate);
  }
  return best;
}

/**
 * A token snapshot built from a DexScreener pair, for mints CoinGecko has not
 * indexed yet. Market figures only: holders, age and every security check stay
 * unknown, so the token can never look safer than the data allows.
 */
export function snapshotFromDexPair(pair: DexPair, asOf: string): LiveTokenSnapshot {
  const symbol = pair.symbol ?? pair.address.slice(0, 4);
  return {
    address: pair.address,
    symbol,
    name: pair.name ?? symbol,
    imageUrl: pair.imageUrl,
    profile: { categories: [], description: null, coingeckoId: null },
    topPool: {
      address: "",
      name: pair.quoteSymbol ? `${symbol.toUpperCase()} / ${pair.quoteSymbol}` : symbol.toUpperCase(),
      dex: pair.dexId,
      createdAt: pair.createdAt,
    },
    metrics: {
      price: pair.priceUsd,
      change1h: pair.change1h,
      change24h: pair.change24h,
      change7d: null,
      marketCap: pair.marketCap,
      fdv: pair.fdv,
      volume24h: pair.volume24h,
      liquidity: pair.liquidityUsd,
      holders: null,
      ageDays: null,
    },
    risk: emptyRisk(),
    source: "coingecko",
    asOf,
  };
}

// ---------------------------------------------------------------- feed

export interface ListingInputs {
  /** CoinGecko /onchain/networks/solana/new_pools, normalised with normalizePoolList. */
  newPools: LiveTokenSnapshot[];
  profiles: DexProfile[];
  pairs: Map<string, DexPair>;
  fetchedAt: string;
}

const MAX_LISTINGS = 150;

/** Merges every source into one feed: newest first, each token once, every reason it is listed kept. */
export function buildListings(inputs: ListingInputs): NewListing[] {
  const addresses = new Set<string>();
  const sources = new Map<string, Set<ListingSource>>();
  const add = (address: string, source: ListingSource) => {
    addresses.add(address);
    sources.set(address, (sources.get(address) ?? new Set()).add(source));
  };
  // A token can appear on several new-pool pages: keep its most liquid pool.
  const pools = new Map<string, LiveTokenSnapshot>();
  for (const snapshot of inputs.newPools) {
    add(snapshot.address, "new_pool");
    const known = pools.get(snapshot.address);
    if (!known || (snapshot.metrics.liquidity ?? -1) > (known.metrics.liquidity ?? -1)) pools.set(snapshot.address, snapshot);
  }
  const profileInfo = new Map<string, DexProfile>();
  for (const profile of inputs.profiles) {
    add(profile.address, profile.source);
    const known = profileInfo.get(profile.address);
    profileInfo.set(profile.address, {
      ...(known ?? profile),
      icon: known?.icon ?? profile.icon,
      description: known?.description ?? profile.description,
      links: dedupeLinks([...(known?.links ?? []), ...profile.links]),
      boostAmount: profile.boostAmount ?? known?.boostAmount ?? null,
    });
  }

  const listings: NewListing[] = [];
  for (const address of addresses) {
    const pool = pools.get(address);
    const pair = inputs.pairs.get(address);
    const profile = profileInfo.get(address);
    const symbol = (pair?.symbol ?? pool?.symbol ?? address.slice(0, 4)).toUpperCase().slice(0, 12);
    const price = pair?.priceUsd ?? pool?.metrics.price ?? null;
    const change1h = pair?.change1h ?? pool?.metrics.change1h ?? null;
    const change24h = pair?.change24h ?? pool?.metrics.change24h ?? null;
    const marketCap = pair?.marketCap ?? pool?.metrics.marketCap ?? null;
    const volume24h = pair?.volume24h ?? pool?.metrics.volume24h ?? null;
    const liquidity = pair?.liquidityUsd ?? pool?.metrics.liquidity ?? null;
    listings.push({
      address,
      symbol,
      name: pair?.name ?? pool?.name ?? symbol,
      image: pair?.imageUrl ?? profile?.icon ?? safeImageUrl(pool?.imageUrl),
      dex: pair?.dexId ?? pool?.topPool?.dex ?? null,
      pairUrl: pair?.url ?? `https://dexscreener.com/solana/${address}`,
      // A new pool's age is only the token's age when the token is new too: coins already on
      // CoinGecko's index are older than their newest pool, so their age stays unknown.
      createdAt: pair?.createdAt ?? (pool && !pool.profile.coingeckoId ? (pool.topPool?.createdAt ?? null) : null),
      price,
      change5m: pair?.change5m ?? null,
      change1h,
      change24h,
      liquidity,
      marketCap,
      fdv: pair?.fdv ?? pool?.metrics.fdv ?? null,
      volume1h: pair?.volume1h ?? null,
      volume24h,
      buys1h: pair?.buys1h ?? null,
      sells1h: pair?.sells1h ?? null,
      sources: [...(sources.get(address) ?? [])],
      boostAmount: profile?.boostAmount ?? null,
      links: dedupeLinks([...(profile?.links ?? []), ...(pair?.links ?? []), { label: "Solscan", url: `https://solscan.io/token/${address}` }]),
      description: profile?.description ?? null,
      dataAsOf: inputs.fetchedAt,
      score: computeScore(listingScoreInput({ price, change1h, change24h, marketCap, volume24h, liquidity }), {
        now: inputs.fetchedAt,
        asOf: inputs.fetchedAt,
      }),
    });
  }

  return listings
    .sort((a, b) => (b.createdAt ? Date.parse(b.createdAt) : 0) - (a.createdAt ? Date.parse(a.createdAt) : 0))
    .slice(0, MAX_LISTINGS);
}
