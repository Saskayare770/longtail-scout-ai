import { describe, expect, it } from "vitest";
import {
  addSelection,
  findPickerToken,
  isMintAddress,
  listedIdFor,
  pickerListUrl,
  withStartTokens,
  mayBeMint,
  pickerList,
  requestedTokenIds,
  resolvePrefill,
  unmatchedNotes,
  searchPickerTokens,
  selectionProblem,
  tokenRule,
} from "@/components/research/composer-logic";
import { PICKER_TOKENS } from "@/components/research/test-fixtures";

describe("searchPickerTokens", () => {
  it("matches symbol, name or id and ranks exact and prefix matches first", () => {
    expect(searchPickerTokens(PICKER_TOKENS, "zeta").map((token) => token.id)).toEqual(["zeta-test", "zeta-wrapped"]);
    expect(searchPickerTokens(PICKER_TOKENS, "$ZETA")[0].id).toBe("zeta-test");
    expect(searchPickerTokens(PICKER_TOKENS, "finance").map((token) => token.symbol)).toEqual(["ALF"]);
    expect(searchPickerTokens(PICKER_TOKENS, "omega-coin").map((token) => token.symbol)).toEqual(["OMG"]);
    expect(searchPickerTokens(PICKER_TOKENS, "   ")).toEqual([]);
    expect(searchPickerTokens(PICKER_TOKENS, "nothing-like-this")).toEqual([]);
  });

  it("finds listed coins by their mint address, whole or by its start", () => {
    const ZETA_MINT = "ZetaMint9kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eW";
    const PUMP_MINT = "Abc9kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eWpump";
    const mints = new Map([
      ["zeta-test", ZETA_MINT],
      ["omega-coin", PUMP_MINT],
    ]);
    expect(searchPickerTokens(PICKER_TOKENS, ZETA_MINT, 8, mints).map((token) => token.id)).toEqual(["zeta-test"]);
    expect(searchPickerTokens(PICKER_TOKENS, `  ${ZETA_MINT} `, 8, mints)[0].id).toBe("zeta-test");
    expect(searchPickerTokens(PICKER_TOKENS, "ZetaMint9k", 8, mints)[0].id).toBe("zeta-test");
    // Base58 is case-sensitive, and short or trailing fragments ("pump") match no mint.
    expect(searchPickerTokens(PICKER_TOKENS, "zetamint9k", 8, mints)).toEqual([]);
    expect(searchPickerTokens(PICKER_TOKENS, "pump", 8, mints)).toEqual([]);
    expect(searchPickerTokens(PICKER_TOKENS, "Abc9k", 8, mints)).toEqual([]);
    // Without the mints the address finds nothing; tokens listed by mint match through their id.
    expect(searchPickerTokens(PICKER_TOKENS, ZETA_MINT)).toEqual([]);
    expect(searchPickerTokens(PICKER_TOKENS, "DupMint1111", 8)[0].symbol).toBe("DUP");
  });

  it("tells whole addresses from fragments worth loading mints for", () => {
    expect(isMintAddress("So11111111111111111111111111111111111111112")).toBe(true);
    expect(isMintAddress(" So11111111111111111111111111111111111111112 ")).toBe(true);
    expect(isMintAddress("So111")).toBe(false);
    expect(isMintAddress("0x1234567890abcdef1234567890abcdef12345678")).toBe(false);
    expect(mayBeMint("So1111")).toBe(true);
    expect(mayBeMint("bonk")).toBe(false);
    expect(mayBeMint("omega-coin")).toBe(false);
  });

  it("finds the listed token a full address belongs to", () => {
    const mint = "ZetaMint9kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eW";
    const mints = new Map([["zeta-test", mint]]);
    expect(listedIdFor(PICKER_TOKENS, mint, mints)).toBe("zeta-test");
    // Without the mints only tokens listed by their mint are recognised.
    expect(listedIdFor(PICKER_TOKENS, mint)).toBeNull();
    const listedByMint = PICKER_TOKENS.find((token) => isMintAddress(token.id))!.id;
    expect(listedIdFor(PICKER_TOKENS, listedByMint)).toBe(listedByMint);
    expect(listedIdFor(PICKER_TOKENS, "So11111111111111111111111111111111111111112", mints)).toBeNull();
    // Before the picker's own list arrives, the mint list alone finds the coin.
    expect(listedIdFor([], mint, mints)).toBe("zeta-test");
  });

  it("starts the picker with the page's tokens and switches to the whole list once it arrives", () => {
    const [zeta, omega] = PICKER_TOKENS;
    const lookedUp = { id: "FreshMint1111111111111111111111111111111111", symbol: "NEW", name: "Fresh", image: null, sector: "Meme" as const };
    expect(withStartTokens([zeta], null)).toEqual([zeta]);
    expect(withStartTokens([zeta], PICKER_TOKENS)).toBe(PICKER_TOKENS);
    // A token looked up outside the tracked list stays, ahead of the list.
    expect(withStartTokens([lookedUp, omega], PICKER_TOKENS)).toEqual([lookedUp, ...PICKER_TOKENS]);
    expect(pickerListUrl("coingecko")).toBe("/api/research/tokens?source=coingecko");
  });

  it("respects the result limit", () => {
    expect(searchPickerTokens(PICKER_TOKENS, "o", 2)).toHaveLength(2);
  });
});

