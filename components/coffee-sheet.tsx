"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

/**
 * The recent coffees, over the whole screen. Rendered on <body>, so a scaled
 * or clipped page (the Station fits itself to the screen) can't hide it, and
 * it lists every coffee whatever is typed in the field.
 */
export function CoffeeSheet({ beans, current, onPick, onClose }: {
  beans: string[];
  current?: string;
  onPick: (name: string) => void;
  onClose: () => void;
}) {
  return <PickSheet title="Recent coffees" items={beans} current={current} onPick={onPick} onClose={onClose}
    empty="No coffees yet: add them on the Coffees page, or type one and brew" />;
}

/** Any list of recent names (grinders, brewers, filters…), same sheet */
export function PickSheet({ title, items: beans, labels, current, onPick, onClose, empty }: {
  title: string;
  items: string[];
  /** What each item shows, when it isn't the value itself */
  labels?: Record<string, string>;
  current?: string;
  onPick: (name: string) => void;
  onClose: () => void;
  empty: string;
}) {
  if (typeof document === "undefined") return null;
  const cur = (current ?? "").trim().toLowerCase();
  // On <body> the page's theme colours (set on its own wrapper) don't reach: copy them over
  const host = document.querySelector<HTMLElement>('[style*="--paper"]');
  const css = host ? getComputedStyle(host) : null;
  const theme = Object.fromEntries(["--paper", "--ink", "--accent"].map((k) => [k, css?.getPropertyValue(k).trim() || undefined]).filter(([, v]) => v));
  return createPortal(
    <div style={theme} className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div className="flex max-h-[75dvh] w-full max-w-md flex-col rounded-t-xl border border-[var(--ink)]/30 bg-[var(--paper)] shadow-xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--ink)]/15 px-4 py-3">
          <p className="text-base font-bold text-[var(--ink)]">{title}</p>
          <button type="button" onClick={onClose} className="min-h-11 px-3 text-sm font-semibold text-[var(--ink)]/70">Close</button>
        </div>
        <ul className="overflow-y-auto py-1">
          {beans.length === 0 ? (
            <li className="px-4 py-4 text-sm text-[var(--ink)]/70">{empty}</li>
          ) : beans.map((b) => (
            <li key={b}>
              <button type="button" onClick={() => { onPick(b); onClose(); }}
                className={`block min-h-12 w-full truncate px-4 py-3 text-left text-base active:bg-[var(--ink)]/10 ${
                  b.toLowerCase() === cur ? "font-bold text-[var(--accent)]" : "text-[var(--ink)]"}`}>
                {labels?.[b] ?? b}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}

/** A text field with an arrow that opens every recent value (the browser's own list hides the ones that don't match) */
export function PickField({ label, value, onChange, items, placeholder, inputClass }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: string[];
  placeholder?: string;
  inputClass: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid min-w-0 gap-1 text-sm">
      <span>{label}</span>
      <div className="flex min-w-0 gap-1.5">
        <input aria-label={label} className={`${inputClass} min-w-0 flex-1`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        <button type="button" aria-label={`Recent: ${label}`} onClick={() => setOpen(true)}
          className="flex w-11 shrink-0 items-center justify-center rounded-md border border-[var(--ink)]/25 active:scale-95">
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>
      {open && <PickSheet title={label} items={items} current={value} onPick={onChange} onClose={() => setOpen(false)}
        empty="Nothing yet: type one, it's kept for next time" />}
    </div>
  );
}

/** A pick from fixed options (like a select), opened as the same sheet */
export function SelectField({ label, value, options, onChange, buttonClass }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  buttonClass: string;
}) {
  const [open, setOpen] = useState(false);
  const labels = Object.fromEntries(options.map((o) => [o.value, o.label]));
  return (
    <>
      <button type="button" aria-label={label} onClick={() => setOpen(true)}
        className={`${buttonClass} flex min-w-0 flex-1 items-center justify-between gap-2 text-left`}>
        <span className="truncate">{labels[value] ?? options[0]?.label}</span>
        <ChevronDown className="h-5 w-5 shrink-0" />
      </button>
      {open && <PickSheet title={label} items={options.map((o) => o.value)} labels={labels} current={value}
        onPick={onChange} onClose={() => setOpen(false)} empty="Nothing to pick" />}
    </>
  );
}
