/**
 * AI shot review: the providers, their keys and one request each.
 *
 * The key is the user's own, pasted on this tablet, and goes straight from the
 * browser to the provider (no server in between). It is kept under a
 * "not9bar_" name, so a backup file never carries it. Only what the review
 * needs is sent: the shot's summary (see lib/ai-review.ts).
 *
 * A custom server can be used too (a local or self-hosted model): it speaks
 * OpenAI's Chat Completions or Anthropic's Messages format, at a base URL, with
 * an optional key. Its key is kept per origin (scheme, host and port), apart
 * from the official keys: the request picks the key from where it goes, so an
 * official key never leaves for another server (the Anthropic format decides
 * the message shape only), switching provider or editing the URL only picks
 * another key, and a key goes only when the user taps "Clear key". Requests
 * that carry a key refuse redirects, so the key can't be forwarded elsewhere.
 *
 * The idea of a stage-by-stage AI review with the user's own key comes from
 * portal-met-bridge by privaterra (MIT); the code here is our own.
 */

/** The official AIs (their keys keep their names across updates) */
export type Official = "anthropic" | "openai" | "gemini" | "xai";
export type Provider = Official | "custom";
/** The message format a custom server speaks */
export type Protocol = "openai" | "anthropic";

export interface ProviderInfo {
  name: string;
  /** A model that works today; the field can be changed */
  defaultModel: string;
  /** Where the user creates a key */
  keyUrl: string;
  /** What a key starts with, to catch a wrong paste (empty: no check) */
  keyPrefix: string;
}

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  anthropic: { name: "Claude (Anthropic)", defaultModel: "claude-sonnet-5-5", keyUrl: "https://console.anthropic.com/settings/keys", keyPrefix: "sk-ant-" },
  openai: { name: "ChatGPT (OpenAI)", defaultModel: "gpt-4.1", keyUrl: "https://platform.openai.com/api-keys", keyPrefix: "sk-" },
  gemini: { name: "Gemini (Google)", defaultModel: "gemini-2.5-flash", keyUrl: "https://aistudio.google.com/apikey", keyPrefix: "" },
  xai: { name: "Grok (xAI)", defaultModel: "grok-4", keyUrl: "https://console.x.ai", keyPrefix: "xai-" },
  custom: { name: "Custom server", defaultModel: "", keyUrl: "", keyPrefix: "" },
};

export const PROTOCOLS: Record<Protocol, string> = {
  openai: "OpenAI Chat Completions",
  anthropic: "Anthropic Messages",
};

/** A custom server: its format, base URL (OpenAI: …/v1; Anthropic: the host) and model */
export interface CustomServer { protocol: Protocol; baseUrl: string; model: string }

/** The barista's setup, told once and sent with every review */
export interface AiSetup {
  /** The smallest grind change the grinder makes, µm (the Motto 80: 5) */
  grindStepUm?: number;
  water?: string;
  /** Puck preparation used */
  prep?: string[];
  drink?: "espresso" | "milk" | "both";
  /** Basket model and size, e.g. "IMS 18 g" */
  basket?: string;
  /** Anything else about the setup */
  notes?: string;
}

export const PREP_OPTIONS: Record<string, string> = {
  wdt: "WDT (needles stirred through the grounds)",
  rdt: "RDT (a drop of water on the beans)",
  distribution: "a distribution tool",
  screen: "a puck screen on top",
  singleDose: "single-dose grinding (each dose weighed)",
  tamper: "a calibrated tamper",
  paper: "a paper filter under the puck",
};

export interface AiSettings {
  setup?: AiSetup;
  provider: Provider;
  /** Per provider; empty = its default */
  models: Partial<Record<Provider, string>>;
  /** The language the review is written in */
  language: "pt-BR" | "en";
  /** Used when provider is "custom" (no key here: keys are kept apart, never in a backup) */
  custom?: CustomServer;
}

const SETTINGS_KEY = "metbarista_ai_settings";
/** Official keys: the same names as before custom servers came (an update keeps them) */
const keyName = (p: Official) => `not9bar_ai_key_${p}`;
/** Custom servers' keys, one per origin, as JSON { origin: key }; "not9bar_" keeps them out of backups */
const CUSTOM_KEYS = "not9bar_ai_custom_keys";

