/**
 * Simulated market clock. All mock timestamps are derived from this instant so
 * server and client render identically and screenshots stay stable.
 */
export const MOCK_NOW = new Date("2026-12-06T14:32:00.000Z");
export const MOCK_NOW_ISO = MOCK_NOW.toISOString();
