"use client";

/**
 * Live shot chart for the Station screen, in a clean market-chart style: thin
 * lines without fills, a faint dotted grid, the main scale on the right, a dot
 * on the live end of each line, and a crosshair with the values under the finger:
 *  - right axis (0–12): pressure (bar), flow (ml/s), cup flow (g/s), the same
 *    scale as the Meticulous's own charts
 *  - optional thin line: puck resistance (lib/resistance.ts), on the shot page
 *  - left axis: weight (g), with the recipe's target as a dashed line
 *  - no temperature line: it drops sharply during extraction (normal, but
 *    unhelpful), so like the official charts it is left out; heating
 *    progress has its own view instead
 *  - profile stages shaded behind the curves, current stage highlighted
 */

import { memo, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { HeatBar } from "@/components/station/heat-bar";
import { TEMP_LABEL } from "@/lib/station/readings";
import { BAR_DOWN_MARGIN, barDownState, heaterEvents, waterLeft, type HeatPool } from "@/lib/heat-log";
import { resistanceOf } from "@/lib/resistance";
export { BAR_DOWN_MARGIN };
import {
  Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export interface ShotPoint {
  t: number;               // ms since extraction started
  pressure: number | null; // bar
  flow: number | null;     // ml/s (pump)
  grav: number | null;     // g/s (from the scale)
  weight: number | null;   // g
  temp: number | null;     // °C (tube)
  barUp?: number;
  barMidUp?: number;
  barMidDown?: number;
  barDown?: number;
  ext1?: number;
  ext2?: number;
  stage: string | null;    // profile stage name reported by the machine
  pTarget?: number | null; // pressure setpoint of the running stage (bar)
  fTarget?: number | null; // flow setpoint of the running stage (ml/s)
}

export const COLORS = {
  // Theme variables (set on the Station root): light Swiss or dark bumblebee
  pressure: "var(--accent)",
  flow: "var(--ink)",
  grav: "var(--grav)",
  weight: "var(--weight)",
  temp: "var(--temp)",
  stage: "var(--accent)",
};

const AXIS_TICK = { fontSize: 13, fill: "var(--ink)", fillOpacity: 0.7 };

interface StageSpan { name: string; x1: number; x2: number }

/** Consecutive runs of the same stage, as [start, end] in ms. */
function stageSpans(data: ShotPoint[]): StageSpan[] {
  const spans: StageSpan[] = [];
  for (const d of data) {
    if (!d.stage) continue;
    const last = spans[spans.length - 1];
    if (last && last.name === d.stage) last.x2 = d.t;
    else {
      if (last) last.x2 = d.t; // close the previous stage where this one starts
      spans.push({ name: d.stage, x1: d.t, x2: d.t });
    }
  }
  return spans;
}

function fmt(v: number | null | undefined, digits = 1): string {
  return v == null || Number.isNaN(v) ? "—" : v.toFixed(digits);
}

/** The faint dotted grid, horizontal only */
const GRID = { vertical: false, stroke: "color-mix(in srgb, var(--ink) 10%, transparent)", strokeDasharray: "1 5" } as const;

/**
 * A dot on the last point of a line (the value now), with a ring pulsing
 * around it while the curve is live. Every other point draws nothing.
 */
function endDot(color: string, count: number, pulse: boolean) {
  function EndDot(props: { cx?: number; cy?: number; index?: number }) {
    const { cx, cy, index } = props;
    if (index !== count - 1 || cx == null || cy == null || Number.isNaN(cy)) return <g key={`e${index}`} />;
    return (
      <g key="end">
        {pulse && (
          <circle cx={cx} cy={cy} r={4} fill={color} className="animate-end-pulse"
            style={{ transformBox: "fill-box", transformOrigin: "center" }} />
        )}
        <circle cx={cx} cy={cy} r={4} fill={color} stroke="var(--paper)" strokeWidth={2} />
      </g>
    );
  }
  return EndDot;
}

/** The finger's (or mouse's) moment: a thin line down the chart */
const CURSOR = { stroke: "var(--ink)", strokeOpacity: 0.35, strokeWidth: 1 };

interface ScrubRow { key: string; label: string; unit: string; color: string; digits?: number }

/** The values at the crosshair, in a small card: the time, then each line with its dot */
function scrubCard(rows: ScrubRow[], time: (t: number) => string) {
  function ScrubCard({ active, payload, label }: { active?: boolean; payload?: readonly { dataKey?: unknown; value?: unknown }[]; label?: unknown }) {
    if (!active || !payload?.length) return null;
    const at = new Map(payload.map((p) => [String(p.dataKey), p.value]));
    const shown = rows.filter((r) => typeof at.get(r.key) === "number");
    if (!shown.length) return null;
    return (
      <div className="rounded-lg border border-[var(--ink)]/15 bg-[var(--paper)] px-2.5 py-1.5 text-xs shadow-lg">
        <p className="mb-0.5 font-semibold text-[var(--ink)]/70">{time(Number(label))}</p>
        {shown.map((r) => (
          <p key={r.key} className="flex items-center gap-1.5 leading-5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: r.color }} />
            <span className="text-[var(--ink)]/70">{r.label}</span>
            <span className="ml-auto pl-3 font-bold tabular-nums text-[var(--ink)]">{(at.get(r.key) as number).toFixed(r.digits ?? 1)} {r.unit}</span>
          </p>
        ))}
      </div>
    );
  }
  return ScrubCard;
}

export function ShotCharts({
  data, live, targetWeight, placeholder, currentStage, showTemps = false, footer, glass, headerRight, pulse = false,
}: {
  /** The shot is running: the line ends pulse */
  pulse?: boolean;
  /** At the right end of the legend row (e.g. the console switch) */
  headerRight?: React.ReactNode;
  /** Shown under the chart while there is shot data (e.g. the running stage) */
  footer?: React.ReactNode;
  /** Drawn inside the plot while there is shot data, behind the curves (the filling glass) */
  glass?: React.ReactNode;
  data: ShotPoint[];
  live: Partial<ShotPoint>;
  targetWeight: number | null;
  placeholder: React.ReactNode;
  currentStage: string | null;
  /** Also plot every temperature sensor (for studying how they move during the shot) */
  showTemps?: boolean;
}) {
  const header = [
    { label: "Pressure", value: fmt(live.pressure), unit: "bar", color: COLORS.pressure },
    { label: "Flow", value: fmt(live.flow), unit: "ml/s", color: COLORS.flow },
    { label: "In cup", value: fmt(live.grav), unit: "g/s", color: COLORS.grav },
    // Weight and temperature have their own big readouts above the chart
    { label: "Weight", value: "", unit: "", color: COLORS.weight },
  ];

  return (
    <div className="group/sc flex min-h-0 flex-1 flex-col border-t-2 border-[var(--ink)] pt-2">
      <div className={`${data.length ? "flex" : "hidden"} shrink-0 flex-wrap items-baseline gap-x-5 gap-y-1 px-1 pb-1`}>
        {header.map((i) => (
          <span key={i.label} className="inline-flex items-baseline gap-1.5">
            <span className="h-2 w-2 self-center rounded-full" style={{ backgroundColor: i.color }} />
            <span className="text-sm font-medium text-[var(--ink)]/60">{i.label}</span>

          </span>
        ))}
        {headerRight && <span className="ml-auto self-center">{headerRight}</span>}
      </div>
      {showTemps && data.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-x-3 gap-y-0.5 px-1 pb-1">
          {HEAT_SENSORS.map((s) => {
            const v = data[data.length - 1][s.key as keyof ShotPoint];
            return (
              <span key={s.key} className="inline-flex items-baseline gap-1 text-xs">
                <span className={`${s.key === "temp" ? "h-1" : "h-0.5"} w-3 self-center rounded-full`} style={{ backgroundColor: s.color }} />
                <span className="text-[var(--ink)]/70">{s.label}</span>
                <span className="font-mono font-bold" style={{ color: s.color }}>
                  {typeof v === "number" ? v.toFixed(1) : "—"}
                </span>
              </span>
            );
          })}
        </div>
      )}

      {/* Phone upright with the console on: the chart keeps a 5:4 shape, the console takes the rest */}
      <div className="relative min-h-0 flex-1 portrait:group-has-[[role=log]]/sc:flex-none portrait:group-has-[[role=log]]/sc:aspect-[5/4]">
        {data.length === 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center-safe gap-2 overflow-y-auto overscroll-contain text-[var(--ink)]/35">
            {placeholder}
          </div>
        ) : (
          <div className="absolute inset-0">
            {glass && (
              // The plot itself, inside the axes (weight left 36, scale right 28 + 4, top 22, time axis 30)
              <div className="pointer-events-none absolute bottom-[30px] left-[36px] right-[32px] top-[22px]">
                {/* Stands on the time axis. Golden section both ways: as tall as 0.618 of the
                    plot, centered on the line that splits the right 0.618 of its width
                    (0.382 + 0.618 x 0.618 = 0.764), so it sits off the edge, not on it.
                    Faded, so the curves read in front of it. */}
                <div className="absolute bottom-0 left-[76.4%] aspect-[160/354] h-[61.8%] max-w-[34%] -translate-x-1/2 opacity-60">{glass}</div>
              </div>
            )}
            {/* Over the glass, the curves get a thin outline in the background color, to stay readable */}
            <div className={`absolute inset-0 ${glass ? "[&_.recharts-curve]:[filter:drop-shadow(0_0_1px_var(--paper))_drop-shadow(0_0_1px_var(--paper))]" : ""}`}>
              {showTemps ? (
                // Two charts, same time axis: the shot on top, temperatures below
                <div className="absolute inset-0 flex flex-col gap-2">
                  <div className="relative min-h-0 flex-[3]">
                    <ShotPlot data={data} targetWeight={targetWeight} currentStage={currentStage} pulse={pulse} />
                  </div>
                  <div className="relative min-h-0 flex-[2] border-t border-[var(--ink)]/20 pt-1">
                    <TempPlot data={data} currentStage={currentStage} />
                  </div>
                </div>
              ) : (
                <ShotPlot data={data} targetWeight={targetWeight} currentStage={currentStage} pulse={pulse} />
              )}
            </div>
          </div>
        )}
      </div>
      {footer && <div className="mt-2 shrink-0 portrait:flex portrait:min-h-0 portrait:flex-1 portrait:flex-col">{footer}</div>}
    </div>
  );
}

