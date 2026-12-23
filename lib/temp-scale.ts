/**
 * The two temperature scales of newer Meticulous software.
 *
 * Precise is the water's real temperature. Classic keeps the numbers people
 * were used to: Classic 86 heats the water to 74 °C. The dial's Temperature
 * mode only picks the scale it shows and edits in; a profile always stores the
 * Classic number, so switching never changes the water.
 *
 * Not Nine Bar does as the dial does: it shows the machine's scale and sends
 * the number the dial would store. 86 here on Precise makes the same profile as
 * 86.0 set on the dial. A controller without scales takes the number as it is.
 *
 * Software built from SCALES_GONE on dropped them: a temperature is the water's
 * real one again, 86 is 86. It still reports the other temperature controls, and
 * a "precise" saved before stays in its settings, so only its date tells.
 *
 * What the machine last said is kept on this device, for the pages that show
 * past shots and profiles.
 */

import type { LiveStatus, LiveTemperatures, MachineInfo, MachineSettings, ShotFrame } from "./types";

export type TempScale = "classic" | "precise";

// ── The conversion, with the dial's own constants and rounding ──

const SLOPE_GAP = 0.56;
const SLOPE_KEEP = 1 - SLOPE_GAP;
/** From here up the two scales are the same, and so they are up to ZERO */
const CROSS = 95.4;
const ZERO = 20;
const INTERCEPT = SLOPE_GAP * CROSS;
/** Below this the line bends, to meet at ZERO */
const CLASSIC_KNEE = 84;
const PRECISE_KNEE = (CLASSIC_KNEE - INTERCEPT) / SLOPE_KEEP;
const RAMP = (CLASSIC_KNEE - ZERO) / (PRECISE_KNEE - ZERO);

export function preciseToClassic(v: number): number {
  if (v <= ZERO || v > CROSS) return v;
  return v < PRECISE_KNEE ? ZERO + RAMP * (v - ZERO) : SLOPE_KEEP * v + INTERCEPT;
}

export function classicToPrecise(v: number): number {
  if (v <= ZERO || v > CROSS) return v;
  return v < CLASSIC_KNEE ? ZERO + (v - ZERO) / RAMP : (v - INTERCEPT) / SLOPE_KEEP;
}

