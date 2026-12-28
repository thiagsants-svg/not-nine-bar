"use client";

/**
 * Refractometer away from the machine: dose, yield and TDS (typed, or read
 * from a DiFluid R2 over Bluetooth) give the extraction at once, for espresso,
 * filter and more. Saving it, with the coffee, is optional. Works with no
 * internet once opened (public/refractometer-sw.js). See lib/tds-log.ts.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bluetooth, Loader2, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { BrewChart } from "@/components/brew-chart";
import { BrewReadingNote } from "@/components/brew-reading";
import { PickField } from "@/components/coffee-sheet";
import { BASE_PATH } from "@/lib/base-path";
import { activeBeans } from "@/lib/coffees";
import { formatRatio, rememberBeans } from "@/lib/recipe";
import { useDifluid } from "@/lib/station/use-difluid";
import {
  METHODS, deleteReading, filterLike, loadReadings, newStamp, oddReading, readNumber, sameCoffeeReadings, saveReading, targetOf,
  verdict, yieldOf, type BrewMethod, type TdsReading,
} from "@/lib/tds-log";

const input = "w-full min-h-11 rounded-md border border-[var(--ink)]/25 bg-transparent px-3 py-2 text-base";
const btn = "min-h-11 rounded-lg px-4 py-2 text-base font-semibold active:scale-[0.97] disabled:opacity-40";
const ghost = `${btn} border border-[var(--ink)]/25`;

const noSubscribe = () => () => {};
const hasBluetooth = () => "bluetooth" in navigator;
const ratioOf = (r: { dose: number; drink: number }) => r.drink / r.dose;
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export default function RefractometerPage() {
  const [method, setMethod] = useState<BrewMethod>("espresso");
  const [dose, setDose] = useState("");
  const [drink, setDrink] = useState("");
  const [tdsText, setTds] = useState("");
  const [coffee, setCoffee] = useState("");
  const [grind, setGrind] = useState("");
  const [notes, setNotes] = useState("");
  const [face, setFace] = useState<"like" | "dislike" | undefined>();
  const [list, setList] = useState<TdsReading[]>([]);
  const [beans, setBeans] = useState<string[]>([]);
  /** A saved reading opened again: saving replaces it */
  const [editing, setEditing] = useState<TdsReading | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const bluetooth = useSyncExternalStore(noSubscribe, hasBluetooth, () => false);
  const { difluid, deviceTds, measuring, noReply, difluidTap } = useDifluid(setError);

  useEffect(() => {
    // This browser's own data, after the first render
    const all = loadReadings();
    /* eslint-disable react-hooks/set-state-in-effect */
    setList(all);
    setBeans(activeBeans());
    if (all[0]) { setMethod(all[0].method); setDose(String(all[0].dose)); }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  useEffect(() => {
    if (deviceTds) { setTds(deviceTds.value.toFixed(2)); setSaved(false); } // eslint-disable-line react-hooks/set-state-in-effect
  }, [deviceTds]);
  // Kept on the phone for when there's no signal (this page only)
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => { if (e.data === "kept") setOffline(true); };
    const sw = navigator.serviceWorker;
    sw.addEventListener("message", onMessage);
    sw.startMessages();
    sw.register(`${BASE_PATH}/refractometer-sw.js`, { scope: `${BASE_PATH}/refractometer/` }).then((reg) => {
      const worker = reg.active ?? reg.waiting ?? reg.installing;
      if (!worker) return;
      const ask = () => { if (worker.state === "activated") worker.postMessage("keep"); };
      ask();
      worker.addEventListener("statechange", ask);
    }).catch(() => { /* this browser can't: the page still works online */ });
    return () => sw.removeEventListener("message", onMessage);
  }, []);

  const m = METHODS[method];
  const d = readNumber(dose), y = readNumber(drink), tds = readNumber(tdsText);
  const ratio = d && y ? y / d : null;
  const ey = yieldOf(tds, y, d);
  const odd = ey != null && oddReading(ey);
  const filter = filterLike(method, ratio);
  const past = sameCoffeeReadings(list, coffee, method, editing?.at, editing?.id).slice(0, 6);

  const pickMethod = (next: BrewMethod) => {
    if (next === method) return;
    setMethod(next); setSaved(false);
    // Another brew, another dose: the last one used with it
    if (!editing) { setDose(String(list.find((r) => r.method === next)?.dose ?? "")); setDrink(""); setTds(""); }
  };
  /** Ready for the next cup: the method, dose, coffee and grind stay */
  const clear = () => { setEditing(null); setDrink(""); setTds(""); setNotes(""); setFace(undefined); setError(null); };
  const save = () => {
    if (!d || !y || !tds || ey == null) return;
    try {
      setList(saveReading({
        ...(editing ? { id: editing.id, at: editing.at } : newStamp()), method, dose: d, drink: y, tds, ey,
        ...(coffee.trim() ? { coffee: coffee.trim() } : {}), ...(grind.trim() ? { grind: grind.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}), ...(face ? { face } : {}),
      }));
      // New coffees join the shelf; editing an old reading doesn't reorder it
      if (!editing) rememberBeans(coffee);
    } catch { setError("This browser couldn't save it (storage full or blocked)."); return; }
    setBeans(activeBeans());
    clear(); setSaved(true);
  };
  const open = (r: TdsReading) => {
    setEditing(r); setSaved(false); setError(null);
    setMethod(r.method); setDose(String(r.dose)); setDrink(String(r.drink)); setTds(r.tds.toFixed(2));
    setCoffee(r.coffee ?? ""); setGrind(r.grind ?? ""); setNotes(r.notes ?? ""); setFace(r.face);
    top.current?.scrollIntoView({ block: "end" });
  };
  const remove = (r: TdsReading) => {
    if (!window.confirm("Delete this reading?")) return;
    try { setList(deleteReading(r.id)); } catch { setError("This browser couldn't save the change."); return; }
    if (editing?.id === r.id) clear();
  };

  const big = (label: string, unit: string, value: string, set: (v: string) => void, example: string) => (
    <label className="grid min-w-0 gap-1 rounded-lg border border-[var(--ink)]/25 px-2.5 py-2 focus-within:border-[var(--ink)]">
      <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">{label} <span className="font-normal normal-case">{unit}</span></span>
      <input inputMode="decimal" autoComplete="off" value={value} placeholder={example} aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => { set(e.target.value); setSaved(false); }}
        className="w-full min-w-0 bg-transparent text-3xl font-extrabold tabular-nums outline-none placeholder:font-medium placeholder:text-[var(--ink)]/25" />
    </label>
  );

  return (
    <div className="grid gap-4 pt-1 lg:grid-cols-2 lg:items-start lg:gap-8">
      <div className="grid gap-3">
        <div ref={top} />
        <div role="radiogroup" aria-label="Brew" className="grid grid-cols-5 overflow-hidden rounded-lg border border-[var(--ink)]/25">
          {(Object.keys(METHODS) as BrewMethod[]).map((k) => (
            <button key={k} role="radio" aria-checked={k === method} onClick={() => pickMethod(k)}
              className={`min-h-11 min-w-0 text-xs font-semibold sm:text-sm ${k === method ? "bg-[var(--ink)] text-[var(--paper)]" : "text-[var(--ink)]/80"}`}>
              {METHODS[k].label}
            </button>
          ))}
        </div>

        {editing && (
          <div className="flex items-center justify-between gap-2 rounded-md bg-[var(--ink)]/[0.06] py-1 pl-3 text-sm">
            Editing the reading of {when(editing.at)}
            <button className="min-h-11 px-3 font-semibold underline" onClick={clear}>Cancel</button>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          {big("Dose", "g", dose, setDose, m.dose)}
          {big(m.liquid, "g", drink, setDrink, m.drink)}
          {big("TDS", "%", tdsText, setTds, m.tds)}
        </div>
        {m.hint && <p className="text-sm text-[var(--ink)]/70">{m.hint}</p>}

        {bluetooth ? (
          <button className={`${ghost} w-full`} onClick={() => { setError(null); difluidTap(); }} disabled={difluid === "connecting" || measuring}>
            <span className="inline-flex items-center gap-2">
              {difluid === "connecting" || measuring ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bluetooth className="h-5 w-5" />}
              {difluid === "connecting" ? "Connecting to the DiFluid…" : measuring ? "Measuring…" : difluid === "on" ? "Measure with the DiFluid" : "Connect the DiFluid R2"}
            </span>
          </button>
        ) : (
          <p className="text-sm text-[var(--ink)]/70">Type the TDS you read. To get it from a DiFluid R2 by Bluetooth, open this page in Bluefy (iPhone) or Chrome (Android, computer).</p>
        )}
        {noReply && <p className="text-sm text-[var(--warn)]">No reading came back: measure on the R2 itself, or type the TDS.</p>}
        {error && <p role="alert" className="text-sm text-[var(--bad)]">{error}</p>}

        {/* The answer */}
        <section aria-live="polite" className="rounded-lg border-2 border-[var(--ink)]/80 p-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">Extraction</p>
              <p className="text-5xl font-extrabold leading-none tabular-nums">{ey != null ? ey.toFixed(1) : "—"}<span className="ml-1 text-2xl font-semibold">%</span></p>
            </div>
            <p className="text-right text-xl font-bold tabular-nums">{ratio ? formatRatio(ratio) : "—"}<span className="block text-xs font-normal text-[var(--ink)]/70">ratio</span></p>
          </div>
          <p className={`mt-2 text-base font-semibold ${odd ? "text-[var(--warn)]" : ""}`}>
            {ey != null && tds && ratio ? verdict(method, tds, ey, ratio) : `Fill in dose, ${m.liquid.toLowerCase()} and TDS.`}
          </p>
        </section>

        {ey != null && tds && !odd && <>
          <div className="sm:max-w-md">
            <BrewChart filter={filter} target={targetOf(method, ratio)} shot={{ tds, ey }} past={past} />
          </div>
          {method === "filter" && filter && (
            <BrewReadingNote point={{ tds, ey }} target={targetOf(method, ratio)} drink={y} previous={past[0] ?? null} face={face ?? null} />
          )}
        </>}

        {/* Optional: which coffee it was */}
        <div className="grid grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-2">
          <PickField label="Coffee (optional)" value={coffee} onChange={(v) => { setCoffee(v); setSaved(false); }} items={beans} inputClass={input} />
          <label className="grid min-w-0 gap-1 text-sm"><span>Grind</span>
            <input className={input} value={grind} onChange={(e) => setGrind(e.target.value)} />
          </label>
        </div>
        <div className="flex gap-2">
          <input aria-label="Notes" placeholder="Notes" className={`${input} min-w-0 flex-1`} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <button aria-label="Liked" aria-pressed={face === "like"} onClick={() => setFace(face === "like" ? undefined : "like")}
            className={`${ghost} px-3 ${face === "like" ? "border-[var(--good)] bg-[var(--good)]/15" : ""}`}><ThumbsUp className="h-5 w-5" /></button>
          <button aria-label="Disliked" aria-pressed={face === "dislike"} onClick={() => setFace(face === "dislike" ? undefined : "dislike")}
            className={`${ghost} px-3 ${face === "dislike" ? "border-[var(--bad)] bg-[var(--bad)]/15" : ""}`}><ThumbsDown className="h-5 w-5" /></button>
        </div>
        <button className={`${btn} min-h-12 w-full bg-[var(--primary)] text-[var(--on-primary)]`} disabled={ey == null} onClick={save}>
          {editing ? "Save changes" : "Save reading"}
        </button>
        {saved && <p role="status" className="text-center text-sm font-semibold text-[var(--good)]">Saved on this device.</p>}
      </div>

      <section className="grid gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--ink)]/70">Readings</h2>
        {list.length === 0 && <p className="text-sm text-[var(--ink)]/70">None saved yet.</p>}
        {list.map((r) => (
          <div key={r.id} className={`flex items-stretch rounded-lg border ${editing?.id === r.id ? "border-[var(--primary)]" : "border-[var(--ink)]/15"}`}>
            <button className="min-w-0 flex-1 p-3 text-left" onClick={() => open(r)}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate font-semibold">{r.coffee ?? METHODS[r.method].label}</span>
                <span className="shrink-0 font-bold tabular-nums">EY {r.ey.toFixed(1)}%</span>
              </span>
              <span className="block text-sm tabular-nums text-[var(--ink)]/75">
                {r.coffee ? `${METHODS[r.method].label} · ` : ""}{r.dose} g → {r.drink} g ({formatRatio(ratioOf(r))}) · TDS {r.tds.toFixed(2)}%
              </span>
              <span className="flex items-center gap-1.5 text-sm text-[var(--ink)]/60">
                {when(r.at)}{r.grind ? ` · grind ${r.grind}` : ""}
                {r.face === "like" && <ThumbsUp aria-label="Liked" className="h-4 w-4 text-[var(--good)]" />}
                {r.face === "dislike" && <ThumbsDown aria-label="Disliked" className="h-4 w-4 text-[var(--bad)]" />}
              </span>
              {r.notes && <span className="mt-1 block break-words text-sm text-[var(--ink)]/80">{r.notes}</span>}
            </button>
            <button aria-label="Delete reading" onClick={() => remove(r)} className="flex w-12 shrink-0 items-center justify-center text-[var(--ink)]/50"><Trash2 className="h-5 w-5" /></button>
          </div>
        ))}
        {offline && <p className="text-sm text-[var(--ink)]/60">This page is kept on this device: it opens with no internet.</p>}
      </section>
    </div>
  );
}
