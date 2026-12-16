/**
 * Heating forecast vs reality. While the machine heats, the Station says how
 * long is left for the water (the tube) and for the Bar down (the group's
 * lowest thermometer) to get within 2 °C of the target. Here every heating is
 * logged on this device: every 30 s the moment each forecast said it would be
 * ready, then the moment it really was. Stats shows how far off they were, so
 * the forecast can be calibrated. Nothing is written to the machine.
 *
 * The forecast learns from those curves: it looks for the moments in past
 * heatings that looked most like now (how far the Bar down and the water still
 * are from the target) and takes how long was left then. Only heatings on the
 * same machine software count, so a firmware that heats differently is learnt
 * again from scratch; until there are 3, it falls back to the climb's rate.
 */

/** One second of the heating curve: the tube and every group thermometer */
export interface HeatSample {
  t: number; temp: number;
  barUp?: number; barMidUp?: number; barMidDown?: number; barDown?: number; ext1?: number; ext2?: number;
  /** The heater's power, 0–100 % */
  power?: number;
  /** The heater's current, A */
  current?: number;
}

export type HeaterSpan = { from: number; to: number; level: "full" | "part" };
/** Readings further apart than this (s) leave a gap: the page wasn't watching */
const SPAN_GAP = 15;

/**
 * Stretches where the heater ran at full power (≥ 90 %) or partly (above 0),
 * for shading the heating chart. A stretch ends at the next reading, so it
 * covers the time until the power changed.
 */
export function heaterSpans(samples: HeatSample[]): HeaterSpan[] {
  const out: HeaterSpan[] = [];
  const pts = samples.filter((p) => typeof p.power === "number");
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (b.t - a.t > SPAN_GAP) continue;
    const level = a.power! >= 90 ? "full" : a.power! > 0.5 ? "part" : null;
    if (!level) continue;
    const last = out[out.length - 1];
    if (last && last.level === level && last.to === a.t) last.to = b.t;
    else out.push({ from: a.t, to: b.t, level });
  }
  return out;
}

/**
 * Energy the heater used so far (Wh): its current × the mains voltage over
 * time. Gaps (the page not watching) count nothing. Null without current readings.
 */
export function heaterEnergyWh(samples: HeatSample[], voltage: number | null | undefined): number | null {
  if (!voltage) return null;
  const pts = samples.filter((p) => typeof p.current === "number");
  if (pts.length < 2) return null;
  let joules = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dt = pts[i + 1].t - pts[i].t;
    if (dt > 0 && dt <= SPAN_GAP) joules += pts[i].current! * voltage * dt;
  }
  return joules / 3600;
}

/** The curve's columns, in the order kept in the log */
export const CURVE_COLS = ["temp", "barUp", "barMidUp", "barMidDown", "barDown", "ext1", "ext2", "power", "current"] as const;
/** A curve row every this many seconds */
const CURVE_EVERY = 5;

/** Lowest tube temperature in the minute after the water went in at or above this: it was poured hot (°C) */
export const HOT_WATER_MIN = 70;
/** How long after the water went in to look for the dip, s */
const DIP_WINDOW = 60;

/** How close the Bar down must be to the target to count as ready, °C */
export const BAR_DOWN_MARGIN = 2;
/** How close the water must be to the target to count as ready, °C */
const WATER_MARGIN = 0.3;

/**
 * The heating's goal: the machine's target, unless it is aiming above the
 * temperature of the recipe this page loaded (a firmware that heats past the
 * target and then comes down): then the recipe's.
 */
export function heatGoal(setpoint: number | null | undefined, recipeTemp: number | null | undefined): number | null {
  if (setpoint == null) return recipeTemp ?? null;
  if (recipeTemp == null) return setpoint;
  return setpoint > recipeTemp + 0.5 ? recipeTemp : setpoint;
}

// ---- Learning from past heatings ----

