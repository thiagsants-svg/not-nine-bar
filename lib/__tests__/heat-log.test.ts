import { beforeEach, describe, expect, it } from "vitest";
import {
  barDownState, dropOldest, groupOvershoots, heatErrors, heatVersion, overshootsNow, heatGoal, learnPool, loadHeatRuns, stampFirmware, stepHeatRun, trimRuns, waterKind, waterForecast, waterLeft,
  type HeatRun, type HeatSample,
} from "../heat-log";

const store: Record<string, string> = {};
beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  (globalThis as unknown as { window: unknown }).window = {};
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; },
  };
});

describe("heating forecast", () => {
  it("tells the water's seconds left from the climb", () => {
    const s: HeatSample[] = Array.from({ length: 31 }, (_, i) => ({ t: i, temp: 60 + i * 0.1 }));
    expect(waterLeft(s, 93, 63)).toBeCloseTo(300, 0);
    expect(waterLeft(s, 93, 92.8)).toBe(0);
  });
  it("tells the Bar down's state", () => {
    const climb: HeatSample[] = Array.from({ length: 61 }, (_, i) => ({ t: i, temp: 90, barDown: 70 + i * 0.05 }));
    const st = barDownState(climb, 93);
    expect(st?.kind).toBe("eta");
    expect(st && st.kind === "eta" ? st.left : 0).toBeCloseTo((91 - 73) / 0.05, 0);
    expect(barDownState([{ t: 0, temp: 90, barDown: 91.5 }], 93)?.kind).toBe("ready");
  });
  it("logs a forecast every 30 s and the real arrival, then scores it", () => {
    let run: HeatRun | null = null;
    const samples: HeatSample[] = [];
    // The Bar down climbs fast, then slows down near the target: the linear forecast comes out early
    for (let t = 0; t <= 900; t++) {
      samples.push({ t, temp: Math.min(93, 70 + t * 0.2), barDown: 93 - 25 * Math.exp(-t / 250) });
      run = stepHeatRun(run, samples, 93, 1_000_000, { voltage: 240, profile: "LRv2", machineReady: t >= 400 });
    }
    const saved = loadHeatRuns();
    expect(saved).toHaveLength(1);
    expect(saved[0].water.readyAt).toBeGreaterThan(100);
    expect(saved[0].barDown.readyAt).toBeGreaterThan(500);
    expect(saved[0].barDown.guesses.length).toBeGreaterThan(5);
    expect(saved[0]).toMatchObject({ voltage: 240, profile: "LRv2", machineReadyAt: 400, lastT: 900, startGroup: { temp: 70, barDown: 68 } });
    expect(saved[0].curve).toHaveLength(181);
    expect(saved[0].curve![1]).toEqual([5, 71, null, null, null, 68.5, null, null, null, null]);
    const rows = heatErrors(saved, "barDown");
    expect(rows[0].avg).toBeLessThan(0); // optimistic far out
  });
  it("tells hot from cold water by the dip, with nothing to tap", () => {
    const run = (pouredAt: number) => {
      let r: HeatRun | null = null;
      const samples: HeatSample[] = [];
      for (let t = 0; t <= 300; t++) {
        const temp = t < 100 ? 60 + t * 0.3 : Math.max(pouredAt, 90 - (t - 100) * 2) + (t - 100) * 0.05;
        samples.push({ t, temp, barDown: 70 + t * 0.02 });
        r = stepHeatRun(r, samples, 93, 2_000_000 + pouredAt, { waitingForWater: t >= 80 && t < 100 });
      }
      return r!;
    };
    const hot = run(85), cold = run(45);
    expect(hot.water).toMatchObject({ addedAt: 100, kind: "hot" });
    expect(cold.water).toMatchObject({ addedAt: 100, kind: "cold" });
    expect(cold.water.tubeMinAfter).toBeLessThan(50);
    expect(cold.water.guesses.every((g) => g.t >= 100)).toBe(true);
    expect(heatErrors(loadHeatRuns(), "water", "hot")).toHaveLength(3);
  });

  it("takes the recipe's temperature when the machine aims above it", () => {
    expect(heatGoal(94, null)).toBe(94);
    expect(heatGoal(null, 94)).toBe(94);
    expect(heatGoal(100, 94)).toBe(94);
    expect(heatGoal(92, 94)).toBe(92);
  });
});

