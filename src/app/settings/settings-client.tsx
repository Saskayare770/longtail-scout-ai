"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { writeSourceCookie, type SourceInfo } from "@/lib/data/source";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, RangeInput, Select, Switch } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { ScoreWeightsEditor } from "@/app/settings/score-weights-editor";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { LANGUAGE_OPTIONS } from "@/components/research/composer-logic";
import { resolveLanguage } from "@/components/research/run-guard";
import { DEFAULT_LIMITS } from "@/lib/ai/limits";
import { formatMoneyCompact } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Currency, Density, Sector, DataSourceId, Theme } from "@/lib/types";

const SECTIONS = [
  { id: "data", label: "Data source" },
  { id: "currency", label: "Currency" },
  { id: "display", label: "Display" },
  { id: "scanner", label: "Scanner defaults" },
  { id: "score", label: "Score model" },
  { id: "alerts", label: "Alerts" },
  { id: "ai", label: "AI research" },
] as const;

export function SettingsClient({ sectors, source }: { sectors: Sector[]; source: SourceInfo }) {
  const router = useRouter();
  const switchSource = (next: DataSourceId) => {
    if (next === source.active) return;
    writeSourceCookie(next);
    update({ dataSource: next });
    push({
      title: next === "coingecko" ? "Switched to live CoinGecko data" : "Switched to the simulated dataset",
      description: next === "coingecko" ? "Pages reload with live Solana data." : "All figures are now simulated and labelled as such.",
      tone: "info",
    });
    router.refresh();
  };
  const { preferences, update, updateSection, reset } = usePreferences();
  const { push } = useToast();
  const [active, setActive] = useState<(typeof SECTIONS)[number]["id"]>("data");

  const toggleSector = (sector: Sector) => {
    const next = preferences.scanner.sectors.includes(sector)
      ? preferences.scanner.sectors.filter((item) => item !== sector)
      : [...preferences.scanner.sectors, sector];
    updateSection("scanner", { sectors: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="Settings"
        title="Configure the terminal"
        description={
          source.liveAvailable
            ? "Preferences persist to this browser only. Live data comes from CoinGecko through the server; your API key never reaches the browser."
            : "Preferences persist to this browser only. No CoinGecko API key is configured on the server, so the simulated dataset is used."
        }
        actions={
          <>
            <Badge tone="amber" size="sm" mono>
              local only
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
            {active === "data" ? (
              <div>
                <Field label="Data provider" hint={source.active === "coingecko" ? "live" : "simulated"}>
                  {source.liveAvailable ? (
                    <SegmentedControl
                      options={[
                        { value: "coingecko", label: "CoinGecko (live)" },
                        { value: "mock", label: "Simulated dataset" },
                      ]}
                      value={source.active}
                      onChange={(value) => switchSource(value as DataSourceId)}
                      ariaLabel="Data provider"
                    />
                  ) : (
                    <p className="text-[11px] leading-relaxed text-muted">
                      Simulated dataset. To use live data, set <code className="font-mono text-ink">COINGECKO_API_KEY</code> in
                      the server environment (for local development: <code className="font-mono text-ink">.env.local</code>) and
                      restart the server.
                    </p>
                  )}
                </Field>
                <Switch
                  checked
                  onChange={() => undefined}
                  label="Read-only"
                  description={
                    source.active === "coingecko"
                      ? "Market data is read from CoinGecko on the server and cached for a few minutes. Nothing is traded or signed."
                      : "Every figure is simulated. No outbound network requests are made for market data."
                  }
                  disabled
                />
              </div>
            ) : null}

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
                <div className="py-2.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <h4 className="text-[12.5px] font-medium text-ink">AI provider</h4>
                    <span className="num text-[10.5px] text-dim">
                      {source.active === "coingecko" ? "live data on" : "simulated data on"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                    Gemini (Google AI Studio free tier) · <span className="font-mono text-ink">gemini-3.5-flash-lite</span> ·
                    runs only on live data · {DEFAULT_LIMITS.perVisitorPerHour} runs/hour per visitor
                  </p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-dim">
                    {source.active === "coingecko"
                      ? "The AI research page says whether the server has an AI key configured. Every statement must cite the market data it used; answers are never simulated."
                      : "You are on the simulated dataset, so the AI research page shows a local simulation and no model is called. Switch to live data under Data source to use the AI."}
                  </p>
                </div>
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
                <p className="my-3 rounded-lg border border-amber/20 bg-amber/[0.06] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber">
                  Only public market data is sent. On Google&apos;s free tier, prompts may be used to improve Google&apos;s
                  products. Your optional question is sent too, so leave out personal details. Run history stays in this
                  browser.
                </p>
              </div>
            ) : null}
          </div>
        </Card>
      </div>
    </div>
  );
}
