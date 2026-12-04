import { describe, expect, it } from "vitest";
import { brewerLifted, guide, newDetector, scaleRecipe, step, thinCurve, DEFAULT_RECIPES, type Sample } from "../pour-over";

/** 10 Hz samples: pour 3 g/s from 1 s to 11 s (30 g), rest, pour again 20 s–30 s (+60 g) */
function brew(): Sample[] {
  const out: Sample[] = [];
  let w = 0;
  for (let i = 0; i <= 450; i++) {
    const t = i / 10;
    if (t > 1 && t <= 11) w += 0.3;
    else if (t > 20 && t <= 30) w += 0.6;
    out.push({ t: 100 + t, w: w + ((i % 3) - 1) * 0.1 });
  }
  return out;
}

describe("pour detection", () => {
  it("finds two pours with their water and times", () => {
    let d = newDetector();
    for (const s of brew()) d = step(d, s);
    expect(d.pours).toHaveLength(2);
    expect(d.t0).toBeGreaterThan(100.5);
    expect(d.t0).toBeLessThan(101.6);
    const [a, b] = d.pours;
    expect(a.to).toBeGreaterThan(28);
    expect(a.end! - a.start).toBeGreaterThan(8);
    expect(b.start).toBeGreaterThan(18);
    expect(b.to).toBeGreaterThan(88);
    expect(d.pouring).toBe(false);
  });
  it("ignores a still scale and small bumps", () => {
    let d = newDetector();
    for (let i = 0; i < 100; i++) d = step(d, { t: i / 10, w: i === 50 ? 1.5 : 0 });
    expect(d.pours).toHaveLength(0);
  });
});

describe("bumps", () => {
  it("a hand pressing the brewer and letting go is not a pour", () => {
    let d = newDetector();
    for (let i = 0; i < 80; i++) {
      const t = i / 10;
      const w = t > 1 && t < 3 ? Math.min(8, (t - 1) * 8) : 0;
      d = step(d, { t, w });
    }
    expect(d.pours).toHaveLength(0);
    expect(d.t0).toBeNull();
  });
});

describe("recipes", () => {
  it("scales the water to the dose and guides pour by pour", () => {
    const r = scaleRecipe(DEFAULT_RECIPES[0], 20);
    expect(r.pours.map((p) => p.grams)).toEqual([60, 140, 120]);
    // Same flow as the original, later pours pushed back
    expect(r.pours.map((p) => p.seconds)).toEqual([13, 27, 27]);
    expect(r.pours.map((p) => p.at)).toEqual([0, 48, 100]);
    expect(guide(r, 5, 10)).toMatchObject({ index: 0, phase: "pour", stopAt: 60 });
    expect(guide(r, 20, 60)).toMatchObject({ index: 1, phase: "wait", stopAt: 200 });
    expect(guide(r, 50, 120)).toMatchObject({ index: 1, phase: "pour" });
    expect(guide(r, 200, 320).phase).toBe("done");
  });
  it("sees the brewer lifted", () => {
    expect(brewerLifted(-150, 250, 120, 15)).toBe(true);
    expect(brewerLifted(240, 250, 120, 15)).toBe(false);
  });
});

import { valveStep, SWITCH_RECIPES } from "../pour-over";

describe("valve brewers (Hario Switch)", () => {
  const immersion = SWITCH_RECIPES[0], hybrid = SWITCH_RECIPES[1];
  it("an immersion: open the valve at the end of the steep", () => {
    expect(valveStep(immersion, 60, 0, null)).toEqual({ action: "open", inS: 60 });
    expect(valveStep(immersion, 130, 0, null)?.inS).toBeLessThan(0);
    expect(valveStep(immersion, 130, 0, 121)).toBeNull();
    expect(guide(immersion, 60, 240, 0, null)).toMatchObject({ phase: "done", valve: { action: "open" } });
  });
  it("a hybrid: close first (shown 20 s ahead, even if late), then open", () => {
    expect(valveStep(hybrid, 30, null, null)).toBeNull();
    expect(valveStep(hybrid, 60, null, null)).toEqual({ action: "close", inS: 15 });
    expect(valveStep(hybrid, 90, null, null)?.action).toBe("close");
    expect(valveStep(hybrid, 90, 76, null)).toEqual({ action: "open", inS: 45 });
  });
  it("a bigger dose pushes the valve back with the pours", () => {
    const big = scaleRecipe(hybrid, 20);
    expect(big.valve!.closeAt).toBeGreaterThan(hybrid.valve!.closeAt);
    expect(big.valve!.openAt).toBeGreaterThan(hybrid.valve!.openAt);
    expect(scaleRecipe(immersion, 20).valve!.closeAt).toBe(0);
  });
});

describe("pour-over curve", () => {
  it("takes out a swirl's bump and keeps the pours", () => {
    // 10 Hz: pour to 120 g over 0–40 s, steady, a swirl 60–62 s (up to 250 g), steady again
    const s: Sample[] = [];
    for (let i = 0; i <= 900; i++) {
      const t = i / 10;
      const w = t < 40 ? t * 3 : t >= 60 && t < 62 ? 250 : 120;
      s.push({ t, w });
    }
    const c = thinCurve(s, 0);
    expect(Math.max(...c.map(([, w]) => w))).toBe(120);
    expect(c.find(([t]) => t === 20)?.[1]).toBe(60);
    expect(c[c.length - 1]).toEqual([90, 120]);
  });
  it("leaves the newest reading as read", () => {
    const s: Sample[] = Array.from({ length: 51 }, (_, i) => ({ t: i / 10, w: i < 50 ? 100 : 180 }));
    expect(thinCurve(s, 0).pop()).toEqual([5, 180]);
  });
});
