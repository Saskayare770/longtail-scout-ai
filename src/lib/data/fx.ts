import "server-only";
import { after } from "next/server";
import { CoinGeckoError, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { guardedCoinGeckoFromEnv } from "@/lib/data/coingecko/guard";
import { FX_RATES } from "@/lib/currency";
import type { Currency } from "@/lib/types";

/**
 * Why a snapshot is not fully live (null when it is):
 * - "simulated": the simulated dataset; the whole fixed table, SOL included.
 * - "fiat_unavailable": live data with a live SOL price, but no usable live
 *   EUR/GBP yet (cold start, or the pause after a failed refresh): fixed
 *   EUR/GBP with the live SOL rate.
 * - "unavailable": live data without a usable SOL price either: the fixed
 *   table, labelled as approximate (never as simulated data, never as live).
 */
export type FxFallback = "simulated" | "fiat_unavailable" | "unavailable";

export interface FxSnapshot {
  /** Multiply a USD amount by rates[currency]. */
  rates: Record<Currency, number>;
  /** When the live rates were observed (ISO); null unless `live`. */
  asOf: string | null;
  /** True only when every rate is live. */
  live: boolean;
  /** Why the rates are not (all) live; null when `live`. */
  fallback: FxFallback | null;
}

/**
 * Display exchange rates.
 *
 * - Simulated data: the fixed table from `src/lib/currency.ts` (its SOL rate
 *   mirrors the mock SOL price), always `live: false`, never shown as live.
 * - Live data: USD→SOL is 1 / the live SOL price the layout already loaded;
 *   EUR and GBP come from CoinGecko `/exchange_rates` (BTC-based, so
 *   rate(X) / rate(usd)). Every number is checked against a sane band and a
 *   bad answer is rejected whole.
 * - One process memo, refreshed at most every 10 minutes (single-flight, 10-min
 *   fetch cache). Callers never wait more than ~300 ms: a stale value is served
 *   while the refresh runs (kept alive with after()), for at most 24 hours from
 *   when it was observed. Without one, live data keeps its live SOL rate with
 *   the fixed EUR/GBP (`fallback: "fiat_unavailable"`, not live); the
 *   simulated SOL rate (1 / 182.4) is never mixed into live data while a live
 *   SOL price exists.
 * - Calls go through the shared CoinGecko circuit breaker (guard.ts), and
 *   after a failed refresh CoinGecko is not asked again for 5 minutes.
 *   Nothing here throws into the layout.
 */

const EXCHANGE_RATES_PATH = "/exchange_rates";
const REVALIDATE_SECONDS = 600;
const REQUEST_TIMEOUT_MS = 5_000;
/** How long a fetched value counts as fresh in this process. */
export const FX_FRESH_MS = 10 * 60_000;
/** Oldest observation still served as live. */
export const FX_MAX_STALE_MS = 24 * 3_600_000;
/** Pause after a failed refresh before CoinGecko is asked again. */
export const FX_RETRY_AFTER_FAILURE_MS = 5 * 60_000;
/** Longest a caller waits for a refresh when there is no usable value yet. */
const WAIT_MS = 300;

interface Band {
  min: number;
  max: number;
}

/** Plausible ranges; anything outside means a broken upstream answer, not a market move. */
export const FX_BANDS: { EUR: Band; GBP: Band; solPriceUsd: Band } = {
  EUR: { min: 0.5, max: 2 },
  GBP: { min: 0.4, max: 2 },
  solPriceUsd: { min: 1, max: 100_000 },
};

function inBand(value: number, band: Band): boolean {
  return Number.isFinite(value) && value > 0 && value >= band.min && value <= band.max;
}

/** The simulated dataset's table, labelled as simulated. */
function simulatedFx(): FxSnapshot {
  return { rates: { ...FX_RATES }, asOf: null, live: false, fallback: "simulated" };
}

/**
 * EUR and GBP per USD from a CoinGecko `/exchange_rates` body, or null when any
 * needed number is missing, not finite, not positive or outside its band.
 */
export function fiatRatesFrom(body: unknown): { EUR: number; GBP: number } | null {
  if (typeof body !== "object" || body === null) return null;
  const rates = (body as { rates?: unknown }).rates;
  if (typeof rates !== "object" || rates === null) return null;
  const valueOf = (code: string): number | null => {
    if (!Object.prototype.hasOwnProperty.call(rates, code)) return null;
    const entry = (rates as Record<string, unknown>)[code];
    if (typeof entry !== "object" || entry === null) return null;
    const value = (entry as { value?: unknown }).value;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  };
  const usd = valueOf("usd");
  const eur = valueOf("eur");
  const gbp = valueOf("gbp");
  if (usd === null || eur === null || gbp === null) return null;
  const EUR = eur / usd;
  const GBP = gbp / usd;
  if (!inBand(EUR, FX_BANDS.EUR) || !inBand(GBP, FX_BANDS.GBP)) return null;
  return { EUR, GBP };
}

interface FiatRates {
  EUR: number;
  GBP: number;
  /** When CoinGecko produced the answer (response Date minus Age). */
  asOfMs: number;
  /** When this process stored it (drives the 10-minute refresh). */
  storedAtMs: number;
}

interface SolQuote {
  priceUsd: number;
  atMs: number;
}

export interface FxSourceOptions {
  /** CoinGecko client, or null when no key is configured. */
  client: () => CoinGeckoClient | null;
  now?: () => number;
  waitMs?: number;
  /** Keeps a refresh running after the response (after() on the server). */
  keepAlive?: (work: Promise<unknown>) => void;
  log?: (message: string) => void;
}

export interface FxSource {
  get(live: boolean, solPriceUsd: number | null): Promise<FxSnapshot>;
}

/** Keeps background work alive after the response (hosts like Vercel may otherwise suspend it). */
function keepAliveAfter(work: Promise<unknown>): void {
  try {
    after(work.then(() => undefined, () => undefined));
  } catch {
    // Outside a request (tests, scripts): the process stays up, nothing to extend.
  }
}

function logWarning(message: string): void {
  console.warn(message);
}

export function createFxSource(options: FxSourceOptions): FxSource {
  const now = options.now ?? Date.now;
  const waitMs = options.waitMs ?? WAIT_MS;
  const keepAlive = options.keepAlive ?? keepAliveAfter;
  const log = options.log ?? logWarning;

  let fiat: FiatRates | null = null;
  let sol: SolQuote | null = null;
  let inflight: Promise<void> | null = null;
  let retryAtMs = 0;

  function refresh(): Promise<void> | null {
    if (inflight) return inflight;
    const client = options.client();
    if (!client) return null;
    const run = async () => {
      try {
        const response = await client.get<unknown>(EXCHANGE_RATES_PATH, undefined, {
          revalidateSeconds: REVALIDATE_SECONDS,
          timeoutMs: REQUEST_TIMEOUT_MS,
        });
        const parsed = fiatRatesFrom(response.data);
        if (!parsed) throw new CoinGeckoError("invalid_response", "Exchange rates missing or outside the sane band");
        const storedAtMs = now();
        const observed = Date.parse(response.fetchedAt);
        const asOfMs = Number.isFinite(observed) ? Math.min(observed, storedAtMs) : storedAtMs;
        fiat = { EUR: parsed.EUR, GBP: parsed.GBP, asOfMs, storedAtMs };
      } catch (error) {
        retryAtMs = now() + FX_RETRY_AFTER_FAILURE_MS;
        const kind = error instanceof CoinGeckoError ? error.kind : "unexpected";
        const message = error instanceof Error ? error.message : String(error);
        log(`[fx] ${kind}: ${message}`);
      }
    };
    const started = run().finally(() => {
      inflight = null;
    });
    inflight = started;
    return started;
  }

  /** Waits at most `ms`; if the work is slower, it keeps running in the background. */
  function within(work: Promise<void>, ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        keepAlive(work);
        resolve();
      }, Math.max(0, ms));
    });
    return Promise.race([work.finally(() => clearTimeout(timer)), deadline]);
  }

  /** The live SOL quote, when there is one no older than 24 hours. */
  function usableSol(nowMs: number): SolQuote | null {
    return sol && nowMs - sol.atMs <= FX_MAX_STALE_MS ? sol : null;
  }

  function compose(nowMs: number): FxSnapshot | null {
    const solQuote = usableSol(nowMs);
    if (!fiat || !solQuote) return null;
    if (nowMs - fiat.asOfMs > FX_MAX_STALE_MS) return null;
    return {
      rates: { USD: 1, EUR: fiat.EUR, GBP: fiat.GBP, SOL: 1 / solQuote.priceUsd },
      asOf: new Date(Math.min(fiat.asOfMs, solQuote.atMs)).toISOString(),
      live: true,
      fallback: null,
    };
  }

  /**
   * Live data without usable live EUR/GBP: the fixed EUR/GBP with the live SOL
   * rate. Only when there is no live SOL price either, the whole fixed table,
   * labelled as unavailable (it is not simulated data).
   */
  function fallbackFx(nowMs: number): FxSnapshot {
    const solQuote = usableSol(nowMs);
    if (!solQuote) return { rates: { ...FX_RATES }, asOf: null, live: false, fallback: "unavailable" };
    return {
      rates: { USD: 1, EUR: FX_RATES.EUR, GBP: FX_RATES.GBP, SOL: 1 / solQuote.priceUsd },
      asOf: null,
      live: false,
      fallback: "fiat_unavailable",
    };
  }

  return {
    async get(live, solPriceUsd) {
      if (!live) return simulatedFx();
      try {
        const nowMs = now();
        if (typeof solPriceUsd === "number" && inBand(solPriceUsd, FX_BANDS.solPriceUsd)) {
          sol = { priceUsd: solPriceUsd, atMs: nowMs };
        }
        const fresh = fiat !== null && nowMs - fiat.storedAtMs < FX_FRESH_MS;
        if (!fresh) {
          const pending = inflight ?? (nowMs >= retryAtMs ? refresh() : null);
          if (pending) {
            // A usable older value answers now; the refresh fills the memo for the next request.
            if (compose(nowMs)) keepAlive(pending);
            else await within(pending, waitMs);
          }
        }
        const answeredAt = now();
        return compose(answeredAt) ?? fallbackFx(answeredAt);
      } catch (error) {
        log(`[fx] unexpected: ${error instanceof Error ? error.message : String(error)}`);
        try {
          return fallbackFx(now());
        } catch {
          return { rates: { ...FX_RATES }, asOf: null, live: false, fallback: "unavailable" };
        }
      }
    },
  };
}

// Exchange-rate calls share the process-wide CoinGecko pause (auth failures,
// rate limits) with market data; the 5-minute retry gate above still applies.
const source = createFxSource({ client: () => guardedCoinGeckoFromEnv() });

/**
 * Exchange rates for display: live rates on live data (or the labelled
 * fallback, see `FxFallback`), the fixed simulated table otherwise. Answers
 * within ~300 ms and never throws.
 */
export function getFxRates(live: boolean, solPriceUsd: number | null): Promise<FxSnapshot> {
  return source.get(live, solPriceUsd);
}
