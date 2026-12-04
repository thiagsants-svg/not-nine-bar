import { beforeEach, describe, expect, it } from "vitest";
import { dismissMachineUpdate, machineVersion, noteMachineVersion, pendingMachineUpdate } from "../machine-update";

const store: Record<string, string> = {};
beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  (globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  };
});

describe("machine update note", () => {
  it("says nothing the first time, then notes a new version until dismissed", () => {
    noteMachineVersion("2026M1556-stable", 1000);
    expect(pendingMachineUpdate(1000)).toBeNull();
    noteMachineVersion("2026M1556-stable", 2000);
    expect(pendingMachineUpdate(2000)).toBeNull();
    noteMachineVersion("2026M1600-stable", 3000);
    expect(pendingMachineUpdate(3000)).toEqual({ from: "2026M1556-stable", to: "2026M1600-stable", at: 3000 });
    dismissMachineUpdate();
    expect(pendingMachineUpdate(3000)).toBeNull();
  });
  it("goes away by itself after two weeks", () => {
    noteMachineVersion("a", 0);
    noteMachineVersion("b", 0);
    expect(pendingMachineUpdate(15 * 86_400_000)).toBeNull();
  });
  it("reads the image version, else the firmware", () => {
    expect(machineVersion({ image_version: "2026M1556-stable", firmware: "0.2.24" })).toBe("2026M1556-stable");
    expect(machineVersion({ image_version: "", firmware: "0.2.24" })).toBe("0.2.24");
  });
});
