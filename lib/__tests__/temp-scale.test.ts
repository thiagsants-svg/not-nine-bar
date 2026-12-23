import { beforeEach, describe, expect, it } from "vitest";

const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
};
(globalThis as Record<string, unknown>).window = globalThis;

import {
  classicToPrecise, fromMachine, hadScales, inRealDegrees, inScale, machineTemps, noteMachineTemps, preciseToClassic,
  scaleName, shotTemp, toMachine, waterFor, type MachineTemps,
} from "../temp-scale";
import { buildShotProfile, profilePatch, RECIPE_NOTE_RE } from "../recipe";
import { findLastShotForCoffee, shotSummary } from "../coffee-history";
import { loadPlan, savePlan } from "../next-plan";
import { shotTarget } from "../bar-down";
import type { LiveStatus, Profile, ShotEntry } from "../types";

const NO = { temperature_controls_supported: false }, YES = { temperature_controls_supported: true };
const PRECISE = { temperature_scale: "precise" }, CLASSIC = { temperature_scale: "classic" };
/** Controller without scales, Precise already chosen; then updated */
const waiting: MachineTemps = { supported: false, scale: "precise", before: "precise" };
const precise: MachineTemps = { supported: true, scale: "precise", before: "precise", since: 1000 };
const classic: MachineTemps = { supported: true, scale: "classic", before: "classic", since: 1000 };
const old: MachineTemps = { supported: false, scale: "classic", before: "classic" };

beforeEach(() => store.clear());

const lrv2 = { id: "p1", name: "LRv2", author: "", author_id: "", temperature: 94, final_weight: 36, variables: [], stages: [], display: {} } as unknown as Profile;
const recipe = { baseProfileId: "p1", dose: 20, ratio: 2, temperature: 86, coffee: "Astral" };

describe("the dial's conversion", () => {
  it("matches the dial's own checks", () => {
    for (const [p, c] of [[20, 20], [80, 88.624], [88, 92.144], [92, 93.904], [95.4, 95.4], [98, 98]]) {
      expect(preciseToClassic(p)).toBeCloseTo(c, 6);
      expect(classicToPrecise(c)).toBeCloseTo(p, 6);
    }
    expect(fromMachine(92, precise)).toBe(87.7);
    expect(fromMachine(94, precise)).toBe(92.2);
  });

  it("stores what the dial would, and shows it back as it was set", () => {
    expect(toMachine(86, precise)).toBe(91.26);
    for (let v = 200; v <= 1000; v++) expect(fromMachine(toMachine(v / 10, precise), precise)).toBe(v / 10);
  });

  it("never sends more than was set at the top of the range, nor anything over 100", () => {
    for (let v = 700; v <= 1000; v++) {
      const sent = toMachine(v / 10, precise);
      expect(sent).toBeGreaterThanOrEqual(v / 10);
      expect(sent).toBeLessThanOrEqual(100);
    }
    expect(toMachine(96, precise)).toBe(96);
  });

  it("sends the number as it is on Classic and on a controller without scales", () => {
    for (const t of [classic, old, waiting, { supported: false }]) {
      expect(toMachine(86, t)).toBe(86);
      expect(fromMachine(94, t)).toBe(94);
    }
  });
});

describe("the profile sent with the Slide", () => {
  const sent = (t: MachineTemps, temperature = 86) => {
    const p = buildShotProfile(lrv2, { ...recipe, temperature }, t);
    return [p.temperature, Number(RECIPE_NOTE_RE.exec(p.display!.shortDescription!)![3])];
  };

  it("carries the dial's number, and reads as it was set", () => {
    expect(sent(waiting)).toEqual([86, 86]); // before the update the number is the water
    expect(sent(precise)).toEqual([91.26, 86]);
    expect(sent(classic)).toEqual([86, 86]);
  });

  it("stays inside the machine's limits", () => {
    expect(sent(precise, 140)).toEqual([100, 100]);
    expect(sent(precise, 20)).toEqual([70, 58.7]);
    expect(sent(old, 20)).toEqual([70, 70]);
    expect(() => sent(precise, Number.NaN)).toThrow();
  });

  it("takes a profile's temperature as the dial shows it", () => {
    expect(profilePatch(lrv2, recipe, precise)).toMatchObject({ temperature: 92.2, scale: "precise" });
    expect(profilePatch(lrv2, recipe, waiting)).toMatchObject({ temperature: 94, scale: "precise" });
    expect(profilePatch({ ...lrv2, temperature: 90.5 }, recipe, old)).toMatchObject({ temperature: 91 });
  });
});

