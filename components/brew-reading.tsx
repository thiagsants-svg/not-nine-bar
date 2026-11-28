/**
 * The reading of a filter brew under its chart (lib/brew-control.ts readBrew):
 * where the dot landed, what to try next (a suggestion, never an order), what
 * a bypass did, and how it moved against the previous brew of the coffee.
 */

import { readBrew, type BrewReadingInput } from "@/lib/brew-control";

export function BrewReadingNote(props: BrewReadingInput) {
  const r = readBrew(props);
  return (
    <div className="grid gap-1 rounded-md border border-[var(--ink)]/15 p-3 text-sm">
      <p className="text-base font-semibold">{r.diagnosis}</p>
      <p className={r.tone === "keep" ? "text-[var(--good)]" : "text-[var(--ink)]/85"}>{r.action}</p>
      {r.bypassNote && <p className="text-[var(--ink)]/70">{r.bypassNote}</p>}
      {r.compare && <p className="text-[var(--ink)]/70">{r.compare}</p>}
    </div>
  );
}