describe("selection rules", () => {
  it("swaps the pick for single-token templates and stops at the maximum for compare", () => {
    expect(addSelection(["zeta-test"], "omega-coin", "risk_review")).toEqual(["omega-coin"]);
    expect(addSelection([], "omega-coin", "move_24h")).toEqual(["omega-coin"]);
    expect(addSelection(["a"], "a", "compare")).toEqual(["a"]);
    expect(addSelection(["a", "b"], "c", "compare")).toEqual(["a", "b", "c"]);
    expect(addSelection(["a", "b", "c", "d", "e"], "f", "compare")).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("explains what is missing or too much", () => {
    expect(selectionProblem("risk_review", 0)).toBe("Pick 1 token.");
    expect(selectionProblem("risk_review", 1)).toBeNull();
    expect(selectionProblem("risk_review", 3)).toBe("Risk review takes 1 token: remove 2.");
    expect(selectionProblem("compare", 1)).toBe("Pick at least 2 tokens (1 selected).");
    expect(selectionProblem("compare", 5)).toBeNull();
    expect(selectionProblem("compare", 6)).toBe("Compare takes up to 5 tokens: remove 1.");
    expect(tokenRule("compare")).toBe("2–5 tokens");
    expect(tokenRule("move_24h")).toBe("1 token");
  });
});

describe("prefill from the URL", () => {
  it("keeps only well-formed, unique ids, at most five", () => {
    expect(requestedTokenIds("bonk, wif,,bonk")).toEqual(["bonk", "wif"]);
    expect(requestedTokenIds(["a,b", "c"])).toEqual(["a", "b", "c"]);
    expect(requestedTokenIds("a,b,c,d,e,f,g")).toHaveLength(5);
    expect(requestedTokenIds("<script>,ok_id,../x,a b")).toEqual(["ok_id"]);
    expect(requestedTokenIds(undefined)).toEqual([]);
  });

  it("finds tokens by id, case-insensitive id, or an unambiguous symbol", () => {
    expect(findPickerToken("zeta-test", PICKER_TOKENS)?.id).toBe("zeta-test");
    expect(findPickerToken("ZETA-TEST", PICKER_TOKENS)?.id).toBe("zeta-test");
    expect(findPickerToken("omg", PICKER_TOKENS)?.id).toBe("omega-coin");
    // Two tokens share DUP, so the symbol alone picks neither.
    expect(findPickerToken("dup", PICKER_TOKENS)).toBeNull();
    expect(findPickerToken("DupMint222222222222222222222222222222222222", PICKER_TOKENS)?.name).toBe("Dup Two");
  });

  it("validates the template and the tokens against the picker list", () => {
    expect(resolvePrefill("risk_review", "zeta-test", PICKER_TOKENS)).toEqual({
      template: "risk_review",
      tokenIds: ["zeta-test"],
      unmatched: [],
    });
    expect(resolvePrefill("compare", "zeta-test,omg,missing-coin", PICKER_TOKENS)).toEqual({
      template: "compare",
      tokenIds: ["zeta-test", "omega-coin"],
      unmatched: [{ id: "missing-coin", reason: "not_looked_up" }],
    });
    // The server's lookup outcome decides the reason.
    expect(resolvePrefill("compare", "zeta-test,missing-coin", PICKER_TOKENS, new Map([["missing-coin", "not_found"]])).unmatched).toEqual([
      { id: "missing-coin", reason: "not_found" },
    ]);
    // Unknown template: inferred from the number of tokens.
    expect(resolvePrefill("price_target", "zeta-test,omg", PICKER_TOKENS).template).toBe("compare");
    expect(resolvePrefill(undefined, "omg", PICKER_TOKENS).template).toBe("risk_review");
    expect(resolvePrefill(undefined, undefined, PICKER_TOKENS)).toEqual({ template: null, tokenIds: [], unmatched: [] });
    // A single-token template keeps only the first match.
    expect(resolvePrefill("move_24h", "zeta-test,omg", PICKER_TOKENS).tokenIds).toEqual(["zeta-test"]);
    // The same token twice (id and symbol) is selected once.
    expect(resolvePrefill("compare", "zeta-test,ZETA", PICKER_TOKENS).tokenIds).toEqual(["zeta-test"]);
  });

  it("says why each requested token was not selected", () => {
    const address = "9puiEx7Rc4nqUtMnAchDYexhWh2vNadSMSGKimoypump";
    const notes = unmatchedNotes(
      [
        { id: address, reason: "not_found" },
        { id: "slow-coin", reason: "unavailable" },
        { id: "second-coin", reason: "not_looked_up" },
        { id: "third-coin", reason: "not_looked_up" },
      ],
      (id) => (id === address ? "9pui…pump" : id),
    );
    expect(notes).toEqual([
      "No token found for 9pui…pump: neither the tracked list nor the market data knows it, so it was not selected.",
      "slow-coin could not be looked up right now, so it was not selected. Try again in a minute.",
      "Not selected: second-coin, third-coin. Only one token outside the tracked list is looked up at a time.",
    ]);
    expect(unmatchedNotes([])).toEqual([]);
  });

  it("builds a light, de-duplicated picker list", () => {
    const list = pickerList([
      { id: "a", symbol: "A", name: "Alpha", image: null, sector: "DeFi" },
      { id: "a", symbol: "A2", name: "Alpha again", image: null, sector: "DeFi" },
      { id: "b", symbol: "B", name: "Beta", image: "https://coin-images.coingecko.com/b.png", sector: "Meme" },
    ]);
    expect(list).toEqual([
      { id: "a", symbol: "A", name: "Alpha", image: null, sector: "DeFi" },
      { id: "b", symbol: "B", name: "Beta", image: "https://coin-images.coingecko.com/b.png", sector: "Meme" },
    ]);
  });
});