/** Past heatings needed before the forecast learns from them */
const LEARN_MIN = 3;
/** How many of the most alike past heatings decide (their median) */
const LEARN_K = 5;
/** A past moment further than this from now (°C, see learnedLeft) is not alike */
const LEARN_FAR = 8;
/** A learned forecast off by more than this (s) missed */
const MISS = 90;

interface PoolRun {
  /** Every 5 s: seconds, and how far the water and the Bar down were from the target (°C) */
  rows: { t: number; gT: number; gB: number | null }[];
  /** Second each reached its goal */
  water?: number; barDown?: number;
}
/** The past heatings the forecast learns from, prepared once per heating */
export interface HeatPool { runs: PoolRun[] }

/** Second the curve first reached the water's or the Bar down's goal */
function arrivalOf(r: HeatRun, which: "water" | "barDown", from: number): number | undefined {
  const col = which === "water" ? 1 : 5;
  const goal = r.target - (which === "water" ? WATER_MARGIN : BAR_DOWN_MARGIN);
  const row = r.curve?.find((c) => (c[0] ?? 0) >= from && typeof c[col] === "number" && (c[col] as number) >= goal);
  return row ? (row[0] as number) : undefined;
}

/** The learned forecast missed in this heating (median error over 1.5 min, 1–5 min out) */
function missed(r: HeatRun): boolean {
  return (["water", "barDown"] as const).some((w) => {
    const x = r[w];
    if (x.readyAt == null || (w === "barDown" && r.barDown.how === "settled")) return false;
    const errs = x.guesses.filter((g) => g.how === "learned" && x.readyAt! - g.t >= 60 && x.readyAt! - g.t <= 300)
      .map((g) => Math.abs(g.at - x.readyAt!)).sort((a, b) => a - b);
    return errs.length >= 2 && errs[Math.floor(errs.length / 2)] > MISS;
  });
}

/**
 * The heatings to learn from: logged before `before`, on this firmware (all
 * when it isn't known). Two in a row where the learned forecast missed mean
 * the machine heats differently now: only those and later ones count.
 */
export function learnPool(runs: HeatRun[], firmware?: string, before?: number): HeatPool | null {
  let mine = runs.filter((r) => (before == null || r.start < before) && (r.curve?.length ?? 0) > 0
    && (firmware == null || r.firmware === firmware));
  let from = 0;
  for (let i = 1; i < mine.length; i++) if (missed(mine[i - 1]) && missed(mine[i])) from = i - 1;
  mine = mine.slice(from);
  const out = mine.map((r): PoolRun => {
    const start = r.water.addedAt ?? 0; // before the water went in, the tube says nothing
    return {
      rows: (r.curve ?? []).filter((c) => typeof c[1] === "number" && (c[0] ?? 0) >= start)
        .map((c) => ({ t: c[0] as number, gT: r.target - (c[1] as number), gB: typeof c[5] === "number" ? r.target - c[5] : null })),
      water: arrivalOf(r, "water", start), barDown: arrivalOf(r, "barDown", 0),
    };
  });
  return out.length >= LEARN_MIN ? { runs: out } : null;
}

/**
 * Seconds left, learnt from past heatings: in each, the moment most like now
 * (the Bar down's distance to the target, and half the water's), and how long
 * was left then; the median of the 5 most alike. Null with too few of them.
 */
export function learnedLeft(
  pool: HeatPool | null | undefined, which: "water" | "barDown", target: number, tube: number, barDown: number | null | undefined,
): number | null {
  if (!pool) return null;
  const gT = target - tube, gB = typeof barDown === "number" ? target - barDown : null;
  const near: { d: number; left: number }[] = [];
  for (const r of pool.runs) {
    const A = r[which];
    if (A == null) continue;
    let best: { d: number; left: number } | null = null;
    for (const row of r.rows) {
      if (row.t > A) break;
      const d = gB != null && row.gB != null ? Math.hypot(row.gB - gB, 0.5 * (row.gT - gT)) : Math.abs(row.gT - gT);
      if (!best || d < best.d) best = { d, left: A - row.t };
    }
    if (best && best.d <= LEARN_FAR) near.push(best);
  }
  if (near.length < LEARN_MIN) return null;
  const lefts = near.sort((a, b) => a.d - b.d).slice(0, LEARN_K).map((x) => x.left).sort((a, b) => a - b);
  // Never 0 here: 0 means "there"
  return Math.max(1, lefts[Math.floor(lefts.length / 2)]);
}

