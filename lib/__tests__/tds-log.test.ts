import { describe, expect, it } from "vitest";
import { readNumber, sameCoffeeReadings, styleOf, targetOf, verdict, yieldOf, type TdsReading } from "../tds-log";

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
    expect(verdict(11.5, 23, 2)).toBe("Extraction in range");
    expect(verdict(1.5, 23, 15.3)).toBe("Over-extracted · strong");
    expect(verdict(3, 15, 5)).toBe("Under-extracted");
    expect(verdict(9.5, 95, 10)).toMatch(/Check the numbers/);
  });

  it("tells the brew from its ratio", () => {
    expect([1, 2, 4].map(styleOf)).toEqual(["espresso", "espresso", "espresso"]);
    expect([5, 8].map(styleOf)).toEqual(["concentrate", "concentrate"]);
    expect([9, 15, 17].map(styleOf)).toEqual(["filter", "filter", "filter"]);
    expect(targetOf(5)).toMatchObject({ name: "Concentrate", ey: [18, 22], tds: [3.6, 4.4] });
  });

  it("compares only the same coffee brewed the same way", () => {
    const r = (id: string, at: number, coffee: string, drink: number, immersion = false): TdsReading => ({ id, at, coffee, dose: 15, drink, tds: 1.3, ey: 19, immersion });
    const list = [r("a", 4, "Etiópia", 220), r("b", 3, "etiopia", 230), r("c", 2, "Etiópia", 30), r("d", 1, "Etiópia", 230, true)];
    const filter = { dose: 15, drink: 225 };
    expect(sameCoffeeReadings(list, "Etiopia", filter).map((x) => x.id)).toEqual(["a", "b"]);
    expect(sameCoffeeReadings(list, "Etiopia", filter, 4, "a").map((x) => x.id)).toEqual(["b"]);
    expect(sameCoffeeReadings(list, "Etiopia", { ...filter, immersion: true }).map((x) => x.id)).toEqual(["d"]);
    expect(sameCoffeeReadings(list, "", filter)).toEqual([]);
  });
});
