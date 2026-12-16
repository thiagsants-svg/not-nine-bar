"use client";

/**
 * Setup: the devices (pair and test the grinder and the refractometer at any
 * time, outside the moments the Station expects them, with the full debug log;
 * read the kettle on the Wi-Fi) and the AI review. Each is a card, closed, its
 * header telling the state and what connecting will need. Links opened here
 * are closed when you leave the page, so the Station (or the maker's app) can
 * take the device again.
 */

import { getSavedIp } from "@/lib/connection-store";
import { AiSettingsForm } from "@/components/ai-settings-form";
import { destinationLabel, destinationOf, keyFor, loadAiSettings, saveAiSettings, type AiSettings } from "@/lib/ai";
import { getTdsPref, setTdsPref } from "@/lib/tds-pref";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bluetooth, Bot, ChevronDown, Thermometer, Trash2 } from "lucide-react";
import { findKettle, getKettleIp, readKettle, setKettleIp, type KettleReading } from "@/lib/kettle";
import { DifluidLink, type DifluidState } from "@/lib/difluid";
import {
  connectScale, disconnectScale, forgetScale, onScaleStatus, onScaleWeight, scalePairedBefore, scaleSource, scaleStatus, setScaleSource,
  SCALE_NAMES, type ScaleSource, type ScaleStatus,
} from "@/lib/ble-scale";
import { bluetoothSupported, Motto80Link, type LinkState, type Motto80Reading } from "@/lib/motto80";

const noSubscribe = () => () => {};
const clock = () => new Date().toLocaleTimeString("en-GB");

function useLog() {
  const [lines, setLines] = useState<string[]>([]);
  const add = useCallback((l: string) => setLines((x) => [...x.slice(-299), `${clock()}  ${l}`]), []);
  return { lines, add, clear: () => setLines([]) };
}

/** The debug log: kept all the time, shown on a tap (with its troubleshooting hint, if any) */
function Log({ lines, onClear, hint }: { lines: string[]; onClear: () => void; hint?: React.ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { ref.current?.scrollTo(0, ref.current.scrollHeight); }, [lines, open]);
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} aria-expanded={false}
      className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-md border border-[var(--ink)]/20 px-3 text-sm font-semibold text-[var(--ink)]/75">
      Show log <ChevronDown className="h-4 w-4" />
    </button>
  );
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => setOpen(false)} aria-expanded
          className="inline-flex min-h-11 items-center gap-1.5 text-xs uppercase tracking-wider text-[var(--ink)]/65">
          Debug log <ChevronDown className="h-4 w-4 rotate-180" />
        </button>
        <button onClick={onClear} className="inline-flex min-h-11 items-center gap-1 px-2 text-sm text-[var(--ink)]/70"><Trash2 className="h-4 w-4" />Clear</button>
      </div>
      {hint && <p className="mb-1 text-xs text-[var(--ink)]/65">{hint}</p>}
      <pre ref={ref} className="mt-1 h-56 overflow-auto rounded-md bg-[var(--ink)]/[0.06] p-2 text-[11px] leading-snug whitespace-pre-wrap break-all">
        {lines.length ? lines.join("\n") : "Nothing yet."}
      </pre>
    </div>
  );
}

const btn = "min-h-11 rounded-md border border-[var(--ink)]/25 px-4 py-2 text-base font-semibold active:scale-95 disabled:opacity-40";
const STATE_LABEL: Record<string, string> = { on: "Connected", off: "Not connected", connecting: "Connecting…", lost: "Lost" };
const stateColor = (s: string) => (s === "on" ? "bg-[var(--good)]" : s === "connecting" ? "bg-[var(--warn)]" : s === "lost" ? "bg-[var(--bad)]" : "bg-[var(--ink)]/30");