/** The water's forecast: seconds left (0 there), and whether past heatings told it */
export function waterForecast(
  samples: HeatSample[], target: number | null, current: number | null, pool?: HeatPool | null,
): { left: number; how?: "learned" } | null {
  if (target == null || current == null || !samples.length) return null;
  if (current >= target - WATER_MARGIN) return { left: 0 };
  const last = samples[samples.length - 1];
  const learned = learnedLeft(pool, "water", target, current, last.barDown);
  if (learned != null) return { left: learned, how: "learned" };
  const left = rateLeft(samples, target, current);
  return left == null ? null : { left };
}

/** Seconds left for the water to reach the target: 0 there, null when it can't tell */
export function waterLeft(samples: HeatSample[], target: number | null, current: number | null, pool?: HeatPool | null): number | null {
  return waterForecast(samples, target, current, pool)?.left ?? null;
}

/** From how fast the tube climbed over the last ~30 s */
function rateLeft(samples: HeatSample[], target: number, current: number): number | null {
  if (samples.length < 4) return null;
  const last = samples[samples.length - 1];
  const from = samples.find((p) => last.t - p.t <= 30) ?? samples[0];
  const dt = last.t - from.t;
  if (dt < 10) return null;
  const rate = (last.temp - from.temp) / dt; // °C per second
  if (rate < 0.03) return null;
  return (target - current) / rate;
}

export type BarDownState =
  | { kind: "ready"; barDown: number }
  | { kind: "settled"; barDown: number }
  | { kind: "flat"; barDown: number }
  | { kind: "eta"; barDown: number; left: number; how?: "learned" };

/**
 * Where the Bar down stands: within the margin (ready), barely climbing any
 * more (settled, under 0.1 °C a minute over 2 min), or seconds left (eta):
 * learnt from past heatings when there are enough, else from how fast it
 * climbed over the last ~60 s (and not climbing yet early on: flat).
 */
export function barDownState(
  samples: HeatSample[], target: number | null, margin = BAR_DOWN_MARGIN, pool?: HeatPool | null,
): BarDownState | null {
  if (target == null) return null;
  const pts = samples.filter((p) => typeof p.barDown === "number") as (HeatSample & { barDown: number })[];
  if (!pts.length) return null;
  const last = pts[pts.length - 1];
  const goal = target - margin;
  if (last.barDown >= goal) return { kind: "ready", barDown: last.barDown };
  const early = pts.find((p) => last.t - p.t <= 120) ?? pts[0];
  if (last.t - early.t >= 110 && ((last.barDown - early.barDown) / (last.t - early.t)) * 60 < 0.1) {
    return { kind: "settled", barDown: last.barDown };
  }
  const learned = margin === BAR_DOWN_MARGIN ? learnedLeft(pool, "barDown", target, last.temp, last.barDown) : null;
  if (learned != null) return { kind: "eta", barDown: last.barDown, left: learned, how: "learned" };
  const from = pts.find((p) => last.t - p.t <= 60) ?? pts[0];
  const dt = last.t - from.t;
  if (dt < 15) return null;
  const rate = (last.barDown - from.barDown) / dt;
  // Not climbing in the first two minutes: it hasn't started yet. Later, a stop is "settled" (above)
  if (rate < 0.005 && last.t - pts[0].t < 110) return { kind: "flat", barDown: last.barDown };
  return { kind: "eta", barDown: last.barDown, left: (goal - last.barDown) / rate };
}

