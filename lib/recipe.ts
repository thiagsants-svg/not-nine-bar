/**
 * Recipe: one base profile + dose, temperature and ratio chosen per shot.
 *
 * Instead of keeping one saved copy of a profile per temperature/yield, the
 * base profile is cloned with the chosen temperature and final weight
 * (dose × ratio) and loaded with POST /profile/load, which runs it without
 * saving anything on the machine.
 */

import { fromMachine, machineTemps, toMachine, type TempScale } from "./temp-scale";
import type { Profile } from "./types";

export interface Recipe {
  baseProfileId: string | null;
  dose: number;        // g of ground coffee
  temperature: number; // °C, as the machine's dial counts them
  scale?: TempScale;   // the dial's scale when it was set (lib/temp-scale.ts)
  ratio: number;       // beverage = dose × ratio
  coffee?: string;     // beans in use (free text)
  grinder?: string;    // grinder model, e.g. "Motto 80"
  grindUm?: number;    // grind setting in microns
  feed?: number;       // feed rate (Motto 80: 10-65)
  rpm?: number;        // burr speed (Motto 80: 500-1500; optional on other grinders)
  grindSetting?: number; // dial setting on grinders without microns (e.g. 2.5)
  /** Legacy free-text grind (older versions) */
  grind?: string;
}

/** Defaults for the user's grinder (Timemore Motto 80 style controls). */
export const GRINDER_DEFAULTS = { grinder: "Motto 80", grindUm: 150, feed: 65, rpm: 1000 };

const RECENT_BEANS_KEY = "metbarista_recent_beans";

/** Beans used, most recent first (up to 50: frozen coffees can wait weeks between shots). */
export function recentBeans(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_BEANS_KEY) ?? "[]") as string[]; } catch { return []; }
}

export function rememberBeans(name: string | undefined): void {
  const n = name?.trim();
  if (!n) return;
  const list = [n, ...recentBeans().filter((b) => b.toLowerCase() !== n.toLowerCase())].slice(0, 50);
  localStorage.setItem(RECENT_BEANS_KEY, JSON.stringify(list));
}

export type GrinderFields = Pick<Recipe, "grinder" | "grindUm" | "feed" | "rpm" | "grindSetting">;

/** The Motto 80 has microns, feed and rpm; most grinders only a dial setting (and maybe rpm). */
export function isMotto80(name: string | undefined): boolean {
  return /motto\s*80/i.test(name ?? GRINDER_DEFAULTS.grinder);
}

/** Grinder settings that apply to the chosen grinder, with the Motto 80 defaults filled in. */
export function grinderFields(r: Partial<Recipe>): GrinderFields {
  const grinder = (r.grinder ?? GRINDER_DEFAULTS.grinder).trim();
  if (isMotto80(grinder)) {
    return {
      grinder,
      grindUm: r.grindUm ?? GRINDER_DEFAULTS.grindUm,
      feed: r.feed ?? GRINDER_DEFAULTS.feed,
      rpm: r.rpm ?? GRINDER_DEFAULTS.rpm,
    };
  }
  return { grinder, grindSetting: r.grindSetting, rpm: r.rpm };
}

/** "Motto 80 150µm feed 65 1000rpm" or "EK43 grind 9.5 1200rpm" */
export function grindText(r: Partial<Recipe>): string {
  const g = r.grinder != null || r.grindUm != null || r.grindSetting != null ? grinderFields(r) : null;
  if (!g) return r.grind?.trim() ?? "";
  const parts = [
    g.grinder,
    g.grindUm != null ? `${g.grindUm}µm` : "",
    g.grindSetting != null ? `grind ${g.grindSetting}` : "",
    g.feed != null ? `feed ${g.feed}` : "",
    g.rpm != null ? `${g.rpm}rpm` : "",
  ].filter(Boolean);
  return parts.join(" ");
}

const RECENT_GRINDERS_KEY = "metbarista_recent_grinders";

/** Grinders used (most recent first) with their last settings; the Motto 80 is always there. */
export function recentGrinders(): GrinderFields[] {
  let list: GrinderFields[] = [];
  try { list = JSON.parse(localStorage.getItem(RECENT_GRINDERS_KEY) ?? "[]") as GrinderFields[]; } catch { /* empty */ }
  if (!list.some((g) => isMotto80(g.grinder))) list.push(grinderFields({ grinder: GRINDER_DEFAULTS.grinder }));
  return list;
}

