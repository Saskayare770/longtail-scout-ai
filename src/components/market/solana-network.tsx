import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { formatInt, formatScanTime } from "@/lib/format";
import type { SolanaNetworkStatus } from "@/lib/types";

/** "5h 12m", "38m", "<1m". */
function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "<1m";
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

/**
 * Live state of the Solana network, read from the blockchain: throughput,
 * slot time, the current slot and how far the epoch is. `status` is null
 * when the network could not be read this time.
 */
export function SolanaNetworkCard({ status }: { status: SolanaNetworkStatus | null }) {
  const tiles = status
    ? [
        { label: "Transactions / sec", value: status.tps === null ? "—" : formatInt(status.tps) },
        { label: "Slot time", value: status.slotTimeMs === null ? "—" : `${Math.round(status.slotTimeMs)} ms` },
        { label: "Current slot", value: status.slot === null ? "—" : formatInt(status.slot) },
        { label: "Block height", value: status.blockHeight === null ? "—" : formatInt(status.blockHeight) },
      ]
    : [];
  return (
    <Card>
      <div className="p-3.5">
        <CardHeader
          title="Solana network"
          hint="Live from the blockchain"
          action={
            <Badge tone="outline" size="xs" mono>
              <ToneDot tone={status ? "mint" : "amber"} pulse={Boolean(status)} />
              mainnet
            </Badge>
          }
        />
        {status ? (
          <>
            <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2">
              {tiles.map((tile) => (
                <div key={tile.label}>
                  <dt className="text-[9px] uppercase tracking-[0.1em] text-dim">{tile.label}</dt>
                  <dd className="num font-mono text-[12.5px] text-ink">{tile.value}</dd>
                </div>
              ))}
            </dl>
            {status.epoch !== null && status.epochProgressPct !== null ? (
              <div className="mt-3">
                <div className="flex items-baseline justify-between text-[10px]">
                  <span className="text-muted">Epoch {formatInt(status.epoch)}</span>
                  <span className="num font-mono text-dim">
                    {status.epochProgressPct.toFixed(1)}%
                    {status.epochEndsInMs === null ? "" : ` · ~${duration(status.epochEndsInMs)} left`}
                  </span>
                </div>
                <div
                  className="mt-1 h-1.5 overflow-hidden rounded-full bg-glass/[0.06]"
                  role="progressbar"
                  aria-label={`Epoch ${status.epoch} progress`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(status.epochProgressPct)}
                >
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-brand),var(--color-mint))]"
                    style={{ width: `${Math.min(100, status.epochProgressPct)}%` }}
                  />
                </div>
              </div>
            ) : null}
            <p className="num mt-2.5 font-mono text-[9.5px] text-dim">
              {status.sampleMinutes === null ? "" : `Non-vote transactions, ${Math.round(status.sampleMinutes)}-minute average · `}
              as of {formatScanTime(status.fetchedAt)}
            </p>
          </>
        ) : (
          <p className="mt-2 text-[11px] text-dim">The Solana network could not be read right now. It is tried again on the next visit.</p>
        )}
      </div>
    </Card>
  );
}
