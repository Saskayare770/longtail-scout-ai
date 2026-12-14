import { computeScore, riskFor, SECTOR_ACCENT } from "@/lib/score";
import { isSolanaAddress, marketChartPoints, tierFor } from "@/lib/data/coingecko/derive";
import { safeImageUrl } from "@/lib/data/coingecko/images";
import { toNumber } from "@/lib/data/coingecko/normalize";

export { safeImageUrl };
import { isPegged, resample } from "@/lib/selectors";
import type { ChartGranularity, MarketPoint, Sector, Token, TokenLink, TokenProfile } from "@/lib/types";

/**
 * Pure helpers for CoinGecko's coin index (/coins/markets, /coins/list,
 * /coins/{id}). Like the on-chain helpers, nothing is invented: missing
 * values stay null and untrusted strings (URLs, HTML) are sanitised.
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

/** CoinGecko coin ids: lowercase letters, digits and dashes. Checked before any API call. */
const COIN_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;

export function isCoinId(value: string): boolean {
  return COIN_ID.test(value) && !isSolanaAddress(value);
}

function safeHttpsUrl(value: unknown): string | null {
  const text = asString(value);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- mint map

/** /coins/list?include_platform=true → { coinId: solanaMint } for valid Solana mints only. */
export function solanaMintMap(body: unknown): Record<string, string> {
  const map: Record<string, string> = {};
  if (!Array.isArray(body)) return map;
  for (const item of body) {
    const coin = asRecord(item);
    const id = asString(coin?.id);
    const mint = asString(asRecord(coin?.platforms)?.solana);
    if (id && mint && COIN_ID.test(id) && isSolanaAddress(mint)) map[id] = mint;
  }
  return map;
}

// ---------------------------------------------------------------- sectors

/** CoinGecko category ids used to tag sectors, in priority order (first match wins). */
/**
 * CoinGecko categories → sectors, with how many 250-coin pages (by market cap)
 * to read once a day. Global categories cover every chain, so the long tail of
 * a Solana sector sits deep in them; "solana-meme-coins" is Solana-only and
 * read in full. The first category that lists a coin wins.
 */
export const SECTOR_CATEGORIES: ReadonlyArray<readonly [category: string, sector: Sector, pages: number]> = [
  // Most of the smaller listed coins are memes: deep enough to cover the ~3,000-coin list.
  ["solana-meme-coins", "Meme", 12],
  ["meme-token", "Meme", 2],
  ["artificial-intelligence", "AI", 4],
  ["real-world-assets-rwa", "RWA", 2],
  ["depin", "DePIN", 2],
  ["liquid-staking-tokens", "LST", 2],
  ["oracle", "Oracle", 2],
  ["stablecoins", "Payments", 2],
  ["gaming", "Gaming", 2],
  ["non-fungible-tokens-nft", "NFT", 2],
  ["decentralized-finance-defi", "DeFi", 4],
  ["infrastructure", "Infra", 2],
];

/** Membership lists (one /coins/markets result per category) → { coinId: Sector }. */
export function sectorMembership(results: ReadonlyArray<{ sector: Sector; body: unknown }>): Record<string, Sector> {
  const map: Record<string, Sector> = {};
  for (const { sector, body } of results) {
    if (!Array.isArray(body)) continue;
    for (const item of body) {
      const id = asString(asRecord(item)?.id);
      if (id && !(id in map)) map[id] = sector;
    }
  }
  return map;
}

// ---------------------------------------------------------------- tokens

export interface MarketCoinContext {
  /** When this list was fetched (scan time). */
  fetchedAt: string;
  mint: string | null;
  sector: Sector | null;
  /** Pool liquidity from the on-chain endpoints, when available. */
  liquidity: number | null;
  /** Holder count stored by the token-facts refresh (src/lib/data/facts), when known. */
  holders?: number | null;
  /** Days since the coin's first market price (token-facts refresh), when known. */
  ageDays?: number | null;
  /** False leaves the score's written explanations out (list builds; see ScoreOptions.explain). Default true. */
  explainScore?: boolean;
}

const LIST_RISK_NOTE = "Security checks not loaded in the list — open the token page to run them";

/**
 * `value` rounded to `digits` significant digits, like Number(value.toPrecision(digits)) for the positive
 * prices sparklines hold, without building a string per point (a list build rounds ~84,000 of them).
 */
export function roundSignificant(value: number, digits: number): number {
  if (value === 0 || !Number.isFinite(value)) return value;
  const exponent = Math.floor(Math.log10(Math.abs(value))) - (digits - 1);
  // Divide or multiply by an exact power of ten, so the result is the closest double to the rounded decimal.
  return exponent >= 0
    ? Math.round(value / 10 ** exponent) * 10 ** exponent
    : Math.round(value * 10 ** -exponent) / 10 ** -exponent;
}

/** One /coins/markets row → Token. Returns null for rows without a usable id. */
export function tokenFromMarketCoin(row: unknown, context: MarketCoinContext): Token | null {
  const coin = asRecord(row);
  const id = asString(coin?.id);
  if (!coin || !id || !COIN_ID.test(id)) return null;
  const symbol = (asString(coin.symbol) ?? id).toUpperCase().slice(0, 12);
  const sector = context.sector ?? "Other";
  const marketCap = positive(coin.market_cap);
  const fdv = positive(coin.fully_diluted_valuation);
  const volume24h = nonNegative(coin.total_volume);
  const price = positive(coin.current_price);
  const change1h = toNumber(coin.price_change_percentage_1h_in_currency);
  const change24h = toNumber(coin.price_change_percentage_24h_in_currency ?? coin.price_change_percentage_24h);
  const change7d = toNumber(coin.price_change_percentage_7d_in_currency);
  const lastUpdated = asString(coin.last_updated);
  const dataAsOf = lastUpdated && Number.isFinite(Date.parse(lastUpdated)) ? new Date(lastUpdated).toISOString() : context.fetchedAt;
  const sparkRaw = asRecord(coin.sparkline_in_7d)?.price;
  const spark = Array.isArray(sparkRaw) ? sparkRaw.map(positive).filter((value): value is number => value !== null) : [];
  const rank = toNumber(coin.market_cap_rank);

  const metrics = {
    price,
    change1h,
    change24h,
    change7d,
    marketCap,
    fdv,
    volume24h,
    liquidity: context.liquidity,
    holders: context.holders ?? null,
    ageDays: context.ageDays ?? null,
    socialVelocity: null,
    safetyFlags: 0,
    turnover: volume24h !== null && marketCap !== null ? volume24h / marketCap : null,
  };
  const unchecked = 4; // mint authority, freeze authority, honeypot, holder concentration
  return {
    id,
    slug: id,
    symbol,
    name: asString(coin.name) ?? symbol,
    chain: "solana",
    sector,
    tier: tierFor(marketCap, fdv),
    accent: SECTOR_ACCENT[sector],
    image: safeImageUrl(coin.image),
    coingeckoId: id,
    marketCapRank: rank !== null && rank > 0 ? Math.round(rank) : null,
    metrics,
    sparkline: spark.length >= 2 ? resample(spark, 28).map((value) => roundSignificant(value, 4)) : null,
    score: computeScore(
      { price, change1h, change24h, change7d, marketCap, volume24h, liquidity: context.liquidity },
      { now: context.fetchedAt, asOf: dataAsOf, explain: context.explainScore },
    ),
    risk: riskFor(0, unchecked),
    riskUnknown: unchecked,
    riskNotes: [LIST_RISK_NOTE],
    source: "coingecko",
    dataAsOf,
    tags: [],
    description: "",
    mint: context.mint ?? "",
    pool: "—",
    verified: true,
    listedAt: "",
  };
}

// ---------------------------------------------------------------- top coins (all chains)

/** How many of the market's largest coins the Bubbles screen adds (BTC, ETH, BNB, XRP, SOL, …). */
export const TOP_COINS = 10;

/**
 * A top coin must really trade: at least this much 24h volume (USD). Leaves out coins that are big only on
 * paper, such as tokenized loans (Figure Heloc: $29B "market cap", $2M a day) and rarely traded exchange tokens.
 */
export const TOP_COIN_MIN_VOLUME = 50_000_000;

/** A copy of another coin: wrapped, staked, bridged or pegged to it (WBTC, stETH, cbBTC, "Binance Bridged USDT"). */
const DERIVATIVE_NAME = /\b(wrapped|staked|restaked|bridged|liquid staking|peg)\b/i;

/**
 * The largest coins by market cap across all chains, from one /coins/markets page ordered by market cap:
 * stablecoins and other pegged tokens left out (`isPegged`), and so are coins trading under
 * TOP_COIN_MIN_VOLUME a day and copies of a coin already picked or a wrapped, staked or bridged version (by
 * name, or a symbol that contains a picked coin's symbol, such as WBTC, cbBTC, wstETH or BTCB). Keeps the
 * input order (largest first).
 */
export function pickTopCoins<T extends Pick<Token, "symbol" | "name" | "metrics">>(coins: readonly T[], count = TOP_COINS): T[] {
  const picked: T[] = [];
  for (const coin of coins) {
    if (picked.length >= count) break;
    const volume = coin.metrics.volume24h;
    if (volume === null || volume < TOP_COIN_MIN_VOLUME) continue;
    if (isPegged(coin) || DERIVATIVE_NAME.test(coin.name)) continue;
    const symbol = coin.symbol.toUpperCase();
    // A copy's symbol contains the original's (WBTC, cbBTC, BTCB); one- and two-letter symbols are too short to tell.
    if (picked.some((other) => other.symbol.length >= 3 && symbol.includes(other.symbol.toUpperCase()))) continue;
    picked.push(coin);
  }
  return picked;
}

// ---------------------------------------------------------------- coin detail

/**
 * Plain text from CoinGecko's HTML descriptions. `&amp;` is decoded last, so
 * an escaped entity such as "&amp;lt;" stays the literal text "&lt;" instead of
 * being unescaped twice into "<". (The result is always rendered as text.)
 */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function usd(record: unknown): number | null {
  return toNumber(asRecord(record)?.usd);
}

function usdDate(record: unknown): string | null {
  const text = asString(asRecord(record)?.usd);
  return text && Number.isFinite(Date.parse(text)) ? new Date(text).toISOString() : null;
}

export interface CoinDetail {
  /** A /coins/markets-shaped row built from the detail's market data, for tokenFromMarketCoin. */
  marketRow: Json;
  mint: string | null;
  /** When there is no Solana mint: the first contract CoinGecko lists on another chain. */
  otherContract: { chain: string; address: string } | null;
  profile: TokenProfile;
}

const PLATFORM_KEY = /^[a-z0-9-]{1,40}$/;
const CONTRACT_TEXT = /^[A-Za-z0-9._:-]{4,128}$/;

/** "binance-smart-chain" → "Binance Smart Chain". */
function chainName(key: string): string {
  return key.split("-").map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word)).join(" ");
}