export function rememberGrinder(r: Partial<Recipe>): void {
  const g = grinderFields(r);
  if (!g.grinder) return;
  const list = [g, ...recentGrinders().filter((x) => x.grinder?.toLowerCase() !== g.grinder?.toLowerCase())].slice(0, 10);
  localStorage.setItem(RECENT_GRINDERS_KEY, JSON.stringify(list));
}

/**
 * Coffee and grind travel with the shot inside the loaded profile, so the
 * machine's shot history keeps them on every device. Stored in
 * display.shortDescription as "Coffee: … · Grind: …".
 */
export function shotNotesText(r: Partial<Recipe>): string {
  // Plain ASCII: the machine garbles accents and symbols ("·", "°", "µ") in what it stores
  const parts = [];
  if (r.coffee?.trim()) parts.push(`Coffee: ${asciiName(r.coffee)}`);
  const g = grindText(r);
  if (g) parts.push(`Grind: ${asciiName(g.replace(/µm/g, "um"))}`);
  return parts.join(" | ");
}

/** Reads coffee/grind back from a shot's profile (see shotNotesText; older shots used "·"). */
/** "Recipe: 20g 1:2.5 94C" in a shot's description (Station loads since 2026-12) */
export const RECIPE_NOTE_RE = /Recipe: ([\d.]+)g 1:([\d.]+) ([\d.]+)C/;

export function parseShotNotes(text: string | undefined | null): { coffee?: string; grind?: string } {
  if (!text) return {};
  const coffee = /Coffee: ([^·|]+?)(?: [·|]|$)/.exec(text)?.[1]?.trim();
  const grind = /Grind: ([^·|]+?)(?: [·|]|$)/.exec(text)?.[1]?.trim().replace(/(\d)um(?![a-z])/g, "$1µm");
  return { coffee, grind };
}

// ── Piston retraction (how much water the piston draws) ──
// Same conversion and range as Meticulous's web UI and Dial (src/lib/retraction.ts):
// the machine stores piston travel in mm; people think in ml of water.
const PISTON_AREA_MM2 = Math.PI * 26.5 * 26.5;
export const RETRACTION_MIN_ML = 80;
export const RETRACTION_MAX_ML = 150;
export const retractionMmToMl = (mm: number) => Math.round((PISTON_AREA_MM2 * mm) / 1000);
export const retractionMlToMm = (ml: number) => Math.round((ml * 1000 * 100) / PISTON_AREA_MM2) / 100;

/**
 * Largest yield the machine can give with this dose: the most water the piston
 * draws (150 ml), minus what the puck keeps and the safety margin.
 */
export function maxYieldFor(dose: number): number {
  return Math.min(MAX_FINAL_WEIGHT, Math.floor(RETRACTION_MAX_ML - 1.25 * dose - 30));
}

/** The official profile editor caps the final weight at 100 g: the Station does too */
export const MAX_FINAL_WEIGHT = 100;

/** The recipe asks for more coffee than one piston of water can give */
export function overCapacity(r: Pick<Recipe, "dose" | "ratio">): boolean {
  return r.dose * r.ratio > maxYieldFor(r.dose);
}

/**
 * Water to draw for this recipe: the yield, plus what the puck keeps
 * (~1.25 × dose: 100 ml used to give ~75 g with 20 g), plus 30 ml of margin.
 * Less water for short shots = less air in the chamber (no "pop" at the end).
 */
export function retractionFor(r0: Pick<Recipe, "dose" | "ratio">): number {
  const r = { ...r0, ...checkedRecipe({ ...r0, temperature: LIMITS.temperature.min }) };
  // +30 ml: at +10 the chamber ran dry before the end on 4 of 13 shots (20 g, 1:2–1:2.5); Meticulous
  // recommends 100 ml by default, less for small doses (headspace draws air), more for big yields
  const ml = Math.ceil(Math.min(MAX_FINAL_WEIGHT, r.dose * r.ratio) + 1.25 * r.dose + 30);
  return Math.min(RETRACTION_MAX_ML, Math.max(RETRACTION_MIN_ML, ml));
}

// ── Refractometer (DiFluid etc.) ──

/** Extraction yield (%) = TDS (%) × beverage (g) ÷ dose (g), one decimal */
export function extractionYield(tds: number, beverageG: number, doseG: number): number | null {
  if (!(tds > 0) || !(beverageG > 0) || !(doseG > 0)) return null;
  return Math.round(((tds * beverageG) / doseG) * 10) / 10;
}

/** "TDS 9.50% · EY 23.8%" (kept in the shot's notes) */
export function tdsText(tds: number, ey: number | null): string {
  return `TDS ${tds.toFixed(2)}%${ey != null ? ` · EY ${ey.toFixed(1)}%` : ""}`;
}