/** Stays rendered when closed (a connection keeps running); the header tells the state and what to expect */
function Card({ title, state, children, wifi, icon, label, hint, id }: {
  title: string; state: string; children: React.ReactNode; wifi?: boolean;
  /** Another icon (default: Bluetooth, or a thermometer for Wi-Fi) */
  icon?: React.ReactNode;
  /** Another status text (default: from the state) */
  label?: string;
  /** One line under the title, readable while closed: what connecting will need */
  hint?: string | null;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section id={id} className="rounded-lg border border-[var(--ink)]/15">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex min-h-14 w-full items-center gap-2 px-4 py-3 text-left">
        {icon ?? (wifi ? <Thermometer className="h-5 w-5 shrink-0 text-[var(--accent)]" /> : <Bluetooth className="h-5 w-5 shrink-0 text-[var(--accent)]" />)}
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-bold">{title}</span>
          {hint && <span className="block truncate text-sm text-[var(--ink)]/65">{hint}</span>}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-sm"><span className={`h-2.5 w-2.5 rounded-full ${stateColor(state)}`} />{label ?? STATE_LABEL[state] ?? state}</span>
        <ChevronDown className={`h-5 w-5 shrink-0 text-[var(--ink)]/60 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <div hidden={!open} className="px-4 pb-4">{children}</div>
    </section>
  );
}

/** What a closed card can tell before connecting: paired before (no device list), or not yet */
function pairedHint(key: string): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(key) ? "Paired before: Connect goes straight to it (turn it on first)" : "Not paired yet: Connect opens Chrome's device list";
}

function GrinderCard() {
  const log = useLog();
  const [state, setState] = useState<LinkState>("off");
  const [hint, setHint] = useState("");
  // Read after the page loads, and again once a connection changes it
  useEffect(() => { setHint(pairedHint("metbarista_grinder_access_v2")); }, [state]); // eslint-disable-line react-hooks/set-state-in-effect
  const [reading, setReading] = useState<Motto80Reading | null>(null);
  const link = useRef<Motto80Link | null>(null);
  const add = log.add;
  useEffect(() => {
    const l = new Motto80Link(
      (r) => { setReading(r); add(`reading: gap ${r.bladeGap} µm · feed ${r.feedingRpm} · burr ${r.grindRpm} rpm${r.devState ? ` · ${r.devState}` : ""}`); },
      (s, err) => { setState(s); add(`state: ${s}${err ? ` · ${err}` : ""}`); },
    );
    link.current = l;
    return () => l.disconnect();
  }, [add]);
  const run = (f: () => Promise<void> | void) => Promise.resolve().then(f).catch((e) => log.add(`error: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`));
  return (
    <Card title="Grinder · BOOKOO Motto 80" state={state} hint={hint}>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btn} onClick={() => run(() => link.current?.connect())}>Connect</button>
        <button className={btn} onClick={() => run(() => link.current?.disconnect())}>Disconnect</button>
        <button className={btn} onClick={() => run(async () => { link.current?.forget(); log.add("forgot the device: the next Connect shows Chrome's list"); })}>Forget and choose again</button>
      </div>
      <p className="mt-3 text-sm">
        {reading ? <>Gap <b>{reading.bladeGap} µm</b> · feed {reading.feedingRpm} · burr {reading.grindRpm} rpm{reading.totalGrinds != null ? ` · ${reading.totalGrinds} grinds` : ""}</> : "No reading yet."}
      </p>
      <Log lines={log.lines} onClear={log.clear} />
    </Card>
  );
}

/** Whether the after-shot popup shows the TDS field (asked once in the first popup) */
function TdsPrefSwitch() {
  const [on, setOn] = useState(false);
  useEffect(() => { setOn(getTdsPref() === "yes"); }, []); // eslint-disable-line react-hooks/set-state-in-effect
  return (
    <label className="mt-3 flex min-h-11 items-center gap-3 text-base">
      <input type="checkbox" className="h-6 w-6" checked={on}
        onChange={(e) => { setOn(e.target.checked); setTdsPref(e.target.checked ? "yes" : "no"); }} />
      Show the TDS after every shot
      <span className="text-sm text-[var(--ink)]/60">(always shown while the DiFluid is connected)</span>
    </label>
  );
}

function DifluidCard() {
  const log = useLog();
  const [state, setState] = useState<DifluidState>("off");
  const [hint, setHint] = useState("");
  // Read after the page loads, and again once a connection changes it
  useEffect(() => { setHint(pairedHint("metbarista_difluid_access")); }, [state]); // eslint-disable-line react-hooks/set-state-in-effect
  const [tds, setTds] = useState<number | null>(null);
  const link = useRef<DifluidLink | null>(null);
  const add = log.add;
  useEffect(() => {
    const l = new DifluidLink(
      (t) => { setTds(t); add(`TDS ${t.toFixed(2)} %`); },
      (s, err) => { setState(s); add(`state: ${s}${err ? ` · ${err}` : ""}`); },
      (line) => add(line),
    );
    link.current = l;
    return () => l.disconnect();
  }, [add]);
  const run = (f: () => Promise<void> | void) => Promise.resolve().then(f).catch((e) => log.add(`error: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`));
  return (
    <Card title="Refractometer · DiFluid R2" state={state} hint={hint}>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btn} onClick={() => run(() => link.current?.connect())}>Connect</button>
        <button className={btn} disabled={state !== "on"} onClick={() => run(() => link.current?.measure())}>Measure</button>
        <button className={btn} onClick={() => run(() => link.current?.disconnect())}>Disconnect</button>
        <button className={btn} onClick={() => run(async () => { link.current?.forget(); log.add("forgot the device: the next Connect shows Chrome's list"); })}>Forget and choose again</button>
      </div>
      <p className="mt-3 text-sm">{tds != null ? <>Last TDS <b>{tds.toFixed(2)} %</b></> : "No result yet. Measure here, or press the button on the R2."}</p>
      <TdsPrefSwitch />
      <Log lines={log.lines} onClear={log.clear}
        hint={<>If it connects but no message ever arrives (no ← lines), the R2 may be locked to DiFluid&apos;s app: close the DiFluid app on your phone, turn the R2 off and on, and connect again.</>} />
    </Card>
  );
}

/** Pour-over's scale: the machine's, or a Bluetooth one (stays connected across pages) */
function ScaleCard() {
  const [source, setSource] = useState<ScaleSource>("machine");
  const [st, setSt] = useState<ScaleStatus>({ state: "off" });
  const [paired, setPaired] = useState<string | null>(null);
  useEffect(() => { setSource(scaleSource()); setSt(scaleStatus()); setPaired(scalePairedBefore()); }, []); // eslint-disable-line react-hooks/set-state-in-effect -- localStorage, after hydration
  useEffect(() => onScaleStatus((s) => { setSt(s); setPaired(scalePairedBefore()); }), []);
  useEffect(() => onScaleWeight(() => setSt(scaleStatus())), []);
  const pick = (s: ScaleSource) => { setSource(s); setScaleSource(s); };
  const bt = source === "bluetooth";
  return (
    <Card id="scale" title="Scale for pour-over" state={bt ? st.state : "on"}
      label={bt ? undefined : "Machine's scale"}
      hint={bt ? (st.name ?? paired ? `Bluetooth · ${st.name ?? paired}` : "Bluetooth · not paired yet") : "The Meticulous scale"}>
      <p className="text-sm text-[var(--ink)]/70">Which scale Pour-over reads. Espresso always uses the machine&apos;s own scale.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["machine", "bluetooth"] as const).map((s) => (
          <button key={s} onClick={() => pick(s)} aria-pressed={source === s}
            className={`h-12 rounded-md border px-3 text-base font-semibold ${source === s ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--ink)]/20"}`}>
            {s === "machine" ? "Machine's scale" : "Bluetooth scale"}
          </button>
        ))}
      </div>
      {bt && (
        <>
          <p className="mt-3 text-sm">Works with {Object.values(SCALE_NAMES).join(", ")}. Tested with a Timemore Basic 3 Link; the others aren&apos;t yet: if yours doesn&apos;t read, tell us on Discord. Close the scale&apos;s own app first: a scale takes one connection at a time.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={btn} disabled={st.state === "connecting"} onClick={() => connectScale()}>{st.state === "connecting" ? "Connecting…" : "Connect"}</button>
            <button className={btn} onClick={() => disconnectScale()}>Disconnect</button>
            <button className={btn} onClick={() => forgetScale()}>Forget and choose again</button>
          </div>
          {st.error && <p className="mt-2 text-sm text-[var(--stop)]">Couldn&apos;t connect: {st.error}.</p>}
          <p className="mt-3 text-sm">{st.state === "on"
            ? <>Reading <b>{st.weight != null ? `${st.weight.toFixed(1)} g` : "…"}</b> · stays connected while you go to Pour-over.</>
            : "Only the weight is read: the app never tares it, Pour-over keeps its own zero."}</p>
        </>
      )}
    </Card>
  );
}

