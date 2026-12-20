"use client";

import { Plus } from "lucide-react";
import { StageCard } from "@/components/stage-card";
import { ScaleName } from "@/components/machine-temp";
import { simulateStages, newStage } from "@/lib/profile-builder";
import type { ProfileBasics, StageConfig } from "@/lib/profile-builder";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";

interface Props {
  basics: ProfileBasics;
  setBasics: (b: ProfileBasics) => void;
  stages: StageConfig[];
  setStages: (s: StageConfig[]) => void;
  onBack: () => void;
  onNext: () => void;
}

export function BuildStep({ basics, setBasics, stages, setStages, onBack, onNext }: Props) {
  const chartData = simulateStages(stages);
  const totalSec = stages.reduce((n, s) => n + s.duration, 0);

  function updateStage(i: number, updated: StageConfig) {
    const next = [...stages];
    next[i] = updated;
    setStages(next);
  }

  function deleteStage(i: number) {
    setStages(stages.filter((_, idx) => idx !== i));
  }

  function moveStage(i: number, dir: -1 | 1) {
    const next = [...stages];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    setStages(next);
  }

  function addStage() {
    setStages([...stages, newStage("pressure", stages.length)]);
  }

  return (
    <div className="space-y-6">
      {/* Live chart */}
      <div className="rounded-2xl border border-[var(--ink)]/15 bg-[var(--ink)]/[0.04] p-5">
        <div className="flex items-center justify-between mb-4">
          <p className="text-sm font-semibold text-[var(--ink)]">Preview</p>
          <span className="text-xs font-mono text-[var(--ink)]/60">~{totalSec}s total</span>
        </div>
        <ResponsiveContainer width="100%" height={180}>
          <LineChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
            <XAxis dataKey="t" tickFormatter={(v) => `${(v / 1000).toFixed(0)}s`}
              tick={{ fontSize: 11, fill: "rgba(250,250,250,0.25)" }} tickLine={false} axisLine={false} />
            <YAxis domain={[0, 12]} width={28}
              tick={{ fontSize: 11, fill: "rgba(250,250,250,0.25)" }} tickLine={false} axisLine={false} />
            <Tooltip contentStyle={{ backgroundColor: "var(--paper)", border: "1px solid color-mix(in srgb, var(--ink) 15%, transparent)", borderRadius: "8px", fontSize: 12 }}
              labelFormatter={(v) => `${(Number(v) / 1000).toFixed(1)}s`}
              formatter={(v) => (typeof v === "number" ? v.toFixed(2) : v)} />
            <Line type="monotone" dataKey="pressure" name="Pressure (bar)" stroke="#60a5fa" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="flow"     name="Flow (ml/s)"    stroke="#22d3ee" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* 2-col layout: stages left, basics right on lg */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Stage list */}
        <div className="lg:col-span-2 space-y-3">
          <p className="text-sm font-semibold text-[var(--ink)]/85">Stages</p>
          {stages.map((s, i) => (
            <StageCard key={s.id} stage={s} index={i} total={stages.length}
              onChange={(u) => updateStage(i, u)}
              onDelete={() => deleteStage(i)}
              onMove={(d) => moveStage(i, d)} />
          ))}
          <button onClick={addStage}
            className="w-full rounded-xl border border-dashed border-[var(--ink)]/15 py-3 text-sm text-[var(--ink)]/60 hover:border-[var(--accent)]/50 hover:text-[var(--accent)] hover:bg-[var(--primary)]/15 transition-all flex items-center justify-center gap-2">
            <Plus className="h-4 w-4" /> Add stage
          </button>
        </div>

        {/* Basics sidebar */}
        <div className="space-y-3">
          <p className="text-sm font-semibold text-[var(--ink)]/85">Settings</p>
          <div className="rounded-xl border border-[var(--ink)]/15 bg-[var(--ink)]/[0.04] p-4 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--ink)]/70">Profile name</label>
              <input value={basics.name} onChange={(e) => setBasics({ ...basics, name: e.target.value })}
                className="w-full rounded-lg border border-[var(--ink)]/15 bg-[var(--paper)] px-3 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]/50" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--ink)]/70">Temperature — {basics.temperature}°C<ScaleName /></label>
              <input type="range" min={80} max={100} step={1} value={basics.temperature}
                onChange={(e) => setBasics({ ...basics, temperature: Number(e.target.value) })}
                className="w-full h-1 accent-[var(--ink)]" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--ink)]/70">Target weight — {basics.targetWeight}g</label>
              <input type="range" min={20} max={60} step={1} value={basics.targetWeight}
                onChange={(e) => setBasics({ ...basics, targetWeight: Number(e.target.value) })}
                className="w-full h-1 accent-[var(--ink)]" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--ink)]/70">Description (optional)</label>
              <textarea value={basics.shortDescription}
                onChange={(e) => setBasics({ ...basics, shortDescription: e.target.value })}
                rows={3} maxLength={100} placeholder="What makes this profile special?"
                className="w-full rounded-lg border border-[var(--ink)]/15 bg-[var(--paper)] px-3 py-2 text-sm text-[var(--ink)]/85 focus:outline-none focus:border-[var(--accent)]/50 placeholder:text-[var(--ink)]/60 resize-none" />
            </div>
          </div>
        </div>
      </div>

      {/* Nav */}
      <div className="flex items-center justify-between pt-2">
        <button onClick={onBack}
          className="rounded-xl border border-[var(--ink)]/15 px-5 py-2.5 text-sm font-medium text-[var(--ink)]/70 hover:text-[var(--ink)] hover:bg-[var(--ink)]/[0.06] transition-all">
          ← Back
        </button>
        <button onClick={onNext} disabled={stages.length === 0}
          className="rounded-xl bg-[var(--primary)] px-6 py-2.5 text-sm font-semibold text-[var(--on-primary)] hover:bg-[var(--primary)]/85 transition-all disabled:opacity-30 disabled:cursor-not-allowed">
          Review & Save →
        </button>
      </div>
    </div>
  );
}
