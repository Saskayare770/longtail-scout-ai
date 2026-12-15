import "server-only";

/**
 * Server-only client for Helius's webhook API (real-time whale trades of
 * followed wallets, src/lib/data/whales/realtime.ts).
 *
 * - Fixed base URL. The key (HELIUS_API_KEY) travels only in the `api-key`
 *   query parameter, as Helius expects; it is never logged or put in an error
 *   (errors carry the HTTP status and the operation only).
 * - redirect: "error" (a redirect would carry the key elsewhere) and no
 *   caching: every call changes or reads live configuration.
 * - No retries: the caller runs at most a few calls a day (each create, edit
 *   or delete costs 100 Helius credits) and tries again on a later run.
 */

export const HELIUS_API_BASE = "https://api-mainnet.helius-rpc.com";
const WEBHOOKS_PATH = "/v0/webhooks";

export type HeliusErrorKind = "unauthorized" | "not_found" | "bad_request" | "rate_limited" | "upstream" | "timeout" | "network" | "invalid_response";

export class HeliusError extends Error {
  readonly kind: HeliusErrorKind;
  readonly status: number | null;

  constructor(kind: HeliusErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = "HeliusError";
    this.kind = kind;
    this.status = status;
  }
}

/** What the site asks Helius to send (an "enhanced" webhook on a list of wallet addresses). */
export interface WebhookConfig {
  webhookURL: string;
  transactionTypes: string[];
  accountAddresses: string[];
  webhookType: "enhanced";
  authHeader: string;
}

export interface HeliusWebhook {
  webhookID: string;
  webhookURL: string;
  accountAddresses: string[];
}

export interface HeliusClient {
  list(): Promise<HeliusWebhook[]>;
  create(config: WebhookConfig): Promise<HeliusWebhook>;
  update(id: string, config: WebhookConfig): Promise<HeliusWebhook>;
  remove(id: string): Promise<void>;
}

export interface HeliusClientOptions {
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const WEBHOOK_ID = /^[A-Za-z0-9-]{1,64}$/;

function errorFor(status: number, operation: string): HeliusError {
  if (status === 401 || status === 403) return new HeliusError("unauthorized", `Helius refused the key (${operation}, ${status})`, status);
  if (status === 404) return new HeliusError("not_found", `Helius webhook not found (${operation})`, status);
  if (status === 429) return new HeliusError("rate_limited", `Helius rate limit reached (${operation})`, status);
  if (status >= 500) return new HeliusError("upstream", `Helius server error ${status} (${operation})`, status);
  return new HeliusError("bad_request", `Helius returned ${status} (${operation})`, status);
}

function webhookFrom(value: unknown): HeliusWebhook | null {
  if (value === null || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.webhookID !== "string" || !WEBHOOK_ID.test(raw.webhookID)) return null;
  return {
    webhookID: raw.webhookID,
    webhookURL: typeof raw.webhookURL === "string" ? raw.webhookURL : "",
    accountAddresses: Array.isArray(raw.accountAddresses) ? raw.accountAddresses.filter((item): item is string => typeof item === "string") : [],
  };
}

export function createHeliusClient(options: HeliusClientOptions): HeliusClient {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const key = encodeURIComponent(options.apiKey);

  async function call(operation: string, method: string, id: string | null, body?: unknown): Promise<unknown> {
    if (id !== null && !WEBHOOK_ID.test(id)) throw new HeliusError("bad_request", `Invalid webhook id (${operation})`);
    const url = `${HELIUS_API_BASE}${WEBHOOKS_PATH}${id === null ? "" : `/${id}`}?api-key=${key}`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: body === undefined ? { accept: "application/json" } : { accept: "application/json", "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new HeliusError("timeout", `Helius timed out (${operation})`);
      throw new HeliusError("network", `Could not reach Helius (${operation})`);
    }
    if (!response.ok) throw errorFor(response.status, operation);
    const text = await response.text();
    if (text.trim() === "") return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new HeliusError("invalid_response", `Helius returned a non-JSON body (${operation})`, response.status);
    }
  }

  function one(value: unknown, operation: string): HeliusWebhook {
    const webhook = webhookFrom(value);
    if (!webhook) throw new HeliusError("invalid_response", `Helius returned an unexpected body (${operation})`);
    return webhook;
  }

  return {
    async list() {
      const body = await call("list", "GET", null);
      if (!Array.isArray(body)) throw new HeliusError("invalid_response", "Helius returned an unexpected body (list)");
      return body.flatMap((item) => webhookFrom(item) ?? []);
    },
    async create(config) {
      return one(await call("create", "POST", null, config), "create");
    },
    async update(id, config) {
      return one(await call("update", "PUT", id, config), "update");
    },
    async remove(id) {
      await call("delete", "DELETE", id);
    },
  };
}
