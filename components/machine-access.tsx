"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle, KeyRound, Loader2, ShieldCheck, X } from "lucide-react";
import { accessNeeded, onAccessNeeded, pairWithCode, requestAccess, type AccessStep } from "@/lib/machine-auth";

/**
 * Shown on any page once the machine refuses this device (firmware with device
 * authorization): asks the machine, whose dial shows Allow / Deny, or takes a
 * code from the dial's "Pair a device" screen. Hidden on machines without it.
 */
export function MachineAccess() {
  const needed = useSyncExternalStore(onAccessNeeded, accessNeeded, () => false);
  const [hidden, setHidden] = useState(false);
  const [step, setStep] = useState<AccessStep | null>(null);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  // Allowed: reload so every part of the page reads the machine again, now with the token
  const done = () => { setStep("paired"); setTimeout(() => window.location.reload(), 1200); };

  async function ask() {
    setError("");
    abort.current?.abort();
    abort.current = new AbortController();
    try { await requestAccess(setStep, abort.current.signal); done(); }
    catch (e) { setStep(null); setError(e instanceof Error ? e.message : String(e)); }
  }
  async function pairCode() {
    setError("");
    setStep("asking");
    try { await pairWithCode(code); done(); }
    catch (e) { setStep(null); setError(e instanceof Error ? e.message : String(e)); }
  }

  if (!needed && step !== "paired") return null;
  if (hidden) return null;
  const busy = step === "asking" || step === "waiting";

  return (
    <div role="dialog" aria-label="Allow this device on the machine"
      className="fixed inset-x-3 bottom-3 z-[70] mx-auto max-w-md rounded-2xl border border-white/[0.1] bg-[#141414] p-4 text-[#fafafa] shadow-2xl">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#ffc400]/15 text-[#ffc400]">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Allow this device on your machine</p>
          <p className="mt-0.5 text-sm text-[#fafafa]/65">
            Your machine now asks before a device can use it. Tap below, then tap <b className="text-[#fafafa]">Allow</b> on the machine&apos;s dial within a minute. Once per device.
          </p>
        </div>
        <button onClick={() => { abort.current?.abort(); setHidden(true); }} aria-label="Not now"
          className="-m-1 rounded-lg p-2 text-[#fafafa]/50 hover:text-[#fafafa]">
          <X className="h-4 w-4" />
        </button>
      </div>

      {step === "paired" ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#4ade80]/20 bg-[#4ade80]/10 px-3 py-2.5 text-sm text-[#4ade80]">
          <CheckCircle className="h-4 w-4 shrink-0" /> Allowed. Reloading…
        </div>
      ) : (
        <>
          <button onClick={ask} disabled={busy}
            className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#ffc400] py-2.5 text-sm font-semibold text-[#0a0a0a] hover:bg-[#ffd23f] disabled:opacity-60">
            {step === "waiting" ? <><Loader2 className="h-4 w-4 animate-spin" /> Tap Allow on the machine…</>
              : step === "asking" ? <><Loader2 className="h-4 w-4 animate-spin" /> Asking the machine…</>
              : "Ask the machine"}
          </button>
          {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
          {showCode ? (
            <div className="mt-3 flex gap-2">
              <input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && pairCode()}
                placeholder="ABCD-EFGH" autoCapitalize="characters" autoComplete="off" spellCheck={false}
                aria-label="Pairing code from the machine"
                className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-white/[0.05] px-3 py-2.5 font-mono text-sm uppercase placeholder:text-[#fafafa]/25 focus:border-[#ffc400]/40 focus:outline-none" />
              <button onClick={pairCode} disabled={busy || !code.trim()}
                className="min-h-11 rounded-xl border border-white/[0.12] px-4 text-sm font-semibold disabled:opacity-40">Pair</button>
            </div>
          ) : (
            <button onClick={() => setShowCode(true)}
              className="mt-2 flex min-h-11 items-center gap-1.5 text-sm text-[#fafafa]/60 hover:text-[#fafafa]">
              <KeyRound className="h-4 w-4" /> Have a code from the machine&apos;s Pair a device screen?
            </button>
          )}
        </>
      )}
    </div>
  );
}
