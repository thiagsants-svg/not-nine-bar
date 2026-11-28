/**
 * Brew control chart for espresso: extraction yield (EY, %) across, strength
 * (TDS, %) up, like DiFluid's app. Since EY = TDS × ratio, each ratio is a line
 * TDS = EY / ratio. The target box: EY 18-24 % by default (light roasts on
 * lever profiles often taste best at 22-25 %), or the range of the coffee's own
 * liked shots once there are 3 measured ones: the target is what you like, not
 * a textbook. The box sits on the shot's own ratio line, so only the extraction
 * decides in or out: strength is what the ratio was chosen for (taste it on
 * the compass). Without a ratio, DiFluid's style boxes.
 */

/** % extraction counted as in range for espresso */
export const ESPRESSO_EY: [number, number] = [18, 24];

export interface BrewTarget {
  name: string;
  ey: [number, number];
  tds: [number, number];
}

export const TARGETS: Record<"ristretto" | "normale" | "lungo", BrewTarget> = {
  ristretto: { name: "Ristretto", ey: [18, 22], tds: [12, 18] },
  normale: { name: "Normale", ey: [18, 22], tds: [8, 12] },
  lungo: { name: "Lungo", ey: [18, 22], tds: [5, 8] },
};

/** Style from the ratio (up to 1:1.5 ristretto, from 1:3 lungo, normale between), its box on the ratio's own line */
export function targetFor(ratio: number | undefined, band: [number, number] | null = null): BrewTarget {
  const style = ratio != null && ratio <= 1.5 ? TARGETS.ristretto : ratio != null && ratio >= 3 ? TARGETS.lungo : TARGETS.normale;
  if (ratio == null || !(ratio > 0)) return band ? { ...style, name: "Your liked shots", ey: band } : style;
  const ey = band ?? ESPRESSO_EY;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { name: band ? "Your liked shots" : style.name, ey, tds: [r2(ey[0] / ratio), r2(ey[1] / ratio)] };
}

/** The EY range of the coffee's liked, measured shots (3 or more), a little wider; null with fewer */
export function likedBand(likedEys: number[]): [number, number] | null {
  const xs = likedEys.filter((e) => e > 10 && e < 30);
  if (xs.length < 3) return null;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const lo = Math.max(15, r1(Math.min(...xs) - 0.5));
  const hi = Math.min(27, r1(Math.max(...xs) + 0.5));
  // At least a 2 % wide box: a few close readings don't make a target that narrow
  const mid = (lo + hi) / 2;
  return hi - lo >= 2 ? [lo, hi] : [r1(mid - 1), r1(mid + 1)];
}

// ── Filter, dilution and reading the chart ──────────────────

/** Filter coffee's target: extraction 18–22 %, strength 1.15–1.45 % TDS (SCA-style brew control chart) */
export const FILTER_TARGET: BrewTarget = { name: "Filter", ey: [18, 22], tds: [1.15, 1.45] };

/**
 * Water added to a drink only dilutes it: same dissolved coffee in more water,
 * so TDS × drink ÷ (drink + water), and the extraction doesn't move (Gagné,
 * The Physics of Filter Coffee, pp. 147–149 and 192; The Physics of Espresso,
 * pp. 18–20).
 */
export function dilutedTds(tds: number, drink: number, water: number): number {
  return drink + water > 0 ? (tds * drink) / (drink + water) : tds;
}

/** Water (g) that takes a drink from `tds` down to `goal` (0 if it's already there or below) */
export function waterFor(tds: number, drink: number, goal: number): number {
  return goal > 0 && tds > goal ? drink * (tds / goal - 1) : 0;
}

/** The TDS a cup had before `added` g of water went in (the drink weighed after it, `total`) */
export function tdsBeforeBypass(cupTds: number, total: number, added: number): number {
  return total - added > 0 ? (cupTds * total) / (total - added) : cupTds;
}

/** Where a strength falls, from the espresso styles down to filter (their own ranges) */
export function strengthBand(tds: number): string {
  if (tds >= TARGETS.lungo.tds[1]) return "still espresso";
  if (tds >= TARGETS.lungo.tds[0]) return "lungo strength";
  if (tds > FILTER_TARGET.tds[1]) return "between lungo and filter";
  if (tds >= FILTER_TARGET.tds[0]) return "filter strength";
  return "weaker than filter";
}