/** A forecast: at second t of the heating, it said ready at second `at` (learnt from past heatings, or from the climb) */
export interface HeatGuess { t: number; at: number; how?: "learned" }

/** What else is known about the heating, for a forecast that learns from past ones */
export interface HeatContext {
  /** The machine is asking for water ("Pour water and click to continue") */
  waitingForWater?: boolean;
  /** The machine's mains voltage (from its own info): 110–127 V heats slower than 220–240 V */
  voltage?: number;
  /** The heating profile's name */
  profile?: string;
  /** The machine's software version (a new one may heat differently) */
  firmware?: string;
  /** Past heatings to learn the forecast from (learnPool) */
  pool?: HeatPool | null;
  /** The kettle's reading near the start (Fellow Stagg over Wi-Fi), when it answered */
  kettle?: KettleAtStart;
  /** The machine's Preheat before this heating, if one ran in the 30 min before */
  preheat?: PreheatBefore;
}

/** The Preheat when the heating started: still on or not, how long it had run, how long before it began (s) */
export interface PreheatBefore { activeAtStart: boolean; ranSec: number; startedSecBefore: number }

/** The kettle when the heating started: how hot the water poured in was */
export interface KettleAtStart { temp: number | null; target: number | null; state: string | null; t: number }

export interface HeatRun {
  /** When the heating started, epoch ms */
  start: number;
  target: number;
  startTemp: number;
  startBarDown?: number;
  /** Every group thermometer when it started (how warm the machine already was) */
  startGroup?: Partial<Record<(typeof CURVE_COLS)[number], number>>;
  voltage?: number;
  profile?: string;
  /** The machine's software version during this heating */
  firmware?: string;
  /** Minutes since the last logged heating ended (a warm machine heats faster) */
  sincePrevMin?: number;
  /** Second of the heating the machine itself said it was ready (Brew to start) */
  machineReadyAt?: number;
  /** Last second of the heating seen */
  lastT?: number;
  /** The kettle near the start, if it was connected and answered */
  kettle?: KettleAtStart;
  /** The machine's Preheat when it started (on, or ended in the 30 min before), if the Station saw one */
  preheat?: PreheatBefore;
  /** The curve every 5 s: [t, ...CURVE_COLS], 0.1 °C (then the heater's power in % and current in A, on runs logged since they were added) */
  curve?: (number | null)[][];
  water: {
    guesses: HeatGuess[]; readyAt?: number;
    /** Second the water went in (the machine stopped asking for it) */
    addedAt?: number;
    /** Tube temperature just before, and the lowest in the minute after */
    tubeBefore?: number; tubeMinAfter?: number;
    /** Worked out from the dip, nothing to tap: cold tap water pulls the tube down, kettle water barely */
    kind?: "hot" | "cold";
  };
  barDown: { guesses: HeatGuess[]; readyAt?: number; how?: "ready" | "settled" };
}

const KEY = "metbarista_heat_log";
/** Heatings kept per machine software, so a new firmware never pushes out the old one's (before/after) */
const KEEP = 150;
/** A forecast every this many seconds */
const EVERY = 30;

export function loadHeatRuns(): HeatRun[] {
  if (typeof window === "undefined") return [];
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}

function saveRun(run: HeatRun): void {
  // Worth keeping once it has heated for a minute (a curve to learn from)
  if ((run.lastT ?? 0) < 60) return;
  let runs = trimRuns([...loadHeatRuns().filter((r) => r.start !== run.start), run], KEEP);
  // Storage full: give up the oldest heating of the biggest firmware, never the new one
  for (let tries = 0; tries < 40; tries++) {
    try { localStorage.setItem(KEY, JSON.stringify(runs)); return; } catch {
      const fewer = dropOldest(runs, run.start);
      if (fewer.length === runs.length) return;
      runs = fewer;
    }
  }
}