/** A heating that slows near the target, like the real ones: `speed` 1 = water at ~5 min, Bar down at ~7 */
function heating(start: number, firmware: string, speed = 1): HeatRun {
  let run: HeatRun | null = null;
  const samples: HeatSample[] = [];
  for (let t = 0; t <= 600; t++) {
    const u = t * speed;
    samples.push({ t, temp: 30 + 65 * (1 - Math.exp(-u / 70)), barDown: 30 + 64.5 * (1 - Math.exp(-u / 110)) });
    run = stepHeatRun(run, samples, 94, start, { firmware });
  }
  return run!;
}
const curveAt = (speed: number, until: number): HeatSample[] =>
  Array.from({ length: until + 1 }, (_, t) => ({ t, temp: 30 + 65 * (1 - Math.exp(-(t * speed) / 70)), barDown: 30 + 64.5 * (1 - Math.exp(-(t * speed) / 110)) }));

describe("forecast learnt from past heatings", () => {
  it("needs 3 heatings on the same firmware, then hits the slow end the climb's rate misses", () => {
    for (let i = 0; i < 3; i++) heating(1_000 + i * 1_000_000, "M1556");
    const runs = loadHeatRuns();
    expect(learnPool(runs.slice(0, 2), "M1556")).toBeNull();
    const pool = learnPool(runs, "M1556");
    expect(pool?.runs).toHaveLength(3);
    // 2 minutes in: the Bar down reaches 92 at ~357 s here
    const now = curveAt(1, 120);
    const bd = barDownState(now, 94, 2, pool);
    expect(bd).toMatchObject({ kind: "eta", how: "learned" });
    expect(bd && bd.kind === "eta" ? bd.left : 0).toBeCloseTo(237, -1);
    // The climb's rate says much sooner
    const line = barDownState(now, 94, 2, null);
    expect(line && line.kind === "eta" ? line.left : 0).toBeLessThan(200);
    expect(waterForecast(now, 94, now[now.length - 1].temp, pool)?.how).toBe("learned");
  });
  it("starts over on a new firmware, and keeps the old heatings", () => {
    for (let i = 0; i < 3; i++) heating(1_000 + i * 1_000_000, "M1556");
    expect(learnPool(loadHeatRuns(), "M1600")).toBeNull();
    expect(loadHeatRuns()).toHaveLength(3);
  });
  it("starts over when it missed twice in a row on the same firmware (it heats differently)", () => {
    for (let i = 0; i < 3; i++) heating(1_000 + i * 1_000_000, "M1556");
    // Now it heats twice as fast: the learned forecast says too late, twice
    for (let i = 3; i < 5; i++) {
      const pool = learnPool(loadHeatRuns(), "M1556", 1_000 + i * 1_000_000);
      let run: HeatRun | null = null;
      const samples: HeatSample[] = [];
      for (const p of curveAt(2, 600)) { samples.push(p); run = stepHeatRun(run, samples, 94, 1_000 + i * 1_000_000, { firmware: "M1556", pool }); }
    }
    const pool = learnPool(loadHeatRuns(), "M1556");
    // Only the 2 new heatings: not enough yet, so it goes back to the climb's rate
    expect(pool).toBeNull();
  });
  it("gives the heatings from before the version was kept the version seen now", () => {
    heating(1_000, "");
    stampFirmware("M1556");
    expect(loadHeatRuns()[0].firmware).toBe("M1556");
  });
  it("keeps the same heating when the goal changes midway", () => {
    let run: HeatRun | null = null;
    const samples: HeatSample[] = [];
    for (let t = 0; t <= 120; t++) {
      samples.push({ t, temp: 30 + t * 0.3 });
      run = stepHeatRun(run, samples, t < 60 ? 100 : 94, 5_000);
    }
    expect(run?.target).toBe(94);
    expect(run?.curve?.[0][0]).toBe(0);
  });
});

