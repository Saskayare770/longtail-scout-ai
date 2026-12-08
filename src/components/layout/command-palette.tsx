"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NAV_ALL } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { cn } from "@/lib/utils";
import type { DataSourceId, PaletteToken } from "@/lib/types";

type CommandPaletteProps = { onClose: () => void } & (
  | {
      /** A fixed token list (tests, or a page that already has one). */
      tokens: PaletteToken[];
      source?: never;
    }
  | {
      /** Source the page was rendered with: the list loads from /api/palette for it on first open. */
      source: DataSourceId;
      tokens?: never;
    }
);

type TokenState = { status: "ready"; tokens: PaletteToken[] } | { status: "loading" } | { status: "error" };

const NO_TOKENS: PaletteToken[] = [];

/** A loaded list is reused for this long before it is refreshed in the background (the server caches it for a minute). */
const PALETTE_TTL_MS = 5 * 60_000;

/** Lists loaded in this tab, by source, so reopening the palette is instant. */
const loadedLists = new Map<DataSourceId, { tokens: PaletteToken[]; at: number }>();
const inflight = new Map<DataSourceId, Promise<PaletteToken[]>>();

/** Fetches the palette's token list once per source at a time (only public token fields; see the route). */
function loadPaletteTokens(source: DataSourceId): Promise<PaletteToken[]> {
  const pending = inflight.get(source);
  if (pending) return pending;
  const request = fetch(`/api/palette?source=${source}`, { headers: { accept: "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Palette tokens unavailable (${response.status})`);
      const body = (await response.json()) as { tokens?: unknown };
      if (!Array.isArray(body.tokens)) throw new Error("Palette tokens: unexpected response");
      const tokens = body.tokens as PaletteToken[];
      loadedLists.set(source, { tokens, at: Date.now() });
      return tokens;
    })
    .finally(() => inflight.delete(source));
  inflight.set(source, request);
  return request;
}

interface Item {
  id: string;
  label: string;
  hint?: string;
  group: "Navigate" | "Tokens";
  href: string;
  icon?: Parameters<typeof NavIcon>[0]["name"];
  accent?: string;
  meta?: string;
  metaTone?: "up" | "down";
}

/** Short descriptions next to page names in the palette. */
const NAV_HINTS: Partial<Record<string, string>> = {
  "/": "Market overview",
  "/new": "Fresh Solana launches",
  "/scanner": "Longtail scanner",
  "/settings": "Preferences",
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Mounted only while open, so query and cursor always start clean —
 * that removes any need for a reset effect.
 *
 * A modal dialog with a combobox: focus stays in the search input, the
 * highlighted result is exposed through aria-activedescendant, Tab cannot leave
 * the dialog, and closing returns focus to whatever opened it.
 */
export function CommandPalette({ onClose, tokens: givenTokens, source }: CommandPaletteProps) {
  const router = useRouter();
  const [loadedState, setLoadedState] = useState<TokenState>(() => {
    const cached = source ? loadedLists.get(source) : undefined;
    return cached ? { status: "ready", tokens: cached.tokens } : { status: "loading" };
  });

  useEffect(() => {
    if (givenTokens || !source) return;
    const cached = loadedLists.get(source);
    if (cached && Date.now() - cached.at < PALETTE_TTL_MS) return;
    let active = true;
    loadPaletteTokens(source).then(
      (tokens) => {
        if (active) setLoadedState({ status: "ready", tokens });
      },
      () => {
        // An older list (if any) stays in use; otherwise token search says it is unavailable.
        if (active && !loadedLists.has(source)) setLoadedState({ status: "error" });
      },
    );
    return () => {
      active = false;
    };
  }, [givenTokens, source]);

  const tokenStatus = givenTokens ? "ready" : loadedState.status;
  const tokens = givenTokens ?? (loadedState.status === "ready" ? loadedState.tokens : NO_TOKENS);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listboxId = `${baseId}results`;
  const optionId = (index: number) => `${baseId}option-${index}`;

  useEffect(() => {
    // Still the opener here: the input only takes focus after the timer below.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => {
      window.clearTimeout(timer);
      if (opener && opener !== document.body && opener.isConnected) opener.focus();
    };
  }, []);

  const items = useMemo<Item[]>(() => {
    // Every screen, including the ones that are not sidebar items (Scanner, Watchlist).
    const navigation: Item[] = NAV_ALL.map((item) => ({
      id: `nav-${item.href}`,
      label: item.label,
      group: "Navigate" as const,
      href: item.href,
      icon: item.icon,
      hint: NAV_HINTS[item.href],
    }));

    const term = query.trim().toLowerCase();
    if (!term) return navigation;

    const matchedNav = navigation.filter((item) => item.label.toLowerCase().includes(term));
    const matchedTokens: Item[] = tokens
      .filter(
        (token) =>
          token.symbol.toLowerCase().includes(term) ||
          token.name.toLowerCase().includes(term) ||
          token.sector.toLowerCase().includes(term) ||
          (term.length >= 6 && token.mint.toLowerCase().includes(term)),
      )
      .slice(0, 6)
      .map((token) => ({
        id: `token-${token.id}`,
        label: token.symbol,
        hint: token.name,
        group: "Tokens" as const,
        href: `/token/${token.slug}`,
        accent: token.accent,
        meta: token.change24h === null ? "" : token.change24h >= 0 ? "▲" : "▼",
        metaTone: token.change24h === null ? undefined : token.change24h >= 0 ? "up" : "down",
      }));

    return [...matchedNav, ...matchedTokens];
  }, [query, tokens]);

  // Clamp during render instead of syncing state to the list length in an effect.
  const activeIndex = items.length === 0 ? 0 : Math.min(cursor, items.length - 1);
  const activeId = items.length > 0 ? optionId(activeIndex) : undefined;

  // Keep the highlighted option visible while arrowing through a scrolled list.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        // Focus trap: Tab and Shift+Tab cycle through the dialog's own focusable elements.
        const dialog = dialogRef.current;
        if (!dialog) return;
        // Result options carry tabIndex -1 (they are reached with the arrow keys), so they are skipped.
        const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (element) => element.tabIndex >= 0,
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const current = document.activeElement;
        if (!first || !last) {
          event.preventDefault();
        } else if (event.shiftKey && (current === first || !dialog.contains(current))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (current === last || !dialog.contains(current))) {
          event.preventDefault();
          first.focus();
        }
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setCursor(items.length ? (activeIndex + 1) % items.length : 0);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setCursor(items.length ? (activeIndex - 1 + items.length) % items.length : 0);
      } else if (event.key === "Enter") {
        const item = items[activeIndex];
        if (item) {
          event.preventDefault();
          router.push(item.href);
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [items, activeIndex, onClose, router]);

  const groups: Array<Item["group"]> = ["Navigate", "Tokens"];
  let runningIndex = -1;
  const searching = query.trim().length > 0;
  const tokenNote = !searching
    ? null
    : tokenStatus === "loading"
      ? "Loading tokens…"
      : tokenStatus === "error"
        ? "Token search is unavailable right now. Try again shortly."
        : null;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="absolute inset-0 bg-void/70 backdrop-blur-[3px]" onClick={onClose} aria-hidden />
      <div className="relative w-full max-w-[560px] animate-[fade-up_0.18s_ease] overflow-hidden rounded-xl border border-line-strong bg-panel palette-shadow shadow-[0_40px_120px_-20px_rgba(0,0,0,0.9)]">
        <div className="flex items-center gap-2.5 border-b border-line px-3.5">
          <svg viewBox="0 0 24 24" className="size-3.5 text-dim" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M16.5 16.5 21 21" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            placeholder="Search tokens, pages, sectors…"
            className="h-12 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-dim"
            aria-label="Search tokens, pages and sectors"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={items.length > 0}
            aria-controls={items.length > 0 ? listboxId : undefined}
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="rounded border border-line bg-glass/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-dim">ESC</kbd>
        </div>

        <div className="max-h-[52vh] overflow-y-auto p-1.5 scroll-thin">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-dim">{tokenNote ?? `No matches for “${query}”.`}</p>
          ) : (
            <div id={listboxId} role="listbox" aria-label="Results">
              {groups.map((group) => {
                const groupItems = items.filter((item) => item.group === group);
                if (groupItems.length === 0) return null;
                const headingId = `${baseId}group-${group}`;
                return (
                  <div key={group} role="group" aria-labelledby={headingId} className="mb-1">
                    <div
                      id={headingId}
                      className="px-2.5 pb-1 pt-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-dim"
                    >
                      {group}
                    </div>
                    {groupItems.map((item) => {
                      runningIndex += 1;
                      const index = runningIndex;
                      const selected = index === activeIndex;
                      return (
                        // Options are not Tab stops: focus stays in the input (aria-activedescendant),
                        // and mousedown is cancelled so clicking one does not steal it.
                        <button
                          key={item.id}
                          id={optionId(index)}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          tabIndex={-1}
                          onMouseDown={(event) => event.preventDefault()}
                          onMouseEnter={() => setCursor(index)}
                          onClick={() => {
                            router.push(item.href);
                            onClose();
                          }}
                          className={cn(
                            "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors",
                            selected ? "bg-glass/[0.07]" : "hover:bg-glass/[0.04]",
                          )}
                        >
                          {item.icon ? (
                            <NavIcon name={item.icon} className={selected ? "text-accent" : "text-dim"} />
                          ) : (
                            <span
                              aria-hidden
                              className="grid size-5 place-items-center rounded-full text-[8px] font-bold"
                              style={{ backgroundColor: `color-mix(in srgb, ${item.accent} 14%, transparent)`, color: `color-mix(in srgb, ${item.accent} var(--mark-mix), var(--color-ink))` }}
                            >
                              {item.label.slice(0, 2)}
                            </span>
                          )}
                          <span className="text-[12px] font-medium text-ink">{item.label}</span>
                          {item.hint ? <span className="truncate text-[11px] text-dim">{item.hint}</span> : null}
                          <span className="ml-auto flex items-center gap-2">
                            {item.meta ? (
                              <span
                                className={cn(
                                  "num font-mono text-[10.5px]",
                                  item.metaTone === "up" ? "text-mint" : "text-rose",
                                )}
                              >
                                {item.meta}
                              </span>
                            ) : null}
                            {selected ? (
                              <kbd
                                aria-hidden
                                className="rounded border border-line bg-glass/[0.05] px-1 py-px font-mono text-[8.5px] text-dim"
                              >
                                ↵
                              </kbd>
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
          {items.length > 0 && tokenNote ? <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-dim">{tokenNote}</p> : null}
        </div>

        <div className="flex items-center gap-3 border-t border-line bg-surface/60 px-3.5 py-2 text-[9.5px] text-dim">
          <span className="flex items-center gap-1" aria-hidden>
            <kbd className="rounded border border-line px-1 font-mono text-[8.5px]">↑↓</kbd> navigate
          </span>
          <span className="flex items-center gap-1" aria-hidden>
            <kbd className="rounded border border-line px-1 font-mono text-[8.5px]">↵</kbd> open
          </span>
          <span className="ml-auto num" aria-live="polite">
            {items.length} results{searching && tokenStatus === "loading" ? " · loading tokens" : ""}
          </span>
        </div>
      </div>
    </div>
  );
}
