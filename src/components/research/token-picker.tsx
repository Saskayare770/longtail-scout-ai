"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { TokenMark } from "@/components/market/token-mark";
import { loadPaletteTokens, useTokenIdentities } from "@/components/layout/palette-tokens";
import { useFieldLabel, type FieldControlKind } from "@/components/ui/controls";
import {
  isMintAddress,
  listedIdFor,
  mayBeMint,
  searchPickerTokens,
  type ResearchPickerToken,
} from "@/components/research/composer-logic";
import { Button } from "@/components/ui/button";
import { shortAddress } from "@/lib/format";
import { SECTOR_ACCENT } from "@/lib/score";
import type { DataSourceId, PaletteToken } from "@/lib/types";
import { cn } from "@/lib/utils";

/** "loading" until the picker's whole list has arrived after the page's first screen; "failed" if it could not. */
export type PickerListStatus = "loading" | "ready" | "failed";

interface TokenPickerProps {
  tokens: readonly ResearchPickerToken[];
  listStatus?: PickerListStatus;
  onRetryList?: () => void;
  /** Selected token ids, in order. */
  selected: readonly string[];
  /** The template's maximum; with 1, picking another token replaces the current one. */
  max: number;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  disabled?: boolean;
  /** id of the text describing the selection rule (and any problem with it). */
  describedBy?: string;
  /** Data source of the list: typing an address loads the listed tokens' mints for it (from the cached palette list). */
  source?: DataSourceId;
}

function mintsOf(list: readonly PaletteToken[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const token of list) if (token.mint) out.set(token.id, token.mint);
  return out;
}

/**
 * Searchable token picker (symbol, name, id or mint address) with removable chips.
 * Mint addresses load only once the search looks like one. A full address is
 * picked by itself when it is pasted, when the box is left with it, or on
 * Enter: as the listed token it belongs to, else as the address, which the
 * server looks up when the run starts (one token outside the list per run).
 *
 * Combobox pattern like the command palette: focus stays in the input, the
 * highlighted option is exposed through aria-activedescendant, ↑/↓ move, Enter
 * adds, Escape clears the search, Backspace on an empty search removes the last
 * chip. The list is in the page flow (not a popover), so a card never clips it.
 */
