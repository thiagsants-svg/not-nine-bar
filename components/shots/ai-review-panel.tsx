"use client";

/**
 * The AI review of a shot, on its page: one tap asks the chosen AI (your own
 * key, from this tablet), the answer is kept with the shot. The settings sit
 * here too: which AI (or a custom server), its key (kept only on this tablet,
 * never in a backup; a custom server's per origin), the model and the language.
 */

import { Fragment, useState, type ReactNode } from "react";
import { Bot, ChevronDown, Loader2, Settings } from "lucide-react";
import {
  askAi, destinationLabel, destinationOf, keyFor, loadAiSettings, modelOf, PROVIDERS, saveAiSettings,
  type AiSettings, type Protocol,
} from "@/lib/ai";
import { AiSettingsForm } from "@/components/ai-settings-form";
import { loadReview, reviewPrompt, saveReview, type ReviewShot, type SavedReview } from "@/lib/ai-review";
import { dayYear } from "@/lib/format-date";

/** When a review came back (outside render: an event, not part of drawing) */
const reviewTime = () => Date.now();

/** Bold (**x**) inside a line, as React text (nothing from the answer becomes HTML) */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>);
}

/** The few Markdown shapes a review uses: headings, bullets, numbered items, paragraphs */
export function ReviewText({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    out.push(<Tag key={out.length} className={`mt-1 space-y-1 pl-5 ${list.ordered ? "list-decimal" : "list-disc"}`}>
      {list.items.map((it, i) => <li key={i}>{inline(it)}</li>)}
    </Tag>);
    list = null;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    const b = /^\s*[-*]\s+(.*)$/.exec(line);
    const n = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (h) { flush(); out.push(<h3 key={out.length} className="mt-3 text-sm font-bold uppercase tracking-wider text-[var(--ink)]/80">{inline(h[1])}</h3>); }
    else if (b || n) {
      const ordered = !!n;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push((b ?? n)![1]);
    } else if (line.trim()) { flush(); out.push(<p key={out.length} className="mt-1">{inline(line)}</p>); }
    else flush();
  }
  flush();
  return <div className="text-sm leading-relaxed text-[var(--ink)]/90">{out}</div>;
}

/** A shot's review */
export function AiReviewPanel({ current, previous }: {
  current: ReviewShot;
  /** Earlier shots of the same coffee, newest first */
  previous: ReviewShot[];
}) {
  const n = Math.min(5, previous.length);
  return (
    <AiReviewBox noun="shot" load={() => loadReview(current.shot.time)} save={(r) => saveReview(current.shot.time, r)}
      prompt={(language, opts) => reviewPrompt(current, previous.slice(0, 5), language, opts)}
      sends={`Sends this shot's numbers, curve, profile and notes${n ? `, and ${n} earlier shot${n > 1 ? "s" : ""} of this coffee side by side` : ""}.`} />
  );
}

/**
 * The review box, for a shot or a pour-over: folded to one line, the settings
 * a tap away, a question, the button, and the saved answer.
 */
