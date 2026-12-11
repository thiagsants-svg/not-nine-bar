"use client";

/**
 * Pour-over on the Meticulous's scale: free pour (the pours are found from the
 * weight) or a guided recipe (when to pour, where to stop, how fast). The
 * server, brewer and coffee are weighed one by one, so the ratio holds all
 * the way; lifting the brewer weighs the drink. Nothing is sent to the
 * machine; brews and recipes stay in this browser. See lib/pour-over.ts.
 */

import { POUR_TAB_EVENT } from "@/components/station/station-menu";
import { AiReviewBox } from "@/components/shots/ai-review-panel";
import { loadBrewReview, pourReviewPrompt, saveBrewReview } from "@/lib/ai-pour-review";
import { BrewReadingNote } from "@/components/brew-reading";
import { FILTER_TARGET } from "@/lib/brew-control";
import { addServer, deleteServer, loadServers, type PourServer } from "@/lib/pour-servers";
import { getTdsPref } from "@/lib/tds-pref";
import { useCallback, useEffect, useState } from "react";
import { CoffeeSheet } from "@/components/coffee-sheet";
import { Bluetooth, ChevronDown, Loader2, Plus, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { useRequireConnection } from "@/lib/connection-store";
import { usePourScale } from "@/lib/use-pour-scale";
import { connectScale } from "@/lib/ble-scale";
import {
  brewerLifted, deleteBrew, DEFAULT_RECIPES, fmtClock, guide, isStable, loadBrews, loadRecipes, newDetector, recipeRatio,
  recipeWater, saveBrew, saveRecipes, scaleRecipe, smoothed, step, thinCurve,
  type Detector, type PourBrew, type PourRecipe, type Sample, suggestions, COMMON_BREWERS, COMMON_FILTERS } from "@/lib/pour-over";
import { extractionYield, recentBeans } from "@/lib/recipe";
import { useDifluid } from "@/lib/station/use-difluid";
import { TasteCompass } from "@/components/taste-compass";
import { compassBody, compassTaste, compassText, type CompassPoint } from "@/lib/taste-compass";
import { PourScene } from "@/components/pour-over/pour-scene";
import { BrewCurve } from "@/components/pour-over/brew-curve";
import { BrewChart } from "@/components/brew-chart";
import { useWakeLock } from "@/lib/use-wake-lock";
import { currentWaterId, loadWaters, waterById, waterText, type WaterRecipe } from "@/lib/water";
import { getKettleIp, readKettle } from "@/lib/kettle";

type Stage = "setup" | "newServer" | "prep" | "ready" | "brewing" | "lift" | "result";
type Tab = "brew" | "history" | "recipes";

const SETUP_KEY = "metbarista_pourover_setup";
/** serverId: a saved server (lib/pour-servers.ts), or "" to weigh it each time */
interface Setup { coffee: string; grinder: string; grind: string; temperature: number; recipeId: string; brewer: string; filter: string; water: string; waterId: string; serverId: string }
const DEFAULT_SETUP: Setup = { coffee: "", grinder: "", grind: "", temperature: 96, recipeId: "", brewer: "", filter: "", water: "", waterId: "", serverId: "" };
/** The weighed dose must be at least this (g), or the coffee was forgotten */
const MIN_DOSE = 3;

const btn = "min-h-11 rounded-lg px-4 py-3 text-base font-semibold active:scale-[0.97] disabled:opacity-40";
const primary = `${btn} bg-[var(--primary)] text-[var(--on-primary)]`;
const ghost = `${btn} border border-[var(--ink)]/25`;
const input = "w-full rounded-md border border-[var(--ink)]/25 bg-transparent px-3 py-2 text-base";
const ratioText = (water: number, dose: number) => (dose > 0 ? `1:${(water / dose).toFixed(1)}` : "—");

export default function PourOverPage() {
  useRequireConnection();
  const [tab, setTab] = useState<Tab>("brew");
  // ?tab=… (the menu, the Shots page's shortcut) opens that tab; the menu also tells an open page
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "history" || t === "recipes") setTab(t); // eslint-disable-line react-hooks/set-state-in-effect
    const onTab = (e: Event) => {
      const v = (e as CustomEvent<string>).detail;
      if (v === "brew" || v === "history" || v === "recipes") setTab(v);
    };
    window.addEventListener(POUR_TAB_EVENT, onTab);
    return () => window.removeEventListener(POUR_TAB_EVENT, onTab);
  }, []);
  // The address follows the tab, so the menu marks the right one
  useEffect(() => {
    const u = new URL(window.location.href);
    if (u.searchParams.get("tab") === tab) return;
    u.searchParams.set("tab", tab);
    window.history.replaceState(window.history.state, "", u);
  }, [tab]);
  const [recipes, setRecipes] = useState<PourRecipe[]>(DEFAULT_RECIPES);
  const [brews, setBrews] = useState<PourBrew[]>([]);
  useEffect(() => {
    // This browser's own lists, after the first render
    setRecipes(loadRecipes()); // eslint-disable-line react-hooks/set-state-in-effect
    setBrews(loadBrews());
  }, []);

  return (
    <div className="pt-1">
      <div role="tablist" aria-label="Pour-over" className="mb-4 flex gap-1 rounded-lg bg-[var(--ink)]/[0.05] p-1 sm:max-w-md">
        {(["brew", "history", "recipes"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`min-h-11 flex-1 rounded-md text-base font-semibold capitalize ${tab === t ? "bg-[var(--primary)] text-[var(--on-primary)]" : "text-[var(--ink)]/70"}`}>
            {t === "history" ? `History (${brews.length})` : t}
          </button>
        ))}
      </div>
      {/* All three stay mounted: looking at the history mid-brew doesn't lose the brew */}
      <div hidden={tab !== "brew"}><BrewTab recipes={recipes} onSaved={(list) => { setBrews(list); setTab("history"); }} /></div>
      <div hidden={tab !== "history"}><HistoryTab brews={brews} onDelete={(id) => setBrews(deleteBrew(id))} /></div>
      <div hidden={tab !== "recipes"}><RecipesTab recipes={recipes} onChange={(r) => { setRecipes(r); saveRecipes(r); }} /></div>
    </div>
  );
}

// ── Brew ────────────────────────────────────────────────────