/** Reads TDS / EY back from a shot's notes */
export function parseTds(note: string | undefined | null): { tds?: number; ey?: number } {
  const tds = note ? /TDS ([\d.]+)%/.exec(note)?.[1] : undefined;
  const ey = note ? /EY ([\d.]+)%/.exec(note)?.[1] : undefined;
  return { ...(tds ? { tds: Number(tds) } : {}), ...(ey ? { ey: Number(ey) } : {}) };
}

export const DEFAULT_RECIPE: Recipe = {
  baseProfileId: null,
  dose: 20,
  temperature: 94,
  ratio: 2,
};

export const LIMITS = {
  dose: { min: 5, max: 30, step: 0.5 },
  temperature: { min: 70, max: 100, step: 0.5 },
  ratio: { min: 1, max: 10, step: 0.1 },
} as const;

/**
 * Dose, ratio and temperature inside the machine-safe limits. Refuses (throws)
 * when one isn't a number at all, so nothing half-empty is sent to the machine.
 */
export function checkedRecipe(r: Pick<Recipe, "dose" | "ratio" | "temperature">): Pick<Recipe, "dose" | "ratio" | "temperature"> {
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  if (!ok(r.dose) || !ok(r.ratio) || !ok(r.temperature)) {
    throw new Error("the recipe has an invalid dose, ratio or temperature: set it again on the wheels");
  }
  const clamp = (v: number, l: { min: number; max: number }) => Math.min(l.max, Math.max(l.min, v));
  return { dose: clamp(r.dose, LIMITS.dose), ratio: clamp(r.ratio, LIMITS.ratio), temperature: clamp(r.temperature, LIMITS.temperature) };
}

/** The ratios on the wheel (the user's shortcuts). */
export const RATIO_PRESETS = [1, 1.5, 1.8, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10];

const STORAGE_KEY = "metbarista_recipe";

export function loadRecipe(): Recipe {
  if (typeof window === "undefined") return DEFAULT_RECIPE;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Recipe> | null;
    return { ...DEFAULT_RECIPE, ...(saved ?? {}) };
  } catch {
    return DEFAULT_RECIPE;
  }
}

export function saveRecipe(r: Recipe): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(r));
}

/** Rounds away float noise from repeated +/- steps (e.g. 2.3000000004). */
export function roundTo(value: number, step: number): number {
  const decimals = step < 1 ? String(step).split(".")[1].length : 0;
  return Number((Math.round(value / step) * step).toFixed(decimals));
}

export function beverageWeight(r: Recipe): number {
  return roundTo(r.dose * r.ratio, 0.1);
}

export function formatRatio(ratio: number): string {
  return `1:${ratio.toFixed(1).replace(/\.0$/, "")}`;
}

/**
 * Sorts profiles like the dial does: by the machine's "Profile order" setting,
 * then any profile missing from it by name.
 */
export function sortByMachineOrder(profiles: Profile[], order: string[] | undefined): Profile[] {
  const rank = new Map((order ?? []).map((id, i) => [id, i]));
  return [...profiles].sort((a, b) => {
    const ra = rank.get(a.id) ?? Infinity;
    const rb = rank.get(b.id) ?? Infinity;
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name);
  });
}

/** Damian's LRv2 as imported on this machine (it may have been renamed). */
const LRV2_ID = "07c4eec6-caf1-410a-b3f5-40d437304567";

/**
 * Picks the default base profile: the last one used, else Damian's LRv2 (by id,
 * then by name), else any profile by Damian, else the first one.
 */
export function pickBaseProfile(profiles: Profile[], savedId: string | null): Profile | null {
  return (
    profiles.find((p) => p.id === savedId) ??
    profiles.find((p) => p.id === LRV2_ID) ??
    profiles.find((p) => /lrv2/i.test(p.name)) ??
    profiles.find((p) => /damian/i.test(p.author ?? "")) ??
    profiles[0] ??
    null
  );
}

/** Plain ASCII for the machine's name field: "Etiópia" → "Etiopia", no µ ° · */
export function asciiName(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim();
}

/** A coffee's identity: "Etiópia " and "etiopia" are the same coffee */
export const coffeeKey = (name: string) => asciiName(name).toLowerCase();

/** Same coffee? Ignores case and accents (shots keep plain ASCII names) */
export function sameCoffee(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && coffeeKey(a) === coffeeKey(b);
}

/** Recipe part of a shot name: "Base - 20g 1:2.5 94C - Etiopia Guji 150um" */
export const SHOT_NAME_RE = / - ([\d.]+)g 1:([\d.]+) ([\d.]+)C(?: - (.+?)(?: (\d+)um| grind ([\d.]+))?)?$/;

