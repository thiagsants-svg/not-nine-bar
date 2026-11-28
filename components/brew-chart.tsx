"use client";

/**
 * Espresso brew control chart, like DiFluid's: extraction (EY %) across,
 * strength (TDS %) up. The target box splits the chart into zones (under /
 * ideal / over extraction, weak / ideal / strong), grey lines are ratios
 * (TDS = EY / ratio; this brew's own ratio drawn darker, through its dot), the big dot is this shot and the faded dots, joined
 * oldest to newest, are this coffee's earlier shots with a reading. Without a
 * shot (no TDS yet) it's drawn empty, with the ratio the shot will sit on.
 *
 * Bypass study (with `bypass`): water added to the drink after brewing dilutes
 * it, TDS × drink ÷ (drink + water), and leaves the extraction as it was: the
 * dot moves straight down, across the ratio lines. Its steps are drawn as open
 * dots, the chosen amount as a full one. A bypass really added (`bypassAdded`)
 * shows the concentrate it came from: an open dot above, joined to the cup.
 * Espresso's study reaches an americano: the TDS axis stretches down to it,
 * with lungo and filter strength marked, and a strength ruler (log) below.
 */

import { useId, useState } from "react";
import { FILTER_TARGET, TARGETS, dilutedTds, tdsBeforeBypass, type BrewTarget } from "@/lib/brew-control";
import { BypassControls, LONG_BLACK_WATER, studyMax } from "@/components/bypass-study";
import { formatRatio } from "@/lib/recipe";

export interface BrewPoint { tds: number; ey: number }

const RATIOS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
/** Filter coffee: its ratios, and TDS in tenths (about 1–2 %) */
const FILTER_RATIOS = [12, 13, 14, 15, 16, 17, 18, 20];
const W = 372, H = 250;
const PAD = { l: 30, r: 62, t: 22, b: 30 };
const PW = W - PAD.l - PAD.r, PH = H - PAD.t - PAD.b;

