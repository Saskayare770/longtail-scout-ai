import { SECTOR_ACCENT } from "@/lib/score";
import type { ListToken, OverviewToken, RiskLevel, Sector, TokenMetrics, TokenTier } from "@/lib/types";

/**
 * Compact wire format for the 3,000-token lists the Overview, Explorer,
 * Scanner and Watchlist send to the browser (pure: used on both sides).
 *
 * Plain objects repeat every field name 3,000 times, and a few fields carried
 * most of the weight: 28-point sparklines as long decimals, full logo URLs, ISO
 * timestamps, and values the browser can rebuild. Here the tokens go column by
 * column (a column whose values are all equal is sent once), and:
 *
 * - sparklines become one character a point (63 levels between their low
 *   and high, which stay exact, as do the first and last points, so the
 *   drawn shape and the described trend hold — that is all they are used for);
 * - logos on CoinGecko's image host drop the shared prefix;
 * - times become milliseconds after the earliest one (only canonical ISO
 *   strings, so they decode to the same text);
 * - slug and CoinGecko id equal to the id, the sector's own accent and
 *   turnover equal to volume ÷ market cap are sent as markers and rebuilt.
 *
 * Every other value (prices, market caps, volumes, changes…) is sent exactly
 * as it is, so scores rebuilt in the browser match. `unpack…(pack…(x))` equals
 * `x` except for the sparklines' inner points.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Every row's value, or (`{ c }`) one value all rows share. */
type Column = Json[] | { c: Json };

export interface PackedTokens {
  v: 1;
  /** Number of tokens. */
  n: number;
  /** `dataAsOf` and `scoredAt` are sent as milliseconds after this time. */
  t0: number;
  cols: Record<string, Column>;
}

/** Overview and Watchlist payload (`OverviewToken` fields). */
export type PackedOverview = PackedTokens & { kind: "overview" };
/** Explorer and Scanner payload (`ListToken` fields). */
export type PackedList = PackedTokens & { kind: "list" };

const SAME = 0;
const DERIVED = "=";
const IMAGE_HOST_PREFIX = "https://coin-images.coingecko.com/coins/images/";
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const STEPS = DIGITS.length - 1;
const DIGIT_VALUE = new Int8Array(128).fill(-1);
for (let at = 0; at < DIGITS.length; at += 1) DIGIT_VALUE[DIGITS.charCodeAt(at)] = at;

const METRIC_KEYS = [
  "price",
  "change1h",
  "change24h",
  "change7d",
  "marketCap",
  "fdv",
  "volume24h",
  "liquidity",
  "holders",
  "ageDays",
  "socialVelocity",
  "safetyFlags",
  "turnover",
] as const satisfies readonly (keyof TokenMetrics)[];

// Compile-time check that the list above names every metric.
type MissingMetric = Exclude<keyof TokenMetrics, (typeof METRIC_KEYS)[number]>;
const everyMetric: MissingMetric extends never ? true : never = true;
void everyMetric;

function column(values: Json[]): Column {
  if (values.length === 0) return values;
  const first = JSON.stringify(values[0]);
  return values.every((value) => JSON.stringify(value) === first) ? { c: values[0] } : values;
}

type Reader = (index: number) => Json;

/** Reads one column by row; built once per payload, so a missing column fails before any row is read. */
function reader(cols: Record<string, Column>, key: string): Reader {
  const col = cols[key];
  if (col === undefined) throw new Error(`Packed tokens: column ${key} is missing`);
  if (Array.isArray(col)) return (index) => col[index] ?? null;
  const value = col.c;
  return () => value;
}

/** Decodes each distinct value once (times repeat across thousands of rows). Only for immutable results. */
function cached<T>(read: Reader, decode: (value: Json) => T): (index: number) => T {
  const seen = new Map<Json, T>();
  return (index) => {
    const value = read(index);
    if (seen.has(value)) return seen.get(value) as T;
    const out = decode(value);
    seen.set(value, out);
    return out;
  };
}

/**
 * A sparkline as "low~high~first~last~steps": one character a point, each the
 * point's level between low and high in 63 steps (a sparkline is about 30px
 * tall), with the first and last points exact so the trend reads the same.
 */
