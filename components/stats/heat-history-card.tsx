"use client";

/**
 * Every heating logged on this tablet at a glance: how hot the water went in,
 * how long until it was at temperature, the energy the heater used and how
 * often it went back to full power. Grouped by machine software and by water
 * poured cold or hot, so a firmware update shows as before/after.
 */

import { useSyncExternalStore } from "react";
import { heatingSummary, loadHeatRuns, type HeatingSummary } from "@/lib/heat-log";

const noop = () => () => {};
let cache: { raw: string | null; rows: HeatingSummary[] } = { raw: null, rows: [] };
function snapshot(): HeatingSummary[] {
  const raw = localStorage.getItem("metbarista_heat_log");
  if (raw !== cache.raw) cache = { raw, rows: loadHeatRuns().map(heatingSummary) };
  return cache.rows;
}
const none: HeatingSummary[] = [];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const kindLabel = { cold: "cold", hot: "hot", unknown: "—" } as const;
const wh = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
const restarts = (n: number | null) => (n == null ? "—" : n <= 1 ? "none" : `${n - 1}×`);

export function HeatHistoryCard() {
  const rows = useSyncExternalStore(noop, snapshot, () => none);
  if (!rows.length) return null;

  // Machine software × water: the medians to compare
  const groups = new Map<string, { firmware: string; kind: HeatingSummary["kind"]; runs: HeatingSummary[] }>();
  for (const r of rows) {
    const firmware = r.firmware ?? "unknown";
    const key = `${firmware}|${r.kind}`;
    if (!groups.has(key)) groups.set(key, { firmware, kind: r.kind, runs: [] });
    groups.get(key)!.runs.push(r);
  }
  const manyFirmwares = new Set(rows.map((r) => r.firmware ?? "unknown")).size > 1;
  const recent = rows.slice(-12).reverse();

  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--ink)]/70">Heatings</h2>
      <p className="mt-1 text-sm text-[var(--ink)]/70">
        Every heating the Station watched on this tablet: the water&apos;s temperature once poured, the time until it
        reached the target, the energy the heater used (its current × the machine&apos;s voltage) and how many times it
        went back to full power after cutting. Energy and restarts only on heatings logged since the heater was read.
      </p>

      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-[var(--ink)]/70">
            {manyFirmwares && <th className="font-medium">Software</th>}
            <th className="font-medium">Water</th>
            <th className="font-medium text-right">n</th>
            <th className="font-medium text-right">Ready in</th>
            <th className="font-medium text-right">Energy</th>
          </tr>
        </thead>
        <tbody>
          {[...groups.values()].map((g) => {
            const ready = median(g.runs.flatMap((r) => (r.readySec != null ? [r.readySec] : [])));
            const energy = median(g.runs.flatMap((r) => (r.energyWh != null ? [r.energyWh] : [])));
            return (
              <tr key={`${g.firmware}|${g.kind}`} className="border-t border-[var(--ink)]/10">
                {manyFirmwares && <td className="max-w-[10rem] truncate py-1 pr-2">{g.firmware}</td>}
                <td className="py-1">{g.kind === "unknown" ? "not seen" : `${g.kind} water`}</td>
                <td className="text-right tabular-nums">{g.runs.length}</td>
                <td className="text-right tabular-nums">{ready != null ? clock(ready) : "—"}</td>
                <td className="text-right tabular-nums">{energy != null ? `${wh(energy)} Wh` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-[var(--ink)]/60">Typical (median) values.</p>

      <p className="mt-4 text-base font-semibold">Heating by heating</p>
      <table className="mt-1 w-full text-sm">
        <thead>
          <tr className="text-left text-[var(--ink)]/70">
            <th className="font-medium">When</th>
            <th className="font-medium text-right">Water in</th>
            <th className="font-medium text-right">Ready in</th>
            <th className="font-medium text-right">Energy</th>
            <th className="font-medium text-right">Restarts</th>
          </tr>
        </thead>
        <tbody>
          {recent.map((r) => (
            <tr key={r.start} className="border-t border-[var(--ink)]/10">
              <td className="py-1 whitespace-nowrap">{new Date(r.start).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
              <td className="text-right tabular-nums whitespace-nowrap">{r.waterIn.toFixed(0)} °C <span className="text-[var(--ink)]/60">{kindLabel[r.kind]}</span></td>
              <td className="text-right tabular-nums">{r.readySec != null ? clock(r.readySec) : "—"}</td>
              <td className="text-right tabular-nums">{r.energyWh != null ? `${wh(r.energyWh)} Wh` : "—"}</td>
              <td className="text-right tabular-nums">{restarts(r.fullRuns)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
