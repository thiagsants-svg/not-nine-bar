"use client";

import { useSyncExternalStore } from "react";
import { machineTemps, onMachineTemps, UNREAD, type MachineTemps } from "./temp-scale";

/** How the machine counts temperatures (lib/temp-scale.ts), following what it says on each read */
export function useMachineTemps(): MachineTemps {
  return useSyncExternalStore(onMachineTemps, machineTemps, () => UNREAD);
}
