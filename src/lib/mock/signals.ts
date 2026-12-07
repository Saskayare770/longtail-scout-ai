import type { Signal, Trade } from "@/lib/types";
import { hashString, seededRandom } from "@/lib/utils";
import { TOKENS } from "@/lib/mock/tokens";

export const SIGNALS: Signal[] = [
  {
    id: "sig-slerf-breakout",
    tokenId: "slerf",
    kind: "breakout",
    title: "Volume breakout · SLERF",
    detail: "24h volume at 7.2× its 30-day median while holder count climbs steadily. Breakout is being absorbed, not sold.",
    strength: 94,
    agoMinutes: 2,
  },
  {
    id: "sig-myro-accumulation",
    tokenId: "myro",
    kind: "accumulation",
    title: "Quiet accumulation · MYRO",
    detail: "17 wallets added over $25k of exposure in six hours with no matching price move. Consistent with staged bids.",
    strength: 88,
    agoMinutes: 11,
  },
  {
    id: "sig-hammy-warning",
    tokenId: "hammy",
    kind: "warning",
    title: "Supply concentration · HAMMY",
    detail: "Top 10 wallets hold 68% of float. Liquidity is $142k against $2.1M of 24h volume — exit depth is thin.",
    strength: 81,
    agoMinutes: 18,
  },
  {
    id: "sig-layer-liquidity",
    tokenId: "layer",
    kind: "liquidity",
    title: "Pool depth expanding · LAYER",
    detail: "Primary pool added $420k of depth in 24h, moving slippage on a $10k buy below 0.4%.",
    strength: 76,
    agoMinutes: 26,
  },
  {
    id: "sig-nos-breakout",
    tokenId: "nos",
    kind: "breakout",
    title: "Momentum ignition · NOS",
    detail: "Price and volume rising together for four consecutive hours after 11 days of compression.",
    strength: 79,
    agoMinutes: 34,
  },
  {
    id: "sig-boden-warning",
    tokenId: "boden",
    kind: "warning",
    title: "Liquidity draining · BODEN",
    detail: "Pool depth down 22% in 48h as holders exit into a falling bid. Narrative has rotated away.",
    strength: 64,
    agoMinutes: 47,
  },
  {
    id: "sig-ore-accumulation",
    tokenId: "ore",
    kind: "accumulation",
    title: "Miner accumulation · ORE",
    detail: "Net token supply held by mining wallets increased 3.4% this week with no exchange inflow.",
    strength: 72,
    agoMinutes: 58,
  },
  {
    id: "sig-popcat-breakout",
    tokenId: "popcat",
    kind: "breakout",
    title: "Social + volume sync · POPCAT",
    detail: "Mentions up 3.1× and turnover above 13% — the cleanest meme setup on the board right now.",
    strength: 86,
    agoMinutes: 71,
  },
];

const WALLET_PREFIX = ["7xKq", "9dRm", "3fTy", "Bq4n", "Gk8s", "2mWv"];

/** Deterministic recent-trade feed per token. */
export function tradesFor(tokenId: string, price: number, count = 14): Trade[] {
  const token = TOKENS.find((item) => item.id === tokenId);
  const liquidity = token?.metrics.liquidity ?? 250_000;
  const rand = seededRandom(hashString(`trades:${tokenId}`));

  return Array.from({ length: count }, (_, index) => {
    const side = rand() > 0.42 ? "buy" : "sell";
    const scale = index < 3 ? 4 : 1;
    const amountUsd = Math.round((180 + rand() * (liquidity / 90)) * scale);
    const wallet = `${WALLET_PREFIX[Math.floor(rand() * WALLET_PREFIX.length)]}…${Math.floor(rand() * 9000 + 1000)}`;
    return {
      id: `${tokenId}-trade-${index}`,
      side,
      amountUsd,
      price: Number((price * (0.985 + rand() * 0.03)).toFixed(price < 1 ? 6 : 3)),
      wallet,
      at: new Date(Date.now() - index * (12_000 + rand() * 40_000)).toISOString(),
    };
  });
}
