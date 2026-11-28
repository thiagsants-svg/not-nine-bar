/**
 * Saved pour-over servers (name and empty weight), so a brew can skip
 * weighing the server: the page zeroes itself on the empty scale when the
 * brew starts and adds the saved weight. Kept on this device (and in the backup).
 */

export interface PourServer { id: string; name: string; grams: number }

const KEY = "metbarista_pour_servers";

export function loadServers(): PourServer[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as PourServer[];
    return Array.isArray(v) ? v.filter((s) => s && typeof s.name === "string" && typeof s.grams === "number") : [];
  } catch { return []; }
}

function write(list: PourServer[]): PourServer[] {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* kept for this visit */ }
  return list;
}

/** Adds a server; returns the new list and the server */
export function addServer(name: string, grams: number): { list: PourServer[]; server: PourServer } {
  const server = { id: crypto.randomUUID(), name: name.trim(), grams: Math.round(grams * 10) / 10 };
  return { list: write([...loadServers(), server]), server };
}

export function deleteServer(id: string): PourServer[] {
  return write(loadServers().filter((s) => s.id !== id));
}
