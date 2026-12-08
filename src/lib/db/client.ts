import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { migrate } from "@/lib/db/schema";

/**
 * The app database: a local SQLite file (data/app.db, gitignored) by default,
 * or a remote libSQL/Turso database when LIBSQL_URL (+ LIBSQL_AUTH_TOKEN) is
 * set — the same client and SQL either way. Migrations run once per process.
 *
 * When opening or migrating fails (or takes longer than OPEN_DEADLINE_MS),
 * further calls fail fast for RETRY_AFTER_FAILURE_MS instead of re-running
 * the migrations on every request, then one call tries again.
 */
const OPEN_DEADLINE_MS = 10_000;
const RETRY_AFTER_FAILURE_MS = 30_000;

export class DatabaseUnavailableError extends Error {
  constructor(retryInMs: number) {
    super(`database unavailable; next attempt in ${Math.ceil(retryInMs / 1000)} s`);
    this.name = "DatabaseUnavailableError";
  }
}

let ready: Promise<Client> | null = null;
let failedAt = 0;

async function open(): Promise<Client> {
  const remote = process.env.LIBSQL_URL?.trim();
  let url = remote;
  if (!url) {
    const dir = path.join(process.cwd(), "data");
    mkdirSync(dir, { recursive: true });
    url = `file:${path.join(dir, "app.db").replace(/\\/g, "/")}`;
  }
  const client = createClient({ url, authToken: process.env.LIBSQL_AUTH_TOKEN?.trim() || undefined });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      migrate(client),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`opening the database took longer than ${OPEN_DEADLINE_MS} ms`)), OPEN_DEADLINE_MS);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } catch (error) {
    client.close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return client;
}

export function db(): Promise<Client> {
  if (!ready) {
    const wait = failedAt + RETRY_AFTER_FAILURE_MS - Date.now();
    if (failedAt && wait > 0) return Promise.reject(new DatabaseUnavailableError(wait));
    ready = open().then(
      (client) => {
        failedAt = 0;
        return client;
      },
      (error: unknown) => {
        ready = null;
        failedAt = Date.now();
        throw error;
      },
    );
  }
  return ready;
}
