import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askAi, clearKeyFor, testAi, destinationLabel, destinationOf, keyFor, loadAiSettings, originOf, saveAiSettings, saveKeyFor,
  type AiSettings, type Destination,
} from "../ai";

/** The tablet's storage, in memory */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

/** What really went out: the URL and the headers of each request */
let sent: { url: string; headers: Record<string, string>; redirect?: RequestRedirect; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, headers: { ...(init.headers as Record<string, string>) }, redirect: init.redirect, body: JSON.parse(init.body as string) });
    const anthropic = (init.headers as Record<string, string>)["anthropic-version"] != null;
    const data = anthropic ? { content: [{ type: "text", text: "ok" }] } : { choices: [{ message: { content: "ok" } }] };
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const authOf = (h: Record<string, string>) => h["x-api-key"] ?? h.Authorization ?? null;

const CLAUDE: AiSettings = { provider: "anthropic", models: {}, language: "en" };
const A: AiSettings = { provider: "custom", models: {}, language: "en", custom: { protocol: "anthropic", baseUrl: "https://a.example:8443/", model: "a-model" } };
const B: AiSettings = { provider: "custom", models: {}, language: "en", custom: { protocol: "openai", baseUrl: "http://192.168.1.50:1234/v1", model: "b-model" } };
const dest = (s: AiSettings) => destinationOf(s) as Destination;

describe("custom server: keys per destination", () => {
  it("origin is scheme, host and port", () => {
    expect(originOf("https://a.example:8443/v1/")).toBe("https://a.example:8443");
    expect(originOf("https://a.example/v1")).toBe("https://a.example");
    expect(originOf("ftp://a.example")).toBeNull();
    expect(originOf("not a url")).toBeNull();
  });

  it("Claude → A → B (no key) → Claude → A: each destination gets only its own key", async () => {
    saveKeyFor(dest(CLAUDE), "sk-ant-official");
    saveKeyFor(dest(A), "key-A");

    await askAi(CLAUDE, "S", "U");
    await askAi(A, "S", "U");
    await askAi(B, "S", "U");
    await askAi(CLAUDE, "S", "U");
    await askAi(A, "S", "U");

    expect(sent.map((r) => r.url)).toEqual([
      "https://api.anthropic.com/v1/messages",
      "https://a.example:8443/v1/messages",
      "http://192.168.1.50:1234/v1/chat/completions",
      "https://api.anthropic.com/v1/messages",
      "https://a.example:8443/v1/messages",
    ]);
    expect(sent.map((r) => authOf(r.headers))).toEqual(["sk-ant-official", "key-A", null, "sk-ant-official", "key-A"]);
    // Anthropic's format on A: the message shape, never the official key or the browser switch
    expect(sent[1].headers["anthropic-version"]).toBe("2023-06-01");
    expect(sent[1].headers["anthropic-dangerous-direct-browser-access"]).toBeUndefined();
    expect(sent[1].body).toMatchObject({ model: "a-model", system: "S" });
    // B without a key: no authentication header at all
    expect(Object.keys(sent[2].headers)).toEqual(["Content-Type"]);
    expect(sent[2].body).toMatchObject({ model: "b-model" });
    // Requests carrying a key refuse redirects; the one without may follow them
    expect(sent.map((r) => r.redirect)).toEqual(["error", "error", undefined, "error", "error"]);
    // Coming back, the keys are all still there
    expect(keyFor(dest(CLAUDE))).toBe("sk-ant-official");
    expect(keyFor(dest(A))).toBe("key-A");
    expect(keyFor(dest(B))).toBe("");
  });

  it("switching provider or editing the URL only picks another key; clearing A keeps Claude's", async () => {
    saveKeyFor(dest(CLAUDE), "sk-ant-official");
    saveKeyFor(dest(A), "key-A");
    // Editing A's URL path (same origin) keeps its key; another port is another server
    const samePlace = { ...A, custom: { ...A.custom!, baseUrl: "https://a.example:8443/other" } };
    const otherPort = { ...A, custom: { ...A.custom!, baseUrl: "https://a.example:9443" } };
    saveAiSettings(otherPort); saveAiSettings(CLAUDE); saveAiSettings(samePlace);
    expect(keyFor(dest(samePlace))).toBe("key-A");
    expect(keyFor(dest(otherPort))).toBe("");
    // An empty paste removes nothing
    saveKeyFor(dest(A), "   ");
    expect(keyFor(dest(A))).toBe("key-A");

    clearKeyFor(dest(A));
    expect(destinationLabel(dest(A))).toBe("a.example:8443");
    expect(keyFor(dest(A))).toBe("");
    expect(keyFor(dest(CLAUDE))).toBe("sk-ant-official");
    await askAi(A, "S", "U");
    await askAi(CLAUDE, "S", "U");
    expect(authOf(sent[0].headers)).toBeNull();
    expect(authOf(sent[1].headers)).toBe("sk-ant-official");
  });

  it("an official key saved before custom servers came is still used, and keys never enter the settings", async () => {
    localStorage.setItem("not9bar_ai_key_openai", "sk-old-openai");
    localStorage.setItem("metbarista_ai_settings", JSON.stringify({ provider: "openai", models: {}, language: "en" }));
    const s = loadAiSettings();
    await askAi(s, "S", "U");
    expect(sent[0].url).toBe("https://api.openai.com/v1/chat/completions");
    expect(sent[0].headers.Authorization).toBe("Bearer sk-old-openai");
    saveKeyFor(dest(A), "key-A");
    saveAiSettings(A);
    // Backups take only "metbarista_" names: the settings carry no key
    expect(localStorage.getItem("metbarista_ai_settings")).not.toMatch(/key-A|sk-old/);
  });

  it("an official AI without its key refuses to ask; a custom server needs a URL and a model", async () => {
    await expect(askAi(CLAUDE, "S", "U")).rejects.toThrow(/No key/);
    await expect(askAi({ ...A, custom: { ...A.custom!, baseUrl: "a.example" } }, "S", "U")).rejects.toThrow(/base URL/);
    await expect(askAi({ ...A, custom: { ...A.custom!, model: " " } }, "S", "U")).rejects.toThrow(/model ID/);
    expect(sent).toHaveLength(0);
  });

  it("the connection test goes where a review would, with its key, asking for a few tokens", async () => {
    saveKeyFor(dest(CLAUDE), "sk-ant-official");
    saveKeyFor(dest(A), "key-A");
    expect(await testAi(A)).toBe("ok");
    await testAi(B);
    expect(sent[0].url).toBe("https://a.example:8443/v1/messages");
    expect(authOf(sent[0].headers)).toBe("key-A");
    expect(sent[0].body.max_tokens).toBe(16);
    expect(authOf(sent[1].headers)).toBeNull();
  });
});