describe("what the machine says", () => {
  it("is unknown until it's read, and nothing is converted or marked", () => {
    expect(machineTemps()).toEqual({ supported: false });
    expect(inScale(recipe)).toBe(recipe);
    expect(scaleName(machineTemps())).toBeNull();
  });

  it("keeps the recipe at 86 through the update that brings the scales", () => {
    noteMachineTemps(NO, PRECISE, 1);
    const today = inScale(recipe);
    expect(today).toMatchObject({ temperature: 86, scale: "precise" });
    expect(buildShotProfile(lrv2, today).temperature).toBe(86);
    noteMachineTemps(YES, PRECISE, 2);
    expect(inScale(today)).toBe(today);
    expect(buildShotProfile(lrv2, today).temperature).toBe(91.26);
    expect(machineTemps()).toMatchObject({ since: 2, before: "precise" });
    // Back on the old controller: the number is the water again
    noteMachineTemps(NO, PRECISE, 3);
    expect(buildShotProfile(lrv2, inScale(today)).temperature).toBe(86);
  });

  it("sends 86 as 86 once the software drops the scales, though \"precise\" is still saved", () => {
    noteMachineTemps({ ...YES, software_version: "2026-12-18 23:26:53" }, PRECISE, 1);
    const set = inScale(recipe);
    expect(buildShotProfile(lrv2, set).temperature).toBe(91.26);
    // PRECISE: the setting left behind. {}: a machine that never had it
    for (const left of [PRECISE, CLASSIC, {}]) {
      const t = noteMachineTemps({ ...YES, software_version: "2026-12-21 20:58:10" }, left, 2);
      expect(t).toMatchObject({ supported: false, storedHeat: true });
      expect(toMachine(86)).toBe(86);
      expect(fromMachine(86)).toBe(86);
      expect(waterFor(86)).toBe(86);
    }
    noteMachineTemps({ ...YES, software_version: "2026-12-21 20:58:10" }, PRECISE, 3);
    expect(buildShotProfile(lrv2, inScale(set)).temperature).toBe(86);
    const live = { name: "heating", sensors: { t: 80 }, setpoints: { active: "temperature", temperature: 86 } } as unknown as LiveStatus;
    expect(inRealDegrees(live, {})).toBe(live);
  });

  it("keeps every number and shows no scale once they're gone, even if the old setting changes or goes away", () => {
    const GONE = { ...YES, software_version: "2026-12-21 21:10:06" };
    for (const from of [PRECISE, CLASSIC]) {
      store.clear();
      noteMachineTemps({ ...YES, software_version: "2026-12-18 23:26:53" }, from, 1);
      const set = inScale(recipe);
      for (const left of [from, {}, CLASSIC, PRECISE, null]) {
        noteMachineTemps(GONE, left, 2);
        expect(inScale(set)).toBe(set);
        expect(inScale(recipe).temperature).toBe(86);
        expect(buildShotProfile(lrv2, inScale(set)).temperature).toBe(86);
        expect(scaleName(machineTemps())).toBeNull();
      }
    }
  });

  it("switching the dial changes the number, not the water", () => {
    noteMachineTemps(YES, CLASSIC, 1);
    const set = inScale({ ...recipe, temperature: 94 });
    noteMachineTemps(YES, PRECISE, 2);
    const p = inScale(set);
    expect(p).toMatchObject({ temperature: 92.2, scale: "precise" });
    expect(waterFor(buildShotProfile(lrv2, p).temperature)).toBe(waterFor(94));
    noteMachineTemps(YES, CLASSIC, 3);
    expect(inScale(p)).toMatchObject({ temperature: 94, scale: "classic" });
    expect(inScale({ ...recipe, temperature: 86, scale: "precise" as const })).toMatchObject({ temperature: 91.3, scale: "classic" });
  });

  it("without its settings the last scale stands", () => {
    noteMachineTemps(NO, PRECISE, 1);
    expect(noteMachineTemps(YES, null, 2)).toMatchObject({ supported: true, scale: "precise" });
  });

  it("gives the same object until something changes", () => {
    const a = noteMachineTemps(YES, PRECISE, 1);
    expect(noteMachineTemps(YES, PRECISE, 99)).toBe(a);
    expect(machineTemps()).toBe(a);
  });

  it("names the scale only on machines that have the choice", () => {
    expect([waiting, precise, classic, old].map(scaleName)).toEqual(["Precise", "Precise", "Classic", null]);
  });
});

describe("the live feed in real degrees", () => {
  const status = (t: number, set: number) => ({ name: "heating", sensors: { p: 1, t }, setpoints: { active: "temperature", temperature: set } }) as unknown as LiveStatus;

  it("leaves a controller without scales alone", () => {
    const s = status(80, 86);
    expect(inRealDegrees(s, { t_precise: "NaN" }, waiting)).toBe(s);
  });

  it("uses the real water and the real target on either scale", () => {
    const p = inRealDegrees(status(85.5, 91.26), { t_precise: 85.5 }, precise);
    expect([p.sensors!.t, p.setpoints!.temperature, p.sensors!.p]).toEqual([85.5, 86, 1]);
    const c = inRealDegrees(status(94, 94), { t_precise: 92.2 }, classic);
    expect([c.sensors!.t, c.setpoints!.temperature]).toEqual([92.2, 92.2]);
  });

  it("works the water out from Classic before the first reading comes", () => {
    expect(inRealDegrees(status(94, 94), {}, classic).sensors!.t).toBeCloseTo(92.22, 2);
    expect(inRealDegrees(status(92.2, 94), {}, precise).sensors!.t).toBe(92.2);
    const idle = { name: "idle", setpoints: { active: null } } as unknown as LiveStatus;
    expect(inRealDegrees(idle, {}, precise)).toEqual(idle);
  });
});

