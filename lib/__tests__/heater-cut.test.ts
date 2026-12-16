import { describe, expect, it } from "vitest";
import { heaterEvents } from "../heat-log";

const at = (...power: number[]) => power.map((w, i) => ({ t: i * 5, temp: 50, power: w }));

describe("heaterEvents", () => {
  it("finds when the heater backs off full power", () => {
    expect(heaterEvents(at(100, 100, 24))).toEqual([{ t: 10, kind: "cut" }]);
  });
  it("and when it comes back to full power, and cuts again", () => {
    expect(heaterEvents(at(100, 0, 0, 100, 100, 13))).toEqual([
      { t: 5, kind: "cut" }, { t: 15, kind: "on" }, { t: 25, kind: "cut" },
    ]);
  });
  it("a heater that starts off and then goes to full power is an 'on'", () => {
    expect(heaterEvents(at(0, 0, 100))).toEqual([{ t: 10, kind: "on" }]);
  });
  it("doesn't count readings that hover near full power twice", () => {
    expect(heaterEvents(at(100, 95, 100, 92, 100))).toEqual([]);
  });
  it("is empty without power readings", () => {
    expect(heaterEvents([{ t: 0, temp: 40 }, { t: 5, temp: 60 }])).toEqual([]);
  });
});
