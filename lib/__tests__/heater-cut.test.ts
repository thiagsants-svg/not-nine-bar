import { describe, expect, it } from "vitest";
import { heaterCutAt } from "../heat-log";

describe("heaterCutAt", () => {
  it("finds when the heater backs off full power", () => {
    expect(heaterCutAt([{ t: 0, temp: 40, power: 100 }, { t: 5, temp: 60, power: 100 }, { t: 10, temp: 90, power: 24 }])).toBe(10);
  });
  it("needs full power first", () => {
    expect(heaterCutAt([{ t: 0, temp: 90, power: 30 }, { t: 5, temp: 91, power: 20 }])).toBeNull();
  });
  it("is null without power readings", () => {
    expect(heaterCutAt([{ t: 0, temp: 40 }, { t: 5, temp: 60 }])).toBeNull();
  });
});
