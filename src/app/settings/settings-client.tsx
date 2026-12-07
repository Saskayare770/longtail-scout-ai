"use client";

import { useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, RangeInput, Select, Switch, TextInput } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { ScoreWeightsEditor } from "@/app/settings/score-weights-editor";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { cn } from "@/lib/utils";
import type { Currency, Density, Sector } from "@/lib/types";

const SECTIONS = [
  { id: "data", label: "Data source" },
  { id: "currency", label: "Currency" },
  { id: "display", label: "Display" },
  { id: "scanner", label: "Scanner defaults" },
  { id: "score", label: "Score model" },
  { id: "alerts", label: "Alerts" },
  { id: "ai", label: "AI research" },
] as const;

export function SettingsClient({ sectors }: { sectors: Sector[] }) {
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
        description="Preferences persist to this browser only. The data source selector is wired ahead of phase two — selecting CoinGecko will not make network calls yet."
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
                    ? "bg-lime/10 font-medium text-lime ring-1 ring-inset ring-lime/20"
                    : "text-muted hover:bg-white/[0.04] hover:text-ink",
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
                <Field label="Data provider" hint="phase one">
                  <SegmentedControl
                    options={[
                      { value: "mock", label: "Simulated dataset" },
                      { value: "coingecko", label: "CoinGecko (not connected)" },
                    ]}
                    value={preferences.dataSource}
                    onChange={(value) => {
                      update({ dataSource: value as "mock" | "coingecko" });
                      if (value === "coingecko") {
                        push({
                          title: "CoinGecko not connected yet",
                          description: "Screens keep serving the simulated dataset until the adapter is implemented.",
                          tone: "warning",
                        });
                      }
                    }}
                    ariaLabel="Data provider"
                  />
                </Field>
                <Switch
                  checked
                  onChange={() => undefined}
                  label="Read-only simulation"
                  description="No outbound network requests are made in this build."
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
                  checked={preferences.compactNumbers}
                  onChange={(value) => update({ compactNumbers: value })}
                  label="Compact large numbers"
                  description="Render 1.2B instead of 1,200,000,000."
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
                <Field label="Minimum liquidity" hint={`$${(preferences.scanner.minLiquidity / 1000).toFixed(0)}k`}>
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
                    accent="#a78bfa"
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
                            on ? "bg-lime/12 text-lime ring-lime/30" : "bg-white/[0.03] text-dim ring-line hover:text-muted",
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
                    accent="#ffb545"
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
                <Field label="Default model">
                  <Select
                    ariaLabel="Default research model"
                    value={preferences.ai.model}
                    onChange={(value) => updateSection("ai", { model: value as typeof preferences.ai.model })}
                    options={[
                      { value: "scout-fast", label: "Scout Fast — quick summaries" },
                      { value: "scout-deep", label: "Scout Deep — balanced" },
                      { value: "scout-research", label: "Scout Research — long-form" },
                    ]}
                  />
                </Field>
                <Field label="Temperature" hint={preferences.ai.temperature.toFixed(1)}>
                  <RangeInput
                    ariaLabel="Default temperature"
                    min={0}
                    max={1}
                    step={0.1}
                    value={preferences.ai.temperature}
                    onChange={(value) => updateSection("ai", { temperature: value })}
                    accent="#a78bfa"
                  />
                </Field>
                <Switch
                  checked={preferences.ai.includeRisks}
                  onChange={(value) => updateSection("ai", { includeRisks: value })}
                  label="Include risks by default"
                />
                <Switch
                  checked={preferences.ai.citeSources}
                  onChange={(value) => updateSection("ai", { citeSources: value })}
                  label="Cite sources by default"
                />
                <div className="py-2">
                  <TextInput
                    value="Deterministic simulation — no API key required"
                    readOnly
                    aria-label="AI provider"
                    className="text-dim"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </Card>
      </div>
    </div>
  );
}
