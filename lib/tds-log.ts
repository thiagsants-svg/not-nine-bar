/**
 * Refractometer readings taken away from the machine (the Refractometer page):
 * dose, what's in the cup and TDS, for any brew, with the coffee if wanted.
 * Kept on this device (and in the backup).
 */

import { ESPRESSO_EY, FILTER_TARGET, targetFor, type BrewTarget } from "./brew-control";
import { coffeeKey, extractionYield } from "./recipe";

const KEY = "metbarista_tds_log";

/**
 * What was brewed, told by the ratio: nobody has to pick it. Immersion (French
 * press, cupping, cold brew) can't be told: all the water has the same
 * strength, the part the grounds keep included, so its extraction counts on
 * all the water used instead of what's in the cup.
 */
export type BrewStyle = "espresso" | "concentrate" | "filter";

export const STYLE_LABEL: Record<BrewStyle, string> = { espresso: "Espresso", concentrate: "Concentrate", filter: "Filter" };

/** Up to 1:4 espresso; from 1:9 filter; between them moka, a short AeroPress… */
export function styleOf(ratio: number): BrewStyle {
  return ratio <= 4 ? "espresso" : ratio < 9 ? "concentrate" : "filter";
}

export interface TdsReading {
  id: string;
  /** ms */
  at: number;
  /** drink is all the water used */
  immersion?: boolean;
  dose: number;
  /** g in the cup */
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

export function targetOf(ratio: number): BrewTarget {
  const style = styleOf(ratio);
  if (style === "filter") return FILTER_TARGET;
  if (style === "espresso") return targetFor(ratio);
  return { ...targetFor(ratio, FILTER_TARGET.ey), name: STYLE_LABEL.concentrate };
}

/** Outside what coffee can give: a number typed wrong, most likely */
export const oddReading = (ey: number) => ey > 30 || ey < 8;

export function verdict(tds: number, ey: number, ratio: number): string {
  if (oddReading(ey)) return "Check the numbers: coffee rarely lands there";
  const [lo, hi] = styleOf(ratio) === "espresso" ? ESPRESSO_EY : FILTER_TARGET.ey;
  const across = ey < lo ? "Under-extracted" : ey > hi ? "Over-extracted" : "Extraction in range";
  if (styleOf(ratio) !== "filter") return across;
  const [weak, strong] = FILTER_TARGET.tds;
  return `${across} · ${tds < weak ? "weak" : tds > strong ? "strong" : "strength in range"}`;
}

/** The reading for these numbers, or null while one is missing */
export function yieldOf(tds: number | null, drink: number | null, dose: number | null): number | null {
  return tds && drink && dose ? extractionYield(tds, drink, dose) : null;
}

const kind = (r: Pick<TdsReading, "dose" | "drink" | "immersion">) => (r.immersion ? "immersion" : styleOf(r.drink / r.dose));

/** What a saved reading was: "Espresso", "Filter", "Immersion"… */
export const readingLabel = (r: TdsReading) => (r.immersion ? "Immersion" : STYLE_LABEL[styleOf(r.drink / r.dose)]);

/** Readings of the same coffee brewed the same way as `now`, newest first (without `id`) */
export function sameCoffeeReadings(list: TdsReading[], coffee: string, now: Pick<TdsReading, "dose" | "drink" | "immersion">, before = Infinity, id?: string): TdsReading[] {
  const key = coffeeKey(coffee);
  return key ? list.filter((r) => r.id !== id && r.at < before && kind(r) === kind(now) && !!r.coffee && coffeeKey(r.coffee) === key) : [];
}

export function loadReadings(): TdsReading[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as (TdsReading & { method?: string })[];
    // The page's first version saved the method picked
    return Array.isArray(v) ? v.filter((r) => r && r.dose > 0 && r.drink > 0 && r.tds > 0)
      .map(({ method, ...r }) => (method === "immersion" ? { ...r, immersion: true } : r)).sort((a, b) => b.at - a.at) : [];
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