/** Profile name without the recipe and coffee added by the Station */
export function baseName(name: string): string {
  return name.replace(SHOT_NAME_RE, "");
}

/** Tag on every profile the Station loads (plain ASCII, like the rest of the description) */
export const LOADED_BY = "via not9bar";

/** The machine refuses a profile whose display.shortDescription is longer (HTTP 400) */
export const SHORT_DESCRIPTION_MAX = 100;

/**
 * The shot's description, within the machine's limit. When it doesn't fit, the
 * grinder's feed and speed go first, then the "via" tag, then the coffee's name is cut.
 */
export function shotDescription(r: Recipe): string {
  const recipe = `Recipe: ${r.dose}g ${formatRatio(r.ratio)} ${r.temperature}C`;
  const join = (...p: string[]) => p.filter(Boolean).join(" | ");
  const full = shotNotesText(r);
  const lean = full.replace(/ feed [\d.]+| [\d.]+rpm/g, "");
  for (const text of [join(recipe, full, LOADED_BY), join(recipe, lean, LOADED_BY), join(recipe, lean)]) {
    if (text.length <= SHORT_DESCRIPTION_MAX) return text;
  }
  // Still too long: shorten the coffee's name, keep the grind whole
  const grind = /Grind: .*$/.exec(lean)?.[0] ?? "";
  const room = SHORT_DESCRIPTION_MAX - join(recipe, "Coffee: ", grind).length;
  const coffee = r.coffee?.trim() ? `Coffee: ${asciiName(r.coffee).slice(0, Math.max(0, room)).trim()}` : "";
  return join(recipe, room > 3 ? coffee : "", grind).slice(0, SHORT_DESCRIPTION_MAX);
}

/** Copy of the base profile with this shot's yield and temperature, the latter as the machine's dial would store it. */
export function buildShotProfile(base: Profile, r0: Recipe, temps = machineTemps()): Profile {
  // Whatever the recipe came from (wheels, a plan, a backup), only sane numbers reach the machine
  const r = { ...r0, ...checkedRecipe({ ...r0, temperature: toMachine(r0.temperature, temps) }) };
  const copy: Profile = structuredClone(base);
  copy.temperature = r.temperature;
  copy.final_weight = Math.min(MAX_FINAL_WEIGHT, beverageWeight(r));
  // Plain ASCII: the dial's font may not have "·" or "°"
  // The base profile's own name: the machine counts shots by name, so one recipe-named copy per
  // coffee and grind split its stats into dozens of lines. The recipe rides in the description.
  copy.name = baseName(base.name);
  // Says where it came from, so anyone reading the shot (Meticulous support too) knows a third-party app loaded it
  // and the temperature reads as it was set
  copy.display = { ...(copy.display ?? {}), shortDescription: shotDescription({ ...r, temperature: fromMachine(r.temperature, temps) }) };
  // Fields that describe the saved file, not the shot
  delete copy.isLast;
  delete copy.last_changed;
  return copy;
}

/** A profile's temperature for the recipe: the dial's number on Precise (87.7), whole degrees otherwise */
export function profileTemp(profile: Profile, temps = machineTemps()): number | null {
  const t = Number(profile.temperature);
  if (!Number.isFinite(t)) return null;
  const shown = fromMachine(t, temps);
  return shown === t ? Math.round(t) : shown;
}

/**
 * Picking a profile as the recipe's base: it is designed for its own
 * temperature and yield, so the recipe takes them (the wheels can change them after).
 */
export function profilePatch(profile: Profile, recipe: Pick<Recipe, "dose">, temps = machineTemps()): Partial<Recipe> {
  const patch: Partial<Recipe> = { baseProfileId: profile.id };
  const t = Number(profile.temperature);
  if (Number.isFinite(t) && t >= 70 && t <= 100) {
    patch.temperature = profileTemp(profile, temps)!;
    patch.scale = temps.scale;
  }
  const fw = Number(profile.final_weight);
  if (Number.isFinite(fw) && fw > 0 && recipe.dose > 0) {
    const want = fw / recipe.dose;
    patch.ratio = RATIO_PRESETS.reduce((best, x) => (Math.abs(x - want) < Math.abs(best - want) ? x : best), RATIO_PRESETS[0]);
  }
  return patch;
}

/** "Use on Station": the profile becomes the saved recipe's base (the Station loads it with the slide) */
export function setStationProfile(profile: Profile): void {
  const r = loadRecipe();
  saveRecipe({ ...r, ...profilePatch(profile, r) });
}