/** Sorted by start, keeping the latest `keep` heatings of each firmware */
export function trimRuns(runs: HeatRun[], keep: number): HeatRun[] {
  const sorted = [...runs].sort((a, b) => a.start - b.start);
  const left = new Map<string, number>();
  const out: HeatRun[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const fw = sorted[i].firmware ?? "";
    const n = left.get(fw) ?? 0;
    if (n < keep) { out.push(sorted[i]); left.set(fw, n + 1); }
  }
  return out.reverse();
}

/** Drops the oldest heating of the firmware with the most heatings (not the one being saved) */
export function dropOldest(runs: HeatRun[], keepStart: number): HeatRun[] {
  const count = new Map<string, number>();
  for (const r of runs) count.set(r.firmware ?? "", (count.get(r.firmware ?? "") ?? 0) + 1);
  const big = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const i = runs.findIndex((r) => (r.firmware ?? "") === big && r.start !== keepStart);
  return i < 0 ? runs : runs.filter((_, j) => j !== i);
}

/**
 * Takes the heating curve so far and updates the run: the curve every 5 s, a
 * new forecast every 30 s, the moment each one was reached, when the machine
 * said it was ready, and the context (voltage, profile, how warm it started).
 * Returns the run (null before there's a curve); saves it as it goes.
 */