export interface BrewReadingInput {
  point: { tds: number; ey: number };
  target: BrewTarget;
  /** The drink in the cup (g), any bypass included */
  drink?: number | null;
  /** Water added in the cup after brewing (g) */
  bypass?: number;
  /** The previous brew of this coffee with a reading */
  previous?: { tds: number; ey: number } | null;
  face?: "like" | "dislike" | null;
}

export interface BrewReading {
  /** Where the dot sits */
  diagnosis: string;
  /** What to try next (a suggestion; "worth repeating" when liked) */
  action: string;
  /** "keep": liked, "advice": disliked, "maybe": no verdict yet */
  tone: "keep" | "advice" | "maybe";
  /** What a bypass that was added did */
  bypassNote?: string;
  /** Against the previous brew of this coffee */
  compare?: string;
}

const r1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
const r2 = (x: number) => (Math.round(x * 100) / 100).toFixed(2);

/**
 * Reading of a filter brew on the chart: first across (extraction, which the
 * water through the bed, the grind and the contact decide), then up (strength,
 * which a bypass adjusts). One sentence on where it is, one on what to try.
 * Taste decides: a liked brew gets no correction.
 */
export function readBrew(i: BrewReadingInput): BrewReading {
  const { point: p, target: t } = i;
  const ex = p.ey < t.ey[0] ? "low" : p.ey > t.ey[1] ? "high" : "in";
  const st = p.tds < t.tds[0] ? "weak" : p.tds > t.tds[1] ? "strong" : "in";
  const bypassed = (i.bypass ?? 0) > 0;
  const mid = (t.tds[0] + t.tds[1]) / 2;
  let diagnosis: string, action: string;
  if (ex === "in" && st === "in") {
    diagnosis = "Extraction and strength are both in range.";
    action = "Nothing to fix: change only for taste.";
  } else if (ex === "in" && st === "strong") {
    diagnosis = "Extraction is good; the cup is strong.";
    const g = i.drink ? Math.round(waterFor(p.tds, i.drink, mid)) : null;
    action = `Add water in the cup (bypass)${g ? `: about +${g} g brings it to the middle of the range` : " to bring the strength down"}.`;
  } else if (ex === "in") {
    diagnosis = "Extraction is good; the cup lacks strength.";
    action = bypassed ? "Next time, less bypass, or less water for the same dose." : "Next time, less water for the same dose.";
  } else if (ex === "low" && st === "strong") {
    diagnosis = "Under-extracted, and strong.";
    action = "A bypass would only dilute it, not fix it: push more water through the bed, or grind finer.";
  } else if (ex === "low") {
    diagnosis = "Under-extracted.";
    action = "Grind finer or give it more contact time. A bypass would make it weaker.";
  } else if (st === "strong") {
    diagnosis = "Over-extracted and concentrated.";
    action = "Grind coarser; a bypass can then set the strength of what's left.";
  } else {
    diagnosis = "Over-extracted.";
    action = "Next time, less water through the bed and the rest added in the cup (a planned bypass), or grind coarser.";
  }
  const tone = i.face === "like" ? "keep" : i.face === "dislike" ? "advice" : "maybe";
  if (tone === "keep") action = "You liked it: worth repeating.";
  else if (tone === "maybe") action = `Maybe: ${action.charAt(0).toLowerCase()}${action.slice(1)}`;

  const out: BrewReading = { diagnosis, action, tone };
  if (bypassed && i.drink && i.drink > i.bypass!) {
    out.bypassNote = `The ${Math.round(i.bypass!)} g bypass took the TDS from ${r2(tdsBeforeBypass(p.tds, i.drink, i.bypass!))} to ${r2(p.tds)} %; the extraction didn't change.`;
  }
  if (i.previous) {
    const dEy = p.ey - i.previous.ey, dTds = p.tds - i.previous.tds;
    const across = Math.abs(dEy) < 0.3 ? "same extraction" : dEy > 0 ? `more extraction (+${r1(dEy)} %)` : `less extraction (−${r1(-dEy)} %)`;
    const up = Math.abs(dTds) < 0.02 * i.previous.tds ? "same strength" : dTds > 0 ? `stronger (+${r2(dTds)} TDS)` : `weaker (−${r2(-dTds)} TDS)`;
    out.compare = `Since the last brew of this coffee: ${across}, ${up}.`;
  }
  return out;
}