export function packSparkline(data: readonly number[] | null): string | null {
  if (!data || data.length < 2 || !data.every(Number.isFinite)) return null;
  const low = Math.min(...data);
  const high = Math.max(...data);
  const span = high - low;
  let steps = "";
  for (const value of data) steps += DIGITS[span > 0 ? Math.round(((value - low) / span) * STEPS) : 0];
  return `${low}~${high}~${data[0]}~${data[data.length - 1]}~${steps}`;
}

export function unpackSparkline(packed: Json): number[] | null {
  if (typeof packed !== "string") return null;
  const parts = packed.split("~");
  if (parts.length !== 5) return null;
  const [low, high, first, last] = parts.slice(0, 4).map(Number);
  const steps = parts[4];
  if (![low, high, first, last].every(Number.isFinite) || steps.length < 2) return null;
  const out: number[] = new Array(steps.length);
  for (let at = 0; at < steps.length; at += 1) {
    const code = steps.charCodeAt(at);
    const step = code < 128 ? DIGIT_VALUE[code] : -1;
    if (step < 0) return null;
    out[at] = step === 0 ? low : step === STEPS ? high : low + (step / STEPS) * (high - low);
  }
  out[0] = first;
  out[out.length - 1] = last;
  return out;
}

function packImage(image: string | null): string | null {
  return image?.startsWith(IMAGE_HOST_PREFIX) ? `/${image.slice(IMAGE_HOST_PREFIX.length)}` : image;
}

function unpackImage(value: Json): string | null {
  if (typeof value !== "string") return null;
  return value.startsWith("/") ? IMAGE_HOST_PREFIX + value.slice(1) : value;
}

/** A time as milliseconds after `t0` when its ISO text decodes back exactly, else the text itself. */
function packTime(at: string, t0: number): number | string {
  const ms = Date.parse(at);
  return Number.isFinite(ms) && new Date(ms).toISOString() === at ? ms - t0 : at;
}

function unpackTime(value: Json, t0: number): string {
  return typeof value === "number" ? new Date(t0 + value).toISOString() : String(value);
}

function earliest(times: readonly string[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const at of times) {
    const ms = Date.parse(at);
    if (Number.isFinite(ms) && ms < min) min = ms;
  }
  return Number.isFinite(min) ? min : 0;
}

function derivedTurnover(metrics: TokenMetrics): number | null {
  const { volume24h, marketCap } = metrics;
  return volume24h !== null && marketCap !== null && marketCap > 0 ? volume24h / marketCap : null;
}

function packSummaries(tokens: readonly OverviewToken[]): PackedTokens {
  const t0 = earliest(tokens.flatMap((token) => [token.dataAsOf, token.scoredAt]));
  const cols: Record<string, Column> = {
    id: column(tokens.map((token) => token.id)),
    slug: column(tokens.map((token) => (token.slug === token.id ? SAME : token.slug))),
    symbol: column(tokens.map((token) => token.symbol)),
    name: column(tokens.map((token) => token.name)),
    sector: column(tokens.map((token) => token.sector)),
    accent: column(tokens.map((token) => (token.accent === SECTOR_ACCENT[token.sector] ? SAME : token.accent))),
    image: column(tokens.map((token) => packImage(token.image))),
    sparkline: column(tokens.map((token) => packSparkline(token.sparkline))),
    risk: column(tokens.map((token) => token.risk)),
    source: column(tokens.map((token) => token.source)),
    verified: column(tokens.map((token) => (token.verified ? 1 : 0))),
    dataAsOf: column(tokens.map((token) => packTime(token.dataAsOf, t0))),
    scoredAt: column(tokens.map((token) => packTime(token.scoredAt, t0))),
  };
  for (const key of METRIC_KEYS) {
    cols[`m.${key}`] = column(
      tokens.map((token) =>
        key === "turnover" && Object.is(token.metrics.turnover, derivedTurnover(token.metrics)) ? DERIVED : token.metrics[key],
      ),
    );
  }
  return { v: 1, n: tokens.length, t0, cols };
}

