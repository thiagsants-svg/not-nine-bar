import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal("window", globalThis);

import { accessNeeded, authHeaders, machineToken, markUnauthorized, pairWithCode, requestAccess } from "../machine-auth";
import { connectPacket, parsePackets } from "../machine-socket";
import { listProfiles } from "../machine-api";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("device authorization", () => {
  beforeEach(() => {
    store.clear();
    store.set("metbarista_machine_ip", "192.168.1.11");
    vi.restoreAllMocks();
  });

  it("no token: no header and a plain socket handshake (machines without pairing)", () => {
    expect(authHeaders()).toEqual({});
    expect(connectPacket(null)).toBe("40");
  });

  it("a token goes in the header and in the socket handshake", () => {
    store.set("metbarista_machine_token", "abc");
    expect(authHeaders()).toEqual({ Authorization: "Bearer abc" });
    expect(connectPacket("abc")).toBe('40{"token":"abc"}');
  });

  it("the socket's refusal is noticed", () => {
    expect(parsePackets('44{"message":"unauthorized"}').refused).toBe(true);
    expect(parsePackets('42["status",{}]').refused).toBe(false);
  });

  it("a 401 from the API asks for pairing and drops a token that stopped working", async () => {
    store.set("metbarista_machine_token", "old");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(401, { error: "UNAUTHORIZED", description: "", data: { code: "UNAUTHORIZED" } }));
    await expect(listProfiles()).rejects.toThrow(/allow/i);
    expect(machineToken()).toBeNull();
    expect(accessNeeded()).toBe(true);
  });

  it("API calls carry the token", async () => {
    store.set("metbarista_machine_token", "tok");
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(200, []));
    await listProfiles();
    expect((f.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("a pairing code becomes this device's token", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(200, { token: "new", device: { id: "d", name: "x" } }));
    await pairWithCode("abcd-efgh");
    expect(f.mock.calls[0][0]).toBe("http://192.168.1.11/api/v1/auth/token");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toMatchObject({ code: "abcd-efgh" });
    expect(machineToken()).toBe("new");
    expect(accessNeeded()).toBe(false);
  });

  it("a wrong code says so", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(401, { error: "INVALID_CODE", description: "" }));
    await expect(pairWithCode("nope")).rejects.toThrow(/didn't work/);
  });

  it("asking the machine: Allow on the dial pairs this device", async () => {
    markUnauthorized();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.endsWith("/auth/request")) return json(202, { id: "req_1", expires_in: 60 });
      if (u.endsWith("/auth/request/req_1")) return json(200, { status: "approved", code: "ABCD-EFGH", expires_in: 600 });
      if (u.endsWith("/auth/token")) return json(200, { token: "granted", device: { id: "d", name: "x" } });
      return json(404, {});
    });
    const steps: string[] = [];
    await requestAccess((s) => steps.push(s));
    expect(steps).toEqual(["asking", "waiting", "paired"]);
    expect(machineToken()).toBe("granted");
  });

  it("Deny on the dial says so", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).endsWith("/auth/request") ? json(202, { id: "r", expires_in: 60 }) : json(200, { status: "denied" }));
    await expect(requestAccess(() => {})).rejects.toThrow(/Denied/);
  });

  it("older firmware without pairing is told apart", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(404, {}));
    await expect(requestAccess(() => {})).rejects.toThrow(/doesn't use pairing/);
  });
});
