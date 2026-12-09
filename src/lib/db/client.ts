import "server-only";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { migrate } from "@/lib/db/schema";

/**
 * The app database: a local SQLite file (data/app.db, gitignored) by default,
 * or a remote libSQL/Turso database when LIBSQL_URL (+ LIBSQL_AUTH_TOKEN) is
 * set — the same client and SQL either way. Migrations run once per process;
 * on a current database that is a single read of the schema version (see
 * src/lib/db/schema.ts), otherwise one batch.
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

/**
 * Remote database settings. LIBSQL_URL / LIBSQL_AUTH_TOKEN are the app's own
 * names; TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are what the Turso integration
 * on Vercel sets, so connecting a Turso database there needs no renaming.
 */
export function remoteDatabaseSettings(env: Record<string, string | undefined> = process.env): { url: string; authToken?: string } | null {
  // The token always comes from the same pair as the URL, so one database's token is never sent to another host.
  const own = env.LIBSQL_URL?.trim();
  if (own) return { url: own, authToken: env.LIBSQL_AUTH_TOKEN?.trim() || undefined };
  const turso = env.TURSO_DATABASE_URL?.trim();
  if (turso) return { url: turso, authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined };
  return null;
}

/** Serverless hosts have a read-only filesystem: the local file fallback can't work there. */
function onServerlessHost(): boolean {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY);
}

async function open(): Promise<Client> {
  const remote = remoteDatabaseSettings();
  if (!remote && onServerlessHost()) {
    throw new Error("No database configured: set LIBSQL_URL/LIBSQL_AUTH_TOKEN or connect a Turso database (TURSO_DATABASE_URL/TURSO_AUTH_TOKEN)");
  }
  let url = remote?.url;
  if (!url) {
    const dir = path.join(process.cwd(), "data");
    mkdirSync(dir, { recursive: true });
    url = `file:${path.join(dir, "app.db").replace(/\\/g, "/")}`;
  }
  const client = createClient({ url, authToken: remote?.authToken });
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
