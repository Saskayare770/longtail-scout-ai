import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ACTIVE_MS,
  acquireFactsLease,
  dueHolders,
  dueListings,
  FACTS_RETENTION_MS,
  HOLDERS_MAX_AGE_MS,
  HOLDERS_REFRESH_MS,
  LISTING_RETRY_MS,
  readTokenFacts,
  releaseFactsLease,
  saveHolders,
  saveListing,
  staleFactsCleanup,
  syncTokenFacts,
} from "@/lib/data/facts/store";
import { migrate } from "@/lib/db/schema";

const NOW = Date.UTC(2026, 11, 12, 12);
const DAY = 86_400_000;
const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
});

afterEach(() => client.close());

describe("token facts store", () => {
  it("adds tracked coins once and keeps their facts on later syncs", async () => {
    await syncTokenFacts(client, [{ id: "alpha", mint: MINT_A }, { id: "beta", mint: null }], NOW);
    await saveListing(client, "alpha", Date.UTC(2022, 11, 25), NOW);
    await saveHolders(client, { id: "alpha", mint: MINT_A }, 1_000, NOW - DAY, NOW);
    await syncTokenFacts(client, [{ id: "alpha", mint: MINT_A }], NOW + DAY);
    const facts = await readTokenFacts(client, NOW + DAY);
    expect(facts.get("alpha")).toEqual({ listedAt: Date.UTC(2022, 11, 25), holders: 1_000 });
    expect(facts.has("beta")).toBe(false); // nothing known yet
  });

  it("forgets the holder count when a coin's mint changes", async () => {
    await syncTokenFacts(client, [{ id: "alpha", mint: MINT_A }], NOW);
    await saveHolders(client, { id: "alpha", mint: MINT_A }, 1_000, NOW, NOW);
    await syncTokenFacts(client, [{ id: "alpha", mint: MINT_B }], NOW);
    expect((await readTokenFacts(client, NOW)).get("alpha")).toBeUndefined();
    expect(await dueHolders(client, NOW, 10)).toEqual([{ id: "alpha", mint: MINT_B }]);
  });

  it("does not show holder counts older than the limit", async () => {
    await syncTokenFacts(client, [{ id: "alpha", mint: MINT_A }], NOW);
    await saveHolders(client, { id: "alpha", mint: MINT_A }, 1_000, NOW, NOW);
    expect((await readTokenFacts(client, NOW + HOLDERS_MAX_AGE_MS + 1)).get("alpha")).toBeUndefined();
    // The source's update time is used, but never later than our own clock.
    await saveHolders(client, { id: "alpha", mint: MINT_A }, 2_000, NOW + 5 * DAY, NOW);
    expect((await readTokenFacts(client, NOW + HOLDERS_MAX_AGE_MS)).get("alpha")?.holders).toBe(2_000);
  });

  it("keeps the old count when the source answers without one", async () => {
    await syncTokenFacts(client, [{ id: "alpha", mint: MINT_A }], NOW);
    await saveHolders(client, { id: "alpha", mint: MINT_A }, 1_000, NOW, NOW);
    await saveHolders(client, { id: "alpha", mint: MINT_A }, null, null, NOW + HOLDERS_REFRESH_MS);
    expect((await readTokenFacts(client, NOW + DAY)).get("alpha")?.holders).toBe(1_000);
    expect(await dueHolders(client, NOW + HOLDERS_REFRESH_MS + 1, 10)).toEqual([]);
  });

  it("picks due holder counts: never asked first, then the oldest, only for tracked coins with a mint", async () => {
    await syncTokenFacts(client, [{ id: "old", mint: MINT_A }, { id: "new", mint: MINT_B }, { id: "nomint", mint: null }], NOW);
    await saveHolders(client, { id: "old", mint: MINT_A }, 5, NOW, NOW);
    expect(await dueHolders(client, NOW, 10)).toEqual([{ id: "new", mint: MINT_B }]);
    await saveHolders(client, { id: "new", mint: MINT_B }, 5, NOW + 1, NOW + 1);
    expect((await dueHolders(client, NOW + HOLDERS_REFRESH_MS + 2, 10)).map((coin) => coin.id)).toEqual(["old", "new"]);
    // A coin the list has not seen for ACTIVE_MS is no longer refreshed.
    expect(await dueHolders(client, NOW + ACTIVE_MS + 1, 10)).toEqual([]);
  });

  it("asks for a listing date once, and again after a week only when none was found", async () => {
    await syncTokenFacts(client, [{ id: "alpha", mint: null }, { id: "beta", mint: null }], NOW);
    expect(await dueListings(client, NOW, 10)).toEqual(["alpha", "beta"]);
    await saveListing(client, "alpha", Date.UTC(2021, 0, 1), NOW);
    await saveListing(client, "beta", null, NOW);
    expect(await dueListings(client, NOW, 10)).toEqual([]);
    await syncTokenFacts(client, [{ id: "alpha", mint: null }, { id: "beta", mint: null }], NOW + LISTING_RETRY_MS + 1);
    expect(await dueListings(client, NOW + LISTING_RETRY_MS + 1, 10)).toEqual(["beta"]);
    // A later "no date" answer never erases a known date.
    await saveListing(client, "alpha", null, NOW + 1);
    expect((await readTokenFacts(client, NOW)).get("alpha")?.listedAt).toBe(Date.UTC(2021, 0, 1));
  });

  it("lets one refresh run at a time and spaces the next one", async () => {
    expect(await acquireFactsLease(client, NOW, 60_000)).toBe(true);
    expect(await acquireFactsLease(client, NOW + 1_000, 60_000)).toBe(false);
    await releaseFactsLease(client, NOW, 270_000);
    expect(await acquireFactsLease(client, NOW + 100_000, 60_000)).toBe(false);
    expect(await acquireFactsLease(client, NOW + 270_000, 60_000)).toBe(true);
  });

  it("cleans up coins that left the list a month ago", async () => {
    await syncTokenFacts(client, [{ id: "gone", mint: null }], NOW - FACTS_RETENTION_MS - 1);
    await syncTokenFacts(client, [{ id: "kept", mint: null }], NOW);
    const result = await client.execute(staleFactsCleanup(NOW, 100));
    expect(result.rowsAffected).toBe(1);
    expect((await client.execute("SELECT id FROM token_facts")).rows.map((row) => String(row.id))).toEqual(["kept"]);
  });
});
