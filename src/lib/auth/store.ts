import { randomUUID } from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import { hashLoginCode, randomToken, safeEqualHex, sha256Hex } from "@/lib/auth/crypto";
import type { SessionUser } from "@/lib/auth/types";

/**
 * Data access for accounts. Every function takes the database client, so
 * tests run against an in-memory SQLite. `now` is injectable for expiry tests.
 */

export const SESSION_TTL_MS = 30 * 24 * 3_600_000;
export const CODE_TTL_MS = 10 * 60_000;
export const CODE_MAX_ATTEMPTS = 5;
export const NONCE_TTL_MS = 5 * 60_000;

/**
 * Synced per-user data and the most each may weigh (characters of JSON). The
 * watchlist limit fits a full list (WATCHLIST_MAX = 300 tokens) even with the
 * longest notes and labels, so a list the browser accepts always syncs.
 */
export const DATA_KINDS = { preferences: 16_384, watchlist: 524_288, research: 524_288 } as const;
export type DataKind = keyof typeof DATA_KINDS;

interface UserRow {
  id: string;
  email: string | null;
  wallet: string | null;
  name: string | null;
  avatar_updated_at: number | null;
}

function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    wallet: row.wallet,
    avatarUrl: row.avatar_updated_at ? `/api/avatar/${row.id}?v=${row.avatar_updated_at}` : null,
  };
}

const USER_COLUMNS = "id, email, wallet, name, avatar_updated_at";

async function userWhere(client: Client, column: "id" | "email" | "wallet", value: string): Promise<SessionUser | null> {
  const result = await client.execute({ sql: `SELECT ${USER_COLUMNS} FROM users WHERE ${column} = ?`, args: [value] });
  const row = result.rows[0] as unknown as UserRow | undefined;
  return row ? toSessionUser(row) : null;
}

export function getUserById(client: Client, id: string): Promise<SessionUser | null> {
  return userWhere(client, "id", id);
}

async function createUser(client: Client, fields: { email?: string; wallet?: string }, now: number): Promise<SessionUser> {
  const id = randomUUID();
  await client.execute({
    sql: "INSERT INTO users (id, email, wallet, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    args: [id, fields.email ?? null, fields.wallet ?? null, now, now],
  });
  return (await getUserById(client, id)) as SessionUser;
}

/** SQLite/libSQL unique-constraint failure (a parallel request took the email or wallet first). */
function isUniqueViolation(error: unknown): boolean {
  const extended = typeof error === "object" && error !== null ? String((error as { extendedCode?: unknown }).extendedCode ?? "") : "";
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed/i.test(message) || extended === "SQLITE_CONSTRAINT_UNIQUE";
}

export type Identity = { email: string } | { wallet: string };

function identityColumn(identity: Identity): ["email" | "wallet", string] {
  return "email" in identity ? ["email", identity.email] : ["wallet", identity.wallet];
}

/**
 * Why a sign-in or link was refused:
 * - `linked_elsewhere`: another account owns this email/wallet (409).
 * - `slot_taken`: the account already has a different email/wallet; remove it first (409).
 * - `signups_paused`: creating a new account is paused by the global cap (503).
 * - `no_account`: the account to link into no longer exists (401).
 */
export type SignInFailure = "linked_elsewhere" | "slot_taken" | "signups_paused" | "no_account";
export type SignInResult = { ok: true; user: SessionUser; created: boolean } | { ok: false; reason: SignInFailure };

/**
 * Links a verified email or wallet to an existing account — only into an
 * empty slot, in one conditional statement. Linking the value the account
 * already has is a no-op success.
 */
export async function linkIdentity(client: Client, userId: string, identity: Identity, now = Date.now()): Promise<SignInResult> {
  const [column, value] = identityColumn(identity);
  const owner = await userWhere(client, column, value);
  if (owner) return owner.id === userId ? { ok: true, user: owner, created: false } : { ok: false, reason: "linked_elsewhere" };
  let changed: number;
  try {
    const result = await client.execute({
      sql: `UPDATE users SET ${column} = ?, updated_at = ? WHERE id = ? AND ${column} IS NULL`,
      args: [value, now, userId],
    });
    changed = result.rowsAffected;
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: "linked_elsewhere" };
    throw error;
  }
  const user = await getUserById(client, userId);
  if (!user) return { ok: false, reason: "no_account" };
  if (changed === 1 || user[column] === value) return { ok: true, user, created: false };
  return { ok: false, reason: "slot_taken" };
}

