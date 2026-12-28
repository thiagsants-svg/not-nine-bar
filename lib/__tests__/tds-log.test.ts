import { describe, expect, it } from "vitest";
import { filterLike, readNumber, sameCoffeeReadings, targetOf, verdict, yieldOf, type TdsReading } from "../tds-log";

describe("refractometer readings", () => {
  it("reads numbers with a comma or a dot, and nothing else", () => {
    expect(readNumber("1,35")).toBe(1.35);
    expect(readNumber(" 9.5 ")).toBe(9.5);
    for (const t of ["", "0", "-2", "abc", "1.2.3"]) expect(readNumber(t)).toBeNull();
  });

  it("gives the extraction once the three numbers are in", () => {
    expect(yieldOf(9.5, 36, 18)).toBe(19);
    expect(yieldOf(1.35, 230, 15)).toBe(20.7);
    expect(yieldOf(null, 36, 18)).toBeNull();
  });

  it("judges each brew against its own range", () => {
    expect(verdict("espresso", 11.5, 23, 2)).toBe("Extraction in range");
    expect(verdict("filter", 1.5, 23, 15.3)).toBe("Over-extracted · strong");
    expect(verdict("moka", 3, 15, 5)).toBe("Under-extracted");
    expect(verdict("espresso", 9.5, 95, 10)).toMatch(/Check the numbers/);
  });

  it("reads a concentrate on its ratio's line, not as filter", () => {
    expect(filterLike("aeropress", 13)).toBe(true);
    expect(filterLike("aeropress", 5)).toBe(false);
    expect(targetOf("aeropress", 5)).toMatchObject({ name: "AeroPress", ey: [18, 22], tds: [3.6, 4.4] });
  });

  it("compares only the same coffee brewed the same way", () => {
    const r = (id: string, at: number, coffee: string, method: TdsReading["method"]): TdsReading => ({ id, at, coffee, method, dose: 15, drink: 220, tds: 1.3, ey: 19 });
    const list = [r("a", 3, "Etiópia", "filter"), r("b", 2, "etiopia", "filter"), r("c", 1, "Etiópia", "espresso")];
    expect(sameCoffeeReadings(list, "Etiopia", "filter").map((x) => x.id)).toEqual(["a", "b"]);
    expect(sameCoffeeReadings(list, "Etiopia", "filter", 3, "a").map((x) => x.id)).toEqual(["b"]);
    expect(sameCoffeeReadings(list, "", "filter")).toEqual([]);
  });
});
