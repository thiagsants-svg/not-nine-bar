"use client";

import { fromMachine, scaleName } from "@/lib/temp-scale";
import { useMachineTemps } from "@/lib/use-machine-temps";

/** A profile's temperature as the machine's dial shows it (lib/temp-scale.ts) */
export function ProfileTemp({ value }: { value: number }) {
  return <>{fromMachine(value, useMachineTemps())}</>;
}

/** " Precise" or " Classic" after a temperature being set; nothing on a machine without the two scales */
export function ScaleName() {
  const name = scaleName(useMachineTemps());
  return name ? <> {name}</> : null;
}
