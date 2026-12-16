/**
 * A Bluetooth coffee scale for pour-over, instead of the Meticulous scale
 * (Web Bluetooth, Chrome on Android). The weight is only read: no tare is
 * sent, the Pour-over page keeps its own zero.
 *
 * Protocols ported from esp-arduino-ble-scales (MIT, © kstam and the
 * GaggiMate contributors, github.com/gaggimate/esp-arduino-ble-scales) and
 * BOOKOO's open protocol (github.com/BooKooCode/OpenSource). Tested with a
 * Timemore Basic 3 Link (Dot driver); the others not with a real scale yet.
 *
 * - BOOKOO (Themis, Mini): service 0FFE, weight notified on FF11 in 20-byte
 *   frames. Streams once subscribed: nothing is written to it.
 * - Timemore Black Mirror / Basic ("Timemore Scale"): service 181D, weight
 *   indicated on 2A9D in 9-byte frames; it asks for `02 00` on 2A9D, then a
 *   `00` every 2 s to keep streaming.
 * - Timemore Dot ("TIMEMORE_Dot") and Basic 3 / Basic 3 Link ("basic3…"):
 *   service FFF0, framed A5 5A on FFF1; on connect it is set to grams and
 *   plain weighing mode (no tare). The Basic 3 speaks the Dot's protocol
 *   (same frames and commands in Beanconqueror's driver, MIT).
 */

export type ScaleKind = "bookoo" | "timemore" | "timemore-dot";

export const SCALE_NAMES: Record<ScaleKind, string> = {
  bookoo: "BOOKOO",
  timemore: "Timemore Black Mirror / Basic",
  "timemore-dot": "Timemore Dot / Basic 3",
};

const BOOKOO = { service: 0x0ffe, weight: 0xff11 };
const TIMEMORE = { service: 0x181d, weight: 0x2a9d };
const DOT = { service: 0xfff0, weight: 0xfff1, command: 0xfff2 };

/** Which driver a device is, by the name it advertises */
export function kindOf(name: string | undefined): ScaleKind | null {
  if (!name) return null;
  if (name.startsWith("BOOKOO_SC")) return "bookoo";
  if (name.startsWith("Timemore Scale")) return "timemore";
  if (name.startsWith("TIMEMORE_Dot") || /tes017|basic\s?3/i.test(name) || /timemore.*basic|basic.*timemore/i.test(name)) return "timemore-dot";
  return null;
}

// ── Parsers: grams out of the bytes, or null ──

/** BOOKOO: 03 0B … sign at 6 ('-'), weight ×100 at 7–9, XOR of 0–18 at 19 */
export function parseBookoo(b: Uint8Array): number | null {
  if (b.length < 20 || b[0] !== 0x03 || b[1] !== 0x0b) return null;
  let x = 0;
  for (let i = 0; i < 19; i++) x ^= b[i];
  if (x !== b[19]) return null;
  const w = ((b[7] << 16) | (b[8] << 8) | b[9]) / 100;
  return b[6] === 0x2d ? -w : w;
}

/** Timemore: 10, dripper weight, scale weight (both little-endian int32, ×10) */
export function parseTimemore(b: Uint8Array): number | null {
  if (b.length < 9 || b[0] !== 0x10) return null;
  return new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(5, true) / 10;
}

