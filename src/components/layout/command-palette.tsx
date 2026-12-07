"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { NAV_PRIMARY, NAV_SECONDARY } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { cn } from "@/lib/utils";
import type { PaletteToken } from "@/lib/types";

interface CommandPaletteProps {
  onClose: () => void;
  tokens: PaletteToken[];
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

/**
 * Mounted only while open, so query and cursor always start clean —
 * that removes any need for a reset effect.
 */
export function CommandPalette({ onClose, tokens }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, []);

  const items = useMemo<Item[]>(() => {
    const navigation: Item[] = [
      ...NAV_PRIMARY.map((item) => ({
        id: `nav-${item.href}`,
        label: item.label,
        group: "Navigate" as const,
        href: item.href,
        icon: item.icon,
        hint: item.href === "/" ? "Market overview" : undefined,
      })),
      ...NAV_SECONDARY.map((item) => ({
        id: `nav-${item.href}`,
        label: item.label,
        group: "Navigate" as const,
        href: item.href,
        icon: item.icon,
        hint: "Preferences",
      })),
    ];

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

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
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

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="absolute inset-0 bg-void/70 backdrop-blur-[3px]" onClick={onClose} />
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
            aria-label="Search"
          />
          <kbd className="rounded border border-line bg-glass/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-dim">ESC</kbd>
        </div>

        <div className="max-h-[52vh] overflow-y-auto p-1.5 scroll-thin">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12px] text-dim">No matches for “{query}”.</p>
          ) : (
            groups.map((group) => {
              const groupItems = items.filter((item) => item.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="mb-1">
                  <div className="px-2.5 pb-1 pt-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-dim">
                    {group}
                  </div>
                  {groupItems.map((item) => {
                    runningIndex += 1;
                    const index = runningIndex;
                    const selected = index === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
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
                            <kbd className="rounded border border-line bg-glass/[0.05] px-1 py-px font-mono text-[8.5px] text-dim">
                              ↵
                            </kbd>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-line bg-surface/60 px-3.5 py-2 text-[9.5px] text-dim">
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line px-1 font-mono text-[8.5px]">↑↓</kbd> navigate
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-line px-1 font-mono text-[8.5px]">↵</kbd> open
          </span>
          <span className="ml-auto num">{items.length} results</span>
        </div>
      </div>
    </div>
  );
}
