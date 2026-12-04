/**
 * The machine was updated: its software version (GET /machine, read only)
 * differs from the one last seen on this device. The Station then shows one
 * line until it's dismissed: the heating forecast relearns, and what to check
 * on the first shot. Kept on this device; nothing is written to the machine.
 */

import type { MachineInfo } from "./types";

const SEEN_KEY = "metbarista_machine_version";
const NOTE_KEY = "metbarista_machine_update";
/** The note goes away by itself after this long */
const KEEP_MS = 14 * 86_400_000;

export interface MachineUpdate { from: string; to: string; at: number }

/** The version that tells one machine software from the next (the image's, else the firmware's) */
export function machineVersion(info: Pick<MachineInfo, "image_version" | "firmware">): string | undefined {
  return info.image_version || info.firmware || undefined;
}

/** Records the version seen now; a change from the last one leaves the note */
export function noteMachineVersion(version: string | undefined, now = Date.now()): void {
  if (!version) return;
  try {
    const seen = localStorage.getItem(SEEN_KEY);
    if (seen === version) return;
    localStorage.setItem(SEEN_KEY, version);
    // The first time on this device there is nothing to compare with
    if (seen) localStorage.setItem(NOTE_KEY, JSON.stringify({ from: seen, to: version, at: now } satisfies MachineUpdate));
  } catch { /* storage blocked */ }
}

/** The update note to show, if any */
export function pendingMachineUpdate(now = Date.now()): MachineUpdate | null {
  try {
    const n = JSON.parse(localStorage.getItem(NOTE_KEY) ?? "null") as MachineUpdate | null;
    return n && now - n.at < KEEP_MS ? n : null;
  } catch { return null; }
}

export function dismissMachineUpdate(): void {
  try { localStorage.removeItem(NOTE_KEY); } catch { /* storage blocked */ }
}
