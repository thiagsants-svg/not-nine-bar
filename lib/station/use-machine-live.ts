"use client";

/**
 * The machine's live feed for the Station: status, the shot chart's points,
 * the heating curve, preheat countdown and gravimetric flow. Also taps Brew
 * once by itself when "Auto brew" is on and the machine is ready.
 */

import { activeTargets } from "@/lib/shot-facts";
import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { HeatPoint, ShotPoint } from "@/components/shot-charts";
import { groupOvershoots, heatGoal, heatVersion, learnPool, overshootsNow, loadHeatRuns, stampFirmware, stepHeatRun, type HeatPool, type HeatRun, type KettleAtStart } from "@/lib/heat-log";
import { getKettleIp, readKettle, validKettleHost } from "@/lib/kettle";
import { barDownGo, type AutoBrew } from "@/lib/station/auto-brew";
import { getMachineInfo, stillStarting } from "@/lib/machine-api";
import { connectSocket, disconnectSocket, refreshNow } from "@/lib/machine-socket";
import { executeAction, type MachineNotification } from "@/lib/machine-api";
import { getSavedIp } from "@/lib/connection-store";
import { settleState, type SettlePoint, type SettleState } from "@/lib/station/settle";
import { isClickToStart, isExtracting, isHeating, isIdle, isPurging, isWaitingForWater } from "@/lib/brew-state";
import { explainError, gravFlow, groupTempsFor, heaterCurrentFor, heaterPowerFor } from "@/lib/station/format";
import { readingsOf } from "@/lib/station/readings";
import { inRealDegrees } from "@/lib/temp-scale";
import { useMachineTemps } from "@/lib/use-machine-temps";
import type { ActionType, LiveStatus, LiveTemperatures } from "@/lib/types";

