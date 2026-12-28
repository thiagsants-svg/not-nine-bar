"use client";

/**
 * The bypass study under the brew chart: water added to the drink in thought.
 * Filter: a few grams to set the strength. Espresso: up to an americano, with
 * long black and americano shortcuts, where each strength band begins, and a
 * strength ruler (log scale) where filter strength stays readable next to
 * espresso's. Water only dilutes: the extraction stays the shot's.
 */

import { FILTER_TARGET, TARGETS, dilutedTds, strengthBand, waterFor, type BrewTarget } from "@/lib/brew-control";
import { formatRatio } from "@/lib/recipe";

/** Long black: water three times the shot (a usual 2:1 to 3:1 over the shot; three is the middle of a mug) */
export const LONG_BLACK_WATER = 3;

export function studyMax(filter: boolean, drink: number, tds: number, target: BrewTarget): number {
  // Up to an americano, and never past what still tastes like coffee (0.8 %): a moka gets there with little water
  if (!filter) return Math.max(10, Math.round(Math.min(drink * 8, waterFor(tds, drink, 0.8))));
  const mid = (target.tds[0] + target.tds[1]) / 2;
  return Math.max(20, Math.round((drink * 0.35) / 5) * 5, Math.ceil(waterFor(tds, drink, mid) / 5) * 5);
}

/** Where espresso's study opens: a long black, or filter strength when that comes first (moka, short AeroPress) */
export function studyStart(drink: number, tds: number): number {
  return Math.round(Math.min(drink * LONG_BLACK_WATER, waterFor(tds, drink, (FILTER_TARGET.tds[0] + FILTER_TARGET.tds[1]) / 2)));
}

