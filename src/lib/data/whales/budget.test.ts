import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BUDGET_KEEP_DAYS,
  budgetDay,
  returnWhaleCredits,
  staleBudgetCleanup,
  takeWhaleCredits,
  WHALE_DAILY_CAPS,
  whaleCreditsUsed,
} from "@/lib/data/whales/budget";
import { migrate } from "@/lib/db/schema";

const NOW = Date.UTC(2026, 11, 15, 23, 59);
const DAY = 86_400_000;

let client: Client;

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await migrate(client);
});

afterEach(() => client.close());

describe("whale credit budget", () => {
  it("stays within about 110k credits a month", () => {
    const daily = Object.values(WHALE_DAILY_CAPS).reduce((sum, cap) => sum + cap, 0);
    expect(daily * 31).toBeLessThanOrEqual(110_500);
  });

  it("grants credits up to the day's cap, partly near it, then none", async () => {
    expect(await takeWhaleCredits(client, "trades", 6, NOW, 10)).toEqual({ day: "2026-12-15", granted: 6 });
    expect(await takeWhaleCredits(client, "trades", 6, NOW, 10)).toEqual({ day: "2026-12-15", granted: 4 });
    expect(await takeWhaleCredits(client, "trades", 1, NOW, 10)).toEqual({ day: "2026-12-15", granted: 0 });
    expect(await takeWhaleCredits(client, "trades", 0, NOW, 10)).toEqual({ day: "2026-12-15", granted: 0 });
    // Kinds have their own caps, and a new UTC day starts from zero.
    expect((await takeWhaleCredits(client, "pick", 2, NOW, 10)).granted).toBe(2);
    expect(await takeWhaleCredits(client, "trades", 3, NOW + 2 * 60_000, 10)).toEqual({ day: "2026-12-16", granted: 3 });
    expect(await whaleCreditsUsed(client, NOW)).toEqual({ trades: 10, pick: 2, traders: 0, wallet: 0 });
  });

  it("takes back unspent credits on the day they came from", async () => {
    const grant = await takeWhaleCredits(client, "wallet", 9, NOW, 10);
    await returnWhaleCredits(client, "wallet", 7, grant.day);
    expect((await whaleCreditsUsed(client, NOW)).wallet).toBe(2);
    await returnWhaleCredits(client, "wallet", 50, grant.day);
    expect((await whaleCreditsUsed(client, NOW)).wallet).toBe(0);
  });

  it("never overspends when callers race", async () => {
    const grants = await Promise.all(Array.from({ length: 8 }, () => takeWhaleCredits(client, "traders", 3, NOW, 10)));
    expect(grants.reduce((sum, grant) => sum + grant.granted, 0)).toBe(10);
  });

  it("deletes days older than the retention", async () => {
    await takeWhaleCredits(client, "trades", 1, NOW - (BUDGET_KEEP_DAYS + 1) * DAY);
    await takeWhaleCredits(client, "trades", 1, NOW);
    const result = await client.execute(staleBudgetCleanup(NOW, 100));
    expect(result.rowsAffected).toBe(1);
    expect(budgetDay(NOW)).toBe("2026-12-15");
  });
});