describe("past shots", () => {
  const at = 2000;
  it("set here on Precise: the number that was set, or the profile's own on Classic", () => {
    const shot = { set: 86, carried: 91.26, at, scales: null };
    expect(shotTemp(shot, precise)).toBe(86);
    expect(shotTemp(shot, classic)).toBe(91.3);
  });

  it("from before the scales, with Precise already chosen: real degrees, whatever happens later", () => {
    const shot = { set: 86, carried: 86, at: 500, scales: false };
    expect(shotTemp(shot, waiting)).toBe(86);
    expect(shotTemp(shot, precise)).toBe(86);
    // The old controller put back for a while after the update
    expect(shotTemp({ ...shot, at }, precise)).toBe(86);
    expect(shotTemp({ ...shot, at, scales: null }, precise)).toBe(86);
    expect(shotTemp(shot, { ...precise, scale: "classic" })).toBe(91.3);
  });

  it("from before the app knew of the scales, on a controller that had them: the number that was set", () => {
    expect(shotTemp({ set: 86, carried: 86, at: 500, scales: true }, precise)).toBe(86);
  });

  it("set on Classic: converted once the dial is on Precise", () => {
    const now = { ...classic, scale: "precise" as const };
    expect(shotTemp({ set: 94, carried: 94, at, scales: true }, classic)).toBe(94);
    expect(shotTemp({ set: 94, carried: 94, at, scales: true }, now)).toBe(92.2);
    expect(shotTemp({ set: 94, carried: 94, at: 500, scales: null }, now)).toBe(92.2);
  });

  it("started on the dial: the profile's number, Classic once the controller has scales", () => {
    expect(shotTemp({ set: null, carried: 94, at, scales: true }, precise)).toBe(92.2);
    expect(shotTemp({ set: null, carried: 94, at, scales: null }, precise)).toBe(92.2);
    expect(shotTemp({ set: null, carried: 94, at: 500, scales: null }, precise)).toBe(94);
    expect(shotTemp({ set: null, carried: 94, at, scales: false }, precise)).toBe(94);
    expect(shotTemp({ set: null, carried: 94, at, scales: true }, classic)).toBe(94);
  });

  it("nothing known, nothing changed", () => {
    expect(shotTemp({ set: null, carried: null, at, scales: null }, precise)).toBeNull();
    expect(shotTemp({ set: 86, carried: 91.26, at, scales: true }, { supported: false })).toBe(86);
  });

  const shot = (temperature: number, note: string | null, precise_temp: number | string, time = 2) => ({
    id: `s${time}`, db_key: time, time, name: "LRv2", file: "",
    data: [{ time: 0, profile_time: 0, status: "Fill", shot: { pressure: 1, flow: 1, weight: 0 }, sensors: { bar_down: 90, precise_temp } }],
    profile: { ...lrv2, temperature, display: note ? { shortDescription: note } : {} },
  }) as unknown as ShotEntry;

  it("the summary gives the recipe in the dial's scale, marked", () => {
    noteMachineTemps(YES, PRECISE, 1);
    const s = shotSummary(shot(91.26, "Recipe: 20g 1:2 86C | Coffee: Astral | via not9bar", 85.9));
    expect(s.patch).toMatchObject({ dose: 20, ratio: 2, temperature: 86, scale: "precise" });
    expect(shotSummary(shot(94, null, 92)).patch.temperature).toBe(92.2);
  });

  it("an old record of a coffee follows the dial too", () => {
    noteMachineTemps(NO, CLASSIC, 1);
    store.set("metbarista_coffee_last", JSON.stringify({ kenya: { coffee: "Kenya", when: 1, profileName: "", patch: { temperature: 94 }, weight: 40, seconds: 30, stars: null } }));
    expect(findLastShotForCoffee("Kenya", [], [])!.patch.temperature).toBe(94);
    noteMachineTemps(YES, PRECISE, 2);
    expect(findLastShotForCoffee("Kenya", [], [])!.patch).toMatchObject({ temperature: 92.2, scale: "precise" });
  });

  it("the Bar down is compared with the real target", () => {
    expect(shotTarget(shot(91.26, null, 86))).toBe(86);
    expect(shotTarget(shot(91.26, null, "NaN"))).toBe(91.26);
    expect(hadScales([])).toBeNull();
  });

  it("a plan made on the other scale asks for the same water", () => {
    noteMachineTemps(YES, CLASSIC, 1);
    savePlan({ coffee: "Astral", temperature: 94, scale: "classic", at: 1 });
    expect(loadPlan("astral")!.temperature).toBe(94);
    noteMachineTemps(YES, PRECISE, 2);
    expect(loadPlan("astral")!.temperature).toBe(92.2);
  });
});