/** CRC-16/MODBUS (the Dot's frames) */
export function crc16(b: Uint8Array): number {
  let crc = 0xffff;
  for (const x of b) {
    crc ^= x;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

/** A Dot command: A5 5A 03 type len(2) payload crc(2) */
export function dotCommand(type: number, payload: number[] = []): Uint8Array {
  const head = [0xa5, 0x5a, 0x03, type, payload.length >> 8, payload.length & 0xff, ...payload];
  const crc = crc16(new Uint8Array(head));
  return new Uint8Array([...head, crc >> 8, crc & 0xff]);
}

/**
 * Whole Dot frames out of what has arrived: their weights (big-endian int32,
 * ×10) and the bytes still waiting for the rest of a frame.
 */
export function readDot(buf: Uint8Array): { weights: number[]; rest: Uint8Array } {
  const weights: number[] = [];
  let i = 0;
  while (i < buf.length) {
    if (buf[i] !== 0xa5) { i++; continue; }
    if (i + 8 > buf.length) break;
    const len = (buf[i + 4] << 8) | buf[i + 5];
    if (buf[i + 1] !== 0x5a || len > 64) { i++; continue; }
    const end = i + 6 + len + 2;
    if (end > buf.length) break;
    const cls = buf[i + 2], type = buf[i + 3];
    if ((cls === 1 || cls === 2) && type === 1 && len >= 8) {
      weights.push(new DataView(buf.buffer, buf.byteOffset + i + 6, 4).getInt32(0, false) / 10);
    }
    i = end;
  }
  return { weights, rest: buf.slice(i) };
}

// ── The link (one for the whole app: it stays up between pages) ──

interface BtChar extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<BtChar>;
  writeValueWithResponse?(d: BufferSource): Promise<void>;
  writeValueWithoutResponse?(d: BufferSource): Promise<void>;
  writeValue(d: BufferSource): Promise<void>;
}
interface BtService { getCharacteristic(uuid: number): Promise<BtChar> }
interface BtServer { connected: boolean; getPrimaryService(uuid: number): Promise<BtService>; disconnect(): void }
interface BtDevice extends EventTarget { name?: string; gatt?: { connect(): Promise<BtServer> } }
interface BtNav {
  bluetooth?: {
    requestDevice(o: { filters: { namePrefix: string }[]; optionalServices: number[] }): Promise<BtDevice>;
    getDevices?(): Promise<BtDevice[]>;
  };
}

export type ScaleState = "off" | "connecting" | "on";
export interface ScaleStatus { state: ScaleState; name?: string; kind?: ScaleKind; error?: string; weight?: number }

/** "machine" (the Meticulous scale) or "bluetooth" (this one), for pour-over */
const SOURCE_KEY = "metbarista_pour_scale_source";
/** A scale was chosen before: Connect goes to it without Chrome's list */
const PAIRED_KEY = "metbarista_ble_scale_paired";

export type ScaleSource = "machine" | "bluetooth";
export function scaleSource(): ScaleSource {
  try { return localStorage.getItem(SOURCE_KEY) === "bluetooth" ? "bluetooth" : "machine"; } catch { return "machine"; }
}
export function setScaleSource(s: ScaleSource): void {
  try { localStorage.setItem(SOURCE_KEY, s); } catch { /* storage off */ }
}
export function scalePairedBefore(): string | null {
  try { return localStorage.getItem(PAIRED_KEY); } catch { return null; }
}

type Listener = (s: ScaleStatus) => void;
type WeightListener = (grams: number) => void;

let status: ScaleStatus = { state: "off" };
let device: BtDevice | null = null;
let server: BtServer | null = null;
let keepAlive: ReturnType<typeof setInterval> | null = null;
let chooseNew = false;
const listeners = new Set<Listener>();
const weightListeners = new Set<WeightListener>();

function set(next: Partial<ScaleStatus>) {
  status = { ...status, ...next };
  listeners.forEach((l) => l(status));
}
function weigh(g: number) {
  status = { ...status, weight: g };
  weightListeners.forEach((l) => l(g));
}

export function scaleStatus(): ScaleStatus { return status; }
export function onScaleStatus(l: Listener): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
export function onScaleWeight(l: WeightListener): () => void { weightListeners.add(l); return () => { weightListeners.delete(l); }; }

const bytesOf = (c: BtChar) => {
  const v = c.value;
  return v ? new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)) : new Uint8Array(0);
};
const write = (c: BtChar, d: Uint8Array) =>
  (c.writeValueWithResponse?.bind(c) ?? c.writeValue.bind(c))(d as BufferSource);

function dropped() {
  if (keepAlive) clearInterval(keepAlive);
  keepAlive = null;
  server = null;
  set({ state: "off" });
}