function KettleCard() {
  const log = useLog();
  const add = log.add;
  const [ip, setIp] = useState("");
  const [state, setState] = useState("off");
  const [reading, setReading] = useState<KettleReading | null>(null);
  const [watching, setWatching] = useState(false);
  useEffect(() => { setIp(getKettleIp()); }, []); // eslint-disable-line react-hooks/set-state-in-effect -- localStorage, after hydration

  const once = useCallback(async (host: string, quiet = false) => {
    setState("connecting");
    try {
      const r = await readKettle(host, quiet ? () => {} : add);
      setReading(r); setState("on");
      add(`water ${r.temp ?? "—"}${r.target != null ? ` · set ${r.target}` : ""}${r.state ? ` · ${r.state}` : ""}`);
    } catch (e) {
      setState("off"); setWatching(false);
      add(`error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [add]);

  // Every 3 s while watching, the next read only after the last one finished
  useEffect(() => {
    if (!watching) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => { await once(ip, true); if (alive) timer = setTimeout(loop, 3000); };
    timer = setTimeout(loop, 3000);
    return () => { alive = false; clearTimeout(timer); };
  }, [watching, ip, once]);

  /** Looking for the kettle on the machine's network: how many addresses were asked (null: not looking) */
  const [searching, setSearching] = useState<number | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const search = async () => {
    const machine = getSavedIp() ?? "";
    if (!machine) { setSearchNote("Connect the machine first: the kettle is looked for on the machine's network."); return; }
    setSearchNote(null); setSearching(0);
    const found = await findKettle(machine, (n) => setSearching(n));
    setSearching(null);
    if (found) { setIp(found); setKettleIp(found); setSearchNote(`Found it at ${found}.`); void once(found); }
    else setSearchNote("No kettle answered on this network. Is it plugged in and on the same Wi-Fi as the machine?");
  };

  return (
    <Card title="Kettle · Fellow Stagg EKG Pro (Wi-Fi)" state={state} wifi
      hint={ip.trim() ? `Address ${ip.trim()}: read when you open it` : "No address yet: Find on Wi-Fi looks for it"}>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">Kettle address on your Wi-Fi
          <input className="w-48 rounded-md border border-[var(--ink)]/25 bg-transparent px-3 py-2" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="192.168.1.20"
            value={ip} onChange={(e) => setIp(e.target.value)} />
        </label>
        <button className={btn} disabled={!ip.trim()} onClick={() => { setKettleIp(ip); void once(ip); }}>Read now</button>
        <button className={btn} disabled={!ip} onClick={() => { setKettleIp(ip); setWatching((w) => !w); }}>{watching ? "Stop" : "Follow every 3 s"}</button>
        <button className={btn} disabled={searching != null} onClick={search}>
          {searching != null ? `Searching… ${Math.round((searching / 253) * 100)}%` : "Find on Wi-Fi"}
        </button>
      </div>
      {searchNote && <p className="mt-2 text-sm">{searchNote}</p>}
      <p className="mt-3 text-sm">
        {reading ? <>Water <b>{reading.temp != null ? `${reading.temp}°` : "— (off the base?)"}</b>{reading.target != null ? ` · set to ${reading.target}°` : ""}{reading.state ? ` · ${reading.state}` : ""}</> : "No reading yet."}
      </p>
      <p className="mt-1 text-xs text-[var(--ink)]/65">
        Read only: it asks the kettle its temperature and nothing else. The address is in the Fellow app or your router&apos;s device list.
        If the reading fails with a network error, the kettle may not let web pages read it.
      </p>
      <Log lines={log.lines} onClear={log.clear} />
    </Card>
  );
}

/**
 * Chrome remembers a paired device across visits only with its newer Bluetooth
 * permissions (a flag on many phones). Without it, every reopened page asks to
 * pick the grinder and the R2 again: say so, and how to turn it on.
 */
function ChromeForgets() {
  const [forgets, setForgets] = useState(false);
  useEffect(() => {
    const bt = (navigator as unknown as { bluetooth?: { getDevices?: () => Promise<unknown[]> } }).bluetooth;
    if (!bt) return;
    const paired = ["metbarista_grinder_access_v2", "metbarista_difluid_access"].some((k) => localStorage.getItem(k));
    if (!bt.getDevices) { setForgets(true); return; } // eslint-disable-line react-hooks/set-state-in-effect
    if (paired) bt.getDevices().then((d) => setForgets(d.length === 0), () => setForgets(true));
  }, []);
  if (!forgets) return null;
  return (
    <p className="rounded-md border border-[var(--warn)]/40 bg-[var(--warn)]/10 p-3 text-sm">
      <b>Chrome here forgets paired devices</b>, so the grinder and the R2 ask to be picked again each time.
      To make it remember: in Chrome open <code>chrome://flags</code>, search <i>Web Bluetooth new permissions backend</i>,
      set it to Enabled and tap Relaunch. Then connect each device here once more.
    </p>
  );
}

export default function BluetoothPage() {
  // true on the server render, the real answer once in the browser (no hydration mismatch)
  const supported = useSyncExternalStore(noSubscribe, bluetoothSupported, () => true);
  return (
    <div className="pt-1 space-y-4">
      <p className="text-sm text-[var(--ink)]/70">
        Your gear and the AI that reviews your shots. Pair and test the grinder and the refractometer any time, and read the kettle on your Wi-Fi.
        A device takes one connection at a time: close the maker&apos;s app first. Leaving this page disconnects them, so the Station can use them again.
      </p>
      {/* A tablet left on the machine came apart: the heat softened its glue */}
      <p className="rounded-md border border-[var(--warn)]/40 bg-[var(--warn)]/10 p-3 text-sm">
        <b>Keep the phone or tablet off the machine</b>: the heat from its top and sides can soften a screen&apos;s glue.
        Use a stand beside it, and don&apos;t leave it charging in the heat.
      </p>
      <ChromeForgets />
      {!supported && <p className="rounded-md bg-red-600/10 p-3 text-sm">This browser has no Bluetooth for web pages. Use Chrome on Android or a computer.</p>}
      <GrinderCard />
      <DifluidCard />
      <ScaleCard />
      <KettleCard />
      <AiReviewSetup />
    </div>
  );
}

/** The AI review's settings, also reachable from a shot's review panel */
function AiReviewSetup() {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  /** Bumped when a key is saved or cleared, so the header is read again */
  const [, setKeysVersion] = useState(0);
  // Read after the page loads (the pre-rendered page has no tablet storage)
  useEffect(() => { setSettings(loadAiSettings()); }, []); // eslint-disable-line react-hooks/set-state-in-effect
  const dest = settings ? destinationOf(settings) : null;
  const name = settings && dest ? destinationLabel(dest) : null;
  const keyed = !!dest && !!keyFor(dest);
  const ready = !!settings && (settings.provider === "custom" ? !!dest && !!settings.custom?.model.trim() : keyed);
  return (
    <Card id="ai-review" title="AI review" state={ready ? "on" : "off"} label={ready ? "Ready" : "Not set up"}
      icon={<Bot className="h-5 w-5 shrink-0 text-[var(--accent)]" />}
      hint={name ? `${name}${settings?.provider === "custom" ? (keyed ? " · key saved" : " · no key") : keyed ? " · key saved" : " · no key yet"}` : "Custom server: no URL yet"}>
      <p className="text-sm text-[var(--ink)]/70">Which AI reviews your shots (or your own server), its key and your setup. The review itself is on each shot&apos;s page.</p>
      {settings && (
        <div className="mt-3">
          <AiSettingsForm settings={settings} onChange={(next) => { setSettings(next); saveAiSettings(next); }} onKeys={() => setKeysVersion((v) => v + 1)} />
        </div>
      )}
    </Card>
  );
}
