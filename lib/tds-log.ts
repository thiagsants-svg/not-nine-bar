/**
 * Refractometer readings taken away from the machine (the Refractometer page):
 * dose, what's in the cup and TDS, for any brew, with the coffee if wanted.
 * Kept on this device (and in the backup).
 */

import { ESPRESSO_EY, FILTER_TARGET, targetFor, type BrewTarget } from "./brew-control";
import { coffeeKey, extractionYield } from "./recipe";

const KEY = "metbarista_tds_log";

export type BrewMethod = "espresso" | "filter" | "aeropress" | "moka" | "immersion";

export const METHODS: Record<BrewMethod, {
  label: string;
  /** What the second number is */
  liquid: string;
  hint: string;
  dose: string; drink: string; tds: string;
}> = {
  espresso: { label: "Espresso", liquid: "Yield", hint: "", dose: "18", drink: "36", tds: "9.50" },
  filter: { label: "Filter", liquid: "Yield", hint: "Yield is the coffee in the server, not the water poured.", dose: "15", drink: "215", tds: "1.35" },
  aeropress: { label: "AeroPress", liquid: "Yield", hint: "Yield is the coffee in the cup, not the water poured.", dose: "15", drink: "200", tds: "1.35" },
  moka: { label: "Moka", liquid: "Yield", hint: "Yield is the coffee that came up, not the water in the base.", dose: "15", drink: "100", tds: "3.50" },
  // All the water has the same strength, the part the grounds keep included: the extraction counts on all of it
  immersion: { label: "Immersion", liquid: "Water", hint: "French press, cupping, cold brew: all the water used, not only what you pour out.", dose: "30", drink: "500", tds: "1.35" },
};

export interface TdsReading {
  id: string;
  /** ms */
  at: number;
  method: BrewMethod;
  dose: number;
  /** g in the cup (immersion: g of water used) */
  drink: number;
  tds: number;
  ey: number;
  coffee?: string;
  grind?: string;
  notes?: string;
  face?: "like" | "dislike";
}

/** "1,35" or "1.35"; null when it isn't a number above zero */
export function readNumber(text: string): number | null {
  const n = Number(text.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Filter strength (the filter chart and its target); a concentrate is read on its ratio's line instead */
export function filterLike(method: BrewMethod, ratio: number | null): boolean {
  return method !== "espresso" && method !== "moka" && (ratio == null || ratio >= 9);
}

export function targetOf(method: BrewMethod, ratio: number | null): BrewTarget {
  if (filterLike(method, ratio)) return FILTER_TARGET;
  if (method === "espresso") return targetFor(ratio ?? undefined);
  return { ...targetFor(ratio ?? undefined, FILTER_TARGET.ey), name: METHODS[method].label };
}

/** Outside what coffee can give: a number typed wrong, most likely */
export const oddReading = (ey: number) => ey > 30 || ey < 8;

export function verdict(method: BrewMethod, tds: number, ey: number, ratio: number): string {
  if (oddReading(ey)) return "Check the numbers: coffee rarely lands there";
  const [lo, hi] = method === "espresso" ? ESPRESSO_EY : FILTER_TARGET.ey;
  const across = ey < lo ? "Under-extracted" : ey > hi ? "Over-extracted" : "Extraction in range";
  if (!filterLike(method, ratio)) return across;
  const [weak, strong] = FILTER_TARGET.tds;
  return `${across} · ${tds < weak ? "weak" : tds > strong ? "strong" : "strength in range"}`;
}

/** The reading for these numbers, or null while one is missing */
export function yieldOf(tds: number | null, drink: number | null, dose: number | null): number | null {
  return tds && drink && dose ? extractionYield(tds, drink, dose) : null;
}

/** Readings of the same coffee brewed the same way, newest first (without `id`) */
export function sameCoffeeReadings(list: TdsReading[], coffee: string, method: BrewMethod, before = Infinity, id?: string): TdsReading[] {
  const key = coffeeKey(coffee);
  return key ? list.filter((r) => r.id !== id && r.at < before && r.method === method && !!r.coffee && coffeeKey(r.coffee) === key) : [];
}

export function loadReadings(): TdsReading[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as TdsReading[];
    return Array.isArray(v) ? v.filter((r) => r && METHODS[r.method]).sort((a, b) => b.at - a.at) : [];
  } catch { return []; }
}

/** A new reading's identity: now */
export const newStamp = () => ({ id: crypto.randomUUID() as string, at: Date.now() });

/** Saves the list; throws when the browser can't keep it (storage full or blocked) */
function write(list: TdsReading[]): TdsReading[] {
  localStorage.setItem(KEY, JSON.stringify(list));
  return list;
}

export function saveReading(r: TdsReading): TdsReading[] {
  return write([r, ...loadReadings().filter((x) => x.id !== r.id)].sort((a, b) => b.at - a.at));
}

export function deleteReading(id: string): TdsReading[] {
  return write(loadReadings().filter((x) => x.id !== id));
}
