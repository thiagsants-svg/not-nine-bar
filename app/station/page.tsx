"use client";

/**
 * Station — full-screen bar station for a tablet next to the machine
 * (sized for a Galaxy Tab A 10.1, ~800×1280 CSS px, either orientation).
 * Everything fits on one screen: no scrolling.
 *
 * Flow: pick profile, dose, ratio and temperature → Start heating (loads the
 * profile with that temperature and yield, unsaved; the machine then heats,
 * like the official "Start shot") → Water added / Brew when the machine waits
 * for a click (`continue`, like the dial's button). The temperature view stays
 * up from heating until the shot starts. Optional "Auto brew" (off by
 * default, not remembered) taps Brew by itself once the machine is ready.
 * Small controls match the machine's own web UI: Tare, Purge, Raise (home),
 * Preheat (toggle).
 */

import type { LiveStatus } from "@/lib/types";
import type { AutoBrew } from "@/lib/station/auto-brew";
import { ShotConsole } from "@/components/station/shot-console";
import { stageLog } from "@/lib/stage-log";
import { DEMO_PROFILE } from "@/lib/demo-shot";
import { estimateTds, eyReferences, type EyReference } from "@/lib/tds-estimate";
import { shotSummary } from "@/lib/coffee-history";
import { useEffect, useRef, useState } from "react";

const SHORT_QUERY = "(orientation: landscape) and (max-height: 640px)";
import {
  ArrowUpToLine, Droplets, Flame, Heater, Loader2, Play, Scale, Square, Wind,
} from "lucide-react";
import { ShotCharts, HeatingProgress, COLORS, type ShotPoint } from "@/components/shot-charts";
import { PressureGauge, TemperatureGauge } from "@/components/pressure-gauge";
import { ShotRating } from "@/components/shot-rating";
import { SlideToStart } from "@/components/slide-to-start";
import { MachineNotice } from "@/components/machine-notice";
import { RecentShots } from "@/components/recent-shots";
import { RecipePanel } from "@/components/station/recipe-panel";
import { CurrentReadout } from "@/components/station/current-readout";
import { HeaterReadout } from "@/components/station/heater-readout";
import { Readout, SmallButton } from "@/components/station/readout";
import { StationHeader } from "@/components/station/station-header";
import { CUP_ASPECT, EspressoGlass } from "@/components/station/espresso-glass";
import { RecipeSummary } from "@/components/station/recipe-summary";
import { PurgePiston } from "@/components/station/purge-piston";
import { InstallHint } from "@/components/station/install-hint";
import { useNewsDot } from "@/components/station/news-line";
import { mainButton } from "@/lib/station/main-button";
import { usePurgeRelease } from "@/lib/station/use-purge-release";
import { OfflineCard } from "@/components/station/offline-card";
import { getSavedHostname, saveHostname } from "@/lib/machine-ip";
import { readingsOf, type Readings } from "@/lib/station/readings";
import { applyDemo, useStationDemoPlayback } from "@/lib/station/use-station-demo";
import { profileShotCount, profileTips, TIP_SHOTS } from "@/lib/profile-tip";
import { cachedReadings, daySec, listMaintenance } from "@/lib/piston-store";
import { outlook } from "@/lib/piston";
import type { PistonDue } from "@/components/recent-shots";
import { refreshNow } from "@/lib/machine-socket";
import { dismissMachineUpdate, machineVersion, noteMachineVersion, pendingMachineUpdate, type MachineUpdate } from "@/lib/machine-update";
import { executeAction, getHistoryLight, getHistoryPicked, getMachineInfo, getSettings, listProfiles, loadProfileInline, readMachineTemps, updateSettings } from "@/lib/machine-api";
import { inScale, scaleName, waterFor } from "@/lib/temp-scale";
import { useMachineTemps } from "@/lib/use-machine-temps";
import { pickRecentShots } from "@/lib/coffee-history";
import { getSavedIp, useRequireConnection } from "@/lib/connection-store";
import { isClickToStart, isExtracting, isHeating, isIdle, isPurgeWait, isPurging, isWaitingForUser, isWaitingForWater } from "@/lib/brew-state";
import {
  type Recipe, DEFAULT_RECIPE, beverageWeight, buildShotProfile, formatRatio, loadRecipe, MAX_FINAL_WEIGHT,
  maxYieldFor, overCapacity, pickBaseProfile, saveRecipe, retractionFor, retractionMlToMm, retractionMmToMl,
  sortByMachineOrder, baseName, grindText, grinderFields, isMotto80, rememberBeans, rememberGrinder, sameCoffee,
} from "@/lib/recipe";
import { findLastShotForCoffee, logShotNotes, recentShotsForCoffee } from "@/lib/coffee-history";
import { applyPlan, clearPlan, loadPlan } from "@/lib/next-plan";
import { bluetoothSupported } from "@/lib/motto80";
import { fmt, fmtClock, statusPill, explainError, actionWord } from "@/lib/station/format";
import { useStationTheme } from "@/lib/station/use-theme";
import { useKeyboardRoom, useStationScreen } from "@/lib/station/use-station-screen";
import { useWakeLock } from "@/lib/use-wake-lock";
import { useMachineNotices } from "@/lib/station/use-machine-notices";
import { useMachineLive } from "@/lib/station/use-machine-live";
import { useGrinder } from "@/lib/station/use-grinder";
import { useDifluid } from "@/lib/station/use-difluid";
import { useShotRecord } from "@/lib/station/use-shot-record";
import { countMachine, countUse, counting, machineCounted } from "@/lib/usage";
import { currentWaterId } from "@/lib/water";
import type { ActionType, Profile } from "@/lib/types";

