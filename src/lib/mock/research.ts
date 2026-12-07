import { MOCK_NOW } from "@/lib/mock/clock";
import type { ResearchRun } from "@/lib/types";

const RUN_SEEDS: Array<Omit<ResearchRun, "createdAt">> = [
  {
    id: "run-meme-rotation",
    query: "Is the meme rotation broadening into mid-cap DeFi?",
    status: "complete",
    agoMinutes: 2,
    runtimeSeconds: 84,
    confidence: 0.82,
    model: "scout-deep",
    summary:
      "Meme flow is broadening rather than reversing. The tell is where the marginal dollar goes after the first leg: this week it lands in lending and perps tokens, not the next meme.",
    thesis: [
      "Meme sector turnover remains the highest on the board at 19.4% of market cap traded daily, but breadth has narrowed from 6 of 9 tokens green to 4 of 9.",
      "Lending and perps tokens (KMNO, DRIFT) show rising pool depth without matching price movement — staged positioning, not retail chase.",
      "The longtail heat index sits at 78 (greed) while average longtail score is 61, a spread that historically precedes rotation into infrastructure.",
      "Stablecoin inflows into Solana DEX pools are up 11% week over week, concentrated in three pools.",
    ],
    risks: [
      "A single large meme liquidation could pull the whole high-beta complex down 20–30% within hours.",
      "Pool depth in mid caps remains one-fifth of majors; slippage on exits is materially worse than the chart implies.",
      "Macro catalyst risk is elevated into the next rate decision.",
    ],
    tags: ["rotation", "defi", "meme", "on-chain"],
    sources: [
      { label: "Pool depth deltas", kind: "on-chain", detail: "48h net liquidity change across 62 tracked pools" },
      { label: "Volume profile", kind: "market", detail: "24h turnover vs 30-day median per sector" },
      { label: "Social breadth", kind: "social", detail: "Mention growth across 4,100 curated accounts" },
      { label: "Composite model", kind: "model", detail: "scout-deep · 14 features · 0.82 calibration" },
    ],
    tokens: ["kmno", "drift", "popcat", "slerf"],
  },
  {
    id: "run-slerf-sustainability",
    query: "Can SLERF's volume breakout hold without new listings?",
    status: "complete",
    agoMinutes: 34,
    runtimeSeconds: 102,
    confidence: 0.64,
    model: "scout-research",
    summary:
      "The breakout is real but fragile. Volume is genuine and buyers are absorbing sells, yet supply concentration and two open contract flags cap how much size the market can take.",
    thesis: [
      "72% of the volume increase comes from wallets that did not trade the token in the prior 30 days — new capital, not wash rotation.",
      "Holder count grew 9.4% over the window, which rules out pure PvP distribution.",
      "Bid-side depth improved from $41k to $96k within 2% of mid, enough to support a $25k exit without collapse.",
    ],
    risks: [
      "Two contract warnings remain open: freeze authority not renounced and top-10 concentration at 54%.",
      "A $50k sell would move price more than 4% — position sizing must stay small.",
      "Social velocity is at the 97th percentile, which historically marks short-term exhaustion within 48h.",
    ],
    tags: ["meme", "risk-review", "slerf"],
    sources: [
      { label: "Wallet cohort analysis", kind: "on-chain", detail: "First-time vs returning traders by size band" },
      { label: "Order book depth", kind: "market", detail: "Bid/ask depth within 2% and 5% of mid" },
      { label: "Contract flags", kind: "on-chain", detail: "Mint/freeze authority and top-holder table" },
      { label: "Sentiment curve", kind: "social", detail: "97th percentile mention velocity, 48h decay model" },
    ],
    tokens: ["slerf", "myro"],
  },
  {
    id: "run-ai-compute",
    query: "Which Solana AI compute tokens have real usage versus narrative?",
    status: "complete",
    agoMinutes: 96,
    runtimeSeconds: 128,
    confidence: 0.71,
    model: "scout-research",
    summary:
      "RENDER and NOS have measurable job volume behind them. GRASS and IO are narrative-led with weak on-chain usage links, and one has an unexplained treasury movement.",
    thesis: [
      "RENDER shows steady job-dispatch growth that tracks its market cap within one standard deviation for 90 days.",
      "NOS has a smaller base but the steepest usage curve — inference jobs up 41% in 30 days.",
      "GRASS token flow does not correlate with its stated dataset demand; treat as sentiment-driven for now.",
      "IO has an unresolved treasury transfer representing 6.8% of float.",
    ],
    risks: [
      "AI narrative beta is high: a single sector headline can reprice the group 15% in a session.",
      "Usage data is self-reported by several networks and cannot be independently verified yet.",
    ],
    tags: ["ai", "fundamentals", "render", "nos", "grass"],
    sources: [
      { label: "Job dispatch logs", kind: "on-chain", detail: "30-day inference and render job counts" },
      { label: "Treasury flows", kind: "on-chain", detail: "Wallet-to-wallet movement above $250k" },
      { label: "Correlation model", kind: "model", detail: "Market cap vs usage, 90-day window" },
    ],
    tokens: ["render", "nos", "grass", "io"],
  },
  {
    id: "run-liquidity-map",
    query: "Map exit liquidity across the top 20 longtail candidates.",
    status: "complete",
    agoMinutes: 214,
    runtimeSeconds: 76,
    confidence: 0.88,
    model: "scout-fast",
    summary:
      "Only six of twenty longtail candidates can absorb a $25k exit with under 3% slippage. The rest look liquid on market cap and are not liquid in practice.",
    thesis: [
      "Median bid depth within 2% of mid across the cohort is $58k — roughly one-tenth of a comparable mid cap.",
      "SLERF, NOS, LAYER, ORE, POPCAT and MYRO clear the $25k exit test.",
      "HAMMY and UFD fail on both depth and supply concentration simultaneously.",
    ],
    risks: [
      "Depth is measured at snapshot time and can vanish in a single block during cascades.",
      "Market makers on Solana can pull quotes faster than any dashboard can report.",
    ],
    tags: ["liquidity", "risk", "scanner"],
    sources: [
      { label: "Pool depth", kind: "on-chain", detail: "Bid depth within 2% of mid, 20 pools" },
      { label: "Slippage simulation", kind: "model", detail: "Simulated $25k market sell per token" },
    ],
    tokens: ["slerf", "nos", "layer", "ore", "popcat", "myro", "hammy", "ufd"],
  },
  {
    id: "run-queued-watchlist",
    query: "Weekly review of my watchlist for score decay.",
    status: "running",
    agoMinutes: 0,
    runtimeSeconds: 0,
    confidence: 0,
    model: "scout-deep",
    summary: "Running factor refresh across 12 watched tokens. Estimated completion in 40s.",
    thesis: [],
    risks: [],
    tags: ["watchlist", "automation"],
    sources: [],
    tokens: [],
  },
];

export const RESEARCH_PROMPT_SUGGESTIONS = [
  "Which longtail tokens have rising depth but flat price?",
  "Explain the POPCAT volume spike in three sentences.",
  "Rank AI compute tokens by usage, not market cap.",
  "What is the biggest exit-liquidity risk in my watchlist?",
  "Compare SOL ecosystem sentiment week over week.",
];

export const RESEARCH_RUNS: ResearchRun[] = RUN_SEEDS.map((run) => ({
  ...run,
  createdAt: new Date(MOCK_NOW.getTime() - run.agoMinutes * 60_000).toISOString(),
}));
