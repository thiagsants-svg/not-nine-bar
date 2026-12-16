import { describe, expect, it } from "vitest";
import { heaterEnergyWh, heaterSpans } from "../heat-log";

const at = (...power: number[]) => power.map((w, i) => ({ t: i * 5, temp: 50, power: w }));

describe("heaterSpans", () => {
  it("full power, then off, then full again, then holding", () => {
    expect(heaterSpans(at(100, 100, 0, 0, 100, 13, 13))).toEqual([
      { from: 0, to: 10, level: "full" }, { from: 20, to: 25, level: "full" }, { from: 25, to: 30, level: "part" },
    ]);
  });
  it("a gap in the readings breaks a stretch", () => {
    expect(heaterSpans([{ t: 0, temp: 1, power: 100 }, { t: 5, temp: 1, power: 100 }, { t: 60, temp: 1, power: 100 }, { t: 65, temp: 1, power: 100 }]))
      .toEqual([{ from: 0, to: 5, level: "full" }, { from: 60, to: 65, level: "full" }]);
  });
  it("is empty without power readings", () => {
    expect(heaterSpans([{ t: 0, temp: 40 }, { t: 5, temp: 60 }])).toEqual([]);
  });
});

describe("heaterEnergyWh", () => {
  it("current × voltage over time", () => {
    // 3.75 A × 240 V = 900 W for 60 s = 15 Wh
    const s = Array.from({ length: 13 }, (_, i) => ({ t: i * 5, temp: 50, current: 3.75 }));
    expect(heaterEnergyWh(s, 240)).toBeCloseTo(15);
  });
  it("skips gaps and needs the voltage", () => {
    const s = [{ t: 0, temp: 1, current: 3.75 }, { t: 100, temp: 1, current: 3.75 }, { t: 104, temp: 1, current: 3.75 }];
    expect(heaterEnergyWh(s, 240)).toBeCloseTo(1);
    expect(heaterEnergyWh(s, null)).toBeNull();
  });
});

describe("heatingSummary", () => {
  it("reads water, time, energy and full-power stretches from a logged heating", async () => {
    const { heatingSummary } = await import("../heat-log");
    // [t, temp, barUp, barMidUp, barMidDown, barDown, ext1, ext2, power, current]
    const row = (t: number, power: number, current: number) => [t, 60, null, null, null, null, null, null, power, current];
    const curve = [row(0, 100, 3.75), row(5, 100, 3.75), row(10, 0, 0), row(15, 100, 3.75), row(20, 13, 0.5), row(25, 13, 0.5)];
    const s = heatingSummary({
      start: 1, target: 92, startTemp: 30, voltage: 240, curve,
      water: { guesses: [], readyAt: 300, kind: "cold", tubeMinAfter: 24 }, barDown: { guesses: [] },
    });
    expect(s).toMatchObject({ kind: "cold", waterIn: 24, readySec: 300, fullRuns: 2 });
    // 900 W × 15 s + 120 W × 5 s (the last reading ends the curve) = 14100 J = 3.9 Wh
    expect(s.energyWh).toBeCloseTo(3.9, 1);
  });
  it("older heatings without the heater's readings say nothing about it", async () => {
    const { heatingSummary } = await import("../heat-log");
    const s = heatingSummary({ start: 1, target: 92, startTemp: 30, curve: [[0, 30], [5, 35]], water: { guesses: [] }, barDown: { guesses: [] } });
    expect(s.energyWh).toBeNull();
    expect(s.fullRuns).toBeNull();
  });
});
