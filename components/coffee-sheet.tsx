"use client";

import { createPortal } from "react-dom";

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
  if (typeof document === "undefined") return null;
  const cur = (current ?? "").trim().toLowerCase();
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div className="flex max-h-[75dvh] w-full max-w-md flex-col rounded-t-xl border border-[var(--ink)]/30 bg-[var(--paper)] shadow-xl sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--ink)]/15 px-4 py-3">
          <p className="text-base font-bold text-[var(--ink)]">Recent coffees</p>
          <button type="button" onClick={onClose} className="min-h-11 px-3 text-sm font-semibold text-[var(--ink)]/70">Close</button>
        </div>
        <ul className="overflow-y-auto py-1">
          {beans.length === 0 ? (
            <li className="px-4 py-4 text-sm text-[var(--ink)]/70">No coffees yet: add them on the Coffees page, or type one and brew</li>
          ) : beans.map((b) => (
            <li key={b}>
              <button type="button" onClick={() => { onPick(b); onClose(); }}
                className={`block min-h-12 w-full truncate px-4 py-3 text-left text-base active:bg-[var(--ink)]/10 ${
                  b.toLowerCase() === cur ? "font-bold text-[var(--accent)]" : "text-[var(--ink)]"}`}>
                {b}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
