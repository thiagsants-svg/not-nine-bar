"use client";

/**
 * The heater, in the Station's top row while it heats: its power (%), a bar
 * that fills to it with stripes running while it's on, and its current (A)
 * with the watts at the machine's mains voltage. Read only.
 */
export function HeaterReadout({ power, current, voltage }: { power: number; current?: number; voltage?: number | null }) {
  const on = power > 0.5;
  const watts = current != null && voltage ? Math.round(current * voltage) : null;
  return (
    <div className="min-w-0 overflow-hidden border-t-2 border-[var(--ink)] pt-1.5">
      <p className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-[var(--ink)]/65">
        Heater
        {/* A dot that breathes while it's on, faster at full power */}
        <span className={`h-2 w-2 rounded-full ${on ? "bg-[var(--heat)] motion-safe:animate-pulse" : "bg-[var(--ink)]/25"}`}
          style={on ? { animationDuration: power >= 99 ? "0.8s" : "1.8s" } : undefined} />
      </p>
      <p className="text-[clamp(1.5rem,3.3vmax,2.6rem)] font-extrabold tracking-tight tabular-nums leading-tight whitespace-nowrap text-[var(--heat)]">
        {Math.round(power)}<span className="ml-1 text-xs font-medium text-[var(--ink)]/65">%</span>
      </p>
      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-[var(--ink)]/10" role="meter" aria-label="Heater power"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(power)}>
        <div className={`h-full rounded-full bg-[var(--heat)] transition-[width] duration-700 ${on ? "motion-safe:animate-bar-stripes" : ""}`}
          style={{
            width: `${Math.max(0, Math.min(100, power))}%`,
            backgroundImage: on ? "linear-gradient(135deg, rgb(255 255 255 / 0.35) 25%, transparent 25%, transparent 50%, rgb(255 255 255 / 0.35) 50%, rgb(255 255 255 / 0.35) 75%, transparent 75%, transparent)" : undefined,
            backgroundSize: "20px 100%",
          }} />
      </div>
      {current != null && (
        <p className="mt-0.5 truncate text-xs tabular-nums text-[var(--ink)]/70">
          {current.toFixed(2)} A{watts != null && <> · {watts} W</>}
        </p>
      )}
    </div>
  );
}
