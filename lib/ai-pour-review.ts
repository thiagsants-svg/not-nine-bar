/**
 * AI review of a pour-over brew: the brew in words (recipe, pours, timing,
 * drink, TDS/EY, taste), its water curve, and the coffee's earlier brews side
 * by side, with the same outline as the espresso review. Saved per brew on
 * this device (part of the backup; keys never are). See lib/ai.ts for the AIs.
 */

import type { AiSetup } from "./ai";
import { setupText } from "./ai-review";
import { FILTER_TARGET, tdsBeforeBypass } from "./brew-control";
import type { PourBrew } from "./pour-over";
import { compassBody, compassTaste, compassText } from "./taste-compass";

const r1 = (n: number) => Math.round(n * 10) / 10;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/** The brew in a few lines, only what was recorded */
export function brewDigest(b: PourBrew): string {
  const lines: string[] = [];
  const kit = [b.brewer && `brewer ${b.brewer}`, b.filter && `filter ${b.filter}`,
    b.grinder && `grinder ${b.grinder}${b.grind ? ` at ${b.grind}` : ""}`, !b.grinder && b.grind && `grind ${b.grind}`].filter(Boolean);
  lines.push(`Coffee: ${b.coffee || "not named"}. ${b.recipe ? `Recipe: ${b.recipe}.` : "Free pour."}`);
  if (kit.length) lines.push(`Kit: ${kit.join(", ")}.`);
  const temps = [b.temperature != null && `water set to ${b.temperature} °C`, b.kettleTemp != null && `the kettle read ${b.kettleTemp} °C at the first pour`].filter(Boolean);
  if (temps.length) lines.push(`Temperature: ${temps.join(", ")}.`);
  if (b.waterNote) lines.push(`Water: ${b.waterNote}.`);
  lines.push(`Dose ${r1(b.dose)} g, water poured ${Math.round(b.water)} g (1:${r1(b.water / b.dose)}).`);
  lines.push(`Pours: ${b.pours.map((p, i) => `#${i + 1} ${clock(p.start)}–${p.end != null ? clock(p.end) : "?"} up to ${Math.round(p.to)} g`).join("; ") || "none detected"}.`);
  if (b.valveClosedAt != null) lines.push(`Valve brewer: closed at ${clock(b.valveClosedAt)}${b.valveOpenedAt != null ? `, opened at ${clock(b.valveOpenedAt)} (steep of ${clock(b.valveOpenedAt - b.valveClosedAt)})` : ""}.`);
  lines.push(b.drained != null ? `Bed drained at ${clock(b.drained)}; brew ended at ${clock(b.seconds)}.` : `Brew time ${clock(b.seconds)} (drain not marked).`);
  if (b.drink != null) {
    const total = b.drink + (b.bypass ?? 0);
    lines.push(`Drink ${Math.round(b.drink)} g in the server (the bed kept ${Math.round(b.water - b.drink)} g)${b.bypass ? `, plus ${Math.round(b.bypass)} g of water added after brewing (bypass), ${Math.round(total)} g in the cup` : ""}: 1:${r1(total / b.dose)} in the cup.`);
  } else lines.push("Drink not weighed.");
  if (b.tds) {
    const before = b.bypass && b.drink ? tdsBeforeBypass(b.tds, b.drink + b.bypass, b.bypass) : null;
    lines.push(`Refractometer: TDS ${b.tds.toFixed(2)}%${b.ey != null ? `, EY ${r1(b.ey)}%` : ""}${before ? ` (read after the bypass; ${before.toFixed(2)}% before it)` : ""}. Filter target: EY ${FILTER_TARGET.ey[0]}–${FILTER_TARGET.ey[1]}%, TDS ${FILTER_TARGET.tds[0]}–${FILTER_TARGET.tds[1]}%.`);
  }
  const taste = [b.face === "like" ? "liked it" : b.face === "dislike" ? "didn't like it" : null,
    b.compass ? compassText(compassTaste(b.compass), compassBody(b.compass)) : null, b.dry ? "dry or astringent finish" : null].filter(Boolean);
  lines.push(`Verdict: ${taste.length ? taste.join("; ") : "none given"}.`);
  if (b.notes?.trim()) lines.push(`Notes: ${b.notes.trim()}`);
  return lines.join("\n");
}

/** What's missing, so the AI says it instead of guessing */
export function brewGaps(b: PourBrew): string[] {
  const g: string[] = [];
  if (!b.tds) g.push("no refractometer reading (no TDS/EY)");
  if (b.drink == null) g.push("the drink wasn't weighed");
  if (!b.face && !b.compass) g.push("no verdict on the taste");
  if (!b.grind) g.push("grind setting not recorded");
  if (b.drained == null) g.push("drain time not marked");
  return g;
}

/** The water curve, one row every 5 s (s, g poured) */
export function brewCurveForAi(b: PourBrew): string | null {
  if (b.curve.length < 3) return null;
  const rows: string[] = ["s,water_g"];
  let next = 0;
  for (const [t, w] of b.curve) { if (t >= next) { rows.push(`${Math.round(t)},${Math.round(w)}`); next = t + 5; } }
  return rows.join("\n");
}

/** The coffee's brews side by side, oldest first */
export function brewTable(brews: PourBrew[]): string {
  const head = "date | dose g | water g | drink g | bypass g | time | grind | temp °C | TDS % | EY % | verdict";
  return [head, ...brews.map((b) => [
    new Date(b.at).toISOString().slice(0, 10), r1(b.dose), Math.round(b.water), b.drink != null ? Math.round(b.drink) : "—", b.bypass ? Math.round(b.bypass) : "—",
    clock(b.drained ?? b.seconds), b.grind || "—", b.temperature ?? "—", b.tds ? b.tds.toFixed(2) : "—", b.ey != null ? r1(b.ey) : "—",
    b.face === "like" ? "liked" : b.face === "dislike" ? "disliked" : "—",
  ].join(" | "))].join("\n");
}

const OUTLINE = {
  "pt-BR": `Escreva em português do Brasil, simples e direto, em Markdown, com exatamente estas seções:
## Veredito
Uma ou duas frases: o café está bom? O que mais pesa?
## Despejo por despejo
O bloom e cada despejo: tempo, quantidade e ritmo, e se funcionou.
## O que chama atenção
Os pontos que importam, com os números.
## Mudanças sugeridas
Uma mudança por vez, na ordem de testar, dizendo o valor (moagem, temperatura, ratio, despejos, agitação ou bypass).
## Dúvidas em aberto
O que só quem preparou pode responder (gosto, como ficou a cama).`,
  en: `Write in plain English, in Markdown, with exactly these sections:
## Verdict
One or two sentences: is the cup good? What matters most?
## Pour by pour
The bloom and each pour: timing, amount and pace, and whether it worked.
## What stands out
The points that matter, with the numbers.
## Suggested changes
One change at a time, in the order to try them, with the value (grind, temperature, ratio, pours, agitation or bypass).
## Open questions
What only the brewer can answer (taste, how the bed looked).`,
};

export function pourReviewPrompt(
  current: PourBrew, previous: PourBrew[], language: "pt-BR" | "en",
  opts: { setup?: AiSetup; question?: string } = {},
): { system: string; user: string } {
  const system = `You are an experienced filter-coffee coach reviewing a pour-over brewed on a scale that logged every pour (the brew sat on the scale of a Meticulous espresso machine). Read the numbers carefully, never invent data that isn't given, and say when something can't be known (the "Data gaps" list says what is missing). Taste beats numbers: when the verdict and the numbers disagree, trust the verdict and explain.

How to coach:
- Read extraction first (EY: the grind, the contact time and the water through the bed decide it), then strength (TDS: the ratio, and a bypass, decide it).
- Water added after brewing (bypass) only dilutes: it lowers the TDS and never changes the EY. It can't fix an under-extracted cup; it can set the strength of a well-extracted one.
- Under-extracted: grind finer, more contact (longer bloom, more or slower pours, more agitation); over-extracted: coarser, or less water through the bed with the rest added in the cup.
- A dry or astringent finish points to fines, channelling or too much agitation, not simply over-extraction.
- The bed keeps about twice the dose in water: the drink is lighter than the water poured.
- Change one thing at a time, and give each suggestion its expected effect, so the next brew tests a prediction.

${OUTLINE[language]}`;
  const parts: string[] = ["Review this pour-over."];
  const setup = setupText(opts.setup);
  if (setup) parts.push(`About the brewer's setup: ${setup}`);
  if (opts.question?.trim()) parts.push(`What the brewer wants to know: ${opts.question.trim()}`);
  parts.push(`## This brew\n${brewDigest(current)}`);
  const gaps = brewGaps(current);
  parts.push(`Data gaps: ${gaps.length ? gaps.join("; ") : "none"}`);
  const curve = brewCurveForAi(current);
  if (curve) parts.push(`## Water poured over time, every 5 s\n${curve}`);
  if (previous.length) parts.push(`## This coffee's brews side by side (oldest first; the last row is this brew)\n${brewTable([...previous].reverse().concat(current))}`);
  return { system, user: parts.join("\n\n") };
}

// ── Saved reviews (this device; part of the backup) ──

const SAVED_KEY = "metbarista_pour_ai_reviews";
export interface SavedBrewReview { at: number; provider: string; model: string; text: string }

export function loadBrewReview(id: string): SavedBrewReview | null {
  try { return (JSON.parse(localStorage.getItem(SAVED_KEY) ?? "{}") as Record<string, SavedBrewReview>)[id] ?? null; } catch { return null; }
}
export function saveBrewReview(id: string, r: SavedBrewReview): void {
  try {
    const all = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "{}") as Record<string, SavedBrewReview>;
    all[id] = r;
    localStorage.setItem(SAVED_KEY, JSON.stringify(all));
  } catch { /* storage full: the review shows until the page is left */ }
}
