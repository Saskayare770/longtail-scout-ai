"use client";

import Link from "next/link";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { TokenMark } from "@/components/market/token-mark";
import { useTokenIdentities } from "@/components/layout/palette-tokens";
import { useFieldLabel, type FieldControlKind } from "@/components/ui/controls";
import { isMintAddress, mayBeMint, searchPickerTokens, type ResearchPickerToken } from "@/components/research/composer-logic";
import { shortAddress } from "@/lib/format";
import { SECTOR_ACCENT } from "@/lib/score";
import type { DataSourceId } from "@/lib/types";
import { cn } from "@/lib/utils";

interface TokenPickerProps {
  tokens: readonly ResearchPickerToken[];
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
  /** Where to look up a full mint address that no listed token has (omit to offer no lookup). */
  lookupHref?: (address: string) => string;
}

/**
 * Searchable token picker (symbol, name, id or mint address) with removable chips.
 * Mint addresses load only once the search looks like one; a full address no
 * listed token has offers a lookup instead.
 *
 * Combobox pattern like the command palette: focus stays in the input, the
 * highlighted option is exposed through aria-activedescendant, ↑/↓ move, Enter
 * adds, Escape clears the search, Backspace on an empty search removes the last
 * chip. The list is in the page flow (not a popover), so a card never clips it.
 */
export function TokenPicker({ tokens, selected, max, onAdd, onRemove, disabled, describedBy, source, lookupHref }: TokenPickerProps) {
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
  const lookupLink = useRef<HTMLAnchorElement>(null);

  const byId = useMemo(() => new Map(tokens.map((token) => [token.id, token])), [tokens]);
  const results = useMemo(() => searchPickerTokens(tokens, query, 8, mints), [tokens, query, mints]);
  const addressQuery = mayBeMint(query);
  const address = isMintAddress(query) ? query.trim() : null;
  const full = max > 1 && selected.length >= max;
  const searching = open && query.trim() !== "";
  const expanded = searching && results.length > 0;
  const activeIndex = results.length === 0 ? -1 : Math.min(active, results.length - 1);
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const choose = (token: ResearchPickerToken) => {
    if (disabled || selected.includes(token.id) || full) return;
    onAdd(token.id);
    setQuery("");
    setActive(0);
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
      // A pasted address no listed token has: Enter looks it up, like the link below the box.
      else lookupLink.current?.click();
    } else if (event.key === "Escape") {
      if (query) {
        event.preventDefault();
        setQuery("");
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
          const symbol = token?.symbol ?? id;
          return (
            <span
              key={id}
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
            setQuery(event.target.value);
            if (source && mayBeMint(event.target.value)) setMintsWanted(true);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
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

      {searching && results.length === 0 ? (
        address && lookupHref && !full && !disabled ? (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 px-1 text-[10.5px] text-dim">
            <span>{mints ? "No listed token has this address." : "Not found in the list yet."}</span>
            <Link
              ref={lookupLink}
              href={lookupHref(address)}
              // Keep focus in the search box, or the hint disappears before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              className="font-medium text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center"
            >
              Look up this address →
            </Link>
          </p>
        ) : (
          <p className="mt-1 px-1 text-[10.5px] text-dim">
            No tracked token matches “{query.trim()}”{addressQuery && mintsWanted && !mints ? " yet: still loading mint addresses…" : "."}
          </p>
        )
      ) : null}
      <p className="sr-only" aria-live="polite">
        {searching ? `${results.length} matching token${results.length === 1 ? "" : "s"}` : ""}
      </p>
    </div>
  );
}
TokenPicker.fieldControl = "native" satisfies FieldControlKind;
