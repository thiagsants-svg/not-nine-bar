"use client";

import { Zap } from "lucide-react";

/** Full-power current to scale the wave against (a 240 V machine draws ~3.8 A) */
const FULL_A = 4.5;

/**
 * The heater's current, in the Station's top row while it heats: the amps, and
 * a wave that runs faster and swings higher with more current. Read only.
 */
export function CurrentReadout({ current }: { current: number }) {
  const share = Math.max(0, Math.min(1, current / FULL_A));
  const on = current > 0.2;
  // A sine wave across the tile, its height following the current
  const amp = 1 + share * 9;
  const d = Array.from({ length: 49 }, (_, i) => {
    const x = i * 5;
    const y = 12 - Math.sin((i / 48) * Math.PI * 6) * amp;
    return `${i ? "L" : "M"}${x},${y.toFixed(2)}`;
  }).join(" ");
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden border-t-2 border-[var(--ink)] pt-1.5">
      <p className="flex items-center gap-1 text-xs uppercase tracking-wider text-[var(--ink)]/65">
        Heater current
        <Zap className={`h-3.5 w-3.5 ${on ? "text-[var(--heat)] motion-safe:animate-pulse" : "text-[var(--ink)]/30"}`}
          style={on ? { animationDuration: "0.9s" } : undefined} aria-hidden />
      </p>
      <p className="text-[clamp(1.5rem,3.3vmax,2.6rem)] font-extrabold tracking-tight tabular-nums leading-tight whitespace-nowrap text-[var(--heat)]">
        {current.toFixed(2)}<span className="ml-1 text-xs font-medium text-[var(--ink)]/65">A</span>
      </p>
      <svg viewBox="0 0 240 24" preserveAspectRatio="none" className="mt-0.5 h-5 w-full" aria-hidden>
        <path d={d} fill="none" stroke="var(--ink)" strokeOpacity={0.12} strokeWidth={1.5} />
        <path d={d} fill="none" stroke="var(--heat)" strokeWidth={2} strokeLinecap="round" strokeDasharray="10 14"
          className={on ? "motion-safe:animate-current-flow" : ""}
          style={{ transition: "d 0.7s", animationDuration: `${(1.6 - share * 1.2).toFixed(2)}s`, opacity: on ? 1 : 0.3 }} />
      </svg>
    </div>
  );
}