export function BypassControls({ filter, shot, drink, dose, target, added, max, onChange }: {
  filter: boolean;
  shot: { tds: number; ey: number };
  /** The drink in the cup (g), any water already added included */
  drink: number;
  dose: number;
  target: BrewTarget;
  added: number;
  max: number;
  onChange: (g: number | null) => void;
}) {
  const tds = dilutedTds(shot.tds, drink, added);
  const under = shot.ey < target.ey[0];
  const mid = (target.tds[0] + target.tds[1]) / 2;
  const toMid = filter && shot.tds > mid ? Math.round(waterFor(shot.tds, drink, mid)) : null;
  const span = (band: [number, number]) => {
    const a = Math.round(waterFor(shot.tds, drink, band[1])), b = Math.round(waterFor(shot.tds, drink, band[0]));
    return b <= 0 ? null : a === b ? `+${a} g` : `+${a}–${b} g`;
  };
  const filterMid = (FILTER_TARGET.tds[0] + FILTER_TARGET.tds[1]) / 2;
  const chip = "min-h-10 rounded-md border border-[var(--ink)]/20 px-3 text-sm font-semibold";

  return (
    <div className="mt-1 grid gap-1.5 rounded-md bg-[var(--ink)]/[0.05] p-2 text-sm">
      {!filter && (
        <div className="flex flex-wrap items-center gap-1.5">
          {waterFor(shot.tds, drink, filterMid) > drink * LONG_BLACK_WATER && (
            <button type="button" className={chip} onClick={() => onChange(Math.round(drink * LONG_BLACK_WATER))}>Long black</button>
          )}
          <button type="button" className={chip} onClick={() => onChange(Math.round(waterFor(shot.tds, drink, filterMid)))}>Americano</button>
          <label className="ml-auto flex items-center gap-1.5">Water
            <input type="number" inputMode="numeric" min={0} max={max} value={added} aria-label="Water added (g)"
              onChange={(e) => onChange(Math.max(0, Math.min(max, Number(e.target.value) || 0)))}
              className="h-10 w-20 rounded-md border border-[var(--ink)]/25 bg-transparent px-2 text-right tabular-nums" /> g
          </label>
        </div>
      )}
      <div className="flex items-center gap-2">
        <span className="shrink-0 font-semibold tabular-nums">+{added} g water</span>
        <input type="range" min={0} max={max} step={filter ? 5 : 1} value={added} aria-label="Water added (g)"
          onChange={(e) => onChange(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" />
        <button type="button" onClick={() => onChange(null)} className="min-h-9 shrink-0 px-2 text-[var(--ink)]/70">Close</button>
      </div>
      <p className="tabular-nums text-[var(--ink)]/85">
        TDS {tds.toFixed(filter || tds < 3 ? 2 : 1)} % · {formatRatio((drink + added) / dose)} in the cup · extraction stays {shot.ey.toFixed(1)} %
        {!filter && <> · <b>{strengthBand(tds)}</b></>}
      </p>
      {!filter && (
        <p className="tabular-nums text-[var(--ink)]/70">
          {[span(TARGETS.lungo.tds) && `Lungo strength: ${span(TARGETS.lungo.tds)}`, span(FILTER_TARGET.tds) && `filter strength: ${span(FILTER_TARGET.tds)}`]
            .filter(Boolean).join(" · ")}
        </p>
      )}
      {toMid != null && toMid > 0 && (
        <button type="button" onClick={() => onChange(toMid)} className="w-fit text-left text-[var(--accent)] underline">
          Middle of {target.name}&apos;s strength: +{toMid} g
        </button>
      )}
      <p className="text-[var(--ink)]/70">
        {filter ? "Water changes only the strength; the extraction stays the same." : "Water changes only the strength: the shot's extraction (EY) sets the base flavour."}
        {under && (filter ? " Under-extracted: diluting won't fix that." : " This shot is under-extracted, so an americano from it will be too.")}
      </p>
      {!filter && <StrengthRuler from={shot.tds} to={tds} />}
    </div>
  );
}

/** Strength on a log scale, espresso to filter: the bands, the shot and where the water takes it */
function StrengthRuler({ from, to }: { from: number; to: number }) {
  const W = 340, H = 54, L = 6, R = 6;
  const lo = Math.log(0.8), hi = Math.log(20);
  const x = (tds: number) => L + ((Math.log(Math.min(20, Math.max(0.8, tds))) - lo) / (hi - lo)) * (W - L - R);
  const bands: { name: string; tds: [number, number]; strong?: boolean }[] = [
    { name: "Filter", tds: FILTER_TARGET.tds, strong: true },
    { name: "Lungo", tds: TARGETS.lungo.tds },
    { name: "Normale", tds: TARGETS.normale.tds },
    { name: "Ristretto", tds: TARGETS.ristretto.tds },
  ];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Strength ruler: from TDS ${from.toFixed(1)} % to ${to.toFixed(2)} %`}>
      <line x1={L} x2={W - R} y1={20} y2={20} stroke="var(--ink)" strokeOpacity={0.2} strokeWidth={6} strokeLinecap="round" />
      {bands.map((b, i) => (
        <g key={b.name}>
          <line x1={x(b.tds[0])} x2={x(b.tds[1])} y1={20} y2={20} stroke="var(--primary)" strokeOpacity={b.strong ? 0.9 : 0.45} strokeWidth={6} />
          <text x={(x(b.tds[0]) + x(b.tds[1])) / 2} y={i % 2 ? 51 : 39} textAnchor="middle" fontSize={10} fontWeight={600} fill="var(--ink)" fillOpacity={0.65}>{b.name}</text>
        </g>
      ))}
      {[1, 2, 5, 10].map((v) => (
        <text key={v} x={x(v)} y={9} textAnchor="middle" fontSize={9} fill="var(--ink)" fillOpacity={0.5}>{v}%</text>
      ))}
      {Math.abs(x(from) - x(to)) > 4 && (
        <line x1={x(from)} x2={x(to)} y1={20} y2={20} stroke="var(--accent)" strokeWidth={2} strokeDasharray="3 2" />
      )}
      <circle cx={x(from)} cy={20} r={5} fill="var(--accent)" stroke="var(--paper)" strokeWidth={1.5} />
      <circle cx={x(to)} cy={20} r={5.5} fill="var(--paper)" stroke="var(--accent)" strokeWidth={2} />
    </svg>
  );
}
