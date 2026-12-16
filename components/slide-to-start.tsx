"use client";

/**
 * Slide to confirm: drag the knob to the end to fire the action. Avoids a
 * stray tap starting the machine. Released early, the knob springs back.
 */

import { useRef, useState } from "react";
import { ChevronsRight, Play } from "lucide-react";

/** Longest drag (CSS px): enough to rule out a stray tap, short enough for one thumb move */
const TRAVEL = 160;

export function SlideToStart({
  label, hint, onConfirm, disabled, className = "",
}: {
  label: string;
  hint?: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; max: number; z: number } | null>(null);
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  /** Travel of the knob, measured when a drag starts */
  const [span, setSpan] = useState(1);
  const progress = Math.min(1, x / Math.max(1, span));
  /** "Slide to heat" → "Heat" */
  const short = label.replace(/^slide to\s+/i, "").replace(/^./, (c) => c.toUpperCase());

  const max = () => {
    const t = track.current, k = knob.current;
    // 4px inset each side; never further than TRAVEL (a long bar needn't be crossed end to end)
    return t && k ? Math.min(TRAVEL, t.clientWidth - k.offsetWidth - 8) : 0;
  };

  return (
    <div ref={track} role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)} aria-disabled={disabled}
      className={`relative flex select-none touch-none items-center overflow-hidden rounded-md bg-[var(--primary)] text-[var(--on-primary)] ${
        disabled ? "opacity-50" : ""} ${className}`}>
      {/* label fades as the knob moves */}
      <div className="pointer-events-none flex w-full flex-col items-center justify-center gap-1 pl-[88px] pr-3 text-center side:pl-16"
        style={{ opacity: Math.max(0.15, 1 - progress) }}>
        <span className="flex items-center gap-1.5 text-3xl font-bold landscape:text-2xl side:text-lg side:whitespace-nowrap">
          {/* A phone on its side has little room beside the knob: just the verb ("Heat"), the arrows say slide */}
          <span className="side:hidden">{label}</span>
          <span className="hidden side:inline">{short}</span>
          <ChevronsRight className="h-7 w-7 side:h-5 side:w-5 animate-pulse" />
        </span>
        {hint && <span className="text-sm font-medium opacity-75 side:hidden">{hint}</span>}
      </div>
      <div ref={knob}
        onPointerDown={(e) => {
          if (disabled) return;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* keeps working without capture */ }
          const m = max();
          // The finger moves in screen pixels; on a phone the Station is shrunk (CSS zoom)
          const t = track.current;
          const z = t && t.offsetWidth ? t.getBoundingClientRect().width / t.offsetWidth : 1;
          drag.current = { startX: e.clientX - x * z, max: m, z: z > 0 ? z : 1 };
          setSpan(m);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          setX(Math.min(drag.current.max, Math.max(0, (e.clientX - drag.current.startX) / drag.current.z)));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          setDragging(false);
          setX(0);
          // Where the finger was let go (not the last drawn position: a fast swipe skips frames)
          if (d && d.max > 0 && (e.clientX - d.startX) / d.z >= d.max * 0.85) onConfirm();
        }}
        onPointerCancel={() => { drag.current = null; setDragging(false); setX(0); }}
        className={`absolute left-1 top-1/2 flex aspect-square h-[min(calc(100%-8px),76px)] cursor-grab items-center justify-center rounded-md bg-[var(--on-primary)] text-[var(--primary)] shadow-md ${
          dragging ? "" : "transition-transform duration-300"}`}
        style={{ transform: `translate(${x}px, -50%)` }}>
        <Play className="h-8 w-8" fill="currentColor" />
      </div>
    </div>
  );
}
