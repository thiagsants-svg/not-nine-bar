"use client";

import { useEffect, useState } from "react";

// ── Keep the page from scrolling (the screen stays on only while the machine works: see the page) ──

export function useStationScreen() {
  useEffect(() => {
    const html = document.documentElement;
    const prev = [html.style.overflow, document.body.style.overflow];
    html.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    return () => {
      [html.style.overflow, document.body.style.overflow] = prev;
    };
  }, []);
}

/**
 * The part of the screen the keyboard leaves while typing (Chrome on a phone
 * lays the keyboard over the page): the Station shrinks to it, so the field
 * being typed in stays in sight. Null when no keyboard is up.
 */
export function useKeyboardRoom(): { height: number; top: number } | null {
  const [room, setRoom] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const on = () => {
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
      // A keyboard takes well over 100 px; a smaller change is the browser's own bars
      const up = typing && window.innerHeight - vv.height > 120;
      setRoom((r) => {
        if (!up) return r ? null : r;
        const next = { height: Math.round(vv.height), top: Math.round(vv.offsetTop) };
        return r && r.height === next.height && r.top === next.top ? r : next;
      });
    };
    vv.addEventListener("resize", on);
    vv.addEventListener("scroll", on);
    document.addEventListener("focusin", on);
    const later = () => setTimeout(on, 50);
    document.addEventListener("focusout", later);
    on();
    return () => {
      vv.removeEventListener("resize", on);
      vv.removeEventListener("scroll", on);
      document.removeEventListener("focusin", on);
      document.removeEventListener("focusout", later);
    };
  }, []);
  return room;
}