export function TokenPicker({
  tokens,
  listStatus = "ready",
  onRetryList,
  selected,
  max,
  onAdd,
  onRemove,
  disabled,
  describedBy,
  source,
}: TokenPickerProps) {
  const field = useFieldLabel();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listboxId = useId();

  // Set once the search first looks like an address; the mints then stay loaded for this picker.
  const [mintsWanted, setMintsWanted] = useState(false);
  const identities = useTokenIdentities(mintsWanted && source ? source : null);
  const mints = useMemo(() => {
    if (!identities) return undefined;
    const out = new Map<string, string>();
    for (const [id, identity] of identities) if (identity.mint) out.set(id, identity.mint);
    return out;
  }, [identities]);
  // A pasted address waiting for the mint list, and one refused (a second address outside the list).
  const [checking, setChecking] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  // The search text as of the last change, for answers that arrive after a load.
  const latestQuery = useRef("");

  const byId = useMemo(() => new Map(tokens.map((token) => [token.id, token])), [tokens]);
  // Listed by the picker's list or, before it arrives, by the mint list (a picked address of a listed coin).
  const unlisted = selected.filter((id) => !byId.has(id) && !identities?.has(id));
  const listReady = listStatus === "ready";
  const results = useMemo(() => searchPickerTokens(tokens, query, 8, mints), [tokens, query, mints]);
  const addressQuery = mayBeMint(query);
  const address = isMintAddress(query) ? query.trim() : null;
  const full = max > 1 && selected.length >= max;
  const searching = open && query.trim() !== "";
  const expanded = searching && results.length > 0;
  const activeIndex = results.length === 0 ? -1 : Math.min(active, results.length - 1);
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const setSearch = (value: string) => {
    latestQuery.current = value;
    setQuery(value);
  };

  const choose = (token: ResearchPickerToken) => {
    if (disabled || selected.includes(token.id) || full) return;
    onAdd(token.id);
    setSearch("");
    setActive(0);
  };

  /** Picks a full address: the listed token with that mint, else the address itself (looked up by the server on run). */
  const pickAddress = (address: string, mintMap: ReadonlyMap<string, string> | undefined) => {
    setChecking((current) => (current === address ? null : current));
    // The search changed while the mints loaded: the visitor moved on.
    if (latestQuery.current.trim() !== address || disabled || full) return;
    const id = listedIdFor(tokens, address, mintMap) ?? address;
    if (!selected.includes(id)) {
      // The server researches at most one token outside the tracked list per run.
      if (id === address && max > 1 && unlisted.length > 0) {
        setRefused(address);
        return;
      }
      onAdd(id);
    }
    setRefused(null);
    setSearch("");
    setActive(0);
  };

  const resolveAddress = (address: string) => {
    if (mints || !source) {
      pickAddress(address, mints);
      return;
    }
    setMintsWanted(true);
    setChecking(address);
    loadPaletteTokens(source).then(
      (list) => pickAddress(address, mintsOf(list)),
      // Without the list the address is still researchable: the server resolves it.
      () => pickAddress(address, undefined),
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + results.length) % results.length);
    } else if (event.key === "Enter") {
      // Never submit the research form from the search box.
      event.preventDefault();
      const token = expanded && activeIndex >= 0 ? results[activeIndex] : undefined;
      if (token) choose(token);
      else if (address) resolveAddress(address);
    } else if (event.key === "Escape") {
      if (query) {
        event.preventDefault();
        setSearch("");
        setActive(0);
      }
    } else if (event.key === "Backspace" && query === "" && selected.length > 0) {
      onRemove(selected[selected.length - 1]);
    }
  };

  return (
    <div>
      <div
        className={cn(
          "flex flex-wrap items-center gap-1 rounded-lg bg-glass/[0.04] px-1.5 py-1 ring-1 ring-inset ring-line transition-colors",
          "focus-within:bg-glass/[0.06] focus-within:ring-2 focus-within:ring-accent",
          disabled && "opacity-60",
        )}
      >
        {selected.map((id) => {
          const token = byId.get(id);
          // An address outside the list shows short; the server names it when the run starts.
          const symbol = token?.symbol ?? (isMintAddress(id) ? shortAddress(id) : id);
          return (
            <span
              key={id}
              title={token ? undefined : id}
              className="inline-flex items-center gap-1 rounded-md bg-glass/[0.06] py-0.5 pl-1 pr-0.5 text-[11px] text-ink ring-1 ring-inset ring-line-strong"
            >
              {token ? (
                <TokenMark
                  symbol={token.symbol}
                  accent={SECTOR_ACCENT[token.sector]}
                  image={token.image}
                  name={token.name}
                  size={16}
                />
              ) : null}
              <span className="font-mono">{symbol}</span>
              <button
                type="button"
                onClick={() => onRemove(id)}
                disabled={disabled}
                aria-label={`Remove ${symbol}`}
                title={`Remove ${symbol}`}
                className="grid size-5 place-items-center rounded text-dim transition-colors hover:bg-glass/[0.08] hover:text-ink disabled:pointer-events-none pointer-coarse:min-h-9 pointer-coarse:min-w-9"
              >
                <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                  <path d="M3 3l6 6M9 3l-6 6" strokeLinecap="round" />
                </svg>
              </button>
            </span>
          );
        })}
        <input
          id={field?.controlId}
          aria-labelledby={field?.labelId}
          aria-label={field ? undefined : "Search tokens"}
          aria-describedby={describedBy}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? listboxId : undefined}
          aria-activedescendant={expanded && activeIndex >= 0 ? optionId(activeIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={query}
          placeholder={
            full ? `Maximum ${max} tokens` : selected.length > 0 && max > 1 ? "Add another token…" : "Search symbol, name or mint address…"
          }
          onChange={(event) => {
            setSearch(event.target.value);
            if (source && mayBeMint(event.target.value)) setMintsWanted(true);
            setRefused(null);
            setActive(0);
            setOpen(true);
          }}
          onPaste={(event) => {
            // A whole address pasted into an empty search is picked at once: no need to choose it from the list.
            const text = event.clipboardData.getData("text").trim();
            if (query.trim() !== "" || !isMintAddress(text)) return;
            event.preventDefault();
            setSearch(text);
            setRefused(null);
            setOpen(true);
            resolveAddress(text);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            // Leaving the box with a whole address in it picks it, so it is never left typed but unpicked.
            if (address && checking !== address) resolveAddress(address);
          }}
          onKeyDown={onKeyDown}
          className="h-7 min-w-[9rem] flex-1 bg-transparent px-1 text-[12px] text-ink outline-none placeholder:text-dim disabled:cursor-not-allowed pointer-coarse:h-9"
        />
      </div>

      {expanded ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Matching tokens"
          className="mt-1 max-h-64 overflow-y-auto rounded-lg border border-line-strong bg-panel p-1 scroll-thin"
        >
          {results.map((token, index) => {
            const picked = selected.includes(token.id);
            const unavailable = picked || full;
            return (
              <li
                key={token.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                aria-disabled={unavailable || undefined}
                // Keep focus in the input so the list stays open while choosing.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(token)}
                onMouseMove={() => {
                  if (index !== activeIndex) setActive(index);
                }}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pointer-coarse:min-h-10",
                  index === activeIndex ? "bg-glass/[0.07]" : "",
                  unavailable && "cursor-default opacity-55",
                )}
              >
                <TokenMark
                  symbol={token.symbol}
                  accent={SECTOR_ACCENT[token.sector]}
                  image={token.image}
                  name={token.name}
                  size={22}
                />
                <span className="font-mono text-[11.5px] font-medium text-ink">{token.symbol}</span>
                <span className="min-w-0 truncate text-[11px] text-muted">{token.name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-2">
                  <span className="hidden text-[9.5px] text-dim sm:inline">{token.sector}</span>
                  {/* Searching by address: show the mint it matched, not the CoinGecko id. */}
                  <span className="max-w-[9rem] truncate font-mono text-[9.5px] text-dim">
                    {addressQuery && mints?.get(token.id) ? shortAddress(mints.get(token.id)!) : token.id}
                  </span>
                  {picked ? <span className="text-[9.5px] font-medium text-accent">added</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {address && checking === address ? (
        <p className="mt-1 px-1 text-[10.5px] text-dim">Checking this address…</p>
      ) : address && refused === address ? (
        <p className="mt-1 px-1 text-[10.5px] text-rose">
          Only one token outside the tracked list can be researched per run: remove {shortAddress(unlisted[0] ?? "")} first.
        </p>
      ) : searching && results.length === 0 && !address && !listReady ? (
        listStatus === "failed" ? (
          <p className="mt-1 flex flex-wrap items-center gap-2 px-1 text-[10.5px] text-dim">
            Token search could not load right now; a pasted mint address still works.
            {onRetryList ? (
              <Button type="button" size="xs" variant="ghost" onClick={onRetryList}>
                Try again
              </Button>
            ) : null}
          </p>
        ) : (
          <p className="mt-1 px-1 text-[10.5px] text-dim">Loading the token list…</p>
        )
      ) : searching && results.length === 0 ? (
        <p className="mt-1 px-1 text-[10.5px] text-dim">
          {address
            ? "No listed token has this address. Press Enter to add it: it is looked up when the run starts."
            : `No tracked token matches “${query.trim()}”${addressQuery && mintsWanted && !mints ? " yet: still loading mint addresses…" : "."}`}
        </p>
      ) : null}
      {unlisted.length > 0 && listReady ? (
        <p className="mt-1 px-1 text-[10.5px] text-dim">
          {unlisted.map(shortAddress).join(", ")} {unlisted.length === 1 ? "is" : "are"} not in the tracked list: looked up when the run starts.
        </p>
      ) : null}
      <p className="sr-only" aria-live="polite">
        {searching ? `${results.length} matching token${results.length === 1 ? "" : "s"}` : ""}
      </p>
    </div>
  );
}
TokenPicker.fieldControl = "native" satisfies FieldControlKind;
