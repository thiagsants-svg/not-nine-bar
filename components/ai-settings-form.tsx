"use client";

/**
 * The AI review's settings: which AI (or a custom server: protocol, base URL,
 * model ID), its key (kept only on this tablet, never in a backup; a custom
 * server's per origin, cleared only by its own button), the setup sent with
 * every review, the model and the language. Used on the Devices page and in
 * the review panel of a shot.
 */

import { useState } from "react";
import {
  clearKeyFor, destinationLabel, destinationOf, keyFor, keyLooksWrong, PREP_OPTIONS, PROTOCOLS, PROVIDERS, saveKeyFor,
  type AiSettings, type Protocol, type Provider,
} from "@/lib/ai";

export function AiSettingsForm({ settings, onChange, onKeys }: {
  settings: AiSettings;
  onChange: (next: AiSettings) => void;
  /** A key was saved or cleared */
  onKeys?: () => void;
}) {
  /** Bumped when a key is saved or cleared, so the key status is read again */
  const [, setKeysVersion] = useState(0);
  const [keyInput, setKeyInput] = useState("");
  const update = onChange;
  // The key of where a review would go: switching AI or editing the URL only picks another one
  const dest = destinationOf(settings);
  const hasKey = !!dest && !!keyFor(dest);
  const isCustom = settings.provider === "custom";
  const custom = settings.custom ?? { protocol: "openai" as Protocol, baseUrl: "", model: "" };
  const setCustom = (patch: Partial<typeof custom>) => update({ ...settings, custom: { ...custom, ...patch } });
  const setup = settings.setup ?? {};
  const setSetup = (patch: Partial<NonNullable<AiSettings["setup"]>>) => update({ ...settings, setup: { ...setup, ...patch } });
  const info = PROVIDERS[settings.provider];
  const field = "h-11 w-full rounded-md border border-[var(--ink)]/20 bg-transparent px-3 text-base text-[var(--ink)]";
  const keyWrong = keyLooksWrong(settings.provider, keyInput);
  const keysChanged = () => { setKeysVersion((v) => v + 1); onKeys?.(); };

  return (
        <div className="grid gap-3 rounded-md bg-[var(--ink)]/[0.04] p-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">AI</span>
            <select value={settings.provider} onChange={(e) => update({ ...settings, provider: e.target.value as Provider })} className={field}>
              {(Object.keys(PROVIDERS) as Provider[]).map((p) => <option key={p} value={p}>{PROVIDERS[p].name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">Language</span>
            <select value={settings.language} onChange={(e) => update({ ...settings, language: e.target.value as AiSettings["language"] })} className={field}>
              <option value="en">English</option>
              <option value="pt-BR">Português</option>
            </select>
          </label>
          {isCustom && <>
            <label className="grid gap-1 text-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">Protocol</span>
              <select value={custom.protocol} onChange={(e) => setCustom({ protocol: e.target.value as Protocol })} className={field}>
                {(Object.keys(PROTOCOLS) as Protocol[]).map((p) => <option key={p} value={p}>{PROTOCOLS[p]}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">Model ID</span>
              <input value={custom.model} onChange={(e) => setCustom({ model: e.target.value })} placeholder="e.g. llama-3.3-70b" className={field} />
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">Base URL</span>
              <input value={custom.baseUrl} onChange={(e) => setCustom({ baseUrl: e.target.value })} inputMode="url" autoComplete="off"
                placeholder={custom.protocol === "openai" ? "e.g. https://my-server.example/v1 (…/chat/completions is added)" : "e.g. https://my-server.example (…/v1/messages is added)"}
                className={field} />
              {custom.baseUrl.trim() && !dest && <span className="text-xs font-semibold text-[var(--accent)]">Not a web address: start it with https:// (or http:// on this network).</span>}
            </label>
          </>}
          <div className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">
              Key{isCustom ? " (optional)" : ""} {hasKey ? <span className="normal-case tracking-normal text-[var(--good)]">· saved on this tablet{dest ? ` for ${destinationLabel(dest)}` : ""}</span> : null}
            </span>
            <div className="flex gap-2">
              <input type="password" autoComplete="off" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} disabled={!dest}
                placeholder={hasKey ? "Paste a new key to replace it" : isCustom ? "The server's key, if it asks for one" : `Paste your ${info.name} key${info.keyPrefix ? ` (${info.keyPrefix}…)` : ""}`}
                aria-label="API key" className={`${field} min-w-0 flex-1`} />
              <button type="button" disabled={!keyInput.trim() || !dest}
                onClick={() => { if (dest) saveKeyFor(dest, keyInput); setKeyInput(""); keysChanged(); }}
                className="h-11 shrink-0 rounded-md bg-[var(--primary)] px-4 text-sm font-bold text-[var(--on-primary)] disabled:opacity-40">Save key</button>
            </div>
            {hasKey && dest && (
              <button type="button" onClick={() => { clearKeyFor(dest); keysChanged(); }}
                className="h-10 w-fit rounded-md border border-[var(--ink)]/25 px-3 text-sm font-semibold">
                Clear key for {destinationLabel(dest)}
              </button>
            )}
            {!isCustom && keyWrong && <p className="text-xs font-semibold text-[var(--accent)]">That doesn&apos;t look like a {info.name} key (it should start with {info.keyPrefix}).</p>}
            <p className="text-xs text-[var(--ink)]/65">
              {isCustom
                ? <>Kept only on this tablet, never in a backup, and sent only to {dest ? destinationLabel(dest) : "this server"}: each server keeps its own key, and an official key is never sent here. Without a key, no key is sent.</>
                : <>Kept only on this tablet, never in a backup, and sent only to {info.name}.{" "}
                  <a href={info.keyUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Get a key</a>
                  {" "}· each review costs a few cents on your account there.</>}
            </p>
          </div>
          {/* The setup, told once: sent with every review */}
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70 sm:col-span-2">Your setup (sent with every review)</p>
          <label className="grid gap-1 text-sm">
            <span className="text-xs text-[var(--ink)]/70">Grinder step (µm)</span>
            <input type="number" inputMode="decimal" value={setup.grindStepUm ?? ""} placeholder="5 on the Motto 80"
              onChange={(e) => setSetup({ grindStepUm: e.target.value === "" ? undefined : Number(e.target.value) })} className={field} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-xs text-[var(--ink)]/70">I drink it</span>
            <select value={setup.drink ?? ""} onChange={(e) => setSetup({ drink: (e.target.value || undefined) as NonNullable<AiSettings["setup"]>["drink"] })} className={field}>
              <option value="">—</option>
              <option value="espresso">Straight</option>
              <option value="milk">With milk</option>
              <option value="both">Both</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-xs text-[var(--ink)]/70">Basket</span>
            <input value={setup.basket ?? ""} placeholder="e.g. IMS 18 g, the Meticulous stock basket"
              onChange={(e) => setSetup({ basket: e.target.value })} className={field} />
          </label>
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-xs text-[var(--ink)]/70">Water</span>
            <input value={setup.water ?? ""} placeholder="e.g. filtered tap, Third Wave Water, mineral water brand"
              onChange={(e) => setSetup({ water: e.target.value })} className={field} />
          </label>
          <div className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-xs text-[var(--ink)]/70">Puck preparation</span>
            <div className="flex flex-wrap gap-2">
              {Object.entries(PREP_OPTIONS).map(([k, label]) => {
                const on = setup.prep?.includes(k) ?? false;
                return (
                  <button key={k} type="button" aria-pressed={on}
                    onClick={() => setSetup({ prep: on ? (setup.prep ?? []).filter((x) => x !== k) : [...(setup.prep ?? []), k] })}
                    className={`h-10 rounded-full border px-3 text-sm ${on ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--ink)]/25 text-[var(--ink)]/80"}`}>
                    {label.split(" (")[0]}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-xs text-[var(--ink)]/70">Anything else about your setup</span>
            <textarea rows={2} value={setup.notes ?? ""} onChange={(e) => setSetup({ notes: e.target.value })}
              className="w-full resize-none rounded-md border border-[var(--ink)]/20 bg-transparent px-3 py-2 text-base" />
          </label>
          {!isCustom && (
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/70">Model</span>
            <input value={settings.models[settings.provider as Exclude<Provider, "custom">] ?? ""} placeholder={info.defaultModel}
              onChange={(e) => update({ ...settings, models: { ...settings.models, [settings.provider]: e.target.value } })} className={field} />
          </label>
          )}
        </div>
  );
}