describe("keeping heatings per firmware", () => {
  const run = (start: number, firmware?: string) => ({ start, firmware } as unknown as HeatRun);
  it("a new firmware never pushes out the old one's heatings", () => {
    const runs = [...Array.from({ length: 5 }, (_, i) => run(i, "old")), ...Array.from({ length: 4 }, (_, i) => run(10 + i, "new"))];
    const kept = trimRuns(runs, 3);
    expect(kept.map((r) => r.start)).toEqual([2, 3, 4, 11, 12, 13]);
  });
  it("when storage is full, drops the oldest of the biggest firmware, not the new heating", () => {
    const runs = [run(1, "old"), run(2, "old"), run(3, "new")];
    expect(dropOldest(runs, 3).map((r) => r.start)).toEqual([2, 3]);
    expect(dropOldest([run(3, "new")], 3)).toHaveLength(1);
  });
});

describe("hot or cold water from the curve", () => {
  const withTube = (temps: number[]) => ({ start: 1, target: 94, startTemp: temps[0], water: { guesses: [] }, barDown: { guesses: [] },
    curve: temps.map((v, i) => [i * 5, v]) } as unknown as HeatRun);
  it("kettle water makes the tube jump", () => expect(waterKind(withTube([30, 35, 59, 63, 66, 70, 74, 77, 80, 84]))).toBe("hot"));
  it("cold water barely moves it", () => expect(waterKind(withTube([30, 30, 30, 31, 31, 31, 32, 33, 34, 35]))).toBe("cold"));
  it("a heating started warm can't tell", () => expect(waterKind(withTube([75, 78, 80, 82, 84, 85, 86, 87, 88, 89]))).toBe("unknown"));
  it("keeps the kettle's reading once", () => {
    const k = { temp: 93, target: 94, state: "hold", t: 20 };
    const run = stepHeatRun(null, [{ t: 0, temp: 30 }], 94, 1000, { kettle: k });
    expect(run?.kettle).toEqual(k);
    expect(stepHeatRun(run, [{ t: 0, temp: 30 }, { t: 5, temp: 31 }], 94, 1000, { kettle: { ...k, temp: 50 } })?.kettle?.temp).toBe(93);
  });
  it("keeps the Preheat seen before it", () => {
    const run = stepHeatRun(null, [{ t: 0, temp: 30 }], 94, 2000, { preheat: { activeAtStart: true, ranSec: 240, startedSecBefore: 240 } });
    expect(run?.preheat).toEqual({ activeAtStart: true, ranSec: 240, startedSecBefore: 240 });
  });
});

describe("the software a heating ran on", () => {
  it("keeps the ESP32 firmware, so flashing it alone starts a new group", () => {
    expect(heatVersion({ image_version: "2026M1556-stable", firmware: "0.2.24-546-g8c7eded7" })).toBe("2026M1556-stable · 0.2.24-546-g8c7eded7");
    expect(heatVersion({ image_version: "", firmware: "" })).toBeUndefined();
  });
});

describe("firmware that heats with stored heat", () => {
  const run = (fw: string, barDown: number) => ({ start: 1, target: 94, firmware: fw, water: { guesses: [] }, barDown: { guesses: [] },
    curve: [[0, 30, 30, 30, 30, 30], [200, 93, 101, 101, 100, barDown]] } as unknown as HeatRun);
  it("the group past the target on this firmware: no Bar down ready", () => {
    expect(groupOvershoots([run("old", 93), run("new", 100.6)], "new")).toBe(true);
    expect(groupOvershoots([run("old", 93), run("new", 100.6)], "old")).toBe(false);
    expect(overshootsNow([{ t: 1, temp: 90, barDown: 97.5 }], 94)).toBe(true);
    expect(overshootsNow([{ t: 1, temp: 90, barDown: 96 }], 94)).toBe(false);
  });
});