export function AiReviewBox({ noun, load, save, prompt, sends }: {
  noun: "shot" | "brew";
  load: () => SavedReview | null;
  save: (r: SavedReview) => void;
  prompt: (language: AiSettings["language"], opts: { setup?: AiSettings["setup"]; question?: string }) => { system: string; user: string };
  /** What a review sends, in a line */
  sends: string;
}) {
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings());
  const [saved, setSaved] = useState<SavedReview | null>(() => load());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Bumped when a key is saved or cleared, so the key status below is read again */
  const [, setKeysVersion] = useState(0);
  // The key of where a review would go: switching AI or editing the URL only picks another one
  const dest = destinationOf(settings);
  const hasKey = !!dest && !!keyFor(dest);
  const isCustom = settings.provider === "custom";
  const custom = settings.custom ?? { protocol: "openai" as Protocol, baseUrl: "", model: "" };
  /** Ready to ask: an official AI with its key, or a custom server with a URL and a model (key optional) */
  const ready = isCustom ? !!dest && !!custom.model.trim() : hasKey;
  const [open, setOpen] = useState(() => { const d = destinationOf(loadAiSettings()); return !d || (d.kind === "official" && !keyFor(d)); });
  /** The panel itself: one line until tapped */
  const [shown, setShown] = useState(false);
  /** A question for this review ("why sour?"), optional */
  const [question, setQuestion] = useState("");
  const info = PROVIDERS[settings.provider];

  function update(next: AiSettings) {
    setSettings(next);
    saveAiSettings(next);
  }

  async function review() {
    setBusy(true);
    setError(null);
    try {
      const { system, user } = prompt(settings.language, { setup: settings.setup, question });
      const text = await askAi(settings, system, user);
      const r: SavedReview = { at: reviewTime(), provider: isCustom && dest ? destinationLabel(dest) : info.name, model: modelOf(settings), text };
      save(r);
      setSaved(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }

  const field = "h-11 w-full rounded-md border border-[var(--ink)]/20 bg-transparent px-3 text-base text-[var(--ink)]";

  return (
    <section className="rounded-md border border-[var(--ink)]/15 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {/* Folded to one line until asked for */}
        <button type="button" onClick={() => setShown((v) => !v)} aria-expanded={shown}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-left text-sm">
          <Bot className="h-4 w-4 shrink-0 text-[var(--ink)]/70" />
          <span className="font-semibold uppercase tracking-wider text-[var(--ink)]/70">AI review</span>
          <span className="truncate text-[var(--ink)]/65">· {saved ? `saved ${new Date(saved.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : `ask about this ${noun}`}</span>
          <ChevronDown className={`ml-auto h-5 w-5 shrink-0 text-[var(--ink)]/60 transition-transform ${shown ? "rotate-180" : ""}`} />
        </button>
        {shown && <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="flex h-10 items-center gap-1.5 rounded-md border border-[var(--ink)]/20 px-3 text-sm font-semibold text-[var(--ink)]/80">
          <Settings className="h-4 w-4" /> AI settings <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>}
      </div>

      {shown && <>
      {open && (
        <div className="mt-3"><AiSettingsForm settings={settings} onChange={update} onKeys={() => setKeysVersion((v) => v + 1)} /></div>
      )}

      <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="A question for this review (optional): why sour? what to change first?"
        aria-label="Question for the review" className={`${field} mt-3`} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={review} disabled={busy || !ready}
          className="flex h-11 items-center gap-2 rounded-md bg-[var(--primary)] px-5 text-base font-bold text-[var(--on-primary)] active:scale-[0.98] disabled:opacity-40">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bot className="h-5 w-5" />}
          {busy ? `Asking ${isCustom && dest ? destinationLabel(dest) : info.name.split(" ")[0]}…` : saved ? "Review again" : `Review with ${isCustom && dest ? destinationLabel(dest) : info.name.split(" ")[0]}`}
        </button>
        <p className="text-xs text-[var(--ink)]/65">
          {busy ? "Usually 20–60 seconds." : !ready ? (isCustom ? "Set the custom server's URL and model in AI settings first." : "Paste a key in AI settings first.") : sends}
        </p>
      </div>
      {error && <p className="mt-2 text-sm font-semibold text-[var(--accent)]">{error}</p>}

      {saved && (
        <div className="mt-3 border-t border-[var(--ink)]/15 pt-2">
          <p className="text-xs text-[var(--ink)]/60">{saved.provider} · {saved.model} · {dayYear(saved.at)}</p>
          <ReviewText text={saved.text} />
          <p className="mt-2 text-xs text-[var(--ink)]/55">A reading of the numbers by an AI: try one change at a time, and trust your taste.</p>
        </div>
      )}
      </>}
    </section>
  );
}