export default function StationPage() {
  useRequireConnection();
  useStationScreen();
  /** Keyboard up: the Station fits in what it leaves */
  const keyboard = useKeyboardRoom();

  const [targetWeight, setTargetWeight] = useState<number | null>(null);
  const [demo, setDemo] = useState(false);
  /** A phone on its side (same query as the `side:` CSS variant): the console moves right */
  const [short, setShort] = useState(false);
  /** Any screen on its side (a tablet too): with a shot on screen, the console goes right */
  const [landscape, setLandscape] = useState(false);
  /**
   * The whole Station on one screen, scaled to the device: upright, as if the
   * screen were 660 px wide (a phone ≈ 0.62); on its side and short, as if it
   * were 549 px tall (a phone ≈ 0.75); tablets 1.
   */
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const on = () => {
      const w = window.innerWidth, h = window.innerHeight;
      setFit(w < h ? Math.min(1, w / 660) : window.matchMedia(SHORT_QUERY).matches ? Math.min(1, h / 549) : 1);
    };
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  /** The right column's slot for the heating bars (phone on its side) */
  const [sideSlot, setSideSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const q = window.matchMedia(SHORT_QUERY);
    const l = window.matchMedia("(orientation: landscape)");
    const on = () => { setShort(q.matches); setLandscape(l.matches); };
    l.addEventListener("change", on);
    on();
    q.addEventListener("change", on);
    return () => { q.removeEventListener("change", on); l.removeEventListener("change", on); };
  }, []);
  const [demoEnd, setDemoEnd] = useState<ShotPoint | null>(null);
  const [demoHeat, setDemoHeat] = useState(false);
  /** /station/?demo=purge: the piston going down and back up, without the machine */
  const [demoPurge, setDemoPurge] = useState<"purge" | "home" | null>(null);
  /** The demo purge's pressure, bar */
  const [demoPressure, setDemoPressure] = useState<number | null>(null);
  const demoPurgeOn = demoPurge !== null;
  /** Grease past its interval (Stats → Piston health): one line on the idle screen */
  const [maintenanceDue, setMaintenanceDue] = useState<PistonDue | null>(null);
  /** The machine's software changed since it was last seen here: one line on the idle screen until dismissed */
  const [machineUpdate, setMachineUpdate] = useState<MachineUpdate | null>(null);
  /** /station/?demo=pour: the simulated shot still to be played, point by point */
  const [demoPour, setDemoPour] = useState<ShotPoint[] | null>(null);
  /** When Skip stage was tapped in this shot (shot clock, ms), for the console's log */
  /** The stage console under the chart; hidden, the chart takes its room (kept on this tablet) */
  const [consoleOn, setConsoleOn] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the tablet's choice once, after the page loads
    setConsoleOn(localStorage.getItem("metbarista_console") !== "off");
  }, []);
  const [skipMarks, setSkipMarks] = useState<{ first: ShotPoint | null; marks: number[] }>({ first: null, marks: [] });
  /** Auto brew: off by default and on every page load, on purpose. */
  /** Off on every page load, so a shot never starts by surprise */
  const [autoBrew, setAutoBrew] = useState<AutoBrew>("off");
  const autoBrewRef = useRef<AutoBrew>("off");
  const [busy, setBusy] = useState<ActionType | "load" | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [recipe, setRecipe] = useState<Recipe>(DEFAULT_RECIPE);
  /** Dose, ratio and temperature sent with the last Slide (the machine heats with these) */
  const [loadedParams, setLoadedParams] = useState<Pick<Recipe, "dose" | "ratio" | "temperature" | "scale"> | null>(null);
  /** The scale of every temperature set here: the dial's (lib/temp-scale.ts) */
  const temps = useMachineTemps();
  /** A coffee picked while heating: its last shots take the chart's place until the machine is ready */
  const [peekShots, setPeekShots] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Light Swiss or dark bumblebee, remembered on this device */
  const { theme, style: themeStyle, toggle: toggleTheme } = useStationTheme();
  /** When this page last sent Start heating (to tell its shots from ones started on the dial) */
  const startedAtRef = useRef(0);
  /** The machine's own retraction (mm) before the Station changed it for a shot: put back once the shot is over */
  const retractionBackRef = useRef<number | null>(null);
  /** The readouts row: the rating popup leaves it undimmed (the pressure tells when the portafilter can come off) */
  const readoutsRef = useRef<HTMLDivElement>(null);
  /** The recipe profile last loaded from here (name, water temperature), kept on this device: the heating's goal while loaded */
  const loadedRecipeRef = useRef<{ name: string; temp: number } | null>(null);
  useEffect(() => {
    try { loadedRecipeRef.current = JSON.parse(localStorage.getItem("metbarista_loaded_recipe") ?? "null"); } catch { /* none */ }
  }, []);
  const [rateTop, setRateTop] = useState(0);

  const { notices, noticeBusy, respondToNotice, onSocketNotice, showDemoNotice } = useMachineNotices(setError);
  const {
    connected, status, statusRef, preheatLeft, data, setData, grav, heatSamples, setHeatSamples,
    preShot, setTemp, setSetTemp, heatTarget, heatPool, storedHeat, elapsed, setElapsed, autoFiredRef, pistonPos, setPistonPos, settle,
  } = useMachineLive({ onNotice: onSocketNotice, setError, setBusy, setTargetWeight, autoBrewRef, startedAtRef, loadedRecipeRef, onAutoBrewUsed: () => setAutoBrew("off") });
  const { grinderLink, linkRef, connectGrinder, toggleGrinder, live: grinderLive } =
    useGrinder({ grinder: recipe.grinder, setRecipe, setError, demo });
  const { difluid, deviceTds, measuring: difluidMeasuring, noReply: difluidNoReply, difluidTap } = useDifluid(setError);
  const brewing = isExtracting(status);
  const purging = demoPurge !== null || isPurging(status);
  // The piston panel shows the pressure coming down to rest (lib/station/use-purge-release.ts)
  const pressureNow = demoPurge !== null ? demoPressure : readingsOf(status).pressure ?? null;
  const { settling, homing, releaseFrom } = usePurgeRelease({ status, purging, pressureNow, pistonPos, demoPurge });
  // Anonymous count of Stations connected to a machine today (see lib/usage.ts)
  useEffect(() => {
    if (!connected) return;
    void countUse("s");
    // Different machines: only a short code that can't be turned back into the serial (lib/usage.ts)
    if (counting() && !machineCounted()) getMachineInfo().then((m) => countMachine(m.serial)).catch(() => {});
  }, [connected]);
  const { recentShots, nextPlan, setNextPlan, rateOpen, setRateOpen, rated, showRecent, saveRating, lastFacts, lastCup, unrated, rateUnrated, skipRating } =
    useShotRecord({
      demo, profiles, recipe, brewing, data, linkRef, setError, onPlan: updateRecipe,
      // The machine is waiting for the purge tap after the shot
      purgeAsked: !brewing && isPurgeWait(status),
      // Auto purge, or a shot that ends with no purge: the rating still opens
      purging: isPurging(status),
      idle: !!status && isIdle(status),
    });

  /** This tablet's measured shots (TDS / EY in the notes), for the TDS estimate; read again after each shot */
  const [eyRefs, setEyRefs] = useState<EyReference[]>([]);
  useEffect(() => {
    if (!getSavedIp() || new URLSearchParams(window.location.search).has("demo")) return;
    let alive = true;
    getHistoryLight(300).then((h) => { if (alive) setEyRefs(eyReferences(h.map((s) => shotSummary(s)))); }).catch(() => {});
    return () => { alive = false; };
  }, [rateOpen]);


  // Grease reminder from the measured piston effort; checked again after each new shot
  const newestShot = recentShots?.[0]?.dbKey;
  useEffect(() => {
    if (!getSavedIp() || new URLSearchParams(window.location.search).has("demo")) return;
    let alive = true;
    // The piston's measured effort since the last grease (readings kept on the tablet by Stats → Piston health)
    Promise.resolve().then(() => {
      const last = listMaintenance().filter((m) => m.kind !== "descale").at(-1);
      const out = outlook(cachedReadings(), last ? daySec(last.day) : null);
      if (alive) setMaintenanceDue(out && out.status !== "ok" ? { status: out.status, change: out.change, lastDay: last?.day ?? null } : null);
    });
    return () => { alive = false; };
  }, [newestShot]);

  useEffect(() => {
    // Saved recipe lives in localStorage, read after mount to match the static HTML
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the tablet's saved recipe once, after the page loads
    setRecipe(loadRecipe());
    // /station/?demo…: an offline preview (lib/station/use-station-demo.ts)
    const demoParam = new URLSearchParams(window.location.search).get("demo");
    if (demoParam === "notice") showDemoNotice();
    if (demoParam === "rate" || demoParam === "purge-rate") setRateOpen(true);
    applyDemo(demoParam, {
      setDemo, setDemoHeat, setDemoPurge, setDemoPour, setDemoEnd, setHeatSamples, setSetTemp, setTargetWeight, setData, setElapsed,
    });
    if (!getSavedIp()) return;
    loadProfiles();

  // Runs once: the hooks' setters it calls don't change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!rateOpen) return;
    const measure = () => setRateTop(Math.round(readoutsRef.current?.getBoundingClientRect().bottom ?? 0));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [rateOpen]);



  // The ?demo=purge piston and the ?demo=pour shot, played without the machine
  useStationDemoPlayback({ demoPurgeOn, setDemoPurge, setDemoPressure, setPistonPos, demoPour, setDemoPour, setData, setElapsed, setDemoEnd });

  const baseProfile = pickBaseProfile(profiles, recipe.baseProfileId);

  /** The machine's profiles, in the dial's order (Settings → Profile order); read only */
  function loadProfiles() {
    Promise.all([listProfiles(), getSettings().catch(() => null)])
      .then(([list, settings]) => setProfiles(sortByMachineOrder(list, settings?.profile_order)))
      .catch((e) => setError(explainError(e, "Couldn't read the profiles")));
  }

  function updateRecipe(patch: Partial<Recipe>) {
    setRecipe((r) => {
      const next = { ...r, ...patch };
      saveRecipe(next);
      return next;
    });
  }

  /** Reads the dial's temperature scale again. If it was switched, the recipe's number changes and the water doesn't */
  async function syncTemps() {
    const t = await readMachineTemps();
    setRecipe((r) => {
      const next = inScale(r, t);
      if (next !== r) saveRecipe(next);
      return next;
    });
    return t;
  }

  async function run(action: ActionType) {
    if (action === "continue" && isClickToStart(statusRef.current)) {
      autoFiredRef.current = true;
    }
    setBusy(action);
    setError(null);
    try {
      const before = statusRef.current?.name;
      await executeAction(action);
      refreshNow();
      // Keep the buttons locked until the machine shows the change (or 2 s), so a second tap
      // can't send the same command again
      if (action !== "tare") {
        const t0 = Date.now();
        await new Promise<void>((done) => {
          const id = setInterval(() => {
            if (statusRef.current?.name !== before || Date.now() - t0 > 2000) { clearInterval(id); done(); }
          }, 100);
        });
      }
    } catch (e) {
      setError(explainError(e, actionWord(action)));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Start shot: load the base profile with this recipe (not saved). Like the
   * official "Start shot", loading starts the profile: it heats and waits.
   */
  async function startShot() {
    if (!baseProfile || demo || demoHeat || demoPour !== null || demoPurge !== null) return;
    setBusy("load");
    setError(null);
    try {
      // How the machine counts temperatures, read now: an update or a tap on the dial can have changed it.
      // If it can't be read nothing is sent, as the same number can mean water 12 °C cooler
      const t = await syncTemps();
      const shot = inScale(recipe, t);
      if (recipe.scale && shot.scale !== recipe.scale) {
        setError(`The dial is on ${scaleName(t)} now: ${recipe.temperature} °C became ${shot.temperature} °C. Check it, then slide again.`);
        return;
      }
      // Piston draws just the water this recipe needs (set before the profile loads)
      const ml = retractionFor(recipe);
      try {
        const current = (await getSettings()).partial_retraction;
        if (typeof current !== "number" || retractionMmToMl(current) !== ml) {
          // Remember the machine's own value (the first one, if a restore is still pending)
          if (retractionBackRef.current == null && typeof current === "number") retractionBackRef.current = current;
          await updateSettings({ partial_retraction: retractionMlToMm(ml) });
        }
      } catch (e) {
        // Not worth blocking the shot: the previous retraction stays
        setError(`Couldn't set the retraction to ${ml} ml: ${e instanceof Error ? e.message : String(e)}`);
      }
      const shotProfile = buildShotProfile(baseProfile, { ...shot, ...grinderFields(shot) }, t);
      await loadProfileInline(shotProfile);
      loadedRecipeRef.current = { name: shotProfile.name, temp: waterFor(shotProfile.temperature, t) };
      setLoadedParams({ dose: shot.dose, ratio: shot.ratio, temperature: shot.temperature, scale: shot.scale });
      setPeekShots(false);
      try { localStorage.setItem("metbarista_loaded_recipe", JSON.stringify(loadedRecipeRef.current)); } catch { /* storage blocked */ }
      rememberBeans(recipe.coffee);
      // The plan for this coffee is being brewed now; the next one is decided after tasting
      clearPlan(recipe.coffee);
      setNextPlan(null);
      rememberGrinder(recipe);
      logShotNotes(recipe.coffee, grindText(recipe));
      startedAtRef.current = Date.now();
      setTargetWeight(Math.min(MAX_FINAL_WEIGHT, beverageWeight(recipe)));
      updateRecipe({ baseProfileId: baseProfile.id });
      refreshNow();
    } catch (e) {
      setError(explainError(e, `Couldn't start ${baseProfile.name}`));
    } finally {
      setBusy(null);
    }
  }

  /** Coffee picked from the recent list: bring back its last shot (recipe, grind, time, score). */
  async function pickCoffee(name: string) {
    if (demo) return;
    // Read the grinder now: connecting needs the tap that picked the coffee
    if (isMotto80(recipe.grinder) && bluetoothSupported() && (grinderLink === "off" || grinderLink === "lost")) connectGrinder();
    try {
      // Without curves, except the coffee's last shots that the idle list shows
      const history = await getHistoryPicked(60, (light) => pickRecentShots(name, light));
      showRecent(recentShotsForCoffee(name, history, profiles));
      if (tempViewRef.current) setPeekShots(true);
      const found = findLastShotForCoffee(name, history, profiles);
      const plan = loadPlan(name);
      setNextPlan(plan);
      if (found) {
        // Last shot's recipe with what was decided after tasting it
        const next = plan ? applyPlan(found.patch, plan) : found.patch;
        // Linked to the grinder: its live settings win (the planned grind is a reminder)
        const live = grinderLive();
        const recipeOnly = { ...next };
        for (const k of ["grinder", "grindUm", "grindSetting", "feed", "rpm"] as const) delete recipeOnly[k];
        updateRecipe(live ? recipeOnly : next);
      }
    } catch (e) {
      setError(explainError(e, "Couldn't read the shot history"));
    }
  }

  const needsWater = isWaitingForWater(status);
  const waiting = isWaitingForUser(status) && !needsWater;
  const heating = isHeating(status);
  /** Temperature view (chart + gauge) from heating until Brew starts the shot. */
  const tempView = demoHeat || heating || (preShot && !isExtracting(status) && !isIdle(status));
  const idle = isIdle(status);
  const tempViewRef = useRef(false);
  tempViewRef.current = tempView;
  // The peek ends once the machine is ready (a new Slide clears it)
  const peeking = peekShots && tempView && !waiting && !needsWater;
  /** Recipe changed after the Slide: the machine still heats and brews with what was sent */
  const sent = loadedParams && inScale(loadedParams, temps);
  const changedAfterSlide = tempView && sent != null
    && (sent.dose !== recipe.dose || sent.ratio !== recipe.ratio || sent.temperature !== recipe.temperature);
  // The shot took what the Slide sent: from here on it says nothing about the next heating, which the dial can start too
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the machine's live state (an outside system)
    if (brewing) setLoadedParams(null);
  }, [brewing]);
  // Shot over (machine idle a while after the Station started it): the machine gets its own retraction back,
  // so shots started on the dial behave as the owner set them. Nothing is left changed for good.
  useEffect(() => {
    const back = retractionBackRef.current;
    if (!idle || back == null || busy === "load" || Date.now() - startedAtRef.current < 20_000) return;
    retractionBackRef.current = null;
    updateSettings({ partial_retraction: back }).catch(() => { retractionBackRef.current = back; });
  }, [idle, busy]);
  const preheating = preheatLeft > 0;
  // In demo mode the readouts show the simulated shot's final values
  const sensors: Readings = demoEnd
    ? { pressure: demoEnd.pressure ?? 0, flow: demoPour !== null ? demoEnd.flow ?? 0 : 0, weight: demoEnd.weight ?? undefined, temp: demoEnd.temp ?? undefined }
    : readingsOf(status);
  const online = connected && !!status;
  // The screen stays on only while the machine works (heating, waiting for Brew, the shot, the purge) or a demo plays;
  // idle, the phone's own sleep setting applies (an AMOLED screen left on for hours keeps the same picture)
  useWakeLock((online && !isIdle(status)) || demo || demoHeat || demoPour !== null || demoPurge !== null);
  /** Firmware or company news not seen yet: a dot on the menu (the text is on Community) */
  const newsDot = useNewsDot(online);
  // The machine hasn't answered for 8 s: say why and how to fix it, in the chart's place
  const [offlineLong, setOfflineLong] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the machine's live state (an outside system)
    if (online || demo || !getSavedIp()) { setOfflineLong(false); return; }
    const id = setTimeout(() => setOfflineLong(true), 8000);
    return () => clearTimeout(id);
  }, [online, demo]);
  // Back online: a connection error on screen is old news; the profiles come if they never did
  const wasOnlineRef = useRef(false);
  useEffect(() => {
    if (online && !wasOnlineRef.current) {
      setError((e) => (e && /reach the machine|didn't answer|Connection/i.test(e) ? null : e));
      if (profiles.length === 0 && !demo) loadProfiles();
      // Its network name, for "Find machine", and its software version (read only)
      if (!demo) getMachineInfo().then((i) => {
        if (!getSavedHostname()) saveHostname(i.hostname);
        noteMachineVersion(machineVersion(i));
        setMachineUpdate(pendingMachineUpdate());
      }).catch(() => {});
    }
    wasOnlineRef.current = online;
  // loadProfiles only uses setters
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);
  // The dial's temperature scale can be switched, and the controller updated, with this page open, and nothing
  // announces it: read again on connecting, as heating starts and ends, and when the page comes back to the front
  useEffect(() => {
    if (!online || demo) return;
    const read = () => { if (!document.hidden) syncTemps().catch(() => { /* the Slide reads it again */ }); };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [online, demo, heating]);
  /** During heating and the shot, Stop is the control that matters: give it the big slot */
  const stopFirst = brewing || heating;
  /** Idle: nothing to stop, so Stop stays visible but small */
  const stopQuiet = !!status && idle && !stopFirst;

  // ── Main button follows the flow (lib/station/main-button.ts) ──
  // Stage log: the loaded profile (same id as its base) or the chosen one
  const consoleLog = data.length === 0 ? null : stageLog(data,
    demo ? DEMO_PROFILE : profiles.find((x) => x.id === status?.id) ?? baseProfile,
    brewing || demoPour !== null, skipMarks.first === data[0] ? skipMarks.marks : []);
  // The offline previews (?demo=…) show the button and pill a real machine would, not "Connecting"
  const demoStatus: LiveStatus | null = connected ? null
    : demoHeat ? { name: "heating", extracting: false } as LiveStatus
    : demoPurge !== null ? { name: "purge", extracting: false } as LiveStatus
    : demoPour !== null ? { name: consoleLog?.live?.name ?? "Fill", extracting: true } as LiveStatus
    : demo ? { name: "idle", extracting: false } as LiveStatus
    : null;
  const shownStatus = demoStatus ?? status;
  // Recipe changed after the Slide, while heating: the main button stops the heating (the same
  // Stop as the red button), then the Slide comes back with the new recipe. Nothing is sent by itself.
  const swapRecipe = changedAfterSlide && heating && !waiting && !needsWater && !demoStatus;
  const main: ReturnType<typeof mainButton> = swapRecipe
    ? { action: "stop", label: "Change recipe", hint: `Stops heating (now ${sent!.dose} g · 1:${sent!.ratio} · ${sent!.temperature} °C), then slide again`, icon: "flame", tone: "start" }
    : mainButton({
    status: shownStatus, connected: connected || !!demoStatus, hasProfile: !!baseProfile || !!demoStatus, elapsedText: fmtClock(elapsed),
    recipeHint: `${recipe.dose}g · ${formatRatio(recipe.ratio)} · ${beverageWeight(recipe)}g · ${recipe.temperature}°C · ${retractionFor(recipe)} ml${overCapacity(recipe) ? ` · ⚠ max ~${maxYieldFor(recipe.dose)} g` : ""}`,
  });
  const mainAction = main.action;
  const mainLabel = main.label;
  // Hot water poured in: the machine predicts its heating from where the sensors are when it starts, so wait for them to settle
  const settleNow = mainAction === "load" && !demoStatus ? settle : null;
  const mainHint = settleNow?.kind === "settling"
    ? `Hot water ${settleNow.temp.toFixed(1)} °C${settleNow.rate < -0.05 ? `, falling ${Math.abs(settleNow.rate).toFixed(1)}/min` : ""}: wait`
    : settleNow?.kind === "settled" ? `Settled at ${settleNow.temp.toFixed(1)} °C: good to heat`
    : main.hint;
  const slideLabel = settleNow?.kind === "settling" ? "Settling…" : "Slide to heat";
  const tone = main.tone;
  const MainIcon: React.ElementType = { play: Play, spinner: Loader2, water: Droplets, flame: Flame }[main.icon];

  const toneClass = {
    start: "bg-[var(--primary)] text-[var(--on-primary)]",
    water: "bg-[var(--water)] text-[var(--paper)] animate-pulse",
    brew: "bg-[var(--primary)] text-[var(--on-primary)] animate-pulse",
    heat: "border border-[var(--heat)]/40 bg-[var(--heat)]/10 text-[var(--heat)]",
    busy: "border border-[var(--ink)]/30 bg-[var(--ink)]/[0.06] text-[var(--accent)]",
    off: "bg-[var(--ink)]/[0.05] text-[var(--ink)]/70",
  }[tone];

  /** The piston while the machine purges: in the chart's place, and beside the rating popup */
  const pistonProps = {
    // After the purge the piston is back at the top
    position: settling ? 0 : pistonPos, home: homing, settling, pressure: pressureNow, releaseFrom,
  };
  /** The piston panel: through the purge, and after it until the pressure rests */
  const pistonPanel = purging || settling;

  /** The cup filling with the scale's weight, up to the target line */
  const glass = (
    <EspressoGlass weight={data[data.length - 1]?.weight} scale={sensors.weight} target={targetWeight}
      flow={data[data.length - 1]?.grav} brewing={brewing || demoPour !== null} cupOnly />
  );


  const skipStage = () => {
    // Same as the dial's "Skip this step": the machine's continue
    setSkipMarks((m) => ({ first: data[0], marks: [...(m.first === data[0] ? m.marks : []), data[data.length - 1].t] }));
    if (brewing) void run("continue");
  };

  // A tablet on its side with a shot on screen: the console takes the big button's room on the right
  const consoleRight = !short && landscape && consoleOn && data.length > 0 && !tempView;
  const side = short || consoleRight;

  return (
    <div data-side={side ? "" : undefined}
      className="fixed inset-x-0 top-0 z-[100] flex flex-col [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-[var(--ink)] motion-reduce:[&_*]:animate-none gap-2 overflow-hidden [zoom:var(--z)] bg-[var(--paper)] p-2.5 text-[var(--ink)] select-none sm:gap-2.5 sm:p-3 pt-[max(0.625rem,env(safe-area-inset-top))] sm:pt-[max(0.75rem,env(safe-area-inset-top))] pl-[max(0.625rem,env(safe-area-inset-left))] sm:pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] sm:pr-[max(0.75rem,env(safe-area-inset-right))]"
      style={{
        height: keyboard ? `calc(${keyboard.height}px / var(--z, 1))` : "calc(100dvh / var(--z, 1))",
        top: keyboard ? `calc(${keyboard.top}px / var(--z, 1))` : undefined,
        "--z": fit, ...themeStyle,
      } as React.CSSProperties}
    >
      <MachineNotice notices={notices} busy={noticeBusy} onRespond={respondToNotice} />

      <StationHeader title="Station" subtitle={status?.loaded_profile ? baseName(status.loaded_profile) : undefined}
        pill={statusPill(shownStatus, connected || !!demoStatus, preheatLeft)}
        theme={theme} onToggleTheme={toggleTheme} menuDot={newsDot} />

      {/* In Chrome's tab the Station loses the top of the screen: offer the app, only while idle */}
      {idle && !rateOpen && <InstallHint />}

      {rateOpen && (() => {
        const last = data[data.length - 1];
        // The cup once the machine saved the shot (last drops in), else the last reading
        const w = lastCup ?? last?.weight ?? 0;
        const summary = last
          ? `${w.toFixed(1)} g · ${fmtClock(last.t / 1000)}${rated.dose > 0 ? ` · 1:${(w / rated.dose).toFixed(2)}` : ""}`
          : "Shot done";
        const recipeText = [`${rated.dose} g`, formatRatio(rated.ratio), `${rated.temperature} °C`, grindText(rated)]
          .filter(Boolean).join(" · ");
        return <ShotRating summary={summary} coffee={rated.coffee} recipe={recipeText}
          shotRecipe={{ ...rated, ...grinderFields(rated) }} weight={w}
          deviceTds={deviceTds} difluid={difluid} difluidMeasuring={difluidMeasuring} difluidNoReply={difluidNoReply} onDifluid={difluidTap}
          pastBrews={(recentShots ?? []).filter((s) => !rated.coffee || sameCoffee(s.coffee, rated.coffee))
            .flatMap((s) => (s.tds != null && s.ey != null ? [{ tds: s.tds, ey: s.ey }] : []))}
          facts={lastFacts}
          tdsEstimate={estimateTds({ coffee: rated.coffee, dose: rated.dose, ratio: rated.ratio, cupWeight: w, grind: rated.grindUm ?? rated.grindSetting ?? null, seconds: last ? last.t / 1000 : null, barDown: data.find((d) => typeof d.barDown === "number")?.barDown ?? null, waterId: currentWaterId(), profile: profiles.find((x) => x.id === rated.baseProfileId)?.name ?? null, temperature: rated.temperature }, eyRefs)}
          top={rateTop}
          aside={pistonPanel ? <PurgePiston {...pistonProps} className="min-h-0 min-w-0 flex-1 gap-3 p-3 landscape:flex-col portrait:gap-6" /> : undefined}
          // Saved or skipped: back to the coffee's last shots, with the plan just decided (already in the recipe)
          onSkip={() => { skipRating(); setData([]); }}
          onSave={(...args) => { void saveRating(...args); setData([]); }} />;
      })()}
      {error && (
        <button onClick={() => setError(null)}
          className="shrink-0 rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/5 px-3 py-1.5 text-left text-sm text-[var(--accent)]">
          {error} <span className="text-[var(--accent)]/50">· tap to dismiss</span>
        </button>
      )}

      {/* ── Body: side by side in landscape, stacked in portrait ── */}
      <div className="grid min-h-0 flex-1 gap-2 sm:gap-2.5 grid-rows-[auto_minmax(0,1fr)_auto] landscape:grid-rows-[auto_minmax(0,1fr)] landscape:grid-cols-[minmax(0,1fr)_minmax(280px,31%)]">
        {/* Readouts */}
        <div ref={readoutsRef} className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.35fr)_minmax(0,0.8fr)_minmax(0,1.3fr)] gap-2 landscape:col-start-1">
          {/* While heating, before a shot: the heater's power in the Time spot (it shows no time yet) */}
          {(() => {
            const lastHeat = heatSamples[heatSamples.length - 1];
            const power = lastHeat?.power;
            return !brewing && !data.length && tempView && typeof power === "number"
              ? <HeaterReadout power={power} />
              : <Readout label="Time" value={brewing || data.length ? fmtClock(elapsed) : "—"} unit="" color="var(--ink)" />;
          })()}
          {/* While it heats: the heater's current in the Weight spot (the weight is back once it's ready, for the tare) */}
          {!brewing && !data.length && (heating || demoHeat) && typeof heatSamples[heatSamples.length - 1]?.current === "number" ? (
            <CurrentReadout current={heatSamples[heatSamples.length - 1].current as number} />
          ) : (
          /* Weight with the cup filling beside it (like the pressure dial), and the flow into the cup */
          <div className="flex h-full min-w-0 items-center justify-between gap-1 border-t-2 border-[var(--ink)] pt-1">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wider text-[var(--ink)]/65">
                {sensors.weight != null && sensors.weight < -1 && !brewing ? "Weight · tap Tare" : "Weight"}
              </p>
              <p className="whitespace-nowrap text-[clamp(1.5rem,3.3vmax,2.6rem)] font-extrabold tracking-tight tabular-nums leading-tight" style={{ color: COLORS.weight }}>
                {sensors.weight != null && sensors.weight < -1 && !brewing ? "—" : fmt(sensors.weight)}
                <span className="ml-1 text-xs font-medium text-[var(--ink)]/65">{targetWeight ? `/ ${targetWeight} g` : "g"}</span>
              </p>
              {(brewing || demoPour !== null) && grav != null && (
                <p className="text-xs tabular-nums text-[var(--ink)]/65">in cup {grav.toFixed(1)} g/s</p>
              )}
            </div>
            {!short && <div className="relative h-[76px] shrink-0 self-end overflow-hidden" style={{ aspectRatio: CUP_ASPECT }}>{glass}</div>}
          </div>
          )}
          <Readout label="Flow" value={fmt(sensors.flow)} unit="ml/s" color={COLORS.flow} />
          {/* Gauge: temperature while heating, pressure otherwise */}
          {tempView && short ? (
            <Readout label="Temperature" value={fmt(demoHeat ? heatSamples[heatSamples.length - 1]?.temp : sensors.temp)} unit="°C" color="var(--heat)" />
          ) : tempView ? (
            <TemperatureGauge
              value={demoHeat ? heatSamples[heatSamples.length - 1]?.temp : sensors.temp}
              target={heatTarget ?? setTemp} />
          ) : short ? (
            <Readout label="Pressure" value={fmt(sensors.pressure)} unit="bar" color={COLORS.pressure} />
          ) : (
            <PressureGauge value={sensors.pressure} color={COLORS.pressure} />
          )}
        </div>

        {/* Chart */}
        <div className="flex min-h-0 flex-col landscape:col-start-1">
          {offlineLong && !brewing ? (
            <div className="flex min-h-0 flex-1 overflow-y-auto border-t-2 border-[var(--ink)] p-2"><OfflineCard /></div>
          ) : pistonPanel ? (
            <PurgePiston {...pistonProps} />
          ) : (
          <ShotCharts
            data={demoHeat ? [] : data}
            targetWeight={targetWeight}
            pulse={brewing || demoPour !== null}
            // No temperatures on the shot chart: the sensors read the emptying chamber, not the water at the puck
            showTemps={false}
            footer={(() => {
              if (tempView || data.length === 0) return null;
              const running = brewing || demoPour !== null;
              const log = consoleLog!;
              let done = null;
              if (!running) {
                const last = data[data.length - 1];
                const finalW = lastCup ?? last.weight ?? 0;
                const peak = Math.max(0, ...data.map((d) => d.pressure ?? 0));
                done = (
                  <div className="flex shrink-0 flex-wrap items-baseline gap-x-6 gap-y-1 border-t-2 border-[var(--ink)] pt-2">
                    <span className="text-sm font-semibold uppercase tracking-wider text-[var(--ink)]/75">Shot done</span>
                    <span className="text-xl font-extrabold tabular-nums">{finalW.toFixed(1)}<span className="ml-1 text-sm font-medium text-[var(--ink)]/70">{targetWeight ? `/ ${targetWeight} g` : "g"}</span></span>
                    <span className="text-xl font-extrabold tabular-nums">{fmtClock(last.t / 1000)}</span>
                    <span className="text-xl font-extrabold tabular-nums">1:{recipe.dose > 0 ? (finalW / recipe.dose).toFixed(2) : "—"}</span>
                    <span className="text-xl font-extrabold tabular-nums">{peak.toFixed(1)}<span className="ml-1 text-sm font-medium text-[var(--ink)]/70">bar peak</span></span>
                  </div>
                );
              }
              return (
                <div className="flex shrink-0 flex-col gap-2 portrait:min-h-0 portrait:flex-1 portrait:shrink">
                  {consoleOn && !side && <ShotConsole events={log.events} live={log.live}
                    canSkip={(brewing && online) || demoPour !== null} skipBusy={busy === "continue"}
                    onSkip={skipStage} />}
                  {done}
                </div>
              );
            })()}
            headerRight={
              <label className="flex min-h-9 cursor-pointer items-center gap-2 px-1 text-sm font-medium text-[var(--ink)]/70">
                <input type="checkbox" className="h-5 w-5" checked={consoleOn}
                  onChange={(e) => {
                    setConsoleOn(e.target.checked);
                    try { localStorage.setItem("metbarista_console", e.target.checked ? "on" : "off"); } catch { /* storage blocked */ }
                  }} />
                Console
              </label>
            }
            currentStage={demo ? "Pressure Decline" : brewing ? status?.name ?? null : null}
            live={{ pressure: sensors.pressure, flow: sensors.flow, grav, weight: sensors.weight, temp: sensors.temp }}
            placeholder={
              tempView && !peeking ? (
                <HeatingProgress
                  storedHeat={storedHeat}
                  title={needsWater ? "Add water" : waiting ? (isPurgeWait(status) ? "Ready to purge" : "Ready to brew") : "Heating"}
                  titleColor={needsWater ? "var(--water)" : waiting ? "var(--accent)" : "var(--heat)"}
                  hint={needsWater ? "Pour the water, then tap Water added"
                    : waiting ? (isPurgeWait(status) ? "Tap Purge to continue"
                      : autoBrew === "water" || (autoBrew === "bardown" && storedHeat) ? "Auto brew is on: brewing now"
                        : autoBrew === "bardown" && !storedHeat ? "Auto brew: brews when the Bar down is ready"
                        : "Tap Brew when you're ready")
                    : changedAfterSlide ? `The machine keeps ${sent!.dose} g · 1:${sent!.ratio} · ${sent!.temperature} °C from the Slide: stop and slide again to change`
                    // Here every thermometer is in real degrees: say what the Classic number is
                    : sent && heatTarget != null && scaleName(temps) === "Classic" ? `Prep the puck and cup. Classic ${sent.temperature} is ${heatTarget} °C of water`
                    : "Prep the puck and cup"}
                  samples={heatSamples}
                  side={short ? sideSlot : null}
                  target={heatTarget ?? setTemp}
                  pool={demo || demoHeat ? null : heatPool}
                  current={heatSamples[heatSamples.length - 1]?.temp ?? sensors.temp ?? null}
                />
              ) : needsWater ? (
                <p className="text-2xl font-semibold text-[var(--water)]">Pour the water, then tap “Water added”</p>
              ) : waiting ? (
                <p className="text-2xl font-semibold text-[var(--accent)]">{isPurgeWait(status) ? "Ready — tap Purge" : "Ready — tap Brew"}</p>
              ) : (
                // Idle: the last shots of the coffee, and the temperature in one line
                <RecentShots key={`${recipe.coffee ?? ""}|${recentShots?.[0]?.dbKey ?? recentShots?.length ?? "-"}`}
                  coffee={recipe.coffee} shots={recentShots} temp={sensors.temp} plan={nextPlan}
                  // The profile's tip for its first few shots here; after that it stays on the profile's page
                  profileTip={baseProfile && profileShotCount(baseProfile.id) < TIP_SHOTS ? { name: baseProfile.name, tips: profileTips(baseProfile.display?.description) } : null}
                  maintenanceDue={maintenanceDue}
                  machineUpdate={machineUpdate ? { to: machineUpdate.to, onDismiss: () => { dismissMachineUpdate(); setMachineUpdate(null); } } : null}
                  // A shot that ended without a rating (the page reloaded, the tablet slept): Rate on its row
                  unrated={online && unrated ? { startedAt: unrated.startedAt, onRate: rateUnrated } : null} />
              )
            }
          />
          )}
        </div>

        {/* Controls */}
        <div className={`grid min-h-0 gap-2 sm:gap-2.5 ${stopQuiet ? "grid-cols-[4fr_1fr]" : "grid-cols-[2fr_1fr]"} grid-rows-[auto_auto_auto] landscape:col-start-2 landscape:row-start-1 landscape:row-span-2 landscape:grid-cols-1 landscape:grid-rows-[auto_minmax(0,1fr)_auto_auto] side:grid-cols-2 ${side && consoleOn && consoleLog ? "side:grid-rows-[minmax(0,1fr)_auto_auto_auto]" : "side:grid-rows-[minmax(0,auto)_minmax(0,1fr)_auto_auto]"}`}>
          {/* While heating and during the shot the recipe can't change: one line, and the chart gets the room */}
          {brewing || demo || (tempView && !preheating) ? (
            <RecipeSummary profile={baseProfile?.name ?? null} recipe={recipe}
              autoBrew={brewing || demo ? undefined : autoBrew} noBarDown={storedHeat}
              onAutoBrew={(v) => { setAutoBrew(v); autoBrewRef.current = v; }} />
          ) : (
          <RecipePanel
            profiles={profiles}
            base={baseProfile}
            recipe={recipe}
            editable={(idle || preheating) && online && busy === null}
            onChange={updateRecipe}
            onPickCoffee={pickCoffee}
            onToggleGrinder={toggleGrinder}
            grinderLink={grinderLink}
            autoBrew={autoBrew} noBarDown={storedHeat}
            onAutoBrew={(v) => { setAutoBrew(v); autoBrewRef.current = v; }}
          />
          )}

          {/* Start heating: slide, so a stray tap can't start the machine. Brew stays a tap (wet hands slide badly). */}
          {mainAction === "load" && busy === null ? (
            <SlideToStart label={slideLabel} hint={mainHint} onConfirm={startShot}
              className={`${stopFirst ? "order-3" : "order-2"} min-h-[84px] landscape:h-24 landscape:min-h-0 landscape:self-end side:order-3 side:row-start-3 side:self-auto side:h-16`} />
          ) : (
          <button
            onClick={() => mainAction === "load" ? startShot() : mainAction && run(mainAction)}
            disabled={!mainAction || busy !== null}
            className={`${stopFirst ? "order-3" : "order-2"} side:order-3 side:row-start-3 flex min-h-[84px] landscape:min-h-[56px] side:h-16 side:min-h-0 side:py-1 flex-col items-center justify-center gap-1 rounded-md transition-all active:scale-[0.98] disabled:active:scale-100 ${toneClass}`}
          >
            <span className="flex items-center gap-2.5">
              {busy !== null && busy === mainAction
                ? <Loader2 className="h-7 w-7 animate-spin" />
                : <MainIcon className={`h-7 w-7 ${tone === "heat" ? "animate-pulse" : ""} ${MainIcon === Loader2 ? "animate-spin" : ""}`}
                    fill={MainIcon === Play ? "currentColor" : "none"} />}
              <span className="text-3xl font-bold side:text-2xl">{mainLabel}</span>
            </span>
            {mainHint && <span className="text-sm font-medium opacity-75 side:text-xs">{mainHint}</span>}
          </button>
          )}

          <button
            onClick={() => run("stop")}
            disabled={!!status && idle}
            className={`side:order-4 side:row-start-3 side:h-16 side:min-h-0 side:text-xl ${stopFirst ? "order-2 min-h-[84px] text-3xl" : stopQuiet ? "order-3 min-h-11 text-base" : "order-3 min-h-[56px]"} flex items-center justify-center gap-2.5 rounded-md border-2 border-[var(--stop)] bg-transparent text-xl font-bold text-[var(--stop)] active:scale-[0.98] disabled:opacity-30`}
          >
            {busy === "stop" ? <Loader2 className="h-6 w-6 animate-spin" /> : <Square className="h-5 w-5" fill="currentColor" />}
            Stop
          </button>

          {/* Phone on its side: the stage log here, the chart keeps the left side */}
          {side && consoleOn && consoleLog && (
            <div className="order-0 col-span-2 flex min-h-0 flex-col overflow-hidden [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:shrink [&>div]:flex-col [&_[role=log]]:max-h-none [&_[role=log]]:flex-1">
              <ShotConsole events={consoleLog.events} live={consoleLog.live}
                canSkip={(brewing && online) || demoPour !== null} skipBusy={busy === "continue"}
                onSkip={skipStage} />
            </div>
          )}

          {/* Phone on its side, heating: the water and Bar down bars land here */}
          {short && tempView && <div ref={setSideSlot} className="order-5 side:order-2 side:row-start-2 col-span-2 min-h-0 min-w-0 overflow-hidden" />}

          {/* Same controls as the machine's own web UI */}
          <div className="order-4 grid grid-cols-4 gap-2 portrait:col-span-2 side:order-6 side:col-span-2 side:row-start-4">
            <SmallButton icon={Scale} label="Tare" busy={busy === "tare"}
              // Not during the shot: zeroing the scale mid-shot would throw the weight stop off
              disabled={!online || busy !== null || brewing} onClick={() => run("tare")} />
            <SmallButton icon={Wind} label="Purge" busy={busy === "purge"}
              disabled={!online || !idle || busy !== null} onClick={() => run("purge")} />
            <SmallButton icon={ArrowUpToLine} label="Raise piston" busy={busy === "home"}
              disabled={!online || !idle || busy !== null} onClick={() => run("home")} />
            <SmallButton icon={Heater} busy={busy === "preheat"} active={preheating}
              label={preheating ? `Preheat ${fmtClock(preheatLeft)}` : "Preheat"}
              disabled={!online || !(idle || preheating) || busy !== null} onClick={() => run("preheat")} />
          </div>
        </div>
      </div>
    </div>
  );
}