export function stepHeatRun(
  run: HeatRun | null, samples: HeatSample[], target: number | null, startMs: number,
  ctx: HeatContext & { machineReady?: boolean } = {},
): HeatRun | null {
  if (!samples.length || target == null) return run;
  const last = samples[samples.length - 1];
  if (!run || run.start !== startMs) {
    const first = samples[0];
    const prev = loadHeatRuns().filter((r) => r.start < startMs).pop();
    const prevEnd = prev ? prev.start + (prev.lastT ?? 0) * 1000 : null;
    run = {
      start: startMs, target, startTemp: first.temp, startBarDown: samples.find((p) => p.barDown != null)?.barDown,
      startGroup: Object.fromEntries(CURVE_COLS.filter((k) => k !== "power" && k !== "current" && typeof first[k] === "number").map((k) => [k, round1(first[k] as number)])),
      sincePrevMin: prevEnd != null ? Math.round((startMs - prevEnd) / 60000) : undefined,
      curve: [], water: { guesses: [] }, barDown: { guesses: [] },
    };
  }
  // The goal can be known late (the recipe's): the same heating carries on
  run.target = target;
  if (ctx.voltage != null) run.voltage = ctx.voltage;
  if (ctx.firmware) run.firmware = ctx.firmware;
  if (ctx.profile) run.profile = ctx.profile;
  let changed = false;
  if (ctx.kettle && !run.kettle) { run.kettle = ctx.kettle; changed = true; }
  if (ctx.preheat && !run.preheat) { run.preheat = ctx.preheat; changed = true; }
  const due = (g: HeatGuess[]) => !g.length || last.t - g[g.length - 1].t >= EVERY;

  // The curve, every 5 s
  const curve = (run.curve ??= []);
  if (!curve.length || last.t - (curve[curve.length - 1][0] ?? 0) >= CURVE_EVERY) {
    curve.push([Math.round(last.t), ...CURVE_COLS.map((k) => (typeof last[k] === "number" ? round1(last[k] as number) : null))]);
  }
  const before = run.lastT ?? 0;
  run.lastT = Math.round(last.t);
  if (ctx.machineReady && run.machineReadyAt == null) { run.machineReadyAt = run.lastT; changed = true; }

  // The water going in, and whether it was poured hot: from the dip it makes in the tube
  const wa = run.water;
  if (ctx.waitingForWater) { wa.tubeBefore = round1(last.temp); wa.addedAt = undefined; wa.tubeMinAfter = undefined; wa.kind = undefined; }
  else if (wa.tubeBefore != null && wa.addedAt == null) {
    // The water forecast starts over: what it said about the empty chamber doesn't count
    wa.addedAt = run.lastT; wa.tubeMinAfter = round1(last.temp); wa.guesses = []; wa.readyAt = undefined; changed = true;
  }
  else if (wa.addedAt != null && wa.kind == null) {
    wa.tubeMinAfter = round1(Math.min(wa.tubeMinAfter ?? last.temp, last.temp));
    if (run.lastT - wa.addedAt >= DIP_WINDOW) { wa.kind = wa.tubeMinAfter >= HOT_WATER_MIN ? "hot" : "cold"; changed = true; }
  }

  if (run.water.readyAt == null) {
    const f = waterForecast(samples, target, last.temp, ctx.pool);
    if (f?.left === 0) { run.water.readyAt = last.t; changed = true; }
    else if (f && due(run.water.guesses)) { run.water.guesses.push({ t: Math.round(last.t), at: Math.round(last.t + f.left), ...(f.how ? { how: f.how } : {}) }); }
  }
  if (run.barDown.readyAt == null) {
    const s = barDownState(samples, target, BAR_DOWN_MARGIN, ctx.pool);
    if (s?.kind === "ready" || s?.kind === "settled") { run.barDown.readyAt = last.t; run.barDown.how = s.kind; changed = true; }
    else if (s?.kind === "eta" && due(run.barDown.guesses)) { run.barDown.guesses.push({ t: Math.round(last.t), at: Math.round(last.t + s.left), ...(s.how ? { how: s.how } : {}) }); }
  }
  // Saved on news, and every 30 s so the curve isn't lost if the tablet sleeps
  if (changed || Math.floor(run.lastT / EVERY) !== Math.floor(before / EVERY)) saveRun(run);
  return run;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Bar down above the target by more than this (°C): the group overshoots on purpose */
const OVERSHOOT = 3;

/**
 * This firmware heats with stored heat: the heater cuts back early and the
 * metal body finishes the job, so the group runs past the target on purpose
 * (seen in a logged heating on it). Then the Bar down is no ready signal.
 */
export function groupOvershoots(runs: HeatRun[], firmware: string | undefined): boolean {
  if (!firmware) return false;
  return runs.some((r) => r.firmware === firmware
    && (r.curve ?? []).some((c) => typeof c[5] === "number" && c[5] > r.target + OVERSHOOT));
}

/** The latest curve point is past the target that much (the same, live) */
export function overshootsNow(samples: HeatSample[], target: number | null | undefined): boolean {
  const b = samples[samples.length - 1]?.barDown;
  return target != null && typeof b === "number" && b > target + OVERSHOOT;
}

/**
 * The software a heating ran on: the machine's image and its ESP32 firmware
 * (the heater's controller). A firmware flashed alone changes only the second,
 * so both are kept. Heatings logged before this carry the image's name only.
 */
export function heatVersion(info: { image_version?: string; firmware?: string }): string | undefined {
  const v = [info.image_version, info.firmware].filter(Boolean).join(" · ");
  return v || undefined;
}

/**
 * Heatings logged before the machine's software version was kept: they get
 * the version seen now (the update that changes the heating hadn't come yet).
 */
export function stampFirmware(firmware: string): void {
  const runs = loadHeatRuns();
  if (!runs.some((r) => r.firmware == null)) return;
  try { localStorage.setItem(KEY, JSON.stringify(runs.map((r) => (r.firmware == null ? { ...r, firmware } : r)))); } catch { /* storage full */ }
}

/** How long before the real arrival a forecast was made, in buckets */
export const HEAT_BUCKETS = [
  { label: "more than 5 min out", min: 300, max: Infinity },
  { label: "2 to 5 min out", min: 120, max: 300 },
  { label: "under 2 min out", min: 0, max: 120 },
];

export interface HeatErrorRow { label: string; n: number; avg: number | null; worst: number | null }

/**
 * Forecast error by how far out it was made, in seconds: positive means it
 * said later than it really was (pessimistic), negative sooner (optimistic).
 */
export function heatErrors(runs: HeatRun[], which: "water" | "barDown", kind?: "hot" | "cold" | "unknown"): HeatErrorRow[] {
  if (kind) runs = runs.filter((r) => waterKind(r) === kind);
  return HEAT_BUCKETS.map((b) => {
    const errs: number[] = [];
    for (const r of runs) {
      const x = r[which];
      if (x.readyAt == null || (which === "barDown" && r.barDown.how === "settled")) continue;
      for (const g of x.guesses) {
        const out = x.readyAt - g.t;
        if (out >= b.min && out < b.max) errs.push(g.at - x.readyAt);
      }
    }
    if (!errs.length) return { label: b.label, n: 0, avg: null, worst: null };
    const avg = errs.reduce((a, c) => a + c, 0) / errs.length;
    const worst = errs.reduce((a, c) => (Math.abs(c) > Math.abs(a) ? c : a), 0);
    return { label: b.label, n: errs.length, avg, worst };
  });
}

/**
 * How the water went in: hot, cold, or unknown. From the dip when the machine
 * asked for water; otherwise (water poured right after starting, the usual way)
 * from the tube in the first 45 s of a heating started cold: kettle water makes
 * it jump 15 °C or more, cold water barely moves it (under 8 °C). A heating
 * started warm (tube above 50 °C) can't tell.
 */
export function waterKind(r: HeatRun): "hot" | "cold" | "unknown" {
  if (r.water.kind) return r.water.kind;
  const c = r.curve ?? [];
  const t0 = c[0]?.[1];
  if (typeof t0 !== "number" || t0 > 50) return "unknown";
  const early = c.filter((row) => (row[0] ?? 0) <= 45 && typeof row[1] === "number");
  const rise = Math.max(...early.map((row) => (row[1] as number) - t0));
  if (rise >= 15) return "hot";
  if (early.some((row) => (row[0] ?? 0) >= 40) && rise < 8) return "cold";
  return "unknown";
}

/** One heating at a glance, for the Stats history */
export interface HeatingSummary {
  start: number;
  firmware?: string;
  kind: "hot" | "cold" | "unknown";
  /** Water temperature once poured (the tube's lowest just after), else where the tube started (°C) */
  waterIn: number;
  target: number;
  /** Seconds from the start until the water was at temperature, if it got there while watched */
  readySec: number | null;
  /** Energy the heater used over the logged curve (Wh); null on runs logged before the heater was */
  energyWh: number | null;
  /** Stretches at full power; more than one means it cut and went back to full power */
  fullRuns: number | null;
}

export function heatingSummary(r: HeatRun): HeatingSummary {
  const iPower = 1 + CURVE_COLS.indexOf("power"), iCurrent = 1 + CURVE_COLS.indexOf("current");
  const rows: HeatSample[] = (r.curve ?? []).map((row) => ({
    t: row[0] ?? 0, temp: row[1] ?? 0,
    ...(typeof row[iPower] === "number" ? { power: row[iPower] as number } : {}),
    ...(typeof row[iCurrent] === "number" ? { current: row[iCurrent] as number } : {}),
  }));
  const hasPower = rows.some((p) => typeof p.power === "number");
  const energy = heaterEnergyWh(rows, r.voltage);
  return {
    start: r.start, firmware: r.firmware, kind: waterKind(r),
    waterIn: r.water.tubeMinAfter ?? r.startTemp, target: r.target,
    readySec: r.water.readyAt ?? null,
    energyWh: energy != null ? Math.round(energy * 10) / 10 : null,
    fullRuns: hasPower ? heaterSpans(rows).filter((s) => s.level === "full").length : null,
  };
}
