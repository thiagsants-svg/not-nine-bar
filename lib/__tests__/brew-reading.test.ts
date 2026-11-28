import { describe, expect, it } from "vitest";
import { FILTER_TARGET, dilutedTds, readBrew, strengthBand, tdsBeforeBypass, waterFor } from "../brew-control";

const T = FILTER_TARGET; // EY 18–22, TDS 1.15–1.45
const read = (ey: number, tds: number, extra: Partial<Parameters<typeof readBrew>[0]> = {}) =>
  readBrew({ point: { ey, tds }, target: T, drink: 400, face: "dislike", ...extra });

describe("readBrew zones (disliked: the suggestion shows)", () => {
  it("in range both ways: nothing to fix", () => {
    const r = read(20, 1.3);
    expect(r.diagnosis).toMatch(/both in range/);
    expect(r.action).toMatch(/Nothing to fix/);
  });
  it("in range but strong: bypass, with the grams to the middle", () => {
    const r = read(20, 1.6);
    expect(r.diagnosis).toMatch(/strong/);
    // 400 × (1.6 / 1.3 − 1) ≈ 92 g
    expect(r.action).toMatch(/bypass.*\+92 g/);
  });
  it("in range but weak: less water next time (less bypass if there was one)", () => {
    expect(read(20, 1.0).action).toMatch(/less water for the same dose/);
    expect(read(20, 1.0, { bypass: 40 }).action).toMatch(/less bypass/);
  });
  it("under-extracted and strong: a bypass doesn't fix it", () => {
    const r = read(16.5, 1.59);
    expect(r.diagnosis).toMatch(/Under-extracted, and strong/);
    expect(r.action).toMatch(/only dilute.*grind finer/);
  });
  it("under-extracted, in range or weak: finer or more contact", () => {
    expect(read(16, 1.3).action).toMatch(/Grind finer/);
    expect(read(16, 1.0).action).toMatch(/weaker/);
  });
  it("over-extracted and strong: coarser, bypass for the strength", () => {
    expect(read(23, 1.6).action).toMatch(/Grind coarser.*bypass/);
  });
  it("over-extracted, in range or weak: planned bypass or coarser", () => {
    expect(read(23, 1.3).action).toMatch(/planned bypass/);
    expect(read(23, 1.0).diagnosis).toBe("Over-extracted.");
  });
});

describe("readBrew: taste, bypass and the previous brew", () => {
  it("liked: no correction, worth repeating", () => {
    const r = read(16, 1.6, { face: "like" });
    expect(r.tone).toBe("keep");
    expect(r.action).toBe("You liked it: worth repeating.");
    expect(r.diagnosis).toMatch(/Under-extracted/);
  });
  it("no verdict: the suggestion as a maybe", () => {
    const r = read(16, 1.3, { face: null });
    expect(r.tone).toBe("maybe");
    expect(r.action).toMatch(/^Maybe: grind finer/);
  });
  it("says what a real bypass did", () => {
    // 450 g cup at 1.30 after 50 g of water: 1.30 × 450 / 400 = 1.46 before
    const r = read(20, 1.3, { drink: 450, bypass: 50 });
    expect(r.bypassNote).toBe("The 50 g bypass took the TDS from 1.46 to 1.30 %; the extraction didn't change.");
  });
  it("no bypass: no bypass note", () => {
    expect(read(20, 1.3).bypassNote).toBeUndefined();
  });
  it("compares with the previous brew of the coffee", () => {
    expect(read(19.5, 1.25, { previous: { ey: 18, tds: 1.4 } }).compare)
      .toBe("Since the last brew of this coffee: more extraction (+1.5 %), weaker (−0.15 TDS).");
    expect(read(18.1, 1.4, { previous: { ey: 18, tds: 1.4 } }).compare)
      .toBe("Since the last brew of this coffee: same extraction, same strength.");
  });
});

describe("dilution", () => {
  it("keeps the dissolved coffee, so TDS falls with the water", () => {
    expect(dilutedTds(9, 36, 36)).toBeCloseTo(4.5);
    expect(dilutedTds(1.3, 400, 0)).toBe(1.3);
  });
  it("an americano: 36 g at 9 % needs about 190–250 g of water for filter strength", () => {
    const strongEnd = waterFor(9, 36, FILTER_TARGET.tds[1]);
    const weakEnd = waterFor(9, 36, FILTER_TARGET.tds[0]);
    expect(strongEnd).toBeGreaterThan(185);
    expect(strongEnd).toBeLessThan(195);
    expect(weakEnd).toBeGreaterThan(240);
    expect(weakEnd).toBeLessThan(250);
    expect(dilutedTds(9, 36, strongEnd)).toBeCloseTo(1.45);
  });
  it("no water needed when already at or below the goal", () => {
    expect(waterFor(1.2, 400, 1.3)).toBe(0);
  });
  it("undoes a bypass", () => {
    expect(tdsBeforeBypass(dilutedTds(1.5, 400, 60), 460, 60)).toBeCloseTo(1.5);
  });
  it("names the strength band", () => {
    expect(strengthBand(9)).toBe("still espresso");
    expect(strengthBand(6)).toBe("lungo strength");
    expect(strengthBand(3)).toBe("between lungo and filter");
    expect(strengthBand(1.3)).toBe("filter strength");
    expect(strengthBand(0.9)).toBe("weaker than filter");
  });
});