/**
 * The shot chart itself. Memoized: it only redraws when the data array (or
 * target/stage) changes, not on every live reading — old tablets struggle to
 * redraw a few hundred points several times a second. Straight segments
 * (`linear`) are cheaper than smoothed curves and look the same at ~10 Hz.
 */
export const ShotPlot = memo(function ShotPlot({
  data: raw, targetWeight, currentStage, marks = [], resistance = false, pulse = false,
}: {
  /** The shot is running: the line ends pulse */
  pulse?: boolean;
  /** Draw the puck resistance (thin line, its own hidden scale) */
  resistance?: boolean;
  data: ShotPoint[];
  targetWeight: number | null;
  currentStage: string | null;
  /** Moments to point out (shot facts), as a dashed vertical line */
  marks?: { t: number; label: string }[];
}) {
  const data = resistance ? withRes(raw) : raw;
  const maxWeight = Math.max(targetWeight ?? 0, ...data.map((d) => d.weight ?? 0));
  const resVals = resistance ? data.map((d) => (d as ShotPoint & { res?: number | null }).res).filter((v): v is number => typeof v === "number").sort((a, b) => a - b) : [];
  const resTop = resVals.length ? resVals[Math.floor(resVals.length * 0.95)] * 1.2 : 1;
  const weightTop = Math.max(10, Math.ceil((maxWeight * 1.15) / 10) * 10);
  const spans = stageSpans(data);
  const totalT = data.length ? data[data.length - 1].t : 1;
  const n = data.length;
  const card = scrubCard([
    { key: "pressure", label: "Pressure", unit: "bar", color: COLORS.pressure },
    { key: "flow", label: "Flow", unit: "ml/s", color: COLORS.flow },
    { key: "grav", label: "In cup", unit: "g/s", color: COLORS.grav },
    { key: "weight", label: "Weight", unit: "g", color: COLORS.weight },
  ], (t) => `${(t / 1000).toFixed(1)} s`);

  return (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 22, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="t" type="number" domain={[0, "dataMax"]}
                tickFormatter={(v) => `${Math.round(v / 1000)}s`}
                tick={AXIS_TICK} tickLine={false} axisLine={false} />
              <YAxis yAxisId="l" orientation="right" domain={[0, 12]} ticks={[0, 2, 4, 6, 8, 10, 12]} width={28}
                tick={AXIS_TICK} tickLine={false} axisLine={false} />
              <YAxis yAxisId="r" orientation="right" hide domain={[0, resTop]} allowDataOverflow />
              <YAxis yAxisId="w" domain={[0, weightTop]} width={36}
                tick={{ ...AXIS_TICK, fill: COLORS.weight }} tickLine={false} axisLine={false} unit="g" />


              {/* Profile stages, behind everything */}
              {spans.map((sp, i) => {
                const isCurrent = currentStage != null && i === spans.length - 1 && sp.name === currentStage;
                // Very short stages get no label, so names don't overlap
                const showLabel = isCurrent || (sp.x2 - sp.x1) / totalT >= 0.08;
                return (
                  <ReferenceArea
                    key={`${sp.name}-${sp.x1}`}
                    yAxisId="l"
                    x1={sp.x1}
                    x2={Math.max(sp.x2, sp.x1 + 1)}
                    ifOverflow="hidden"
                    fill={isCurrent ? COLORS.stage : "var(--ink)"}
                    fillOpacity={isCurrent ? 0.06 : i % 2 === 0 ? 0.02 : 0.045}
                    stroke={isCurrent ? COLORS.stage : "none"}
                    strokeOpacity={0.4}
                    label={!showLabel ? undefined : {
                      value: sp.name,
                      position: "insideTopLeft",
                      offset: 4,
                      fill: isCurrent ? COLORS.stage : "var(--ink)",
                      fillOpacity: isCurrent ? 1 : 0.45,
                      fontSize: 12,
                      fontWeight: isCurrent ? 700 : 500,
                    }}
                  />
                );
              })}

              {targetWeight != null && (
                <ReferenceLine yAxisId="w" y={targetWeight} stroke={COLORS.weight} strokeOpacity={0.6} strokeDasharray="6 4" />
              )}
              <Line yAxisId="w" type="linear" dataKey="weight" stroke={COLORS.weight} strokeWidth={2} dot={endDot(COLORS.weight, n, pulse)} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              <Line yAxisId="l" type="linear" dataKey="pressure" stroke={COLORS.pressure} strokeWidth={2} dot={endDot(COLORS.pressure, n, pulse)} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              <Line yAxisId="l" type="linear" dataKey="flow" stroke={COLORS.flow} strokeWidth={2} dot={endDot(COLORS.flow, n, pulse)} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              {/* Stage targets, dotted like the machine's sensor page */}
              <Line yAxisId="l" type="stepAfter" dataKey="pTarget" stroke={COLORS.pressure} strokeWidth={1.25} strokeOpacity={0.6} strokeDasharray="2 4" dot={false} activeDot={false} isAnimationActive={false} />
              <Line yAxisId="l" type="stepAfter" dataKey="fTarget" stroke={COLORS.flow} strokeWidth={1.25} strokeOpacity={0.6} strokeDasharray="2 4" dot={false} activeDot={false} isAnimationActive={false} />
              <Line yAxisId="l" type="linear" dataKey="grav" stroke={COLORS.grav} strokeWidth={2} dot={endDot(COLORS.grav, n, pulse)} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              {resistance && (
                <Line yAxisId="r" type="linear" dataKey="res" stroke="var(--h4)" strokeWidth={1.5} dot={false} activeDot={false} isAnimationActive={false} connectNulls={false} />
              )}
              {marks.map((m) => (
                <ReferenceLine key={`${m.label}-${m.t}`} yAxisId="l" x={m.t} stroke="var(--accent)" strokeWidth={1.5} strokeDasharray="5 3"
                  label={{ value: m.label, position: "insideBottomLeft", fill: "var(--accent)", fontSize: 12, fontWeight: 700 }} />
              ))}
              <Tooltip cursor={CURSOR} content={card} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
  );
});

