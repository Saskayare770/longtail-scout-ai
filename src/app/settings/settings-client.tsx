"use client";

import Link from "next/link";
import { useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, RangeInput, Select, Switch } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { ScoreWeightsEditor } from "@/app/settings/score-weights-editor";
import { AccountEntry } from "@/components/account/account-entry";
import { NAV_ROUTES } from "@/components/layout/nav-config";
import { NavIcon } from "@/components/layout/nav-icon";
import { ThemeToggle } from "@/components/layout/sidebar";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useSessionUser } from "@/components/providers/session-provider";
import { useSyncStatus } from "@/components/account/sync-control";
import { useToast } from "@/components/providers/toast-provider";
import { LANGUAGE_OPTIONS } from "@/components/research/composer-logic";
import { resolveLanguage } from "@/components/research/run-guard";
import { DEFAULT_LIMITS } from "@/lib/ai/limits";
import { formatMoneyCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Currency, Density, Sector, Theme } from "@/lib/types";

const SECTIONS = [
  { id: "currency", label: "Currency" },
  { id: "display", label: "Display" },
  { id: "scanner", label: "Scanner defaults" },
  { id: "score", label: "Score model" },
  { id: "alerts", label: "Alerts" },
  { id: "ai", label: "AI research" },
] as const;

/**
 * Phones and tablets have no sidebar "More" menu, so its entries (account,
 * Scanner, theme) open the Settings page there. Hidden from `lg` up, where the
 * sidebar shows them instead.
 */
function MobileAccountGroup() {
  const scanner = NAV_ROUTES.scanner;
  return (
    <section aria-labelledby="settings-account-app" className="lg:hidden">
      <Card>
        <div className="px-3.5 pb-1 pt-3">
          <h2 id="settings-account-app" className="text-[13px] font-semibold tracking-tight text-ink">
            Account &amp; app
          </h2>
        </div>
        <div className="divide-y divide-line/70 px-1.5 pb-1.5">
          <div className="py-1">
            <AccountEntry variant="row" />
          </div>
          <div className="py-1">
            <Link
              href={scanner.href}
              className="group flex min-h-8 items-center gap-2.5 rounded-[9px] px-2.5 text-[12px] text-muted hover:bg-glass/[0.05] hover:text-ink pointer-coarse:min-h-9"
            >
              <NavIcon name={scanner.icon} className="text-dim group-hover:text-accent" />
              <span>{scanner.label}</span>
              <svg viewBox="0 0 12 12" className="ml-auto size-3 text-dim" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <path d="M4.5 2.5 8 6l-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>
          <div className="py-1">
            <ThemeToggle className="min-h-8 px-2.5" />
          </div>
        </div>
      </Card>
    </section>
  );
}

