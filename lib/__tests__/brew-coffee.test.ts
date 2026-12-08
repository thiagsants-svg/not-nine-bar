import { describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
});

import { linkShot, logShotNotes, recordBrewCoffee, shotNotes } from "../coffee-history";
import type { ShotEntry } from "../types";

describe("coffee picked while heating", () => {
  it("wins over the coffee sent with the profile, on this device", () => {
    store.clear();
    logShotNotes("Roast perfil melaço", "Motto 80 135µm");
    recordBrewCoffee("Sydra Antônio Dazilio");
    const shot = {
      id: "s9", db_key: 9, time: Date.now() / 1000, file: "", name: "Damian's LRv2", data: [],
      profile: { id: "b", name: "Damian's LRv2", temperature: 94, final_weight: 40,
        display: { shortDescription: "Coffee: Roast perfil melaço | Grind: Motto 80 135um" } },
    } as unknown as ShotEntry;
    linkShot(shot);
    expect(shotNotes(shot).coffee).toBe("Sydra Antônio Dazilio");
  });

  it("changes nothing when the coffee stayed the same", () => {
    store.clear();
    logShotNotes("Kenya AA", "Motto 80 140µm");
    recordBrewCoffee("kenya aa");
    expect(JSON.parse(store.get("metbarista_shot_log")!)[0].coffeeAtBrew).toBeUndefined();
  });
});