function otherContractOf(platforms: Json | null): { chain: string; address: string } | null {
  for (const [key, value] of Object.entries(platforms ?? {})) {
    const address = asString(value);
    if (key !== "solana" && PLATFORM_KEY.test(key) && address && CONTRACT_TEXT.test(address)) return { chain: chainName(key), address };
  }
  return null;
}

/** /coins/{id} → market row, Solana mint and the About profile. */
export function coinDetailFrom(body: unknown): CoinDetail | null {
  const coin = asRecord(body);
  const id = asString(coin?.id);
  if (!coin || !id || !COIN_ID.test(id)) return null;
  const md = asRecord(coin.market_data) ?? {};
  const links = asRecord(coin.links) ?? {};
  const mintRaw = asString(asRecord(coin.platforms)?.solana);
  const mint = mintRaw && isSolanaAddress(mintRaw) ? mintRaw : null;

  const out: TokenLink[] = [];
  const homepage = Array.isArray(links.homepage) ? links.homepage.map(safeHttpsUrl).find(Boolean) : null;
  if (homepage) out.push({ label: "Website", url: homepage });
  const twitter = asString(links.twitter_screen_name);
  if (twitter && /^[A-Za-z0-9_]{1,15}$/.test(twitter)) out.push({ label: "X / Twitter", url: `https://x.com/${twitter}` });
  const telegram = asString(links.telegram_channel_identifier);
  if (telegram && /^[A-Za-z0-9_]{3,64}$/.test(telegram)) out.push({ label: "Telegram", url: `https://t.me/${telegram}` });
  const reddit = safeHttpsUrl(links.subreddit_url);
  const redditHost = reddit ? new URL(reddit).hostname : "";
  if (reddit && (redditHost === "reddit.com" || redditHost.endsWith(".reddit.com"))) out.push({ label: "Reddit", url: reddit });
  const github = Array.isArray(asRecord(links.repos_url)?.github)
    ? (asRecord(links.repos_url)?.github as unknown[]).map(safeHttpsUrl).find((url) => url && new URL(url).hostname === "github.com")
    : null;
  if (github) out.push({ label: "GitHub", url: github });
  if (mint) out.push({ label: "Chart", url: `https://dexscreener.com/solana/${mint}` });
  if (mint) out.push({ label: "Solscan", url: `https://solscan.io/token/${mint}` });
  out.push({ label: "Market page", url: `https://www.coingecko.com/en/coins/${id}` });

  const description = asString(asRecord(coin.description)?.en);
  const genesis = asString(coin.genesis_date);
  const profile: TokenProfile = {
    description: description ? plainText(description).slice(0, 1200) || null : null,
    links: out,
    categories: Array.isArray(coin.categories)
      ? coin.categories.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, 8)
      : [],
    ath: usd(md.ath),
    athDate: usdDate(md.ath_date),
    athChangePct: usd(md.ath_change_percentage),
    atl: usd(md.atl),
    atlDate: usdDate(md.atl_date),
    circulatingSupply: positive(md.circulating_supply),
    totalSupply: positive(md.total_supply),
    maxSupply: positive(md.max_supply),
    change30d: toNumber(md.price_change_percentage_30d),
    change1y: toNumber(md.price_change_percentage_1y),
    genesisDate: genesis && Number.isFinite(Date.parse(genesis)) ? genesis : null,
  };

  const image = asRecord(coin.image);
  const marketRow: Json = {
    id,
    symbol: coin.symbol,
    name: coin.name,
    image: image?.small ?? image?.large ?? image?.thumb,
    current_price: usd(md.current_price),
    market_cap: usd(md.market_cap),
    fully_diluted_valuation: usd(md.fully_diluted_valuation),
    total_volume: usd(md.total_volume),
    market_cap_rank: md.market_cap_rank ?? coin.market_cap_rank,
    price_change_percentage_1h_in_currency: usd(md.price_change_percentage_1h_in_currency),
    price_change_percentage_24h_in_currency: usd(md.price_change_percentage_24h_in_currency),
    price_change_percentage_7d_in_currency: usd(md.price_change_percentage_7d_in_currency),
    last_updated: md.last_updated ?? coin.last_updated,
  };
  return { marketRow, mint, otherContract: mint ? null : otherContractOf(asRecord(coin.platforms)), profile };
}

// ---------------------------------------------------------------- charts

function everyNth<T>(items: T[], n: number): T[] {
  if (n <= 1) return items;
  return items.filter((_, index) => (items.length - 1 - index) % n === 0);
}

/** Coin chart windows: 24H from 1-day data, 7D from 7-day hourly, 30D/90D from 90-day daily. */
export function coinChartWindows(day1: unknown, day7: unknown, day90: unknown): Partial<Record<ChartGranularity, MarketPoint[]>> {
  const intraday = marketChartPoints(day1, "hour");
  const hourly = marketChartPoints(day7, "hour");
  const daily = marketChartPoints(day90, "day");
  const windows: Partial<Record<ChartGranularity, MarketPoint[]>> = {};
  if (intraday.length >= 2) windows["24H"] = everyNth(intraday, Math.max(1, Math.round(intraday.length / 48)));
  // Without a 1-day series (saves one call per coin page), the last 24 hourly points form the 24H window.
  else if (hourly.length >= 2) windows["24H"] = hourly.slice(-25);
  if (hourly.length >= 2) windows["7D"] = everyNth(hourly, 3);
  if (daily.length >= 2) {
    windows["30D"] = daily.slice(-31);
    windows["90D"] = daily.slice(-91);
  }
  return windows;
}