/** The points with their puck resistance, as `res` */
function withRes(data: ShotPoint[]): (ShotPoint & { res: number | null })[] {
  const r = resistanceOf(data);
  return data.map((d, i) => ({ ...d, res: r[i] }));
}

/**
 * Temperature sensors during the shot, under the shot chart: same time axis,
 * same stage bands (no labels), every sensor with the tube thick, scale fitted
 * to the readings (at least 6 °C tall).
 */
const TempPlot = memo(function TempPlot({ data, currentStage }: { data: ShotPoint[]; currentStage: string | null }) {
  const values = data.flatMap((d) => HEAT_SENSORS.map((s) => d[s.key as keyof ShotPoint]))
    .filter((v): v is number => typeof v === "number");
  let lo = values.length ? Math.min(...values) : 0;
  let hi = values.length ? Math.max(...values) : 100;
  const pad = Math.max(1, (6 - (hi - lo)) / 2);
  lo = Math.floor(lo - pad);
  hi = Math.ceil(hi + pad);
  const spans = stageSpans(data);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 36 }}>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="t" type="number" domain={[0, "dataMax"]}
          tickFormatter={(v) => `${Math.round(v / 1000)}s`}
          tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis orientation="right" domain={[lo, hi]} allowDecimals={false} width={28} unit="°"
          tick={{ ...AXIS_TICK, fill: COLORS.temp }} tickLine={false} axisLine={false} />
        {spans.map((sp, i) => {
          const isCurrent = currentStage != null && i === spans.length - 1 && sp.name === currentStage;
          return (
            <ReferenceArea key={`${sp.name}-${sp.x1}`} x1={sp.x1} x2={Math.max(sp.x2, sp.x1 + 1)} ifOverflow="hidden"
              fill={isCurrent ? COLORS.stage : "var(--ink)"}
              fillOpacity={isCurrent ? 0.1 : i % 2 === 0 ? 0.03 : 0.07} />
          );
        })}
        {HEAT_SENSORS.filter((s) => s.key !== "temp").map((s) => (
          <Line key={s.key} type="linear" dataKey={s.key} stroke={s.color} strokeWidth={1.25} strokeOpacity={0.85}
            dot={false} activeDot={false} isAnimationActive={false} connectNulls />
        ))}
        <Line type="linear" dataKey="temp" stroke={HEAT_SENSORS[0].color} strokeWidth={3}
          dot={false} activeDot={false} isAnimationActive={false} connectNulls />
      </ComposedChart>
    </ResponsiveContainer>
  );
});