/** Builds the readers once, then decodes one Overview token per row. */
function summaryReader(packed: PackedTokens): (index: number) => OverviewToken {
  const { cols, t0 } = packed;
  const col = (key: string) => reader(cols, key);
  const [id, slug, symbol, name, sector, accent, image, sparkline, risk, source, verified] = [
    "id",
    "slug",
    "symbol",
    "name",
    "sector",
    "accent",
    "image",
    "sparkline",
    "risk",
    "source",
    "verified",
  ].map(col);
  const dataAsOf = cached(col("dataAsOf"), (value) => unpackTime(value, t0));
  const scoredAt = cached(col("scoredAt"), (value) => unpackTime(value, t0));
  const metric = Object.fromEntries(METRIC_KEYS.map((key) => [key, col(`m.${key}`)])) as Record<keyof TokenMetrics, Reader>;
  const num = (key: keyof TokenMetrics, index: number) => {
    const value = metric[key](index);
    return typeof value === "number" ? value : null;
  };
  return (index) => {
    const tokenId = String(id(index));
    const tokenSector = String(sector(index)) as Sector;
    const slugValue = slug(index);
    const accentValue = accent(index);
    const metrics: TokenMetrics = {
      price: num("price", index),
      change1h: num("change1h", index),
      change24h: num("change24h", index),
      change7d: num("change7d", index),
      marketCap: num("marketCap", index),
      fdv: num("fdv", index),
      volume24h: num("volume24h", index),
      liquidity: num("liquidity", index),
      holders: num("holders", index),
      ageDays: num("ageDays", index),
      socialVelocity: num("socialVelocity", index),
      safetyFlags: num("safetyFlags", index) ?? 0,
      turnover: null,
    };
    metrics.turnover = metric.turnover(index) === DERIVED ? derivedTurnover(metrics) : num("turnover", index);
    return {
      id: tokenId,
      slug: slugValue === SAME ? tokenId : String(slugValue),
      symbol: String(symbol(index)),
      name: String(name(index)),
      sector: tokenSector,
      accent: accentValue === SAME ? SECTOR_ACCENT[tokenSector] : String(accentValue),
      image: unpackImage(image(index)),
      metrics,
      sparkline: unpackSparkline(sparkline(index)),
      risk: String(risk(index)) as RiskLevel,
      source: String(source(index)) as OverviewToken["source"],
      verified: verified(index) === 1,
      dataAsOf: dataAsOf(index),
      scoredAt: scoredAt(index),
    };
  };
}

export function packOverview(tokens: readonly OverviewToken[]): PackedOverview {
  return { ...packSummaries(tokens), kind: "overview" };
}

export function unpackOverview(packed: PackedOverview): OverviewToken[] {
  const read = summaryReader(packed);
  return Array.from({ length: packed.n }, (_, index) => read(index));
}

export function packList(tokens: readonly ListToken[]): PackedList {
  const packed = packSummaries(tokens);
  Object.assign(packed.cols, {
    tier: column(tokens.map((token) => token.tier)),
    coingeckoId: column(tokens.map((token) => (token.coingeckoId === token.id ? SAME : token.coingeckoId))),
    riskUnknown: column(tokens.map((token) => token.riskUnknown)),
    dataProvider: column(tokens.map((token) => token.dataProvider ?? null)),
    tags: column(tokens.map((token) => token.tags)),
    description: column(tokens.map((token) => token.description)),
    mint: column(tokens.map((token) => token.mint)),
  });
  return { ...packed, kind: "list" };
}

export function unpackList(packed: PackedList): ListToken[] {
  const summary = summaryReader(packed);
  const col = (key: string) => reader(packed.cols, key);
  const [tier, coingeckoId, riskUnknown, dataProvider, tags, description, mint] = [
    "tier",
    "coingeckoId",
    "riskUnknown",
    "dataProvider",
    "tags",
    "description",
    "mint",
  ].map(col);
  return Array.from({ length: packed.n }, (_, index): ListToken => {
    const token = summary(index);
    const geckoId = coingeckoId(index);
    const provider = dataProvider(index);
    const tagList = tags(index);
    return {
      ...token,
      tier: String(tier(index)) as TokenTier,
      coingeckoId: geckoId === SAME ? token.id : typeof geckoId === "string" ? geckoId : null,
      riskUnknown: Number(riskUnknown(index)),
      ...(provider === "dexscreener" ? { dataProvider: provider } : {}),
      // A fresh array per token: a shared column value must not be one array every token can change.
      tags: Array.isArray(tagList) ? tagList.map(String) : [],
      description: String(description(index) ?? ""),
      mint: String(mint(index)),
    };
  });
}