/** The tablet's storage (null where there is none, e.g. while pre-rendering) */
function store(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

export function loadAiSettings(): AiSettings {
  const base: AiSettings = { provider: "anthropic", models: {}, language: "en" };
  const st = store();
  if (!st) return base;
  try {
    const s = { ...base, ...(JSON.parse(st.getItem(SETTINGS_KEY) ?? "{}") as Partial<AiSettings>) };
    // A restored or hand-edited setting naming an AI that doesn't exist falls back to Claude
    return s.provider in PROVIDERS ? s : { ...s, provider: "anthropic" };
  } catch { return base; }
}
export function saveAiSettings(s: AiSettings): void {
  try { store()?.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* kept for this visit only */ }
}

/** scheme://host:port of a URL (the port only when not the default), or null for anything that isn't http(s) */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch { return null; }
}

/** Where a review goes, and so which key it may carry */
export type Destination =
  | { kind: "official"; provider: Official }
  | { kind: "custom"; origin: string; protocol: Protocol; baseUrl: string };

/** The destination of the current settings (null: a custom server without a valid URL) */
export function destinationOf(s: AiSettings): Destination | null {
  if (s.provider !== "custom") return { kind: "official", provider: s.provider };
  const c = s.custom;
  const origin = c ? originOf(c.baseUrl) : null;
  return c && origin ? { kind: "custom", origin, protocol: c.protocol, baseUrl: c.baseUrl.trim() } : null;
}

