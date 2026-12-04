"use client";

import { useEffect } from "react";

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
