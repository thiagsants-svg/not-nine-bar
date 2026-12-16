import { describe, expect, it } from "vitest";
import { settleState, type SettlePoint } from "../station/settle";

/** One reading every 2 s from a temperature curve (seconds → [water, group…]) */
const curve = (secs: number, at: (s: number) => number[]): SettlePoint[] =>
  Array.from({ length: secs / 2 + 1 }, (_, i) => ({ t: i * 2000, temps: at(i * 2) }));

// Idle at 30 °C, boiling water poured at 20 s, falling to 65 °C (time constant 40 s)
const pour = (s: number) => {
  if (s < 20) return [30, 30];
  const w = 65 + 30 * Math.exp(-(s - 20) / 40);
  return [w, 65 - 20 * Math.exp(-(s - 20) / 40)];
};

describe("settleState", () => {
  it("nothing without hot water poured in", () => {
    expect(settleState(curve(120, () => [30, 30]), 120_000)).toBeNull();
  });
  it("a machine cooling slowly after a shot isn't a pour", () => {
    expect(settleState(curve(300, (s) => [90 - s / 30, 88 - s / 30]), 300_000)).toBeNull();
  });
  it("settling right after the pour, falling fast", () => {
    const s = settleState(curve(60, pour), 60_000);
    expect(s?.kind).toBe("settling");
    if (s?.kind === "settling") expect(s.rate).toBeLessThan(-5);
  });
  it("settled once every sensor stops moving", () => {
    const s = settleState(curve(400, pour), 400_000);
    expect(s).toMatchObject({ kind: "settled" });
    expect(s!.temp).toBeCloseTo(65, 0);
  });
  it("forgotten long after the pour", () => {
    const pts = curve(400, pour);
    expect(settleState(pts, 30 * 60_000)).toBeNull();
  });
});
