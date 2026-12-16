/**
 * Hot water poured into an idle machine: the sensors read it near boiling,
 * then fall as the cold group takes the heat, and settle (~65 °C). The
 * machine's heating predicts from where the sensors are when it starts, so
 * starting before they settle can leave it not heating (Meticulous: wait
 * for them to stabilise). This tells the Station when that is.
 */

/** Readings while idle: the water (tube) first, then the group sensors */
export interface SettlePoint { t: number; temps: number[] }
export type SettleState =
  | { kind: "settling"; temp: number; rate: number }
  | { kind: "settled"; temp: number };

/** A rise this big (°C) within POUR_WINDOW means water was poured in hot */
const POUR_RISE = 15;
const POUR_WINDOW = 60_000;
/** …to at least this (°C) */
const POUR_MIN = 60;
/** Each sensor's change is measured over this long (ms) */
const RATE_WINDOW = 30_000;
/** Moving slower than this (°C/min) on every sensor: settled */
const STILL = 1;
/** The notice goes away this long after the pour (ms) */
const FORGET = 20 * 60_000;

/** °C per minute over the last RATE_WINDOW, or null without enough readings */
function rateOf(points: SettlePoint[], k: number): number | null {
  const last = points[points.length - 1];
  const from = [...points].reverse().find((p) => last.t - p.t >= RATE_WINDOW);
  if (!from || typeof from.temps[k] !== "number" || typeof last.temps[k] !== "number") return null;
  return ((last.temps[k] - from.temps[k]) / (last.t - from.t)) * 60_000;
}

export function settleState(points: SettlePoint[], now: number): SettleState | null {
  // The last pour: the water jumped up by POUR_RISE within a minute
  let pourAt: number | null = null;
  for (let j = points.length - 1; j > 0 && pourAt == null; j--) {
    const top = points[j].temps[0];
    if (!(top >= POUR_MIN)) continue;
    for (let i = j - 1; i >= 0 && points[j].t - points[i].t <= POUR_WINDOW; i--) {
      // The pour began right after this reading from before it
      if (top - points[i].temps[0] >= POUR_RISE) { pourAt = points[i + 1].t; break; }
    }
  }
  if (pourAt == null || now - pourAt > FORGET) return null;
  const after = points.filter((p) => p.t >= pourAt);
  const last = after[after.length - 1];
  const water = rateOf(after, 0);
  // Too soon after the pour to tell: still settling
  if (water == null) return { kind: "settling", temp: last.temps[0], rate: 0 };
  const rates = last.temps.map((_, k) => rateOf(after, k)).filter((r): r is number => r != null);
  const moving = Math.max(...rates.map(Math.abs));
  return moving > STILL ? { kind: "settling", temp: last.temps[0], rate: water } : { kind: "settled", temp: last.temps[0] };
}