/** Needs a tap the first time (Chrome's list); a scale chosen before is reused */
export async function connectScale(): Promise<void> {
  const bt = (navigator as unknown as BtNav).bluetooth;
  if (!bt) { set({ state: "off", error: "this browser has no Bluetooth for web pages (use Chrome on the tablet)" }); return; }
  if (server?.connected) return;
  set({ state: "connecting", error: undefined });
  try {
    if (!device) {
      const known = scalePairedBefore() && !chooseNew ? ((await bt.getDevices?.().catch(() => [])) ?? []) : [];
      chooseNew = false;
      device = known.find((d) => kindOf(d.name)) ?? await bt.requestDevice({
        // Chrome matches name prefixes case by case: the Basic 3's exact spelling isn't known yet
        filters: ["BOOKOO_SC", "Timemore", "TIMEMORE", "timemore", "Basic3", "basic3", "BASIC3", "Basic 3", "basic 3", "BASIC 3", "TES017"]
          .map((namePrefix) => ({ namePrefix })),
        optionalServices: [BOOKOO.service, TIMEMORE.service, DOT.service],
      });
      device.addEventListener("gattserverdisconnected", dropped);
    }
    const kind = kindOf(device.name);
    if (!kind) throw Object.assign(new Error("not a scale this app knows"), { name: "NotSupportedError" });
    let s: BtServer | null = null;
    for (let attempt = 1; !s; attempt++) {
      try { s = await device.gatt!.connect(); }
      catch (e) { if (attempt >= 3) throw e; await new Promise((r) => setTimeout(r, 1000)); }
    }
    server = s;
    if (kind === "bookoo") {
      const c = await (await s.getPrimaryService(BOOKOO.service)).getCharacteristic(BOOKOO.weight);
      c.addEventListener("characteristicvaluechanged", () => { const g = parseBookoo(bytesOf(c)); if (g != null) weigh(g); });
      await c.startNotifications();
    } else if (kind === "timemore") {
      const c = await (await s.getPrimaryService(TIMEMORE.service)).getCharacteristic(TIMEMORE.weight);
      c.addEventListener("characteristicvaluechanged", () => { const g = parseTimemore(bytesOf(c)); if (g != null) weigh(g); });
      await c.startNotifications();
      await write(c, new Uint8Array([0x02, 0x00]));
      keepAlive = setInterval(() => { write(c, new Uint8Array([0x00])).catch(() => {}); }, 2000);
    } else {
      const service = await s.getPrimaryService(DOT.service);
      const c = await service.getCharacteristic(DOT.weight);
      const cmd = await service.getCharacteristic(DOT.command);
      let pending: Uint8Array = new Uint8Array(0);
      c.addEventListener("characteristicvaluechanged", () => {
        const b = bytesOf(c);
        const joined = new Uint8Array(pending.length + b.length);
        joined.set(pending); joined.set(b, pending.length);
        const { weights, rest } = readDot(joined);
        pending = rest.length > 128 ? new Uint8Array(0) : rest;
        weights.forEach(weigh);
      });
      await c.startNotifications();
      await new Promise((r) => setTimeout(r, 500));
      await write(cmd, dotCommand(0x06, [0x00])); // grams
      await new Promise((r) => setTimeout(r, 200));
      await write(cmd, dotCommand(0x08, [0x01, 0x00])); // plain weighing
    }
    try { localStorage.setItem(PAIRED_KEY, device.name ?? "1"); } catch { /* storage off */ }
    set({ state: "on", name: device.name, kind });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    if (server?.connected) server.disconnect();
    server = null;
    if (name === "NotFoundError" || name === "SecurityError" || name === "NotSupportedError") device = null;
    set({
      state: "off",
      error: name === "NotFoundError" ? undefined
        : name === "NotSupportedError" ? "that device isn't a BOOKOO or Timemore scale"
        : "the scale didn't answer: turn it on, keep it near the tablet and tap again",
    });
  }
}

export function disconnectScale(): void {
  if (server?.connected) server.disconnect();
  dropped();
}

/** Forget the scale: the next Connect shows Chrome's list again */
export function forgetScale(): void {
  disconnectScale();
  device = null;
  chooseNew = true;
  try { localStorage.removeItem(PAIRED_KEY); } catch { /* storage off */ }
  set({ name: undefined, kind: undefined, weight: undefined });
}
