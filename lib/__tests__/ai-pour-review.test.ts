import { describe, expect, it } from "vitest";
import { brewDigest, brewGaps, pourReviewPrompt } from "../ai-pour-review";
import type { PourBrew } from "../pour-over";

const brew = (over: Partial<PourBrew> = {}): PourBrew => ({
  id: "b", at: Date.UTC(2026, 10, 28, 9, 45), coffee: "Bolo de milho", dose: 40.1,
  pours: [{ start: 0, end: 12, from: 0, to: 120 }, { start: 40, end: 60, from: 120, to: 330 }],
  curve: [[0, 0], [5, 60], [10, 110], [40, 120], [60, 330]], water: 508, drink: 417, seconds: 244, drained: 237,
  tds: 1.59, ey: 16.5, face: "dislike", brewer: "Hario", filter: "Neo", grinder: "A2pietro", grind: "+-30", temperature: 90,
  ...over,
});

describe("pour-over AI review", () => {
  it("tells the brew: kit, pours, drink, reading and verdict", () => {
    const d = brewDigest(brew());
    expect(d).toMatch(/brewer Hario, filter Neo, grinder A2pietro at \+-30/);
    expect(d).toMatch(/Dose 40.1 g, water poured 508 g \(1:12.7\)/);
    expect(d).toMatch(/#1 0:00–0:12 up to 120 g; #2 0:40–1:00 up to 330 g/);
    expect(d).toMatch(/Drink 417 g in the server \(the bed kept 91 g\)/);
    expect(d).toMatch(/TDS 1.59%, EY 16.5%/);
    expect(d).toMatch(/Verdict: didn't like it/);
  });
  it("says what a bypass did and what's missing", () => {
    const d = brewDigest(brew({ drink: 400, bypass: 50, tds: 1.3 }));
    expect(d).toMatch(/plus 50 g of water added after brewing \(bypass\), 450 g in the cup/);
    expect(d).toMatch(/read after the bypass; 1.46% before it/);
    expect(brewGaps(brew({ tds: undefined, drink: null, face: undefined })).join("; ")).toMatch(/no refractometer reading.*drink wasn't weighed.*no verdict/);
  });
  it("asks for the pour-over outline, with the earlier brews side by side", () => {
    const p = pourReviewPrompt(brew(), [brew({ id: "a", at: Date.UTC(2026, 10, 27), tds: 1.4, ey: 17.5 })], "pt-BR", { question: "por que forte?" });
    expect(p.system).toMatch(/## Despejo por despejo/);
    expect(p.system).toMatch(/never changes the EY/);
    expect(p.user).toMatch(/por que forte\?/);
    expect(p.user).toMatch(/2026-11-27 .*\n2026-11-28/);
    expect(p.user).toMatch(/s,water_g/);
  });
});