/** The number shown for the same water in the other scale, to 0.1 °C like the dial */
function convert(v: number, from: TempScale, to: TempScale): number {
  if (from === to) return v;
  return Math.round((to === "precise" ? classicToPrecise(v) : preciseToClassic(v)) * 10) / 10;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

// ── What this machine does ──

export interface MachineTemps {
  /** Its controller has the two scales: the profiles it runs carry Classic numbers */
  supported: boolean;
  /** Its controller heats the newer way, with the group past the target on purpose. Every one with scales does, and so do those that dropped them */
  storedHeat?: boolean;
  /** The scale of the numbers on screen: the dial's Temperature mode. Undefined until the machine is read */
  scale?: TempScale;
  /** ms: when its scales were first seen from this device */
  since?: number;
  /** The scale of the numbers set before that: Precise (real degrees) when it was already chosen then */
  before?: TempScale;
}

/** The machine wasn't read yet: every number stays as it is */
export const UNREAD: MachineTemps = { supported: false };

/** `software_version` ("2026-12-18 23:26:53") from which the two scales are gone. No build with scales is newer, and none without them older */
const SCALES_GONE = "2026-12-20";

const KEY = "metbarista_temp_scale";
const listeners = new Set<() => void>();
/** Parsed once: the live feed asks several times a second. Also holds it when storage is blocked */
let memo: { raw: string | null; temps: MachineTemps } = { raw: null, temps: UNREAD };

function stored(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

/** How the machine counts temperatures, as last read from this device */
export function machineTemps(): MachineTemps {
  const raw = stored();
  if (raw !== memo.raw) {
    let temps = UNREAD;
    try { temps = (JSON.parse(raw ?? "null") as MachineTemps | null) ?? UNREAD; } catch { /* read again from the machine */ }
    memo = { raw, temps };
  }
  return memo.temps;
}

export function onMachineTemps(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Keeps what the machine says now (GET /machine and GET /settings); without its settings, the scale stands */
export function noteMachineTemps(
  info: Pick<MachineInfo, "temperature_controls_supported"> & { software_version?: string | null }, settings: Pick<MachineSettings, "temperature_scale"> | null, now = Date.now(),
): MachineTemps {
  const was = machineTemps();
  const storedHeat = info.temperature_controls_supported === true;
  const supported = storedHeat && !((info.software_version ?? "") >= SCALES_GONE);
  // Scales gone: the numbers stay as they were set, whatever the setting left behind says (or if it goes away)
  const gone = storedHeat && !supported;
  const scale: TempScale | undefined = gone ? was.scale ?? "precise" : settings ? (settings.temperature_scale === "precise" ? "precise" : "classic") : was.scale;
  const temps: MachineTemps = {
    supported, storedHeat, scale,
    since: was.since ?? (supported ? now : undefined),
    before: supported ? was.before ?? scale : scale,
  };
  const raw = JSON.stringify(temps);
  if (raw === JSON.stringify(was)) return was;
  try { localStorage.setItem(KEY, raw); } catch { /* storage blocked: kept in memory */ }
  memo = { raw: stored(), temps };
  listeners.forEach((l) => l());
  return temps;
}

const onPrecise = (t: MachineTemps) => t.supported && t.scale === "precise";

/** The number to send for a temperature set here: the one the dial would store, to 0.01 °C */
export function toMachine(shown: number, t = machineTemps()): number {
  return onPrecise(t) ? Math.round(preciseToClassic(shown) * 100) / 100 : shown;
}

/** The temperature a profile on the machine carries, as its dial shows it */
export function fromMachine(carried: number, t = machineTemps()): number {
  return onPrecise(t) ? convert(carried, "classic", "precise") : carried;
}

/** The water a profile's temperature heats to, in real °C */
export function waterFor(carried: number, t: Pick<MachineTemps, "supported"> = machineTemps()): number {
  return t.supported ? convert(carried, "classic", "precise") : carried;
}

/** The scale's name, to say what a number means; null on a machine that doesn't have them */
export function scaleName(t: MachineTemps): "Precise" | "Classic" | null {
  if (t.storedHeat && !t.supported) return null; // dropped: there's only one temperature
  return t.scale === "precise" ? "Precise" : t.supported ? "Classic" : null;
}

/**
 * A recipe or a plan with its temperature in the scale used now: when the dial
 * was switched the number changes and the water doesn't. One without a mark was
 * set before the app knew of the scales.
 */
export function inScale<T extends { temperature?: number; scale?: TempScale }>(x: T, t = machineTemps()): T {
  if (!t.scale || x.scale === t.scale) return x;
  const temperature = x.temperature == null ? undefined : convert(x.temperature, x.scale ?? t.before ?? t.scale, t.scale);
  return { ...x, scale: t.scale, ...(temperature != null ? { temperature } : {}) };
}

/**
 * The live status with its temperatures in real °C. With scales, `sensors.t`
 * follows the dial's and the target is the profile's Classic number, while the
 * group's thermometers are always real: compared as they come, the group never
 * gets to the target. `t_precise` is the real water on either scale.
 */
export function inRealDegrees(s: LiveStatus, sensors: Partial<LiveTemperatures>, t = machineTemps()): LiveStatus {
  if (!t.supported) return s;
  const shown = num(s.sensors?.t);
  const water = num(sensors.t_precise) ?? (shown != null && t.scale === "classic" ? classicToPrecise(shown) : shown);
  const set = num(s.setpoints?.temperature);
  return {
    ...s,
    ...(s.sensors ? { sensors: { ...s.sensors, t: water ?? undefined } } : {}),
    ...(s.setpoints && set != null ? { setpoints: { ...s.setpoints, temperature: waterFor(set, t) } } : {}),
  };
}

// ── Shots in the machine's history ──

/** A sample's real water temperature; null when the controller had no scales */
export function realWater(f: ShotFrame | undefined): number | null {
  return num(f?.sensors?.precise_temp);
}

/** Whether the shot ran on a controller with scales, from its samples; null without samples */
export function hadScales(frames: ShotFrame[] | undefined): boolean | null {
  return frames?.length ? frames.some((f) => realWater(f) != null) : null;
}

/**
 * A past shot's temperature in the scale used now. `set` is what was set on the
 * Station (it writes it in the shot's description), `carried` the number in the
 * shot's profile.
 */
export function shotTemp(
  shot: { set: number | null; carried: number | null; /** ms */ at: number; /** hadScales() */ scales: boolean | null }, t = machineTemps(),
): number | null {
  const { set, carried } = shot;
  const value = set ?? carried;
  if (value == null || !t.scale) return value;
  const known = t.since != null && shot.at >= t.since;
  let own = t.before ?? t.scale;
  if (set == null) {
    // Started on the dial: the profile's own number, Classic on a controller with scales
    if (shot.scales ?? known) own = "classic";
  } else if (carried != null && carried !== set && Math.abs(carried - preciseToClassic(set)) < 0.02) {
    own = "precise"; // the profile carried another number for the same water
  } else if (shot.scales && known) {
    own = "classic";
  }
  return convert(value, own, t.scale);
}