export function SettingsClient({ sectors }: { sectors: Sector[] }) {
  const { preferences, update, updateSection, reset } = usePreferences();
  const user = useSessionUser();
  const syncStatus = useSyncStatus();
  const syncFailing = user !== null && syncStatus === "error";
  const { push } = useToast();
  const [active, setActive] = useState<(typeof SECTIONS)[number]["id"]>("currency");

  const toggleSector = (sector: Sector) => {
    const next = preferences.scanner.sectors.includes(sector)
      ? preferences.scanner.sectors.filter((item) => item !== sector)
      : [...preferences.scanner.sectors, sector];
    updateSection("scanner", { sectors: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <MobileAccountGroup />

      <PageIntro
        eyebrow="Settings"
        title="Configure the terminal"
        description={
          user
            ? "Preferences are saved to your account and follow you to every device where you sign in. Market data is read-only: nothing is traded or signed."
            : "Preferences are saved in this browser. Sign in to keep them on every device. Market data is read-only: nothing is traded or signed."
        }
        actions={
          <>
            <Badge tone={syncFailing || !user ? "amber" : "mint"} size="sm" mono>
              {!user ? "this browser" : syncFailing ? "not synced yet" : "synced"}
            </Badge>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                reset();
                push({ title: "Preferences reset to defaults", tone: "info" });
              }}
            >
              Reset all
            </Button>
          </>
        }
      />

      <div className="grid gap-2.5 lg:grid-cols-[190px_minmax(0,1fr)]">
        <Card className="h-fit lg:sticky lg:top-[4.5rem]">
          <nav className="p-1.5" aria-label="Settings sections">
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => setActive(section.id)}
                aria-current={active === section.id ? "true" : undefined}
                className={cn(
                  "flex h-8 w-full items-center rounded-md px-2.5 text-left text-[11.5px] transition-colors",
                  active === section.id
                    ? "bg-accent/10 font-medium text-accent ring-1 ring-inset ring-accent/20"
                    : "text-muted hover:bg-glass/[0.04] hover:text-ink",
                )}
              >
                {section.label}
              </button>
            ))}
          </nav>
        </Card>

        <Card className="min-w-0">
          <div className="border-b border-line p-3.5">
            <CardHeader
              title={SECTIONS.find((section) => section.id === active)?.label ?? "Settings"}
              hint="Changes save automatically"
            />
          </div>

          <div className="divide-y divide-line/70 px-3.5">
            {active === "currency" ? (
              <div>
                <Field label="Display currency" hint="default USD">
                  <SegmentedControl
                    options={[
                      { value: "USD", label: "USD $" },
                      { value: "EUR", label: "EUR €" },
                      { value: "GBP", label: "GBP £" },
                      { value: "SOL", label: "SOL ◎" },
                    ]}
                    value={preferences.currency}
                    onChange={(value) => update({ currency: value as Currency })}
                    ariaLabel="Display currency"
                  />
                </Field>
                <p className="py-2 text-[10.5px] leading-relaxed text-dim">
                  Conversion uses a fixed simulated FX table so figures stay reproducible across sessions.
                </p>
              </div>
            ) : null}

            {active === "display" ? (
              <div>
                <Field label="Theme">
                  <SegmentedControl
                    options={[
                      { value: "dark", label: "Dark" },
                      { value: "light", label: "Light" },
                    ]}
                    value={preferences.theme}
                    onChange={(value) => update({ theme: value as Theme })}
                    ariaLabel="Theme"
                  />
                </Field>
                <Field label="Row density">
                  <SegmentedControl
                    options={[
                      { value: "cozy", label: "Cozy" },
                      { value: "compact", label: "Compact" },
                    ]}
                    value={preferences.density}
                    onChange={(value) => update({ density: value as Density })}
                    ariaLabel="Row density"
                  />
                </Field>
                <Switch
                  checked={preferences.showSparklines}
                  onChange={(value) => update({ showSparklines: value })}
                  label="Show sparklines"
                  description="Inline 7-day trend in token tables."
                />
                <Switch
                  checked={preferences.reducedMotion}
                  onChange={(value) => update({ reducedMotion: value })}
                  label="Reduce motion"
                  description="Disable chart and hover animations."
                />
              </div>
            ) : null}

            {active === "scanner" ? (
              <div>
                <Field
                  label="Minimum liquidity"
                  hint={formatMoneyCompact(preferences.scanner.minLiquidity, preferences.currency)}
                >
                  <RangeInput
                    ariaLabel="Default minimum liquidity"
                    min={50_000}
                    max={2_000_000}
                    step={50_000}
                    value={preferences.scanner.minLiquidity}
                    onChange={(value) => updateSection("scanner", { minLiquidity: value })}
                  />
                </Field>
                <Field label="Minimum score" hint={String(preferences.scanner.minScore)}>
                  <RangeInput
                    ariaLabel="Default minimum score"
                    min={0}
                    max={90}
                    step={5}
                    value={preferences.scanner.minScore}
                    onChange={(value) => updateSection("scanner", { minScore: value })}
                    accent="var(--color-violet)"
                  />
                </Field>
                <Field label="Sector allow-list" hint="empty = all">
                  <div className="flex flex-wrap gap-1">
                    {sectors.map((sector) => {
                      const on = preferences.scanner.sectors.includes(sector);
                      return (
                        <button
                          key={sector}
                          type="button"
                          onClick={() => toggleSector(sector)}
                          aria-pressed={on}
                          className={cn(
                            "rounded-md px-1.5 py-0.5 text-[10px] ring-1 ring-inset transition-colors",
                            "pointer-coarse:min-h-8 pointer-coarse:px-2.5 pointer-coarse:text-[11px]",
                            on ? "bg-accent/12 text-accent ring-accent/30" : "bg-glass/[0.03] text-dim ring-line hover:text-muted",
                          )}
                        >
                          {sector}
                        </button>
                      );
                    })}
                  </div>
                </Field>
                <Switch
                  checked={preferences.scanner.includeHighRisk}
                  onChange={(value) => updateSection("scanner", { includeHighRisk: value })}
                  label="Include high-risk tokens"
                  description="Applies anywhere scanner defaults are used, including Overview highlights."
                />
                <Switch
                  checked={preferences.scanner.requireVerified}
                  onChange={(value) => updateSection("scanner", { requireVerified: value })}
                  label="Require verified data"
                  description="Hide tokens whose liquidity, pool age or holder count is missing instead of listing them as unverified."
                />
              </div>
            ) : null}

            {active === "score" ? (
              <ScoreWeightsEditor
                key={JSON.stringify(preferences.scoreWeights)}
                saved={preferences.scoreWeights}
                onApply={(weights) => {
                  update({ scoreWeights: weights });
                  push({
                    title: "Score weights applied",
                    description: "Every screen now ranks tokens with the new weights.",
                    tone: "success",
                  });
                }}
              />
            ) : null}

            {active === "alerts" ? (
              <div>
                <p className="mt-3 rounded-lg border border-amber/20 bg-amber/[0.06] px-2.5 py-1.5 text-[10px] leading-relaxed text-amber">
                  Alert rules are saved in this browser but not delivered yet: sending alerts needs a background job and
                  an account backend (phase 6). Nothing is monitored while you are away.
                </p>
                <Switch
                  checked={preferences.alerts.enabled}
                  onChange={(value) => updateSection("alerts", { enabled: value })}
                  label="Enable alerts"
                  description="In-app alerts only in this phase."
                />
                <Field label="Score threshold" hint={String(preferences.alerts.scoreThreshold)}>
                  <RangeInput
                    ariaLabel="Alert score threshold"
                    min={50}
                    max={95}
                    step={5}
                    value={preferences.alerts.scoreThreshold}
                    onChange={(value) => updateSection("alerts", { scoreThreshold: value })}
                    accent="var(--color-amber)"
                  />
                </Field>
                <Field label="Delivery channel">
                  <Select
                    ariaLabel="Alert channel"
                    value={preferences.alerts.channel}
                    onChange={(value) =>
                      updateSection("alerts", { channel: value as typeof preferences.alerts.channel })
                    }
                    options={[
                      { value: "in-app", label: "In-app" },
                      { value: "email", label: "Email (coming soon)" },
                      { value: "webhook", label: "Webhook (coming soon)" },
                    ]}
                  />
                </Field>
              </div>
            ) : null}

            {active === "ai" ? (
              <div>
                <p className="py-2.5 text-[11px] leading-relaxed text-muted">
                  Runs only on live data · up to {DEFAULT_LIMITS.perVisitorPerHour} runs per hour per visitor.
                </p>
                <Field label="Default answer language">
                  <SegmentedControl
                    options={LANGUAGE_OPTIONS}
                    value={resolveLanguage(preferences.ai.language)}
                    onChange={(value) => updateSection("ai", { language: value })}
                    ariaLabel="Default answer language"
                  />
                  <p className="mt-1.5 text-[10.5px] leading-relaxed text-dim">
                    Used for new research runs; each run can still pick English or Soomaali. App labels stay in English.
                  </p>
                </Field>
              </div>
            ) : null}
          </div>
        </Card>
      </div>
    </div>
  );
}
