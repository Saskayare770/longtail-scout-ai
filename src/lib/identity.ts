/**
 * Telling tokens apart. On Solana the mint address is the only identifier
 * nobody else can reuse: names, symbols and logos can be copied, and several
 * issuers sell tokens of the same company under similar names. Pure helpers,
 * shared by the lists, the token page and the AI fact sheet.
 */

/** The wrapped SOL mint: native SOL itself has no mint account. */
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";

export type TokenizedKind = "stock" | "etf" | "pre-ipo";

export interface TokenizedAsset {
  /** What the token tracks, e.g. "Micron Technology". */
  underlying: string;
  /** Who issued this token, e.g. "Backpack", "Ondo", "xStocks". */
  issuer: string;
  kind: TokenizedKind;
}

const ETF_LIKE = /\b(ETF|Trust|Fund|Index)\b|iShares|SPDR|Vanguard|Invesco|S&?P ?500|Nasdaq|\bQQQ\b|\bTQQQ\b/i;
/** "Micron Technology (Backpack Securities)", "Alphabet Class A (Ondo Tokenized Stock)", "SpaceX (Tessera Pre-IPO)". */
const PAREN_ISSUER = /^(.+?)\s*\(\s*(.+?)\s+(Securities|Tokenized(?:\s+(?:Stock|ETF))?|Pre-IPO)\s*\)\s*$/i;
/** "NVIDIA xStock", "Micron Technology rStock", "Apple bStocks". */
const SUFFIX_STOCK = /^(.+?)\s+([xrba])Stocks?$/i;
/** "OpenAI PreStocks". */
const PRE_STOCKS = /^(.+?)\s+PreStocks?$/i;

function kindOf(underlying: string, hint: string): TokenizedKind {
  if (/pre-?ipo|prestock/i.test(hint)) return "pre-ipo";
  if (/etf/i.test(hint) || ETF_LIKE.test(underlying)) return "etf";
  return "stock";
}

/**
 * A token that stands for an off-chain stock, fund or pre-IPO share, read
 * from its name, or null. Its market cap is the value of the tokens that
 * issuer minted, never the company's own market cap.
 */
export function tokenizedAsset(name: string): TokenizedAsset | null {
  const text = name.trim().replace(/\s+/g, " ");
  const paren = PAREN_ISSUER.exec(text);
  if (paren) {
    const [, underlying, issuer, tail] = paren;
    return { underlying: underlying.trim(), issuer: issuer.trim(), kind: kindOf(underlying, tail) };
  }
  const suffix = SUFFIX_STOCK.exec(text);
  if (suffix) {
    const [, underlying, letter] = suffix;
    return { underlying: underlying.trim(), issuer: `${letter.toLowerCase()}Stocks`, kind: kindOf(underlying, "") };
  }
  const pre = PRE_STOCKS.exec(text);
  if (pre) return { underlying: pre[1].trim(), issuer: "PreStocks", kind: "pre-ipo" };
  return null;
}

export const TOKENIZED_KIND_LABEL: Record<TokenizedKind, string> = {
  stock: "Tokenized stock",
  etf: "Tokenized fund",
  "pre-ipo": "Pre-IPO token",
};

/** One line explaining what a tokenized asset's market cap measures. */
export function tokenMarketCapNote(asset: TokenizedAsset): string {
  return `Value of the tokens ${asset.issuer} has issued, not ${asset.underlying}'s own market value. Other issuers' ${asset.underlying} tokens are separate tokens with their own mint and market cap.`;
}

/** How symbols are compared: case and surrounding spaces do not matter ("$WIF" and "wif" are the same symbol). */
export function symbolKey(symbol: string): string {
  return symbol.trim().replace(/^\$/, "").toUpperCase();
}

/** How many tokens in `tokens` use each symbol. */
export function symbolCounts(tokens: ReadonlyArray<{ symbol: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    const key = symbolKey(token.symbol);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Another listed token that uses the same symbol (the token page warns and links it). */
export interface SameSymbolToken {
  slug: string;
  name: string;
  mint: string;
}

/** What a list entry needs for the same-symbol check (full tokens and the palette's entries both fit). */
interface ListedIdentity {
  id: string;
  slug: string;
  symbol: string;
  name: string;
  mint: string;
  coingeckoId?: string | null;
}

/**
 * Up to `limit` other tokens in `list` with `token`'s symbol, in `list` order or sorted by `order`.
 * The token itself is left out by id, mint or CoinGecko id: a page opened by mint may list the same
 * token under its CoinGecko id.
 */
export function sameSymbolIn<T extends ListedIdentity>(
  list: readonly T[],
  token: Pick<ListedIdentity, "id" | "symbol" | "mint" | "coingeckoId">,
  order?: (a: T, b: T) => number,
  limit = 5,
): SameSymbolToken[] {
  const key = symbolKey(token.symbol);
  if (!key) return [];
  const coingeckoId = token.coingeckoId ?? null;
  const others = list.filter(
    (item) =>
      symbolKey(item.symbol) === key &&
      item.id !== token.id &&
      !(token.mint !== "" && item.mint === token.mint) &&
      !(coingeckoId !== null && (item.coingeckoId === coingeckoId || item.id === coingeckoId)),
  );
  if (order) others.sort(order);
  return others.slice(0, limit).map((item) => ({ slug: item.slug, name: item.name, mint: item.mint }));
}

export interface CopyTarget {
  /** The text the copy button puts on the clipboard. */
  value: string;
  /** What that text is, for the button's label. */
  what: "mint" | "wrapped SOL mint" | "contract" | "CoinGecko id";
  /** A warning shown above the copy button when the value is not this token's own Solana mint. */
  warning: string | null;
}

export interface IdentitySource {
  mint: string;
  coingeckoId?: string | null;
  source?: "mock" | "coingecko" | string;
  /** The token's contract on another chain, when it has no Solana mint (token page only). */
  otherContract?: { chain: string; address: string } | null;
}

/**
 * What a token's copy button copies, and the warning it carries. Every token
 * gets something to copy: its Solana mint; for native SOL the wrapped SOL
 * mint; otherwise its contract on another chain or its CoinGecko id.
 */
export function copyTarget(token: IdentitySource): CopyTarget | null {
  const simulated = token.source === "mock" ? "Simulated dataset: this address is made up, never send funds to it" : null;
  if (token.mint) return { value: token.mint, what: "mint", warning: simulated };
  if (token.coingeckoId === "solana") {
    return { value: WRAPPED_SOL_MINT, what: "wrapped SOL mint", warning: "Native SOL has no mint address; this copies the wrapped SOL (wSOL) mint" };
  }
  if (token.otherContract) {
    return {
      value: token.otherContract.address,
      what: "contract",
      warning: `No Solana mint on record; this copies its contract on ${token.otherContract.chain}`,
    };
  }
  if (token.coingeckoId) {
    return { value: token.coingeckoId, what: "CoinGecko id", warning: "No Solana mint on record; this copies its CoinGecko id" };
  }
  return null;
}