function customKeys(): Record<string, string> {
  try {
    const v = JSON.parse(store()?.getItem(CUSTOM_KEYS) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(Object.entries(v).filter(([, k]) => typeof k === "string" && k)) as Record<string, string>;
  } catch { return {}; }
}

/** The key for a destination, and only that one ("" when there's none: a custom server may need none) */
export function keyFor(d: Destination): string {
  if (d.kind === "official") return store()?.getItem(keyName(d.provider)) ?? "";
  return customKeys()[d.origin] ?? "";
}

/** Saves a key for a destination (an empty paste changes nothing: keys go only with Clear) */
export function saveKeyFor(d: Destination, key: string): void {
  const k = key.trim();
  if (!k) return;
  const st = store();
  if (!st) return;
  if (d.kind === "official") { st.setItem(keyName(d.provider), k); return; }
  st.setItem(CUSTOM_KEYS, JSON.stringify({ ...customKeys(), [d.origin]: k }));
}

/** Removes the key of this destination only (the "Clear key" button) */
export function clearKeyFor(d: Destination): void {
  const st = store();
  if (!st) return;
  if (d.kind === "official") { st.removeItem(keyName(d.provider)); return; }
  const rest = customKeys();
  delete rest[d.origin];
  st.setItem(CUSTOM_KEYS, JSON.stringify(rest));
}

/** What the Clear button names: the AI, or the custom server's host */
export function destinationLabel(d: Destination): string {
  return d.kind === "official" ? PROVIDERS[d.provider].name : new URL(d.origin).host;
}

/** An official key (kept for callers that think in providers) */
export function getAiKey(p: Official): string {
  return keyFor({ kind: "official", provider: p });
}

export const modelOf = (s: AiSettings) =>
  s.provider === "custom" ? s.custom?.model.trim() ?? "" : s.models[s.provider]?.trim() || PROVIDERS[s.provider].defaultModel;

/** A pasted key that doesn't look like this provider's (likely the wrong one) */
export function keyLooksWrong(p: Provider, key: string): boolean {
  const pre = PROVIDERS[p].keyPrefix;
  return !!key.trim() && !!pre && !key.trim().startsWith(pre);
}

/** The format a destination speaks */
const formatOf = (d: Destination): Official =>
  d.kind === "official" ? d.provider : d.protocol === "anthropic" ? "anthropic" : "openai";

/**
 * The request for one answer (no streaming: a review is read once it's whole).
 * The key goes in the header only when there is one, and such a request
 * refuses redirects (a 3xx would hand the key to wherever it points).
 */
export function buildRequest(d: Destination, { key, model, system, user, maxTokens = 4000 }: {
  key: string; model: string; system: string; user: string; maxTokens?: number;
}): { url: string; init: RequestInit } {
  const json = (auth: Record<string, string>, other: Record<string, string>, body: unknown): RequestInit => ({
    method: "POST", headers: { "Content-Type": "application/json", ...other, ...(key ? auth : {}) }, body: JSON.stringify(body),
    credentials: "omit", referrerPolicy: "no-referrer", ...(key ? { redirect: "error" as const } : {}),
  });
  const base = d.kind === "custom" ? d.baseUrl.replace(/\/+$/, "") : null;
  const fmt = formatOf(d);
  if (fmt === "anthropic") {
    return {
      url: base ? `${base}/v1/messages` : "https://api.anthropic.com/v1/messages",
      init: json(
        { "x-api-key": key },
        // The last header is Anthropic's own switch for calls made straight from a page
        d.kind === "official" ? { "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" } : { "anthropic-version": "2023-06-01" },
        { model, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] },
      ),
    };
  }
  if (fmt === "gemini") {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      init: json({ "x-goog-api-key": key }, {}, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    };
  }
  // OpenAI, xAI and OpenAI-compatible servers speak the same chat format
  const url = base ? `${base}/chat/completions` : `${fmt === "xai" ? "https://api.x.ai" : "https://api.openai.com"}/v1/chat/completions`;
  return {
    url,
    init: json({ Authorization: `Bearer ${key}` }, {}, {
      model, messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  };
}

/** The answer's text, from each provider's reply shape */
export function readAnswer(p: Official, data: unknown): string {
  const d = data as Record<string, unknown>;
  if (p === "anthropic") {
    const parts = (d.content as { type: string; text?: string }[] | undefined) ?? [];
    return parts.filter((x) => x.type === "text").map((x) => x.text ?? "").join("\n").trim();
  }
  if (p === "gemini") {
    const c = (d.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined)?.[0];
    return (c?.content?.parts ?? []).map((x) => x.text ?? "").join("").trim();
  }
  const choice = (d.choices as { message?: { content?: string } }[] | undefined)?.[0];
  return (choice?.message?.content ?? "").trim();
}

/** Asks the chosen AI; throws a readable error (wrong key, no credit, model name…) */
export async function askAi(s: AiSettings, system: string, user: string, maxTokens?: number): Promise<string> {
  const d = destinationOf(s);
  if (!d) throw new Error("The custom server needs a base URL starting with https:// (or http:// for one on this network).");
  const name = destinationLabel(d);
  const model = modelOf(s);
  if (!model) throw new Error("The custom server needs a model ID.");
  // The key of where the request goes, and no other: an official key never travels to a custom server
  const key = keyFor(d);
  if (d.kind === "official" && !key) throw new Error(`No key for ${name} yet: paste it in the AI settings.`);
  const { url, init } = buildRequest(d, { key, model, system, user, ...(maxTokens ? { maxTokens } : {}) });
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    throw new Error(`Couldn't reach ${name}: ${e instanceof Error ? e.message : e}. Is the tablet online${d.kind === "custom" ? " and the server up (no redirects)" : ""}?`);
  }
  const data = await res.json().catch(() => null) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg = (data?.error as { message?: string } | undefined)?.message ?? res.statusText;
    if (res.status === 401 || res.status === 403) throw new Error(`The key was refused (${res.status}): check it in the AI settings. ${msg}`);
    if (res.status === 404) throw new Error(`Model "${model}" not found${d.kind === "custom" ? " (or the URL's path)" : ""}: check the AI settings. ${msg}`);
    if (res.status === 429) throw new Error(`Too many requests or no credit left (${res.status}). ${msg}`);
    throw new Error(`${name} answered ${res.status}: ${msg}`);
  }
  const text = readAnswer(formatOf(d), data);
  if (!text) throw new Error("The answer came back empty.");
  return text;
}

/**
 * Checks the settings with a tiny request (a few tokens, a fraction of a cent):
 * the same destination, key and model a review would use. Resolves with what
 * the AI said, throws the same readable errors as a review.
 */
export async function testAi(s: AiSettings): Promise<string> {
  return askAi(s, "You are checking a connection. Answer with one word.", "Reply with: OK", 16);
}