export function useMachineLive({
  onNotice, setError, setBusy, setTargetWeight, autoBrewRef, startedAtRef, onAutoBrewUsed, loadedRecipeRef,
}: {
  /** The recipe profile this page loaded (its name and water temperature): the heating's goal while it is the one loaded */
  loadedRecipeRef: MutableRefObject<{ name: string; temp: number } | null>;
  /** Auto brew just tapped Brew: it's for one shot, so the page turns it off */
  onAutoBrewUsed?: () => void;
  /** Machine message pushed over the socket (kept from the first render: use refs and setters only) */
  onNotice: (n: MachineNotification) => void;
  setError: (msg: string | null) => void;
  setBusy: Dispatch<SetStateAction<ActionType | "load" | null>>;
  setTargetWeight: Dispatch<SetStateAction<number | null>>;
  /** Auto brew: off by default and on every page load, on purpose */
  autoBrewRef: MutableRefObject<AutoBrew>;
  /** When this page last sent Start heating (to tell its shots from ones started on the dial) */
  startedAtRef: MutableRefObject<number>;
}) {
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [preheatLeft, setPreheatLeft] = useState(0);
  const [data, setData] = useState<ShotPoint[]>([]);
  /** Shot points collect here and reach the chart at most ~4×/s (see flush effect). */
  const dataRef = useRef<ShotPoint[]>([]);
  const dataDirtyRef = useRef(false);
  const [grav, setGrav] = useState<number | null>(null);
  const [heatSamples, setHeatSamples] = useState<HeatPoint[]>([]);
  const heatStartRef = useRef<number | null>(null);
  /** The machine's Preheat (from its own countdown, so pressed here or on the machine): when it began and was last seen running */
  const preheatRef = useRef<{ first: number; last: number; heating?: number } | null>(null);
  /** The same curve, for the Auto brew check inside the socket handler */
  const heatRef = useRef<HeatPoint[]>([]);
  /** From the first "heating" until extraction starts (or the machine goes idle). */
  const preShotRef = useRef(false);
  const [preShot, setPreShot] = useState(false);
  const autoFiredRef = useRef(false);
  /** Idle readings every 2 s (15 min), to tell when hot water poured in has settled */
  const settleRef = useRef<SettlePoint[]>([]);
  const [settle, setSettle] = useState<SettleState | null>(null);
  /** Latest group temperatures from the machine's "sensors" event. */
  const groupTempsRef = useRef<Partial<LiveTemperatures>>({});
  /** This machine's firmware runs the group past the target on purpose (stored heat): no Bar down ready. Seen in its heatings… */
  const [overshoots, setOvershoots] = useState(false);
  // …and the controllers with the newer temperature controls all heat that way
  const temps = useMachineTemps();
  const storedHeat = temps.supported || !!temps.storedHeat || overshoots;
  const storedHeatRef = useRef(false);
  useEffect(() => { storedHeatRef.current = storedHeat; }, [storedHeat]);
  /** The piston's position (mm), kept only while the machine purges: it changes several times a second */
  const [pistonPos, setPistonPos] = useState<number | null>(null);
  /** Last temperature target the machine reported (shown as "set" during the shot). */
  const [setTemp, setSetTemp] = useState<number | null>(null);
  /** The heating's goal: the machine's target, or the recipe's when the machine aims above it (heatGoal) */
  const [heatTarget, setHeatTarget] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const weightSamplesRef = useRef<{ t: number; w: number }[]>([]);
  const shotStartRef = useRef<number | null>(null);
  /** Latest status, for decisions made outside render (manual Brew vs auto brew) */
  const statusRef = useRef<LiveStatus | null>(null);
  /** Whether this shot's x axis follows the machine's clock (decided at shot start). */
  const machineClockRef = useRef(false);

  useEffect(() => {
    // ?demo pages are offline previews: no live data mixed into the fake shot
    if (!getSavedIp() || new URLSearchParams(window.location.search).has("demo")) return;
    const handlers: Parameters<typeof connectSocket>[0] = {
      connect: () => setConnected(true),
      error: () => setConnected(false),
      heater: (sec) => {
        setPreheatLeft(sec);
        if (sec > 0) {
          const now = Date.now(), p = preheatRef.current;
          if (p && now - p.last < 60_000) p.last = now; else preheatRef.current = { first: now, last: now };
        }
      },
      disconnect: () => { setConnected(false); setPreheatLeft(0); },
      notification: onNotice,
      temperatures: (g) => {
        groupTempsRef.current = g;
        if (isPurging(statusRef.current) && typeof g.m_pos === "number") setPistonPos(g.m_pos);
      },
      status: (raw) => {
        // Real °C from here on, whatever scale the dial shows
        const s = inRealDegrees(raw, groupTempsRef.current);
        setStatus(s);
        statusRef.current = s;
        if (!isPurging(s)) setPistonPos(null);
        setConnected(true);
        if (s.setpoints?.temperature != null) setSetTemp(s.setpoints.temperature);
        const lr = loadedRecipeRef.current;
        const goal = heatGoal(s.setpoints?.temperature, lr && s.loaded_profile === lr.name ? lr.temp : null);
        setHeatTarget(goal);
        const now = Date.now();
        // The readings, from wherever this machine puts them (see readings.ts)
        const r = readingsOf(s);
        const w = r.weight;
        if (w != null) {
          weightSamplesRef.current = [...weightSamplesRef.current, { t: now, w }].filter((x) => now - x.t <= 3000);
        }
        // Pre-shot session: heating → (water) → ready, until extraction starts
        if (isIdle(s) || isExtracting(s)) {
          preShotRef.current = false;
          if (isIdle(s)) heatStartRef.current = null;
        } else if (!preShotRef.current && (isHeating(s) || isWaitingForWater(s)
            || isClickToStart(s))) {
          preShotRef.current = true;
          autoFiredRef.current = false;
          dataRef.current = [];
          dataDirtyRef.current = true;
          setElapsed(0);
          // Shot started from the dial, not from here: the old target line doesn't apply
          if (now - startedAtRef.current > 60_000) setTargetWeight(null);
        }
        setPreShot(preShotRef.current);

        // Auto brew: tap Brew once when the machine is ready (and, in that mode, the Bar down too),
        // if the user asked for it. Only for a shot this page started (not one started on the dial), and only once
        if (autoBrewRef.current !== "off" && preShotRef.current && !autoFiredRef.current
            && now - startedAtRef.current < 15 * 60_000
            && isClickToStart(s)
            && (autoBrewRef.current === "water" || storedHeatRef.current || barDownGo(heatRef.current, goal))) {
          autoFiredRef.current = true;
          autoBrewRef.current = "off";
          onAutoBrewUsed?.();
          setBusy("continue");
          executeAction("continue")
            .then(refreshNow)
            .catch((e) => setError(`Auto brew: ${e instanceof Error ? e.message : e}`))
            .finally(() => setBusy(null));
        }

        // Every thermometer, one point per second
        if (r.temp != null) {
          const temp = r.temp;
          const reading = { temp, ...groupTempsFor(groupTempsRef.current), power: heaterPowerFor(groupTempsRef.current), current: heaterCurrentFor(groupTempsRef.current) };
          // Idle: hot water poured in, and whether the sensors have settled (start only then)
          if (isIdle(s)) {
            const pts = settleRef.current;
            if (!pts.length || now - pts[pts.length - 1].t >= 2000) {
              const gt = groupTempsFor(groupTempsRef.current);
              const temps = [temp, gt.barUp, gt.barMidUp, gt.barMidDown, gt.barDown].filter((v): v is number => typeof v === "number");
              settleRef.current = [...pts.filter((p) => now - p.t <= 15 * 60_000), { t: now, temps }];
              const next = settleState(settleRef.current, now);
              setSettle((prev) => sameSettle(prev, next) ? prev : next);
            }
          } else if (settleRef.current.length) {
            settleRef.current = [];
            setSettle(null);
          }
          // Curve for the whole pre-shot session (heating view)
          if (preShotRef.current) {
            if (heatStartRef.current == null) { heatStartRef.current = now; heatRef.current = []; setHeatSamples([]); }
            const t = (now - heatStartRef.current) / 1000;
            const prev = heatRef.current;
            if (!(prev.length && t - prev[prev.length - 1].t < 1)) {
              heatRef.current = [...prev.slice(-1200), { t, ...reading }];
              setHeatSamples(heatRef.current);
            }
          }
        }

        // Machine's own gravimetric flow; estimate it only if absent
        const g = isExtracting(s) ? (r.grav ?? gravFlow(weightSamplesRef.current)) : null;
        setGrav(g);

        if (isExtracting(s)) {
          setPreheatLeft(0);
          if (shotStartRef.current == null) {
            // New shot: start a fresh chart
            shotStartRef.current = now;
            // Trust the machine's shot clock only if it restarted with this shot
            machineClockRef.current = typeof s.time === "number" && s.time >= 0 && s.time < 3000;
            dataRef.current = [];
            dataDirtyRef.current = true;
          }
          const t = machineClockRef.current && typeof s.time === "number" ? s.time : now - shotStartRef.current;
          setElapsed(t / 1000);
          dataRef.current = [
            ...dataRef.current.slice(-3000),
            {
              t,
              pressure: r.pressure ?? null,
              flow: r.flow ?? null,
              grav: g,
              weight: w != null && w > 0 ? w : null,
              temp: r.temp ?? null,
              ...groupTempsFor(groupTempsRef.current),
              stage: s.name ?? null,
              ...activeTargets(s.setpoints),
            },
          ];
          dataDirtyRef.current = true;
        } else if (shotStartRef.current != null) {
          // Shot ended: keep the chart and final time on screen until the next one
          shotStartRef.current = null;
        }
      },
    };
    connectSocket(handlers).catch((e) => { setConnected(false); setError(explainError(e, "Connection")); });
    return () => { disconnectSocket(handlers); };
  // Runs once: everything it calls is a ref or a state setter
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Heating forecast vs reality, logged on this device (lib/heat-log.ts); live machine only, not the demo
  const heatRunRef = useRef<HeatRun | null>(null);
  /** The machine's mains voltage and software version (GET /machine) */
  const voltageRef = useRef<number | undefined>(undefined);
  const firmwareRef = useRef<string | undefined>(undefined);
  /** The heating the version was last read for */
  const versionForRef = useRef<number | null>(null);
  /** Past heatings the forecast learns from: picked once per heating (and again once the version is known) */
  const poolKeyRef = useRef("");
  /** The kettle read near the start of each heating (read only, when its address is set); a few tries, it doesn't always answer */
  const kettleRef = useRef<{ start: number; tries: number; lastTry: number; busy: boolean; got?: KettleAtStart }>({ start: 0, tries: 0, lastTry: 0, busy: false });
  const [heatPool, setHeatPool] = useState<HeatPool | null>(null);
  async function readVersion() {
    const i = await getMachineInfo();
    if (stillStarting(i)) return;
    voltageRef.current = i.mainVoltage || undefined;
    firmwareRef.current = heatVersion(i);
    if (firmwareRef.current) stampFirmware(firmwareRef.current);
    setOvershoots(groupOvershoots(loadHeatRuns(), firmwareRef.current));
  }
  // The version on connecting, so the Station knows the firmware before any heating
  useEffect(() => {
    if (connected) readVersion().catch(() => { /* read again when a heating starts */ });
  }, [connected]);

  useEffect(() => {
    const start = heatStartRef.current;
    if (start == null) return;
    if (!storedHeatRef.current && firmwareRef.current && overshootsNow(heatSamples, heatTarget)) setOvershoots(true);
    // Once per heating: the machine can have updated itself with this page open
    if (versionForRef.current !== start) {
      versionForRef.current = start;
      readVersion().catch(() => { versionForRef.current = null; });
    }
    let pool = heatPool;
    const key = `${start}|${firmwareRef.current ?? ""}`;
    if (poolKeyRef.current !== key) {
      poolKeyRef.current = key;
      // Until the version is known, no learning: the old firmware's heatings might not apply
      pool = firmwareRef.current ? learnPool(loadHeatRuns(), firmwareRef.current, start) : null;
      setHeatPool(pool);
    }
    const k = kettleRef.current;
    if (k.start !== start) kettleRef.current = { start, tries: 0, lastTry: 0, busy: false };
    const kt = kettleRef.current, ip = getKettleIp(), t = heatSamples[heatSamples.length - 1]?.t ?? 0;
    if (!kt.got && !kt.busy && kt.tries < 5 && t < 120 && validKettleHost(ip) && Date.now() - kt.lastTry > 20_000) {
      kt.busy = true; kt.tries++; kt.lastTry = Date.now();
      readKettle(ip).then((r) => {
        if (kettleRef.current === kt && r.temp != null) kt.got = { temp: r.temp, target: r.target, state: r.state, t: Math.round(t) };
      }).catch(() => {}).finally(() => { kt.busy = false; });
    }
    const ph = preheatRef.current;
    // One Preheat belongs to one heating: the first that starts after it
    if (ph && ph.heating == null && ph.first <= start + 5_000) ph.heating = start;
    heatRunRef.current = stepHeatRun(heatRunRef.current, heatSamples, heatTarget, start, {
      kettle: kettleRef.current.got,
      // When it was put to heat: was the Preheat on (its countdown seen in the last 15 s), and for how long
      preheat: ph && ph.heating === start && start - ph.last < 30 * 60_000
        ? {
            activeAtStart: start - ph.last < 15_000,
            ranSec: Math.round((Math.min(ph.last, start) - ph.first) / 1000),
            startedSecBefore: Math.round((start - ph.first) / 1000),
          }
        : undefined,
      voltage: voltageRef.current,
      firmware: firmwareRef.current,
      pool,
      profile: statusRef.current?.loaded_profile ?? undefined,
      machineReady: isClickToStart(statusRef.current),
      waitingForWater: isWaitingForWater(statusRef.current),
    });
  // heatPool is set here, read only to reuse it
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heatSamples, heatTarget]);

  // Push collected shot points to the chart a few times per second
  useEffect(() => {
    const id = setInterval(() => {
      if (!dataDirtyRef.current) return;
      dataDirtyRef.current = false;
      setData(dataRef.current);
    }, 250);
    return () => clearInterval(id);
  }, []);

  return {
    connected, status, statusRef, preheatLeft, data, setData, grav, heatSamples, setHeatSamples, settle,
    preShot, setTemp, setSetTemp, heatTarget, heatPool, storedHeat, elapsed, setElapsed, autoFiredRef, pistonPos, setPistonPos,
  };
}

/** Same notice as shown (to 0.1 °C): no re-render every 2 s for nothing */
function sameSettle(a: SettleState | null, b: SettleState | null): boolean {
  if (!a || !b) return a === b;
  return a.kind === b.kind && Math.round(a.temp * 10) === Math.round(b.temp * 10)
    && (a.kind !== "settling" || b.kind !== "settling" || Math.round(a.rate * 10) === Math.round(b.rate * 10));
}
