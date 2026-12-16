/**
 * Device authorization for the Meticulous API.
 *
 * When the machine has `require_authorization` on, its /api/v1 routes and the
 * socket answer 401 ("UNAUTHORIZED") until this device is paired:
 *   1. POST /auth/request {name} shows Allow / Deny on the machine's dial,
 *   2. GET /auth/request/{id} turns "approved" with a one-time code,
 *   3. POST /auth/token {code, name} gives a bearer token, kept on this device.
 * A code from the dial's "Pair a device" screen can be typed in instead (step 3).
 * Machines without authorization (404 on these routes) work as before: no token, no header.
 */

import { machineBase } from "./machine-ip";
import { localNetworkRequestInit } from "./local-network";

const TOKEN_KEY = "metbarista_machine_token";

export function machineToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
function saveToken(token: string): void {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* storage off */ }
}
export function forgetMachineToken(): void {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage off */ }
}

/** The Authorization header for machine requests, when this device has a token */
export function authHeaders(): Record<string, string> {
  const t = machineToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

// ── "This device has to be allowed" (shown by <MachineAccess />) ──

type Listener = (needed: boolean) => void;
let needed = false;
const listeners = new Set<Listener>();
function setNeeded(v: boolean) {
  if (needed === v) return;
  needed = v;
  listeners.forEach((l) => l(v));
}
export function accessNeeded(): boolean { return needed; }
export function onAccessNeeded(l: Listener): () => void { listeners.add(l); return () => { listeners.delete(l); }; }

/** The machine refused this device: a stored token no longer works, so it's dropped */
export function markUnauthorized(): void {
  if (machineToken()) forgetMachineToken();
  setNeeded(true);
}

/** A name the dial shows for this device, e.g. "Not Nine Bar · Android" */
export function deviceName(): string {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const kind = /iPad/.test(ua) ? "iPad" : /iPhone/.test(ua) ? "iPhone"
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? "Android phone" : "Android tablet")
    : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "browser";
  return `Not Nine Bar · ${kind}`;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T | null; retryAfter: number | null }> {
  const base = machineBase();
  if (!base) throw new Error("No machine set up yet");
  const res = await fetch(`${base}/api/v1/auth${path}`, localNetworkRequestInit({
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(8000),
  }));
  const body = (await res.json().catch(() => null)) as T | null;
  const ra = Number(res.headers.get("Retry-After"));
  return { status: res.status, body, retryAfter: Number.isFinite(ra) && ra > 0 ? ra : null };
}

/** Trades a one-time pairing code for this device's token and keeps it */
export async function pairWithCode(code: string): Promise<void> {
  const clean = code.trim();
  if (!clean) throw new Error("Type the code the machine shows");
  const { status, body } = await call<{ token?: string; error?: string }>("/token", {
    method: "POST",
    body: JSON.stringify({ code: clean, name: deviceName() }),
  });
  if (status === 401) throw new Error("That code didn't work (wrong, used or expired): get a new one on the machine");
  if (status === 429) throw new Error("Too many tries: wait 30 seconds");
  if (status === 404) throw new Error("This machine's firmware doesn't use pairing");
  if (status !== 200 || !body?.token) throw new Error(`The machine answered ${status}`);
  saveToken(body.token);
  setNeeded(false);
}

export type AccessStep = "asking" | "waiting" | "paired";

/**
 * Asks the machine for access: the dial shows Allow / Deny for 60 s.
 * Resolves once this device is paired; throws with a plain reason otherwise.
 */
export async function requestAccess(onStep: (s: AccessStep) => void, signal?: AbortSignal): Promise<void> {
  onStep("asking");
  const asked = await call<{ id?: string; expires_in?: number }>("/request", {
    method: "POST",
    body: JSON.stringify({ name: deviceName() }),
  });
  if (asked.status === 409) throw new Error("The machine is already showing a request: answer it on the dial, then try again");
  if (asked.status === 429) throw new Error(`Too many requests: wait ${asked.retryAfter ?? 60} seconds`);
  if (asked.status === 404) throw new Error("This machine's firmware doesn't use pairing");
  if (asked.status !== 202 || !asked.body?.id) throw new Error(`The machine answered ${asked.status}`);
  onStep("waiting");
  const id = encodeURIComponent(asked.body.id);
  const until = Date.now() + ((asked.body.expires_in ?? 60) + 5) * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 1500));
    if (signal?.aborted) throw new Error("Cancelled");
    const { status, body } = await call<{ status?: string; code?: string }>(`/request/${id}`).catch(() => ({ status: 0, body: null }));
    if (status !== 200 || !body) continue; // a blip: ask again
    if (body.status === "denied") throw new Error("Denied on the machine");
    if (body.status === "expired") break;
    if (body.status === "approved" && body.code) {
      await pairWithCode(body.code);
      onStep("paired");
      return;
    }
  }
  throw new Error("Nobody answered on the machine in time: try again");
}