export interface HeatPoint {
  t: number;      // s since heating started
  temp: number;   // status temperature (the tube), what the dial shows
  barUp?: number;
  barMidUp?: number;
  barMidDown?: number;
  barDown?: number;
  ext1?: number;
  ext2?: number;
  /** The heater's power, 0–100 % (not a thermometer: never drawn as a line) */
  power?: number;
  /** The heater's current, A */
  current?: number;
}

/** Group sensors, named like the machine's own Sensors page. */
export const HEAT_SENSORS: { key: keyof HeatPoint; label: string; color: string }[] = [
  { key: "temp", label: TEMP_LABEL, color: "var(--h0)" },
  { key: "barUp", label: "Bar up", color: "var(--h1)" },
  { key: "barMidUp", label: "Bar mid-up", color: "var(--h2)" },
  { key: "barMidDown", label: "Bar mid-down", color: "var(--h3)" },
  { key: "barDown", label: "Bar down", color: "var(--h4)" },
  { key: "ext1", label: "External 1", color: "var(--h5)" },
  { key: "ext2", label: "External 2", color: "var(--h6)" },
];

/**
 * Heating progress: current temperature and every group temperature sensor
 * climbing toward the target line.
 */
export const HeatingProgress = memo(function HeatingProgress({
  samples, target, current, title = "Heating", titleColor = "var(--heat)", hint = "Prep the puck and cup", clock = false, side = null, pool = null,
  storedHeat = false,
}: {
  /**
   * The firmware heats with stored heat (the group runs past the target on
   * purpose): the Bar down is no ready signal, so instead of its bar every
   * thermometer shows its reading. Older firmware keeps the Bar down bar.
   */
  storedHeat?: boolean;
  /** Past heatings the forecast learns from (lib/heat-log.ts); without them, from how fast it climbs */
  pool?: HeatPool | null;
  samples: HeatPoint[];
  target: number | null;
  current: number | null;
  title?: string;
  titleColor?: string;
  hint?: string;
  /** x is epoch seconds: show a rolling window labelled with the time of day */
  clock?: boolean;
  /** A phone on its side: the bars go here (the Station's right column), the curves keep the left */
  side?: HTMLElement | null;
}) {
  /** Every group sensor on the chart (the default), or just the water and the Bar down (kept on this tablet) */
  const [allSensors, setAllSensors] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the tablet's choice once, after the page loads
    setAllSensors(localStorage.getItem("metbarista_all_sensors") !== "off");
  }, []);
  const present = HEAT_SENSORS.filter((s) => samples.some((p) => typeof p[s.key] === "number"));
  // The water and the Bar down (closest to the puck, often the last to arrive) decide; the rest on demand
  const shown = allSensors || storedHeat ? present : present.filter((s) => s.key === "temp" || s.key === "barDown");
  const others = shown.filter((s) => s.key !== "temp");
  const waterSecs = waterLeft(samples, target, current, pool);
  const waterReady = waterSecs === 0;
  /** The machine heats past the target and comes back down */
  const waterAbove = waterReady && target != null && current != null && current > target + 1;
  const bd = barDownState(samples, target, BAR_DOWN_MARGIN, pool);
  const bdGoal = target != null ? target - BAR_DOWN_MARGIN : null;
  const minutes = (sec: number) => (sec < 60 ? "under a minute" : `about ${Math.round(sec / 60)} min`);
  const first = samples[0];
  const values = samples.flatMap((p) => shown.map((s) => p[s.key] as number | undefined))
    .filter((v): v is number => typeof v === "number");
  const lo = Math.floor(Math.min(...values, current ?? Infinity) - 2);
  const hi = Math.ceil(Math.max(...values, target ?? 0, current ?? 0) + 2);
  const n = samples.length;
  /** When the heater backed off full power and when it went back to it: lines on both charts */
  const heaterAt = heaterEvents(samples);
  const hasPower = samples.some((p) => typeof p.power === "number");
  const xTick = (v: number) => clock
    ? new Date(v * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : `${Math.round(v)}s`;
  const xDomain: [number | string, string] = clock ? ["dataMin", "dataMax"] : [0, "dataMax"];
  const card = scrubCard(
    [{ key: "temp", label: TEMP_LABEL, unit: "°C", color: "var(--heat)" }, ...others.map((s) => ({ key: s.key, label: s.label, unit: "°C", color: s.color }))],
    (t) => clock ? new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : `${Math.round(t)} s`,
  );

  return (
    <div className="flex h-full w-full flex-col gap-2 p-1">
      <p className="text-sm font-medium uppercase tracking-wider" style={{ color: titleColor }}>{title}</p>
      {/* Water and group on their way, how long is left from how fast each has been climbing */}
      {(() => {
        const bars = (target != null ? (
        <div className="flex flex-col gap-2">
          <HeatBar label="Water" value={current} start={typeof first?.temp === "number" ? first.temp : null} goal={target}
            ready={waterReady} note={waterAbove ? "above, settling" : waterReady ? "ready" : waterSecs != null ? minutes(waterSecs) : null} />
          {!storedHeat && bd && bdGoal != null && (
            <HeatBar label="Bar down" value={bd.barDown} start={typeof first?.barDown === "number" ? first.barDown : null} goal={bdGoal}
              ready={bd.kind === "ready" || bd.kind === "settled"}
              note={bd.kind === "ready" ? "ready" : bd.kind === "settled" ? "settled: ready" : bd.kind === "flat" ? "not climbing yet" : minutes(bd.left)} />
          )}
        </div>
      ) : (
        <p className="text-6xl font-extrabold tracking-tighter text-[var(--ink)]">{current != null ? current.toFixed(1) : "—"}<span className="ml-2 text-2xl text-[var(--ink)]/65">°C</span></p>
      ));
        // Stored-heat firmware: every thermometer with its reading (and how far from the target), as the legend
        const last = samples[samples.length - 1];
        const panel = (
          <div className="grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-6">
            {present.filter((s) => s.key !== "temp").map((s) => {
              const v = last?.[s.key];
              const ext = s.key === "ext1" || s.key === "ext2";
              const d = typeof v === "number" && target != null && !ext ? v - target : null;
              return (
                <div key={s.key} className="min-w-0 border-t border-[var(--ink)]/20 pt-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-medium text-[var(--ink)]/85">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />{s.label}
                  </p>
                  <p className="whitespace-nowrap text-2xl font-extrabold tabular-nums leading-tight text-[var(--ink)]">
                    {typeof v === "number" ? v.toFixed(1) : "—"}<span className="ml-0.5 text-sm font-medium text-[var(--ink)]/70">°C</span>
                    {d != null && <span className="ml-1.5 text-base font-bold text-[var(--ink)]/80">{d >= 0 ? "+" : "−"}{Math.abs(d).toFixed(1)}</span>}
                  </p>
                </div>
              );
            })}
          </div>
        );
        // Legend, and the switch for the other group sensors
        const legend = storedHeat ? (present.length > 1 ? panel : null) : (
      present.length > 1 ? <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {shown.map((s) => (
          <span key={s.key} className="inline-flex items-baseline gap-1.5 text-sm">
            <span className="h-2 w-2 self-center rounded-full" style={{ backgroundColor: s.color }} />
            <span className="text-[var(--ink)]/60">{s.label}</span>
          </span>
        ))}
        <label className="ml-auto flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium text-[var(--ink)]/70">
          <input type="checkbox" className="h-5 w-5" checked={allSensors}
            onChange={(e) => {
              setAllSensors(e.target.checked);
              try { localStorage.setItem("metbarista_all_sensors", e.target.checked ? "on" : "off"); } catch { /* storage blocked */ }
            }} />
          All sensors
        </label>
      </div> : null);
        return side ? <>{createPortal(<div className="flex flex-col gap-2">{bars}{legend}</div>, side)}</> : <>{bars}{legend}</>;
      })()}
      <div className="relative min-h-0 flex-1">
        {samples.length > 1 && (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={samples} syncId="heating" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="t" type="number" domain={xDomain} tickFormatter={xTick}
                tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={40} hide={hasPower} />
              <YAxis orientation="right" domain={[lo, hi]} width={34} tick={AXIS_TICK} tickLine={false} axisLine={false} unit="°" />
              {target != null && (
                <ReferenceLine y={target} stroke="var(--ink)" strokeDasharray="2 4" strokeOpacity={0.6}
                  label={{ value: `${target} °C`, position: "insideTopLeft", fill: "var(--ink)", fillOpacity: 0.7, fontSize: 12 }} />
              )}
              {heaterAt.map((e) => (
                <ReferenceLine key={`${e.kind}${e.t}`} x={e.t} stroke="var(--heat)" strokeDasharray={e.kind === "cut" ? "4 3" : "1 3"} strokeOpacity={0.8}
                  label={{ value: e.kind === "cut" ? "heater cut" : "heater on", position: "insideTopRight", fill: "var(--heat)", fontSize: 12 }} />
              ))}
              {others.map((s) => (
                <Line key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={s.key === "barDown" ? 2 : 1.25}
                  strokeOpacity={s.key === "barDown" ? 1 : 0.8} dot={s.key === "barDown" ? endDot(s.color, n, true) : false}
                  activeDot={{ r: 3.5, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              ))}
              <Line type="monotone" dataKey="temp" stroke="var(--heat)" strokeWidth={2.5} dot={endDot("var(--heat)", n, true)}
                activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
              <Tooltip cursor={CURSOR} content={card} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
      {/* The heater's power under the curves, on its own 0–100 % scale and the same time axis */}
      {hasPower && samples.length > 1 && (
        <div className="relative h-16 shrink-0">
          <span className="pointer-events-none absolute left-1 top-0 z-10 text-xs font-medium text-[var(--ink)]/70">Heater %</span>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={samples} syncId="heating" margin={{ top: 14, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="t" type="number" domain={xDomain} tickFormatter={xTick}
                tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={40} />
              <YAxis orientation="right" domain={[0, 100]} ticks={[0, 100]} width={34} tick={AXIS_TICK} tickLine={false} axisLine={false} />
              {heaterAt.map((e) => (
                <ReferenceLine key={`${e.kind}${e.t}`} x={e.t} stroke="var(--heat)" strokeDasharray={e.kind === "cut" ? "4 3" : "1 3"} strokeOpacity={0.8} />
              ))}
              <Area type="stepAfter" dataKey="power" stroke="var(--heat)" strokeWidth={1.5} fill="var(--heat)" fillOpacity={0.25}
                dot={false} activeDot={{ r: 3, strokeWidth: 0 }} isAnimationActive={false} connectNulls />
              <Tooltip cursor={CURSOR} isAnimationActive={false}
                content={scrubCard([{ key: "power", label: "Heater", unit: "%", color: "var(--heat)", digits: 0 }], xTick)} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      {hint && <p className="text-center text-base text-[var(--ink)]/65">{hint}</p>}
    </div>
  );
});

/**
 * "About 2 min to 94 °C", from how fast the tube climbed over the last ~30 s.
 * Null until it has climbed for a while, or when it isn't climbing.
 */
export function heatEta(samples: HeatPoint[], target: number | null, current: number | null): string | null {
  const left = waterLeft(samples, target, current);
  if (left == null) return null;
  if (left === 0) return "Water at temperature";
  return left < 60 ? `Water: under a minute to ${target} °C` : `Water: about ${Math.round(left / 60)} min to ${target} °C`;
}

/**
 * "Bar down: about 3 min to 90 °C": when the Bar down sensor (the group's
 * lowest, by the puck) gets within BAR_DOWN_MARGIN of the target (see
 * lib/heat-log.ts, which also logs these forecasts against the real arrival).
 */
export function barDownReady(samples: HeatPoint[], target: number | null, margin = BAR_DOWN_MARGIN): string | null {
  const s = barDownState(samples, target, margin);
  if (!s || target == null) return null;
  const goal = target - margin;
  if (s.kind === "ready") return `Ready: group within ${margin} °C (Bar down ${s.barDown.toFixed(1)})`;
  if (s.kind === "flat") return `Group (Bar down) ${s.barDown.toFixed(1)} °C, not climbing yet`;
  if (s.kind === "settled") return `Ready: group settled (Bar down ${s.barDown.toFixed(1)} °C, ${(target - s.barDown).toFixed(1)} below)`;
  return s.left < 60 ? `Group (Bar down): under a minute to ${goal} °C` : `Group (Bar down): about ${Math.round(s.left / 60)} min to ${goal} °C`;
}