/** past: newest first (as the shot list) */
export function BrewChart({ shot, past = [], target, ratio, filter = false, bypass, bypassAdded = 0 }: {
  /** The drink (g, any water already added included) and the dose: turns on the bypass study */
  bypass?: { drink: number; dose: number };
  /** Water really added to the cup after brewing (g, part of bypass.drink): its concentrate is drawn too */
  bypassAdded?: number;
  shot: BrewPoint | null;
  past?: BrewPoint[];
  target: BrewTarget;
  /** Without a shot: the ratio line to draw darker (where the shot will sit) */
  ratio?: number;
  /** Filter coffee (pour-over): filter ratios and a finer TDS scale */
  filter?: boolean;
}) {
  const clipId = `brew-plot-${useId().replace(/:/g, "")}`;
  /** Bypass study: grams of water added in thought (null: closed) */
  const [added, setAdded] = useState<number | null>(null);
  const canStudy = !!shot && !!bypass && bypass.drink > 0 && bypass.dose > 0;
  const study = canStudy && added != null;
  /** Filter: about a third more drink (and at least to the middle of the target); espresso: up to an americano */
  const maxAdd = canStudy ? studyMax(filter, bypass!.drink, shot!.tds, target) : 0;
  const diluted = (g: number) => (shot && bypass ? { ey: shot.ey, tds: dilutedTds(shot.tds, bypass.drink, g) } : null);
  // The chart makes room for the study's weakest step, so the dot never leaves it (espresso: down to filter strength)
  const studyLow = study ? diluted(maxAdd) : null;
  /** The concentrate before a bypass that was really added */
  const before = shot && bypass && bypassAdded > 0 && bypass.drink > bypassAdded
    ? { ey: shot.ey, tds: tdsBeforeBypass(shot.tds, bypass.drink, bypassAdded) } : null;
  const all = [...(shot ? [shot, ...past] : past), ...(studyLow ? [studyLow] : []), ...(before ? [before] : [])];
  const ratios = filter ? FILTER_RATIOS : RATIOS;
  const yPad = filter ? 0.35 : 3, yStep = filter ? 0.2 : 2;
  const x0 = Math.floor(Math.min(14, ...all.map((p) => p.ey - 1)));
  const x1 = Math.ceil(Math.max(26, ...all.map((p) => p.ey + 1)));
  const fl = (v: number) => Math.floor(v / yStep) * yStep, ce = (v: number) => Math.ceil(v / yStep) * yStep;
  const y0 = Math.max(0, fl(Math.min(target.tds[0] - yPad, ...all.map((p) => p.tds - yPad / 3))));
  const y1 = ce(Math.max(target.tds[1] + yPad, ...all.map((p) => p.tds + yPad / 3)));
  const sx = (ey: number) => PAD.l + ((ey - x0) / (x1 - x0)) * PW;
  const sy = (tds: number) => PAD.t + PH - ((tds - y0) / (y1 - y0)) * PH;
  const xTicks = range(Math.ceil(x0 / 2) * 2, x1, 2);
  const yTicks = range(ce(y0), y1, yStep).map((v) => Math.round(v * 100) / 100);

  // This brew's own ratio in the cup (drink ÷ dose): the line its dot sits on, whatever the grind does
  const shotRatio = shot ? shot.ey / shot.tds : ratio;
  const own = shotRatio != null && Number.isFinite(shotRatio) && shotRatio > 0 ? (() => {
    const a = { ey: x0, tds: x0 / shotRatio }, b = { ey: x1, tds: x1 / shotRatio };
    if (b.tds < y0 || a.tds > y1) return null;
    const end = b.tds > y1 ? { ey: y1 * shotRatio, tds: y1 } : b;
    const start = a.tds < y0 ? { ey: y0 * shotRatio, tds: y0 } : a;
    return { start, end, top: b.tds > y1 };
  })() : null;

  // Ratio lines that cross the plot; label where each leaves it (top or right edge)
  const lines = ratios.filter((r) => shotRatio == null || Math.abs(r - shotRatio) > 0.15).flatMap((r) => {
    const a = { ey: x0, tds: x0 / r };
    const b = { ey: x1, tds: x1 / r };
    if (b.tds < y0 || a.tds > y1) return [];
    const end = b.tds > y1 ? { ey: y1 * r, tds: y1 } : b;
    const start = a.tds < y0 ? { ey: y0 * r, tds: y0 } : a;
    return [{ r, start, end, top: b.tds > y1 }];
  });

  // Labels where each line leaves the plot; one that would sit on another (or on this brew's) is left out
  const labelAt = (end: BrewPoint, top: boolean) => ({ x: top ? sx(end.ey) : PAD.l + PW - 3, y: top ? PAD.t + 12 : sy(end.tds) - 4, top });
  const ownText = own && shotRatio != null ? `${formatRatio(shotRatio)}${filter ? " in the cup" : ""}` : "";
  const ownLabel = own ? (() => {
    const at = labelAt(own.end, own.top);
    const half = ownText.length * 2.8;
    // Kept whole inside the plot's width
    return at.top ? { ...at, x: Math.min(Math.max(at.x, PAD.l + half + 2), PAD.l + PW - half - 2) } : at;
  })() : null;
  const kept: { x: number; y: number; w: number }[] = ownLabel
    ? [{ x: ownLabel.top ? ownLabel.x : ownLabel.x - ownText.length * 2.8, y: ownLabel.y, w: ownText.length * 5.6 }] : [];
  const labels = lines.flatMap(({ r, end, top }) => {
    const at = labelAt(end, top);
    const w = formatRatio(r).length * 5.6;
    const cx = top ? at.x : at.x - w / 2;
    if (kept.some((k) => Math.abs(k.x - cx) < (k.w + w) / 2 + 3 && Math.abs(k.y - at.y) < 12)) return [];
    kept.push({ x: cx, y: at.y, w });
    return [{ r, ...at }];
  });
  const halo = { stroke: "var(--paper)", strokeWidth: 3, paintOrder: "stroke", strokeLinejoin: "round" } as const;

  const bx0 = sx(target.ey[0]), bx1 = sx(target.ey[1]);
  const by0 = sy(target.tds[1]), by1 = sy(target.tds[0]);
  const trail = shot ? [...past].reverse().concat(shot) : [...past].reverse();
  const zone = { fontSize: 10, fontWeight: 600, fill: "var(--ink)", fillOpacity: 0.5, letterSpacing: 0.6 } as const;

  const mid = (target.tds[0] + target.tds[1]) / 2;
  /** Filter: the study opens at the middle of the target's strength (or a fifth of the way) */
  const toMid = shot && bypass && shot.tds > mid ? Math.round(bypass.drink * (shot.tds / mid - 1)) : null;

  return (
    <div className="w-full">
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
      aria-label={shot ? `Brew chart: TDS ${shot.tds.toFixed(2)}%, EY ${shot.ey.toFixed(1)}%, target ${target.name}` : `Brew chart, no TDS yet: target ${target.name}`}>
      <defs>
        <clipPath id={clipId}><rect x={PAD.l} y={PAD.t} width={PW} height={PH} /></clipPath>
      </defs>

      {/* Zone names: extraction along the top, strength down the right */}
      <text x={(PAD.l + bx0) / 2} y={14} textAnchor="middle" {...zone}>UNDER</text>
      <text x={(bx0 + bx1) / 2} y={14} textAnchor="middle" {...zone} fillOpacity={0.9} fontWeight={800}>IDEAL</text>
      <text x={(bx1 + PAD.l + PW) / 2} y={14} textAnchor="middle" {...zone}>OVER</text>
      <text x={PAD.l + PW + 6} y={(PAD.t + by0) / 2 + 4} {...zone}>STRONG</text>
      <text x={PAD.l + PW + 6} y={(by0 + by1) / 2 + 4} {...zone} fillOpacity={0.9} fontWeight={800}>IDEAL</text>
      <text x={PAD.l + PW + 6} y={(by1 + PAD.t + PH) / 2 + 4} {...zone}>WEAK</text>

      <rect x={PAD.l} y={PAD.t} width={PW} height={PH} fill="none" stroke="var(--ink)" strokeOpacity={0.2} />
      {xTicks.map((v) => (
        <text key={`x${v}`} x={sx(v)} y={H - PAD.b + 15} textAnchor="middle" fontSize={10} fill="var(--ink)" fillOpacity={0.6}>{v}</text>
      ))}
      {yTicks.map((v) => (
        <text key={`y${v}`} x={PAD.l - 6} y={sy(v) + 4} textAnchor="end" fontSize={10} fill="var(--ink)" fillOpacity={0.6}>{filter ? v.toFixed(1) : v}</text>
      ))}
      <text x={PAD.l + PW} y={H - 2} textAnchor="end" fontSize={11} fontWeight={600} fill="var(--ink)" fillOpacity={0.7}>EY %</text>
      <text x={2} y={PAD.t - 8} fontSize={11} fontWeight={600} fill="var(--ink)" fillOpacity={0.7}>TDS %</text>

      <g clipPath={`url(#${clipId})`}>
        {/* Bands through the target box split the chart into zones */}
        <rect x={bx0} y={PAD.t} width={bx1 - bx0} height={PH} fill="var(--primary)" fillOpacity={0.07} />
        <rect x={PAD.l} y={by0} width={PW} height={by1 - by0} fill="var(--primary)" fillOpacity={0.07} />
        <rect x={bx0} y={by0} width={bx1 - bx0} height={by1 - by0} fill="var(--primary)" fillOpacity={0.22}
          stroke="var(--primary)" strokeWidth={1.5} />
        {/* Ratio lines */}
        {lines.map(({ r, start, end }) => (
          <line key={r} x1={sx(start.ey)} y1={sy(start.tds)} x2={sx(end.ey)} y2={sy(end.tds)}
            stroke="var(--ink)" strokeOpacity={0.16} strokeWidth={1} />
        ))}
        {/* This brew's ratio in the cup */}
        {own && <line x1={sx(own.start.ey)} y1={sy(own.start.tds)} x2={sx(own.end.ey)} y2={sy(own.end.tds)}
          stroke="var(--ink)" strokeOpacity={0.5} strokeWidth={1.5} />}
        {/* This coffee's earlier shots, joined oldest to newest up to this one */}
        {trail.length > 1 && (
          <polyline points={trail.map((p) => `${sx(p.ey)},${sy(p.tds)}`).join(" ")} fill="none"
            stroke="var(--ink)" strokeOpacity={0.3} strokeWidth={1.25} strokeDasharray="3 3" />
        )}
        {past.map((p, i) => (
          <circle key={i} cx={sx(p.ey)} cy={sy(p.tds)} r={4.5} fill="var(--paper)" stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={1.5} />
        ))}
        {/* Espresso diluted: where lungo and filter strength sit on the way down */}
        {study && !filter && [{ name: "Lungo strength", tds: TARGETS.lungo.tds }, { name: "Filter strength", tds: FILTER_TARGET.tds }].map((b) => (
          <g key={b.name}>
            <rect x={PAD.l} y={sy(b.tds[1])} width={PW} height={Math.max(2, sy(b.tds[0]) - sy(b.tds[1]))} fill="var(--accent)" fillOpacity={0.12} />
            <text x={PAD.l + 4} y={sy(b.tds[0]) - 3} fontSize={10} fontWeight={600} fill="var(--accent)">{b.name}</text>
          </g>
        ))}
        {/* A bypass really added: the concentrate above, joined to the cup (same extraction) */}
        {before && shot && <>
          <line x1={sx(shot.ey)} y1={sy(before.tds)} x2={sx(shot.ey)} y2={sy(shot.tds)} stroke="var(--ink)" strokeOpacity={0.55} strokeWidth={1.5} />
          <circle cx={sx(before.ey)} cy={sy(before.tds)} r={5.5} fill="var(--paper)" stroke="var(--ink)" strokeOpacity={0.8} strokeWidth={1.75} />
        </>}
        {/* Bypass study: where the water would take it (straight down: the extraction stays) */}
        {study && shot && (() => {
          const steps = [1, 2, 3, 4, 5].map((k) => diluted((maxAdd * k) / 5)!);
          const pick = diluted(added!)!;
          const bottom = sy(steps[4].tds);
          return <>
            <line x1={sx(shot.ey)} y1={sy(shot.tds)} x2={sx(shot.ey)} y2={bottom}
              stroke="var(--accent)" strokeOpacity={0.6} strokeWidth={1.5} strokeDasharray="3 3" />
            {filter && steps.map((p, i) => (
              <circle key={i} cx={sx(p.ey)} cy={sy(p.tds)} r={3.5} fill="var(--paper)" stroke="var(--accent)" strokeWidth={1.5} />
            ))}
            {added! > 0 && <circle cx={sx(pick.ey)} cy={sy(pick.tds)} r={6} fill="var(--accent)" fillOpacity={0.55} stroke="var(--paper)" strokeWidth={1.5} />}
          </>;
        })()}
        {/* This shot */}
        {shot && <>
          <circle cx={sx(shot.ey)} cy={sy(shot.tds)} r={12} fill="var(--accent)" fillOpacity={0.18} />
          <circle cx={sx(shot.ey)} cy={sy(shot.tds)} r={6.5} fill="var(--accent)" stroke="var(--paper)" strokeWidth={2} />
        </>}
      </g>

      {labels.map(({ r, x, y, top }) => (
        <text key={`l${r}`} x={x} y={y} {...halo}
          textAnchor={top ? "middle" : "end"} fontSize={10} fontWeight={400}
          fill="var(--ink)" fillOpacity={0.55}>
          {formatRatio(r)}
        </text>
      ))}
      {ownLabel && (
        <text x={ownLabel.x}
          y={ownLabel.y} {...halo}
          textAnchor={ownLabel.top ? "middle" : "end"} fontSize={10} fontWeight={700} fill="var(--ink)" fillOpacity={0.85}>
          {ownText}
        </text>
      )}
      <text x={bx0 + 4} y={by0 + 13} fontSize={11} fontWeight={700} fill="var(--ink)" fillOpacity={0.75}>{target.name}</text>
      {before && shot && (
        <text x={sx(shot.ey) + 9} y={sy(before.tds) + 4} fontSize={10} fill="var(--ink)" fillOpacity={0.7}>before bypass</text>
      )}

    </svg>
    {canStudy && (added == null ? (
      <button type="button" onClick={() => setAdded(filter ? (toMid != null && toMid > 0 ? toMid : Math.round(maxAdd / 5)) : Math.round(bypass!.drink * LONG_BLACK_WATER))}
        className="mt-1 min-h-11 rounded-md border border-[var(--ink)]/20 px-3 text-sm font-semibold text-[var(--ink)]/80">
        {filter ? "What if I add water? (bypass)" : "What if I add water? (americano)"}
      </button>
    ) : (
      <BypassControls filter={filter} shot={shot!} drink={bypass!.drink} dose={bypass!.dose} target={target}
        added={added!} max={maxAdd} onChange={setAdded} />
    ))}
    </div>
  );
}

function range(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let v = from; v <= to + 1e-9; v += step) out.push(v);
  return out;
}