/**
 * Finds or creates the account for a verified email or wallet.
 *
 * With `currentUserId`, links into that account instead (see linkIdentity).
 * `allowCreate` is asked only when a new account would be created (it may
 * count the sign-up in the database); returning false refuses with
 * `signups_paused` (existing accounts still sign in).
 */
export async function signInWith(
  client: Client,
  identity: Identity,
  currentUserId: string | null,
  now = Date.now(),
  options: { allowCreate?: () => boolean | Promise<boolean> } = {},
): Promise<SignInResult> {
  if (currentUserId) return linkIdentity(client, currentUserId, identity, now);
  const [column, value] = identityColumn(identity);
  const owner = await userWhere(client, column, value);
  if (owner) return { ok: true, user: owner, created: false };
  if (options.allowCreate && !(await options.allowCreate())) return { ok: false, reason: "signups_paused" };
  try {
    return { ok: true, user: await createUser(client, { [column]: value }, now), created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A parallel sign-in with the same identity created the account first.
    const winner = await userWhere(client, column, value);
    if (winner) return { ok: true, user: winner, created: false };
    throw error;
  }
}

// ---------------------------------------------------------------- sessions

/** Creates a session and returns the raw token for the cookie (only its hash is stored). */
export async function createSession(client: Client, userId: string, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken(32);
  const expiresAt = now + SESSION_TTL_MS;
  await client.execute({
    sql: "INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)",
    args: [sha256Hex(token), userId, now, expiresAt, now],
  });
  return { token, expiresAt };
}

/**
 * The user for a session token, or null when unknown, expired or the account
 * is gone. One read (session joined with its user); extends an active
 * session once a day.
 */
export async function userForSession(client: Client, token: string, now = Date.now()): Promise<SessionUser | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const id = sha256Hex(token);
  const result = await client.execute({
    sql: `SELECT s.expires_at AS expires_at, s.last_seen_at AS last_seen_at,
                 u.id AS id, u.email AS email, u.wallet AS wallet, u.name AS name, u.avatar_updated_at AS avatar_updated_at
          FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    args: [id],
  });
  const row = result.rows[0] as unknown as (UserRow & { expires_at: number; last_seen_at: number }) | undefined;
  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    await client.batch(endSessionStatements(id), "write");
    return null;
  }
  if (now - Number(row.last_seen_at) > 24 * 3_600_000) {
    await client.execute({ sql: "UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?", args: [now, now + SESSION_TTL_MS, id] });
  }
  return toSessionUser(row);
}

/**
 * Ending a session also removes the alert devices registered through it
 * (push_subscriptions.session_id, see src/lib/alerts/schema.ts), in the same
 * transaction: a signed-out or stolen session never keeps receiving alerts.
 */
function endSessionStatements(sessionId: string): InStatement[] {
  return [
    { sql: "DELETE FROM push_subscriptions WHERE session_id = ?", args: [sessionId] },
    { sql: "DELETE FROM sessions WHERE id = ?", args: [sessionId] },
  ];
}

/** Ends one session (and its alert devices). */
export async function deleteSession(client: Client, token: string): Promise<void> {
  await client.batch(endSessionStatements(sha256Hex(token)), "write");
}

/**
 * Signs the user out on every other device: deletes all their sessions except
 * the one for `keepToken`, with every alert device not registered through it.
 * Returns how many sessions ended.
 */
export async function deleteOtherSessions(client: Client, userId: string, keepToken: string | null): Promise<number> {
  const keep = keepToken ? sha256Hex(keepToken) : "";
  const [, sessions] = await client.batch(
    [
      { sql: "DELETE FROM push_subscriptions WHERE user_id = ? AND (session_id IS NULL OR session_id != ?)", args: [userId, keep] },
      { sql: "DELETE FROM sessions WHERE user_id = ? AND id != ?", args: [userId, keep] },
    ],
    "write",
  );
  return sessions.rowsAffected;
}

/** "Sign out everywhere": deletes every session of the user who owns `token` (this one included) and all their alert devices. */
export async function deleteAllSessions(client: Client, token: string): Promise<number> {
  const id = sha256Hex(token);
  const [, sessions] = await client.batch(
    [
      // Looked up through this session, so before the sessions go.
      { sql: "DELETE FROM push_subscriptions WHERE user_id = (SELECT user_id FROM sessions WHERE id = ?)", args: [id] },
      { sql: "DELETE FROM sessions WHERE user_id = (SELECT user_id FROM sessions WHERE id = ?)", args: [id] },
    ],
    "write",
  );
  return sessions.rowsAffected;
}

// ---------------------------------------------------------------- email codes

/** Stores a fresh code for this email (replacing any earlier one). */
export async function storeLoginCode(client: Client, email: string, code: string, secret: string, now = Date.now()): Promise<void> {
  await client.execute({
    sql: `INSERT INTO email_codes (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0)
          ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`,
    args: [email, hashLoginCode(code, email, secret), now + CODE_TTL_MS],
  });
}

export type CodeCheck = "ok" | "wrong" | "expired" | "too_many_attempts" | "missing";

/**
 * Checks a code. Each try is counted before the comparison, in one statement,
 * so parallel requests can never get more than CODE_MAX_ATTEMPTS guesses;
 * a correct code is used by deleting exactly that code (only one parallel
 * request can do so). After the last wrong try, or once used, the code is gone.
 */
export async function checkLoginCode(client: Client, email: string, code: string, secret: string, now = Date.now()): Promise<CodeCheck> {
  const counted = await client.execute({
    sql: "UPDATE email_codes SET attempts = attempts + 1 WHERE email = ? AND attempts < ? AND expires_at > ? RETURNING code_hash, attempts",
    args: [email, CODE_MAX_ATTEMPTS, now],
  });
  const row = counted.rows[0] as unknown as { code_hash: string; attempts: number } | undefined;
  if (!row) {
    // No try left to count: tell why, and clear the dead code (never a fresh one stored meanwhile).
    const found = await client.execute({ sql: "SELECT expires_at, attempts FROM email_codes WHERE email = ?", args: [email] });
    const dead = found.rows[0] as unknown as { expires_at: number; attempts: number } | undefined;
    if (!dead) return "missing";
    await client.execute({
      sql: "DELETE FROM email_codes WHERE email = ? AND (expires_at <= ? OR attempts >= ?)",
      args: [email, now, CODE_MAX_ATTEMPTS],
    });
    if (Number(dead.expires_at) <= now) return "expired";
    return Number(dead.attempts) >= CODE_MAX_ATTEMPTS ? "too_many_attempts" : "missing";
  }
  const codeHash = String(row.code_hash);
  if (/^\d{6}$/.test(code) && safeEqualHex(hashLoginCode(code, email, secret), codeHash)) {
    const used = await client.execute({ sql: "DELETE FROM email_codes WHERE email = ? AND code_hash = ?", args: [email, codeHash] });
    return used.rowsAffected === 1 ? "ok" : "missing";
  }
  if (Number(row.attempts) >= CODE_MAX_ATTEMPTS) {
    // Locked out: this code is destroyed, a new one must be requested.
    await client.execute({ sql: "DELETE FROM email_codes WHERE email = ? AND code_hash = ?", args: [email, codeHash] });
    return "too_many_attempts";
  }
  return "wrong";
}

// ---------------------------------------------------------------- wallet nonces

/** Stores a nonce (expired ones are removed by the scheduled cleanup, src/lib/db/cleanup.ts). */
export async function storeWalletNonce(client: Client, nonce: string, address: string, message: string, now = Date.now()): Promise<void> {
  await client.execute({
    sql: "INSERT INTO wallet_nonces (nonce, address, message, expires_at) VALUES (?, ?, ?, ?)",
    args: [nonce, address, message, now + NONCE_TTL_MS],
  });
}

/**
 * Returns the exact message issued for this nonce and address, once; null if
 * unknown, expired, used or issued for another address. One statement, so
 * two parallel requests can never both use the same nonce.
 */
export async function consumeWalletNonce(client: Client, nonce: string, address: string, now = Date.now()): Promise<string | null> {
  const result = await client.execute({
    sql: "DELETE FROM wallet_nonces WHERE nonce = ? AND address = ? AND expires_at > ? RETURNING message",
    args: [nonce, address, now],
  });
  const row = result.rows[0] as unknown as { message: string } | undefined;
  return row ? String(row.message) : null;
}

// ---------------------------------------------------------------- profile

/** Sets the display name; writes nothing when it is already that name. Returns whether a row changed. */
export async function updateName(client: Client, userId: string, name: string | null, now = Date.now()): Promise<boolean> {
  const result = await client.execute({
    sql: "UPDATE users SET name = ?, updated_at = ? WHERE id = ? AND name IS NOT ?",
    args: [name, now, userId, name],
  });
  return result.rowsAffected > 0;
}

/**
 * Sets the photo, or removes it with `bytes` null (writing nothing when there
 * is no photo to remove). Returns whether a row changed.
 */
export async function setAvatar(client: Client, userId: string, bytes: Uint8Array | null, type: string | null, now = Date.now()): Promise<boolean> {
  const result = bytes
    ? await client.execute({
        sql: "UPDATE users SET avatar = ?, avatar_type = ?, avatar_updated_at = ?, updated_at = ? WHERE id = ?",
        args: [bytes, type, now, now, userId],
      })
    : await client.execute({
        sql: `UPDATE users SET avatar = NULL, avatar_type = NULL, avatar_updated_at = NULL, updated_at = ?
              WHERE id = ? AND (avatar IS NOT NULL OR avatar_type IS NOT NULL OR avatar_updated_at IS NOT NULL)`,
        args: [now, userId],
      });
  return result.rowsAffected > 0;
}

/**
 * The stored photo with its version (`updatedAt`, the `?v=` in avatarUrl), or
 * null when the user or photo does not exist.
 */
export async function getAvatar(client: Client, userId: string): Promise<{ bytes: Uint8Array; type: string; updatedAt: number } | null> {
  const result = await client.execute({ sql: "SELECT avatar, avatar_type, avatar_updated_at FROM users WHERE id = ?", args: [userId] });
  const row = result.rows[0] as unknown as
    | { avatar: ArrayBuffer | Uint8Array | null; avatar_type: string | null; avatar_updated_at: number | null }
    | undefined;
  if (!row?.avatar || !row.avatar_type) return null;
  const bytes = row.avatar instanceof Uint8Array ? row.avatar : new Uint8Array(row.avatar);
  return { bytes, type: row.avatar_type, updatedAt: Number(row.avatar_updated_at ?? 0) };
}

/**
 * Removes the email or wallet from an account; refused when it is the last
 * way to sign in (or already gone: nothing is written then). One conditional
 * statement, so two parallel removals can never take away both methods.
 */
export async function unlinkIdentity(client: Client, userId: string, which: "email" | "wallet", now = Date.now()): Promise<boolean> {
  const other = which === "email" ? "wallet" : "email";
  const result = await client.execute({
    sql: `UPDATE users SET ${which} = NULL, updated_at = ? WHERE id = ? AND ${other} IS NOT NULL AND ${which} IS NOT NULL`,
    args: [now, userId],
  });
  return result.rowsAffected === 1;
}

/** Deletes the account and everything stored for it. */
export async function deleteUser(client: Client, userId: string): Promise<void> {
  await client.batch(
    [
      // Alerts (src/lib/alerts/schema.ts): devices first (with the sessions they belong to), the in-app list and arming state.
      { sql: "DELETE FROM push_subscriptions WHERE user_id = ?", args: [userId] },
      { sql: "DELETE FROM sessions WHERE user_id = ?", args: [userId] },
      { sql: "DELETE FROM user_data WHERE user_id = ?", args: [userId] },
      { sql: "DELETE FROM alert_events WHERE user_id = ?", args: [userId] },
      { sql: "DELETE FROM alert_state WHERE user_id = ?", args: [userId] },
      { sql: "DELETE FROM whale_alert_state WHERE user_id = ?", args: [userId] },
      { sql: "DELETE FROM users WHERE id = ?", args: [userId] },
    ],
    "write",
  );
}

// ---------------------------------------------------------------- synced data

export async function getUserData(client: Client, userId: string): Promise<Partial<Record<DataKind, { data: unknown; updatedAt: number }>>> {
  const result = await client.execute({ sql: "SELECT kind, json, updated_at FROM user_data WHERE user_id = ?", args: [userId] });
  const out: Partial<Record<DataKind, { data: unknown; updatedAt: number }>> = {};
  for (const row of result.rows as unknown as Array<{ kind: string; json: string; updated_at: number }>) {
    if (!Object.hasOwn(DATA_KINDS, row.kind)) continue;
    try {
      out[row.kind as DataKind] = { data: JSON.parse(String(row.json)), updatedAt: Number(row.updated_at) };
    } catch {
      // A corrupt row is skipped; the next save replaces it.
    }
  }
  return out;
}

/**
 * Stores one synced item. Writes nothing when the stored JSON is identical,
 * or when the account no longer exists (a save still in flight while the
 * account is deleted must not leave an orphaned row behind). Returns whether
 * a row was written.
 */
export async function putUserData(client: Client, userId: string, kind: DataKind, json: string, now = Date.now()): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT INTO user_data (user_id, kind, json, updated_at)
          SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)
          ON CONFLICT(user_id, kind) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at
          WHERE user_data.json IS NOT excluded.json`,
    args: [userId, kind, json, now, userId],
  });
  return result.rowsAffected > 0;
}