function BrewTab({ recipes, onSaved }: { recipes: PourRecipe[]; onSaved: (list: PourBrew[]) => void }) {
  const [setup, setSetup] = useState<Setup>(DEFAULT_SETUP);
  const [beans, setBeans] = useState<string[]>([]);
  const [beansOpen, setBeansOpen] = useState(false);
  const [waters, setWaters] = useState<WaterRecipe[]>([]);
  /** Brewers, filters and grinders used before (then the common ones), for the fields' lists */
  const [picks, setPicks] = useState<{ brewer: string[]; filter: string[]; grinder: string[] }>({ brewer: [], filter: [], grinder: [] });
  const [servers, setServers] = useState<PourServer[]>([]);
  useEffect(() => {
    setWaters(loadWaters()); // eslint-disable-line react-hooks/set-state-in-effect
    setServers(loadServers());
    try { setSetup({ ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem(SETUP_KEY) ?? "{}") }); } catch { /* defaults */ }
    setBeans(recentBeans());
    const brews = loadBrews();
    setPicks({ brewer: suggestions(brews, "brewer", COMMON_BREWERS), filter: suggestions(brews, "filter", COMMON_FILTERS), grinder: suggestions(brews, "grinder") });
  }, []);
  const editSetup = (p: Partial<Setup>) => setSetup((s) => {
    const n = { ...s, ...p };
    try { localStorage.setItem(SETUP_KEY, JSON.stringify(n)); } catch { /* kept for this visit */ }
    return n;
  });

  const [stage, setStage] = useState<Stage>("setup");
  const [recent, setRecent] = useState<Sample[]>([]);
  const [server0, setServer0] = useState(0);
  /** While getting ready: each steady reading, in order (the coffee is the last step up) */
  const [plateaus, setPlateaus] = useState<number[]>([]);
  /** New server: the empty scale's reading, once taken */
  const [newZero, setNewZero] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [brewer, setBrewer] = useState(0);
  const [dose, setDose] = useState(0);
  const [typedDose, setTypedDose] = useState("");
  /** The prep screen's Tare: the page's own zero (nothing is sent to the scale) */
  const [tareAt, setTareAt] = useState<number | null>(null);
  /** Raw scale reading that means "no water yet" */
  const [zero, setZero] = useState(0);
  const [det, setDet] = useState<Detector>(newDetector);
  const [all, setAll] = useState<Sample[]>([]);
  const [endAt, setEndAt] = useState<number | null>(null);
  const [drink, setDrink] = useState<number | null>(null);
  /** Added to every scale reading: set when the machine tares mid-brew */
  const [offset, setOffset] = useState(0);
  /** Last scale reading well above zero, to undo a tare */
  const [lastLoaded, setLastLoaded] = useState(0);
  /** When the low "brewer lifted" reading began (s) */
  const [liftSince, setLiftSince] = useState<number | null>(null);
  /** Lifted and steady, but the server's reading isn't a drink (g it reads): the brew can still be finished */
  const [liftOdd, setLiftOdd] = useState<number | null>(null);
  /** The empty scale's reading at "Weigh and brew" (without any offset) */
  const [empty0, setEmpty0] = useState(0);
  /** Everything was lifted off after the pours: the empty scale's reading then; the drink is weighed when the jar comes back */
  const [emptyAt, setEmptyAt] = useState<number | null>(null);
  const [drainedAt, setDrainedAt] = useState<number | null>(null);
  const [kettleAtStart, setKettleAtStart] = useState<number | null>(null);
  /** Valve brewer (Hario Switch): s from the first pour when the valve was closed and opened */
  const [valveClosedAt, setValveClosedAt] = useState<number | null>(null);
  const [valveOpenedAt, setValveOpenedAt] = useState<number | null>(null);
  const [busyNow, setBusyNow] = useState(false);
  /** Drip assist on the brewer: its weight, set aside from the water */
  const [assist, setAssist] = useState<number | null>(null);
  /** Putting it on or taking it off: the water isn't read until Resume (before: the reading at the tap) */
  const [assistPause, setAssistPause] = useState<{ kind: "add" | "remove"; before: number } | null>(null);

  const brewing = stage === "ready" || stage === "brewing";
  const onSample = useCallback((s0: Sample) => {
    const s = { t: s0.t, w: s0.w + offset };
    setRecent((r) => [...r.filter((x) => s.t - x.t <= 2), s]);
    if (Math.abs(s0.w) > 5) setLastLoaded(s0.w);
    if (!brewing || busyNow || assistPause) return;
    const water = { t: s.t, w: s.w - zero };
    setAll((a) => [...a, water]);
    setDet((d) => step(d, water));
  }, [brewing, zero, offset, busyNow, assistPause]);
  const { weight, connected, busy, source, ble } = usePourScale(onSample);
  useEffect(() => { setBusyNow(busy); }, [busy]); // eslint-disable-line react-hooks/set-state-in-effect
  useWakeLock(stage !== "setup");

  // A clock that keeps running even if the scale goes quiet
  const [wall, setWall] = useState(0);
  useEffect(() => {
    if (stage === "setup" || stage === "result") return;
    const id = setInterval(() => setWall(performance.now() / 1000), 250);
    return () => clearInterval(id);
  }, [stage]);
  // Leaving or reloading mid-brew asks first
  useEffect(() => {
    if (stage === "setup" || stage === "result") return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [stage]);

  const raw = smoothed(recent).w;
  const stable = isStable(recent);
  const now = recent.length ? recent[recent.length - 1].t : 0;
  const scaleQuiet = stage !== "setup" && stage !== "result" && (!connected || (wall > 0 && now > 0 && wall - now > 1.5));
  /** The scale reads ~0 with things expected on it: tared, or everything lifted */
  const zeroed = (brewing || stage === "lift") && Math.abs(raw - offset) < 2 && server0 - offset > 20;
  const water = brewing || stage === "lift" ? raw - zero : 0;
  /** Water poured: the settled top of the pours (not a single spiky sample) */
  const poured = det.pours.reduce((m, p) => Math.max(m, p.to), 0);
  const clock = det.t0 != null ? (endAt ?? Math.max(now, wall)) - det.t0 : 0;
  const { flow } = smoothed(det.recent);

  const baseRecipe = recipes.find((r) => r.id === setup.recipeId) ?? null;
  /** The saved server picked for this brew, if any */
  const server = servers.find((sv) => sv.id === setup.serverId) ?? null;
  const recipe = baseRecipe && dose > 0 ? scaleRecipe(baseRecipe, dose) : baseRecipe;
  const target = recipe ? recipeWater(recipe) : null;
  const g = recipe && stage === "brewing" ? guide(recipe, clock, water, valveClosedAt, valveOpenedAt) : null;
  /** A valve brewer: the recipe has a valve, or the brewer typed is a Switch */
  const hasValve = !!recipe?.valve || /switch/i.test(setup.brewer);

  // Brewer lifted: the low reading must hold 3 s and look like a server with a drink, else it was a swirl.
  // Or everything lifted after the pours (brewer and jar): the empty scale is read again, and the drink is
  // weighed when the jar comes back on its own
  useEffect(() => {
    if (assistPause) return;
    const afterPours = poured > 20 && !det.pouring;
    if (zeroed && !afterPours) return;
    if ((stage === "brewing" || stage === "lift") && afterPours && stable && raw - offset - empty0 < 5) {
      if (stage === "brewing") setEndAt(now); // eslint-disable-line react-hooks/set-state-in-effect
      setStage("lift"); setEmptyAt(raw); setLiftSince(null); setLiftOdd(null);
      return;
    }
    const lifted = !det.pouring && brewerLifted(water, poured, brewer, dose);
    if (stage === "brewing" && lifted) { setEndAt(now); setLiftSince(now); setStage("lift"); }
    if (stage === "lift" && !lifted) { setEndAt(null); setLiftSince(null); setEmptyAt(null); setStage("brewing"); }
    // The jar back on the empty scale: its reading counts from now
    if (stage === "lift" && emptyAt != null && liftSince == null) {
      if (raw - emptyAt > 20) setLiftSince(now);
      return;
    }
    // Lifted with the drip assist still on top: its weight is no longer on the scale, so it's not set aside any more.
    // After everything was lifted: the jar's reading over the empty scale, less the jar
    const drinkNow = emptyAt != null && server ? raw - emptyAt - server.grams : raw + (assist ?? 0) - server0;
    const settled = stage === "lift" && lifted && stable && liftSince != null && now - liftSince >= 3;
    setLiftOdd(settled && !!server && !(drinkNow > 0.2 * poured && drinkNow < poured + 5) ? Math.round(drinkNow) : null);
    // No saved server: the drink isn't weighed (typed on the result, if wanted)
    if (settled && !server) { setDrink(null); setStage("result"); }
    else if (settled && drinkNow > 0.2 * poured && drinkNow < poured + 5) {
      setDrink(Math.round(drinkNow * 10) / 10); setStage("result");
    }
  }, [stage, det.pouring, water, poured, brewer, dose, now, stable, raw, server0, liftSince, zeroed, server, assistPause, assist, offset, empty0, emptyAt]);

  // Getting ready: every steady reading is kept, so the coffee is the last step up whatever came before (a rinse)
  useEffect(() => {
    if (stage !== "prep" || !stable) return;
    setPlateaus((ps) => (ps.length && Math.abs(ps[ps.length - 1] - raw) <= 1 ? ps : [...ps.slice(-19), raw])); // eslint-disable-line react-hooks/set-state-in-effect
  }, [stage, stable, raw]);

  // The kettle's temperature every 5 s, when its address is set on the Setup page (read only)
  const [kettleTemp, setKettleTemp] = useState<number | null>(null);
  useEffect(() => {
    const ip = getKettleIp();
    if (!ip) return;
    let alive = true;
    let fails = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // One read at a time; after 3 failures in a row it stops asking
    const read = async () => {
      try { const r = await readKettle(ip); fails = 0; if (alive) setKettleTemp(r.temp); }
      catch { fails++; if (alive) setKettleTemp(null); }
      if (alive && fails < 3) timer = setTimeout(read, 5000);
    };
    void read();
    return () => { alive = false; clearTimeout(timer); };
  }, []);
  // First pour seen: the brew is on, and the kettle's reading at that moment is kept
  useEffect(() => {
    if (stage === "ready" && det.t0 != null) {
      setStage("brewing"); setKettleAtStart(kettleTemp); // eslint-disable-line react-hooks/set-state-in-effect
      // A recipe that starts with the valve closed: closed from the first pour
      if (recipe?.valve?.closeAt === 0) setValveClosedAt(0);
    }
  }, [stage, det.t0, kettleTemp, recipe?.valve?.closeAt]);

  const reset = () => {
    setStage("setup"); setDet(newDetector()); setAll([]); setEndAt(null); setDrink(null); setTypedDose(""); setTareAt(null);
    setOffset(0); setLiftSince(null); setEmptyAt(null); setDrainedAt(null); setKettleAtStart(null);
    setValveClosedAt(null); setValveOpenedAt(null); setAssist(null); setAssistPause(null);
  };
  const cancel = () => { if (window.confirm("Stop this brew? Nothing will be saved.")) reset(); };
  const finishNow = () => { setEndAt(Math.max(now, wall)); setStage("result"); };
  const resume = () => { setEndAt(null); setDrink(null); setLiftSince(null); setEmptyAt(null); setStage("brewing"); };
  /** The machine tared: shift every reading back by what it took off */
  const undoTare = () => setOffset((o) => o + lastLoaded - (raw - o));

  if (source === "bluetooth" && !connected) {
    return (
      <div className="grid max-w-md gap-3 py-6">
        <p className="text-base">Pour-over reads a Bluetooth scale{ble.name ? ` (${ble.name})` : ""}. Turn it on, then connect.</p>
        <button onClick={() => connectScale()} disabled={ble.state === "connecting"}
          className="flex h-12 items-center justify-center gap-2 rounded-md bg-[var(--ink)] px-4 text-base font-semibold text-[var(--paper)] active:scale-[0.98] disabled:opacity-60">
          {ble.state === "connecting" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bluetooth className="h-5 w-5" />}
          {ble.state === "connecting" ? "Connecting…" : "Connect the scale"}
        </button>
        {ble.error && <p className="text-sm text-[var(--stop)]">Couldn&apos;t connect: {ble.error}.</p>}
        <a href="/bluetooth#scale" className="text-sm text-[var(--accent)] underline">Use the machine&apos;s scale instead (Setup)</a>
      </div>
    );
  }
  if (!connected && weight == null) {
    return <p className="flex items-center gap-2 py-10 text-base text-[var(--ink)]/75"><Loader2 className="h-5 w-5 animate-spin" />Reaching the machine&apos;s scale…</p>;
  }

  if (stage === "setup") {
    return (
      <div className="grid gap-4 sm:max-w-xl">
        <div className="grid gap-1 text-sm">
          <label htmlFor="po-coffee">Coffee</label>
          <div className="flex gap-1.5">
            <input id="po-coffee" className={`${input} min-w-0 flex-1`} value={setup.coffee} onChange={(e) => editSetup({ coffee: e.target.value })} placeholder="Which coffee?" />
            {/* Every recent coffee, whatever is typed (the browser's own list hides the ones that don't match) */}
            <button type="button" aria-label="Recent coffees" onClick={() => setBeansOpen(true)}
              className="flex w-12 shrink-0 items-center justify-center rounded-md border border-[var(--ink)]/25 active:scale-95">
              <ChevronDown className="h-5 w-5" />
            </button>
          </div>
          {beansOpen && <CoffeeSheet beans={beans} current={setup.coffee} onClose={() => setBeansOpen(false)} onPick={(b) => editSetup({ coffee: b })} />}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm">Grinder<input className={input} list="po-grinders" value={setup.grinder} onChange={(e) => editSetup({ grinder: e.target.value })} placeholder="e.g. Comandante" /></label>
          <datalist id="po-grinders">{picks.grinder.map((v) => <option key={v} value={v} />)}</datalist>
          <label className="grid gap-1 text-sm">Grind setting<input className={input} value={setup.grind} onChange={(e) => editSetup({ grind: e.target.value })} placeholder="e.g. 24 clicks" /></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm">Brewer<input className={input} list="po-brewers" value={setup.brewer} onChange={(e) => editSetup({ brewer: e.target.value })} placeholder="e.g. Hario V60 02" /></label>
          <label className="grid gap-1 text-sm">Filter<input className={input} list="po-filters" value={setup.filter} onChange={(e) => editSetup({ filter: e.target.value })} placeholder="e.g. Cafec Abaca" /></label>
          <datalist id="po-brewers">{picks.brewer.map((v) => <option key={v} value={v} />)}</datalist>
          <datalist id="po-filters">{picks.filter.map((v) => <option key={v} value={v} />)}</datalist>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {waters.length ? (
            <label className="grid gap-1 text-sm">Water
              <select className={input} value={setup.waterId || currentWaterId() || ""} onChange={(e) => editSetup({ waterId: e.target.value })}>
                <option value="">Not set</option>
                {waters.map((w) => <option key={w.id} value={w.id}>{waterText(w)}</option>)}
              </select>
            </label>
          ) : (
            <label className="grid gap-1 text-sm">Water
              <input className={input} value={setup.water} onChange={(e) => editSetup({ water: e.target.value })} placeholder="e.g. GH 60 / KH 40" />
              <a href="/water" className="text-xs text-[var(--accent)] underline">or add your water recipes</a>
            </label>
          )}
          <label className="grid gap-1 text-sm">Water temperature, °C{kettleTemp != null ? ` · kettle now ${kettleTemp}°` : ""}
            <input className={input} type="number" inputMode="numeric" value={setup.temperature} onChange={(e) => editSetup({ temperature: Number(e.target.value) })} />
          </label>
        </div>
        {/* A saved server skips weighing it at every brew */}
        <div className="grid gap-1 text-sm">
          <span>Server, the jug the coffee drips into <span className="text-[var(--ink)]/60">· weigh it once to get the drink&apos;s weight (the brewer is never weighed)</span></span>
          <div className="flex gap-2">
            <select className={input} value={server ? server.id : ""} aria-label="Server"
              onChange={(e) => {
                if (e.target.value === "__new") { setNewZero(null); setNewName(""); setStage("newServer"); return; }
                editSetup({ serverId: e.target.value });
              }}>
              <option value="">Not saved: the drink isn&apos;t weighed</option>
              {servers.map((sv) => <option key={sv.id} value={sv.id}>{sv.name} · {sv.grams.toFixed(0)} g</option>)}
              <option value="__new">+ Weigh a new server…</option>
            </select>
            {server && (
              <button type="button" className={ghost} aria-label={`Forget ${server.name}`}
                onClick={() => { if (window.confirm(`Forget the server "${server.name}"?`)) { setServers(deleteServer(server.id)); editSetup({ serverId: "" }); } }}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <div className="grid gap-2">
          <p className="text-sm">How to brew</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <ModeCard active={!setup.recipeId} title="Free pour" text="Pour your way: the pours are found from the weight." onClick={() => editSetup({ recipeId: "" })} />
            {recipes.map((r) => (
              <ModeCard key={r.id} active={setup.recipeId === r.id} title={r.name}
                text={`${r.dose} g · 1:${recipeRatio(r).toFixed(1)} · ${r.pours.length} pour${r.pours.length > 1 ? "s" : ""} · ${r.temperature} °C${r.valve ? ` · valve, steep to ${fmtClock(r.valve.openAt)}` : ""}`}
                onClick={() => editSetup({ recipeId: r.id, temperature: r.temperature })} />
            ))}
          </div>
        </div>
        <button className={primary} onClick={() => {
          // The scale is empty now: the page's zero. A saved server's weight is added, so its step is skipped
          setPlateaus([raw]); setTypedDose("");
          setServer0(server ? raw + server.grams : 0); setEmpty0(raw - offset); setStage("prep");
        }}>Weigh and brew</button>
        <p className="-mt-2 text-sm text-[var(--ink)]/65">Start with the scale empty: the page zeroes itself (nothing is sent to the machine).</p>
      </div>
    );
  }

  if (stage === "newServer") {
    const grams = newZero != null ? raw - newZero : 0;
    return (
      <div className="grid gap-4 sm:max-w-xl">
        <p className="text-xs uppercase tracking-wider text-[var(--ink)]/65">New server</p>
        <h2 className="text-2xl font-bold">{newZero == null ? "Empty the scale" : "Put the empty server on the scale, without the brewer"}</h2>
        <p className="text-6xl font-extrabold tabular-nums tracking-tight">{newZero == null ? "0.0" : grams.toFixed(1)}<span className="ml-2 text-2xl text-[var(--ink)]/60">g{newZero == null ? "" : " server"}</span></p>
        <p className={`w-fit rounded-full px-3 py-1 text-base font-semibold ${stable ? "bg-[var(--good)] text-[var(--paper)]" : "bg-[var(--ink)]/10 text-[var(--ink)]/75"}`}>{stable ? "Steady" : "Waiting for a steady reading…"}</p>
        {newZero != null && (
          <label className="grid gap-1 text-sm">Name
            <input className={input} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Hario 600 ml" />
          </label>
        )}
        <div className="flex gap-2">
          <button className={ghost} onClick={() => { setNewZero(null); setStage("setup"); }}>Cancel</button>
          {newZero == null ? (
            <button className={`${primary} flex-1`} disabled={!stable} onClick={() => setNewZero(raw)}>The scale is empty</button>
          ) : (
            <button className={`${primary} flex-1`} disabled={!stable || grams < 20 || !newName.trim()}
              onClick={() => {
                const { list, server: s } = addServer(newName, grams);
                setServers(list); editSetup({ serverId: s.id }); setNewZero(null); setNewName(""); setStage("setup");
              }}>Save server</button>
          )}
        </div>
        <p className="text-sm text-[var(--ink)]/65">Nothing is sent to the machine: the page keeps its own zero.</p>
      </div>
    );
  }

  if (stage === "prep") {
    // The coffee: from where the weight last started rising to now. Coffee spooned in with pauses
    // leaves steady readings on the way up, so walk back while each one is lower than the next
    // (the rinse draining and the server being emptied only ever take weight off)
    // (the steady reading of now is `raw` itself)
    const ps = [...(plateaus.length && Math.abs(plateaus[plateaus.length - 1] - raw) <= 1 ? plateaus.slice(0, -1) : plateaus), raw];
    let k = ps.length - 1;
    while (k > 0 && ps[k] - ps[k - 1] > 1 && raw - ps[k - 1] <= 80) k--;
    // Tared by hand: the coffee is what came after the tap
    const before = tareAt != null ? tareAt : k < ps.length - 1 ? ps[k] : undefined;
    const coffee = before != null && raw - before >= MIN_DOSE && raw - before <= 80 ? raw - before : null;
    const typed = Number(typedDose.replace(",", "."));
    const start = () => {
      const d = typed >= MIN_DOSE ? typed : Math.round((coffee ?? 0) * 10) / 10;
      setDose(d);
      // The rinsed brewer, for telling when it's lifted at the end (a usual one when the server isn't known)
      setBrewer(server && before != null ? Math.max(0, before - server0) : 150);
      setZero(raw); setDet(newDetector()); setAll([]); setStage("ready");
    };
    return (
      <div className="grid gap-4 sm:max-w-xl">
        <h2 className="text-2xl font-bold">
          {server ? `${server.name}, brewer and filter on the scale.` : "Server, brewer and filter on the scale."} Rinse, empty the server, add the coffee
        </h2>
        {coffee != null
          ? <p className="text-6xl font-extrabold tabular-nums tracking-tight">{coffee.toFixed(1)}<span className="ml-2 text-2xl text-[var(--ink)]/60">g coffee</span></p>
          : <p className="text-lg text-[var(--ink)]/75">The coffee is weighed when you pour it in.</p>}
        <div className="flex items-center gap-3">
          <p className="text-sm tabular-nums text-[var(--ink)]/65">Scale now: {(Math.abs(raw - (tareAt ?? 0)) < 0.05 ? 0 : raw - (tareAt ?? 0)).toFixed(1)} g{stable ? "" : " · settling…"}</p>
          {/* Habit from every coffee scale: zeroes this page only, the machine's scale is left alone */}
          <button className={`${ghost} min-h-11 px-5`} onClick={() => setTareAt(raw)}>Tare</button>
        </div>
        <label className="grid gap-1 text-sm">Weighed it elsewhere? Type the dose (g)
          <input className={`${input} sm:max-w-[10rem]`} inputMode="decimal" value={typedDose} onChange={(e) => setTypedDose(e.target.value)} placeholder="e.g. 15" />
        </label>
        <div className="flex gap-2">
          <button className={ghost} onClick={() => { setTareAt(null); setStage("setup"); }}>Back</button>
          <button className={`${primary} flex-1`} onClick={start} disabled={!(typed >= MIN_DOSE || (stable && coffee != null))}>Ready to pour</button>
        </div>
        <p className="text-sm text-[var(--ink)]/65">Nothing is sent to the machine: this page keeps its own zero.</p>
      </div>
    );
  }

  if (stage === "ready" || stage === "brewing" || stage === "lift") {
    const last = det.pours[det.pours.length - 1];
    return (
      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(220px,320px)]">
        <div className="grid content-start gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-6xl font-extrabold tabular-nums tracking-tight">{fmtClock(clock)}</p>
              <p className="text-sm text-[var(--ink)]/70">{setup.coffee || "Coffee"} · {dose} g{recipe ? ` · ${recipe.name}` : " · free pour"}</p>
            </div>
            {/* Phone: the scene sits small beside the clock, everything else uses the full width */}
            <div className="h-24 w-20 shrink-0 lg:hidden">
              <PourScene pouring={det.pouring} dripping={stage === "brewing" && !det.pouring && !(hasValve && valveClosedAt != null && valveOpenedAt == null)} water={Math.max(0, water)} target={target} kettleTemp={kettleTemp} />
            </div>
          </div>
          {busy && <Cue tone="warn" text="The machine is brewing or heating: its scale belongs to the shot. Pour-over is paused." />}
          {scaleQuiet && <Cue tone="warn" text="Scale not responding: reconnecting… The clock keeps running." />}
          {zeroed && !(poured > 20 && !det.pouring) && (
            <div className="grid gap-2 rounded-lg bg-[var(--warn)]/15 p-3">
              <p className="text-lg font-semibold">The scale reads 0: was it tared, or was everything lifted?</p>
              <div className="flex flex-wrap items-center gap-2">
                <button className={primary} onClick={undoTare}>It was tared: carry on</button>
                <span className="text-sm text-[var(--ink)]/70">Lifted? Put it all back.</span>
              </div>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Big label="Water" value={`${Math.max(0, water).toFixed(0)} g`} sub={target ? `of ${target} g` : null} />
            <Big label="Ratio" value={ratioText(Math.max(0, water), dose)} sub={target ? `aim ${ratioText(target, dose)}` : null} />
            <Big label="Flow" value={`${Math.max(0, flow).toFixed(1)} g/s`} sub={g?.phase === "pour" ? `aim ${g.flow.toFixed(1)}` : null} />
          </div>
          {stage === "ready" && <Cue tone="info" text={recipe ? `Start the first pour: ${recipe.pours[0].grams} g. The clock starts with it.` : "Start pouring: the clock starts with the first pour."} />}
          {stage === "lift" && emptyAt != null && liftSince == null ? (
            <div className="grid gap-2 rounded-lg bg-[var(--accent)]/15 p-3">
              <p className="text-lg font-semibold">
                {server ? `Put the ${server.name} back on the scale to weigh the drink.` : "Put the jar back: with no saved jar, the drink is typed on the next screen."}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-[var(--ink)]/70">Nothing was lifted?</span>
                <button className={ghost} onClick={() => { undoTare(); setEmptyAt(null); setEndAt(null); setStage("brewing"); }}>It was tared: carry on</button>
              </div>
            </div>
          ) : stage === "lift" && (liftOdd == null
            ? <Cue tone="info" text="Brewer off the server: weighing the drink in a moment. Swirling? Put it back and the brew carries on." />
            : <Cue tone="warn" text={`Couldn't weigh the drink: the server reads ${liftOdd} g, not a drink of this brew (was something on the scale when the server was picked?). Finish and type it.`} />)}
          {g?.valve && (g.valve.action === "close"
            ? <Cue tone="go" blink={g.valve.inS <= 5} text={g.valve.inS > 0.5 ? `Close the valve in ${Math.ceil(g.valve.inS)} s` : "Close the valve now"} />
            : valveClosedAt != null && <Cue tone={g.valve.inS <= 5 ? "go" : "info"} blink={g.valve.inS <= 5}
              text={g.valve.inS > 0.5 ? `Steeping, valve closed · open it in ${fmtClock(g.valve.inS)}` : "Open the valve now"} />)}
          {g && g.phase === "wait" && <Cue tone={g.startsIn <= 5 ? "go" : "info"} blink={g.startsIn <= 5}
            text={`${prevAction(recipe!, g.index)}Pour ${g.index + 1} of ${recipe!.pours.length} in ${Math.ceil(g.startsIn)} s · up to ${g.stopAt} g`} />}
          {g && g.phase === "pour" && <Cue tone="go" text={`Pour ${g.index + 1} of ${recipe!.pours.length}: up to ${g.stopAt} g · ${Math.max(0, g.stopAt - water).toFixed(0)} g to go`} />}
          {g && g.phase === "done" && <Cue tone="info" text={`${prevAction(recipe!, recipe!.pours.length)}All poured. Tap "Bed drained" when the water is through, then lift the brewer.`} />}
          {!recipe && stage === "brewing" && (
            <Cue tone="info" text={det.pouring ? `Pour ${det.pours.length}…` : `Waiting${last ? ` · ${det.pours.length} pour${det.pours.length > 1 ? "s" : ""} so far` : ""}. Lift the brewer when done.`} />
          )}
          <PourRail pours={det.pours} recipe={recipe} clock={clock} />
          {det.t0 != null && (
            <BrewCurve live curve={thinCurve(all, det.t0).filter(([t]) => t <= clock)} pours={det.pours}
              tEnd={Math.max(clock + 20, ...(recipe?.pours.map((p) => p.at + p.seconds + 20) ?? []))}
              target={recipe ? planSteps(recipe) : undefined} />
          )}
          {stage === "brewing" && hasValve && valveOpenedAt == null && (
            // The scale can't see the valve (the water only moves from the brewer to the server): a tap marks it
            <button className={`${btn} min-h-14 w-full border-2 border-[var(--accent)] text-lg`}
              onClick={() => (valveClosedAt == null ? setValveClosedAt(Math.round(clock)) : setValveOpenedAt(Math.round(clock)))}>
              {valveClosedAt == null ? "Valve closed" : `Valve opened · steeping since ${fmtClock(valveClosedAt)}`}
            </button>
          )}
          {stage === "brewing" && det.pours.length > 0 && !det.pouring && (hasValve ? valveOpenedAt != null : true) && (
            <button className={`${btn} min-h-14 w-full border-2 border-[var(--ink)] text-lg`} onClick={() => setDrainedAt(Math.round(clock))}>
              {drainedAt != null ? `Bed drained at ${fmtClock(drainedAt)} · tap again to change` : "Bed drained"}
            </button>
          )}
          {/* Drip assist: the water pauses while it goes on or off, its weight is set aside, then Resume */}
          {(stage === "brewing" || stage === "ready") && assistPause && (() => {
            const delta = assistPause.kind === "add" ? raw - assistPause.before : assistPause.before - raw;
            const ok = stable && delta > 10;
            return (
              <div className="grid gap-2 rounded-lg border-2 border-[var(--accent)] p-3">
                <p className="text-lg font-semibold">
                  {assistPause.kind === "add" ? "Put the drip assist on" : "Take the drip assist off"}
                  {ok ? ` · ${delta.toFixed(0)} g` : ""}
                </p>
                <p className="text-sm text-[var(--ink)]/70">The water count is paused; the clock keeps running.</p>
                <div className="flex gap-2">
                  <button className={ghost} onClick={() => { setAssistPause(null); setRecent([]); }}>Cancel</button>
                  <button className={`${primary} flex-1`} disabled={!ok} onClick={() => {
                    // Its weight leaves (or comes back to) every reading, so the water carries on where it was
                    setOffset((o) => (assistPause.kind === "add" ? o - delta : o + delta));
                    setAssist(assistPause.kind === "add" ? delta : null);
                    setAssistPause(null); setRecent([]);
                  }}>Resume brew</button>
                </div>
              </div>
            );
          })()}
          {/* Before the bloom (ready) or between pours */}
          {(stage === "brewing" || stage === "ready") && !assistPause && !det.pouring && (
            <button className={`${ghost} w-full`} onClick={() => setAssistPause({ kind: assist == null ? "add" : "remove", before: raw })}>
              {assist == null ? "Add drip assist" : `Remove drip assist (${assist.toFixed(0)} g)`}
            </button>
          )}
          <div className="flex justify-between gap-2">
            {stage === "brewing" && <button className={`${primary} flex-1`} onClick={finishNow}>Finish without lifting</button>}
            {/* Lifted: it finishes by itself once the drink is weighed; this one never leaves it stuck */}
            {stage === "lift" && <button className={`${primary} flex-1`} onClick={() => { setDrink(null); setStage("result"); }}>Finish: type the drink</button>}
            <button className={`${ghost} ml-auto`} onClick={cancel}>Cancel brew</button>
          </div>
        </div>
        <div className="hidden h-96 self-start lg:block">
          <PourScene pouring={det.pouring} dripping={stage === "brewing" && !det.pouring && !(hasValve && valveClosedAt != null && valveOpenedAt == null)} water={Math.max(0, water)} target={target} kettleTemp={kettleTemp} />
        </div>
      </div>
    );
  }

  // Result
  return (
    <ResultForm
      base={{
        coffee: setup.coffee, dose, grinder: setup.grinder || undefined, grind: setup.grind || undefined,
        temperature: setup.temperature, recipe: recipe?.name, pours: det.pours,
        curve: det.t0 != null ? thinCurve(all, det.t0).filter(([t]) => t <= clock) : [], water: Math.round(poured * 10) / 10, drink,
        seconds: Math.round(clock),
        ...(drainedAt != null ? { drained: drainedAt } : {}),
        ...(kettleAtStart != null ? { kettleTemp: kettleAtStart } : {}),
        ...(valveClosedAt != null ? { valveClosedAt } : {}),
        ...(valveOpenedAt != null ? { valveOpenedAt } : {}),
        ...(setup.brewer.trim() ? { brewer: setup.brewer.trim() } : {}),
        ...(setup.filter.trim() ? { filter: setup.filter.trim() } : {}),
        ...(() => {
          const w = waterById(setup.waterId || currentWaterId(), waters);
          return w ? { waterId: w.id, waterNote: waterText(w) } : setup.water.trim() ? { waterNote: setup.water.trim() } : {};
        })(),
      }}
      plan={recipe ? planSteps(recipe) : undefined}
      past={loadBrews().filter((o) => o.tds && o.ey != null && sameCoffeeName(o.coffee, setup.coffee)).map((o) => ({ tds: o.tds!, ey: o.ey! }))}
      onResume={resume}
      onCancel={reset}
      onSave={(b) => { onSaved(saveBrew(b)); reset(); }}
    />
  );
}

/** "Steeped 1:45 (valve closed 0:00 → 1:45), drained 0:50 after opening" */
function steepText(b: { valveClosedAt?: number; valveOpenedAt?: number; drained?: number }): string {
  if (b.valveClosedAt == null) return "";
  if (b.valveOpenedAt == null) return `Valve closed at ${fmtClock(b.valveClosedAt)}, opening not marked`;
  const steep = `Steeped ${fmtClock(b.valveOpenedAt - b.valveClosedAt)} (valve closed ${fmtClock(b.valveClosedAt)} → opened ${fmtClock(b.valveOpenedAt)})`;
  return b.drained != null && b.drained > b.valveOpenedAt ? `${steep}, drained ${fmtClock(b.drained - b.valveOpenedAt)} after opening` : steep;
}

/** "Swirl the brewer. " after the pour before `index`, when the recipe asks for it */
function prevAction(r: PourRecipe, index: number): string {
  const a = r.pours[index - 1]?.then;
  return a === "swirl" ? "Swirl the brewer. " : a === "stir" ? "Stir the bed gently. " : "";
}

/** The recipe as [s, g of water] points: flat while waiting, rising during each pour */
function planSteps(r: PourRecipe): [number, number][] {
  const pts: [number, number][] = [[0, 0]];
  let total = 0;
  for (const p of r.pours) {
    pts.push([p.at, total]);
    total += p.grams;
    pts.push([p.at + p.seconds, total]);
  }
  return pts;
}

function ModeCard({ active, title, text, onClick }: { active: boolean; title: string; text: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active} className={`rounded-lg border p-3 text-left ${active ? "border-[var(--primary)] bg-[var(--primary)]/15" : "border-[var(--ink)]/20"}`}>
      <p className="font-semibold">{title}</p>
      <p className="text-sm text-[var(--ink)]/70">{text}</p>
    </button>
  );
}

function Big({ label, value, sub }: { label: string; value: string; sub: string | null }) {
  return (
    <div className="border-t-2 border-[var(--ink)] pt-1.5">
      <p className="text-sm uppercase tracking-wider text-[var(--ink)]/70">{label}</p>
      <p className="text-2xl font-extrabold tabular-nums sm:text-3xl">{value}</p>
      {sub && <p className="text-sm tabular-nums text-[var(--ink)]/70">{sub}</p>}
    </div>
  );
}

function Cue({ text, tone, blink }: { text: string; tone: "info" | "go" | "warn"; blink?: boolean }) {
  const look = tone === "go" ? "bg-[var(--primary)] text-[var(--on-primary)]" : tone === "warn" ? "bg-[var(--warn)]/20 border border-[var(--warn)]" : "bg-[var(--ink)]/[0.06]";
  return (
    <p role={tone === "warn" ? "alert" : undefined} className={`rounded-lg px-4 py-3 text-lg font-semibold ${look} ${blink ? "motion-safe:animate-pulse" : ""}`}>
      {text}
    </p>
  );
}

/** The pours on a time line: done ones solid, the recipe's planned ones outlined */
function PourRail({ pours, recipe, clock }: { pours: Detector["pours"]; recipe: PourRecipe | null; clock: number }) {
  const span = Math.max(60, clock + 15, ...(recipe?.pours.map((p) => p.at + p.seconds + 15) ?? []));
  const x = (s: number) => `${(s / span) * 100}%`;
  return (
    <div className="relative h-10 rounded-md bg-[var(--ink)]/[0.05]">
      {recipe?.pours.map((p, i) => (
        <div key={`r${i}`} className="absolute inset-y-1 rounded border-2 border-dashed border-[var(--ink)]/35" style={{ left: x(p.at), width: x(p.seconds) }} />
      ))}
      {pours.map((p, i) => (
        <div key={i} className="absolute inset-y-2 rounded bg-[var(--accent)]" style={{ left: x(p.start), width: x(Math.max(1, (p.end ?? clock) - p.start)) }} />
      ))}
      <div className="absolute inset-y-0 w-0.5 bg-[var(--ink)]" style={{ left: x(clock) }} />
    </div>
  );
}

// ── Result ──────────────────────────────────────────────────

type BrewBase = Omit<PourBrew, "id" | "at" | "tds" | "ey" | "face" | "compass" | "notes">;

const sameCoffeeName = (a: string, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Filter target (lib/brew-control.ts): its extraction and strength ranges */
const FILTER_EY = FILTER_TARGET.ey;
const FILTER_TDS = FILTER_TARGET.tds;

function ResultForm({ base, plan, past = [], onSave, onCancel, onResume }: {
  base: BrewBase;
  plan?: [number, number][];
  /** This coffee's earlier measured brews, newest first */
  past?: { tds: number; ey: number }[];
  onSave: (b: PourBrew) => void;
  onCancel: () => void;
  onResume: () => void;
}) {
  const [drinkText, setDrinkText] = useState(base.drink != null ? String(base.drink) : "");
  const [bypassText, setBypassText] = useState("");
  const [tdsText, setTdsText] = useState("");
  const [face, setFace] = useState<"like" | "dislike" | undefined>();
  const [compass, setCompass] = useState<CompassPoint | null>(null);
  const [dry, setDry] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { difluid, deviceTds, measuring, difluidTap } = useDifluid(setError);
  useEffect(() => { if (deviceTds) setTdsText(deviceTds.value.toFixed(2)); }, [deviceTds]); // eslint-disable-line react-hooks/set-state-in-effect

  const drink = Number(drinkText.replace(",", ".")) || null;
  const bypass = Number(bypassText.replace(",", ".")) || 0;
  const tds = Number(tdsText.replace(",", ".")) || null;
  // TDS read after the bypass was added: the extraction is on the whole cup
  const ey = tds && drink ? extractionYield(tds, drink + bypass, base.dose) : null;
  const time = base.drained ?? base.seconds;
  /** The refractometer's fields: switched on (Setup), connected, or this coffee already has readings */
  const wantsTds = getTdsPref() === "yes" || difluid === "on" || difluid === "connecting" || past.length > 0 || !!tdsText;
  const verdict = tds && ey != null ? [
    ey < FILTER_EY[0] ? "under-extracted" : ey > FILTER_EY[1] ? "over-extracted" : "extraction in range",
    tds < FILTER_TDS[0] ? "weak" : tds > FILTER_TDS[1] ? "strong" : "strength in range",
  ].join(" · ") : null;

  return (
    <div className="grid gap-4 sm:max-w-xl">
      <h2 className="text-2xl font-bold">Brew done</h2>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Big label={base.drained != null ? "Drained at" : "Time"} value={fmtClock(time)} sub={`${base.pours.length} pour${base.pours.length === 1 ? "" : "s"}`} />
        <Big label="Water" value={`${base.water.toFixed(0)} g`} sub={ratioText(base.water, base.dose)} />
        <Big label="Drink" value={drink ? `${drink.toFixed(0)} g` : "—"} sub={drink ? `${(base.water - drink).toFixed(0)} g kept by the bed` : null} />
      </div>
      {base.kettleTemp != null && <p className="text-sm text-[var(--ink)]/70">Kettle read {base.kettleTemp}° when the first pour began.</p>}
      {base.valveClosedAt != null && <p className="text-sm text-[var(--ink)]/70">{steepText(base)}</p>}
      {base.curve.length > 3 && <BrewCurve curve={base.curve} pours={base.pours} target={plan} />}
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-sm">Drink before bypass (g){base.drink == null ? ": weigh the server, or type it" : ""}
          <input className={input} inputMode="decimal" value={drinkText} onChange={(e) => setDrinkText(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">Bypass water added (g)
          <input className={input} inputMode="decimal" value={bypassText} onChange={(e) => setBypassText(e.target.value)} placeholder="0" />
        </label>
      </div>
      {wantsTds && <>
      <p className="rounded-md bg-[var(--ink)]/[0.05] p-3 text-sm">
        Before measuring: swirl the server well (the first drops are much stronger), take the sample from the middle and let it cool to room temperature. Same way every time.
      </p>
      <div className="grid grid-cols-[1fr_auto] items-end gap-2">
        <label className="grid gap-1 text-sm">TDS (%)
          <input className={input} inputMode="decimal" value={tdsText} onChange={(e) => setTdsText(e.target.value)} placeholder="e.g. 1.35" />
        </label>
        <button className={ghost} onClick={difluidTap}>
          <span className="inline-flex items-center gap-1.5"><Bluetooth className="h-4 w-4" />{difluid === "on" ? (measuring ? "Measuring…" : "Measure") : difluid === "connecting" ? "Connecting…" : "DiFluid"}</span>
        </button>
      </div>
      {ey != null && (
        <p className="text-base">Extraction yield <b>{ey.toFixed(1)}%</b>{verdict ? <> · <span className="text-[var(--ink)]/80">{verdict}</span></> : null}
          <span className="block text-sm text-[var(--ink)]/65">Filter target: extraction {FILTER_EY[0]}–{FILTER_EY[1]}%, strength {FILTER_TDS[0]}–{FILTER_TDS[1]}% TDS.</span>
        </p>
      )}
      {(tds && ey != null) || past.length ? (
        <div className="sm:max-w-md">
          <BrewChart filter target={FILTER_TARGET} shot={tds && ey != null ? { tds, ey } : null} past={past}
            ratio={drink ? (drink + bypass) / base.dose : undefined}
            bypass={drink ? { drink: drink + bypass, dose: base.dose } : undefined} bypassAdded={bypass} />
        </div>
      ) : null}
      {/* What the dot means and what to try next: changes with the taste marked below */}
      {tds && ey != null && (
        <BrewReadingNote point={{ tds, ey }} target={FILTER_TARGET} drink={drink ? drink + bypass : null} bypass={bypass}
          previous={past[0] ?? null} face={face ?? null} />
      )}
      </>}
      {error && <p className="text-sm text-[var(--bad)]">{error}</p>}
      <div className="flex gap-2" role="radiogroup" aria-label="Verdict">
        <button role="radio" aria-checked={face === "like"} aria-label="Liked" className={`${ghost} min-h-14 flex-1 ${face === "like" ? "border-[var(--good)] bg-[var(--good)]/15" : ""}`} onClick={() => setFace(face === "like" ? undefined : "like")}><ThumbsUp className="mx-auto h-7 w-7" /></button>
        <button role="radio" aria-checked={face === "dislike"} aria-label="Disliked" className={`${ghost} min-h-14 flex-1 ${face === "dislike" ? "border-[var(--bad)] bg-[var(--bad)]/15" : ""}`} onClick={() => setFace(face === "dislike" ? undefined : "dislike")}><ThumbsDown className="mx-auto h-7 w-7" /></button>
      </div>
      <div className="grid justify-items-center gap-2">
        <TasteCompass value={compass} onChange={setCompass} size={220} />
        <p className="text-sm text-[var(--ink)]/70">{compass ? compassText(compassTaste(compass), compassBody(compass)) : "Tap where the taste sits (sour ↔ bitter, weak ↔ strong)"}</p>
        <label className="flex min-h-11 items-center gap-3 text-base">
          <input type="checkbox" className="h-6 w-6" checked={dry} onChange={(e) => setDry(e.target.checked)} />
          Dry or astringent finish (fines, channelling or too much agitation; not the same as bitter)
        </label>
      </div>
      <label className="grid gap-1 text-sm">Notes<textarea className={input} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button className={ghost} onClick={() => { if (window.confirm("Discard this brew? The TDS, taste and notes won't be saved.")) onCancel(); }}>Discard</button>
        <button className={ghost} onClick={onResume}>Back to the brew</button>
        <button className={`${primary} flex-1`} onClick={() => onSave({
          ...base, id: crypto.randomUUID(), at: Date.now(), drink,
          ...(bypass > 0 ? { bypass } : {}),
          ...(tds ? { tds } : {}), ...(ey != null ? { ey } : {}), ...(face ? { face } : {}),
          ...(compass ? { compass } : {}), ...(dry ? { dry } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}),
        })}>Save brew</button>
      </div>
    </div>
  );
}

// ── History ─────────────────────────────────────────────────

function HistoryTab({ brews, onDelete }: { brews: PourBrew[]; onDelete: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!brews.length) return <p className="py-8 text-base text-[var(--ink)]/70">No pour-over saved yet. They are kept apart from the espresso shots.</p>;
  return (
    <ol className="grid gap-2">
      {brews.map((b) => (
        <li key={b.id} className="rounded-lg border border-[var(--ink)]/15">
          <button className="w-full p-3 text-left" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="font-semibold">{b.coffee || "Coffee"}{b.face === "like" ? " · liked" : b.face === "dislike" ? " · disliked" : ""}</p>
              <p className="text-sm text-[var(--ink)]/65">{new Date(b.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</p>
            </div>
            <p className="text-sm tabular-nums text-[var(--ink)]/75">
              {b.dose} g → {b.water.toFixed(0)} g water ({ratioText(b.water, b.dose)}){b.drink ? ` · ${b.drink.toFixed(0)} g drink` : ""} · {fmtClock(b.drained ?? b.seconds)}{b.drained != null ? " drained" : ""}
              {b.tds ? ` · TDS ${b.tds.toFixed(2)}%` : ""}{b.ey ? ` · EY ${b.ey.toFixed(1)}%` : ""}
            </p>
          </button>
          {open === b.id && (
            <div className="grid gap-2 border-t border-[var(--ink)]/10 p-3 text-sm">
              {b.curve.length > 3 && <BrewCurve curve={b.curve} pours={b.pours} />}
              {b.tds && b.ey != null && (
                // Tablet: the chart and its reading side by side, so the chart isn't left alone in half the card
                <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
                  {(() => {
                    const earlier = brews.filter((o) => o.id !== b.id && o.at < b.at && o.tds && o.ey != null && sameCoffeeName(o.coffee, b.coffee)).map((o) => ({ tds: o.tds!, ey: o.ey! }));
                    const total = b.drink ? b.drink + (b.bypass ?? 0) : null;
                    return <>
                      <BrewChart filter target={FILTER_TARGET} shot={{ tds: b.tds!, ey: b.ey! }} past={earlier}
                        ratio={total ? total / b.dose : undefined}
                        bypass={total ? { drink: total, dose: b.dose } : undefined} bypassAdded={b.bypass ?? 0} />
                      <div>
                        <BrewReadingNote point={{ tds: b.tds!, ey: b.ey! }} target={FILTER_TARGET} drink={total} bypass={b.bypass ?? 0}
                          previous={earlier[0] ?? null} face={b.face ?? null} />
                      </div>
                    </>;
                  })()}
                </div>
              )}
              <p>{[b.recipe ?? "Free pour", b.brewer, b.filter, b.grinder && `${b.grinder}${b.grind ? ` ${b.grind}` : ""}`,
                b.temperature && `${b.temperature} °C set`, b.kettleTemp != null && `kettle ${b.kettleTemp}°`, b.waterNote && `water ${b.waterNote}`,
                b.bypass && `bypass ${b.bypass} g`, `${b.pours.length} pours`, b.valveClosedAt != null && steepText(b)].filter(Boolean).join(" · ")}</p>
              {(b.compass || b.dry) && <p>Taste: {[b.compass && compassText(compassTaste(b.compass), compassBody(b.compass)), b.dry && "dry finish"].filter(Boolean).join(" · ")}</p>}
              {b.notes && <p className="whitespace-pre-wrap">{b.notes}</p>}
              {/* AI review of this brew, with up to 5 earlier brews of the same coffee */}
              {(() => {
                const earlier = brews.filter((o) => o.id !== b.id && o.at < b.at && sameCoffeeName(o.coffee, b.coffee)).slice(0, 5);
                return (
                  <AiReviewBox noun="brew" load={() => loadBrewReview(b.id)} save={(r) => saveBrewReview(b.id, r)}
                    prompt={(language, opts) => pourReviewPrompt(b, earlier, language, opts)}
                    sends={`Sends this brew's pours, water curve, timing, drink, TDS/EY and notes${earlier.length ? `, and ${earlier.length} earlier brew${earlier.length > 1 ? "s" : ""} of this coffee side by side` : ""}.`} />
                );
              })()}
              <button className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md px-2 text-[var(--bad)]"
                onClick={() => { if (window.confirm("Delete this brew? It can't be undone.")) onDelete(b.id); }}><Trash2 className="h-5 w-5" />Delete</button>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

// ── Recipes ─────────────────────────────────────────────────

function RecipesTab({ recipes, onChange }: { recipes: PourRecipe[]; onChange: (r: PourRecipe[]) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const edit = (id: string, f: (r: PourRecipe) => PourRecipe) => onChange(recipes.map((r) => (r.id === id ? f(r) : r)));
  const editPour = (id: string, i: number, p: Partial<PourRecipe["pours"][number]>) =>
    edit(id, (x) => ({ ...x, pours: x.pours.map((q, j) => (j === i ? { ...q, ...p } : q)) }));
  const add = () => {
    const r: PourRecipe = { id: crypto.randomUUID(), name: "My recipe", dose: 15, temperature: 96, pours: [{ at: 0, grams: 45, seconds: 10, then: "swirl" }, { at: 45, grams: 195, seconds: 40 }] };
    onChange([...recipes, r]); setEditing(r.id);
  };
  const missingDefaults = DEFAULT_RECIPES.filter((d) => !recipes.some((r) => r.id === d.id));
  const num = (v: string) => Math.max(0, Number(v.replace(",", ".")) || 0);
  return (
    <div className="grid gap-3 sm:max-w-2xl">
      {recipes.map((r) => (
        <section key={r.id} className="rounded-lg border border-[var(--ink)]/15 p-3">
          <button className="w-full text-left" aria-expanded={editing === r.id} onClick={() => setEditing(editing === r.id ? null : r.id)}>
            <p className="font-semibold">{r.name}</p>
            <p className="text-sm text-[var(--ink)]/70">{r.dose} g · {recipeWater(r)} g water · 1:{recipeRatio(r).toFixed(1)} · {r.temperature} °C · {r.pours.length} pours</p>
          </button>
          {editing === r.id && (
            <div className="mt-3 grid gap-2 text-sm">
              <div className="grid grid-cols-[2fr_1fr_1fr] gap-2">
                <label className="grid gap-1">Name<input className={input} value={r.name} onChange={(e) => edit(r.id, (x) => ({ ...x, name: e.target.value }))} /></label>
                <label className="grid gap-1">Dose g<input className={input} inputMode="decimal" value={r.dose} onChange={(e) => edit(r.id, (x) => ({ ...x, dose: num(e.target.value) || 1 }))} /></label>
                <label className="grid gap-1">°C<input className={input} inputMode="numeric" value={r.temperature} onChange={(e) => edit(r.id, (x) => ({ ...x, temperature: num(e.target.value) }))} /></label>
              </div>
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="h-6 w-6" checked={!!r.valve}
                  onChange={(e) => edit(r.id, (x) => (e.target.checked ? { ...x, valve: { closeAt: 0, openAt: 120 } } : (() => { const y = { ...x }; delete y.valve; return y; })()))} />
                Valve brewer (Hario Switch): closed it steeps, open it drains
              </label>
              {r.valve && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid gap-1">Close at (s; 0: closed from the start)<input className={input} inputMode="numeric" value={r.valve.closeAt}
                    onChange={(e) => edit(r.id, (x) => ({ ...x, valve: { ...x.valve!, closeAt: num(e.target.value) } }))} /></label>
                  <label className="grid gap-1">Open at (s)<input className={input} inputMode="numeric" value={r.valve.openAt}
                    onChange={(e) => edit(r.id, (x) => ({ ...x, valve: { ...x.valve!, openAt: Math.max(num(e.target.value), x.valve!.closeAt + 5) } }))} /></label>
                  <p className="col-span-2 text-[var(--ink)]/65">All the water with the valve closed is a plain immersion. Pours before closing or after opening make it a hybrid.</p>
                </div>
              )}
              <p className="mt-1 text-sm text-[var(--ink)]/70">Each pour: start (s from the first) · grams · seconds · then</p>
              {r.pours.map((p, i) => (
                <div key={i} className="grid grid-cols-[auto_1fr_1fr_1fr_1.3fr_auto] items-center gap-2">
                  <span className="w-5 text-[var(--ink)]/70">{i + 1}</span>
                  <input aria-label={`Pour ${i + 1} start, seconds`} className={input} inputMode="numeric" value={p.at} disabled={i === 0} onChange={(e) => editPour(r.id, i, { at: num(e.target.value) })} />
                  <input aria-label={`Pour ${i + 1} water, grams`} className={input} inputMode="numeric" value={p.grams} onChange={(e) => editPour(r.id, i, { grams: num(e.target.value) })} />
                  <input aria-label={`Pour ${i + 1} length, seconds`} className={input} inputMode="numeric" value={p.seconds} onChange={(e) => editPour(r.id, i, { seconds: num(e.target.value) || 1 })} />
                  <select aria-label={`After pour ${i + 1}`} className={input} value={p.then ?? ""} onChange={(e) => editPour(r.id, i, { then: (e.target.value || undefined) as "swirl" | "stir" | undefined })}>
                    <option value="">—</option><option value="swirl">swirl</option><option value="stir">stir</option>
                  </select>
                  <button aria-label={`Remove pour ${i + 1}`} disabled={r.pours.length < 2} className="flex h-11 w-11 items-center justify-center disabled:opacity-30"
                    onClick={() => edit(r.id, (x) => ({ ...x, pours: x.pours.filter((_, j) => j !== i) }))}><Trash2 className="h-5 w-5" /></button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <button className={ghost} onClick={() => edit(r.id, (x) => { const l = x.pours[x.pours.length - 1]; return { ...x, pours: [...x.pours, { at: l.at + l.seconds + 30, grams: 50, seconds: 10 }] }; })}>
                  <span className="inline-flex items-center gap-1"><Plus className="h-4 w-4" />Pour</span>
                </button>
                <button className={`${ghost} text-[var(--bad)]`} onClick={() => { if (window.confirm(`Delete the recipe "${r.name}"?`)) { onChange(recipes.filter((x) => x.id !== r.id)); setEditing(null); } }}>Delete recipe</button>
              </div>
              <label className="grid gap-1">Notes<textarea className={input} rows={2} value={r.notes ?? ""} onChange={(e) => edit(r.id, (x) => ({ ...x, notes: e.target.value }))} /></label>
            </div>
          )}
        </section>
      ))}
      <div className="flex flex-wrap gap-2">
        <button className={primary} onClick={add}><span className="inline-flex items-center gap-1"><Plus className="h-4 w-4" />New recipe</span></button>
        {missingDefaults.length > 0 && (
          <button className={ghost} onClick={() => onChange([...recipes, ...missingDefaults])}>Add back the starting recipes ({missingDefaults.length})</button>
        )}
      </div>
      <p className="text-sm text-[var(--ink)]/65">Times count from the start of the first pour. A different dose scales each pour&apos;s water and its time, so the ratio and the flow stay.</p>
    </div>
  );
}
