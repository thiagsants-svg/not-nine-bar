"use client";

/**
 * The app's menu, the same on the Station and every page: the pages (the one
 * you're on marked), the machine's details (what the old Dashboard showed,
 * read only) and switching machines.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, SlidersHorizontal, Coffee, Droplet, GlassWater, History, Info, Layers, Loader2, Menu, ScrollText, Tablet, Target, TestTube, Users, X } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { getMachineInfo } from "@/lib/machine-api";
import { getSavedIp } from "@/lib/connection-store";
import { APP_NAME } from "@/lib/brand";
import type { MachineInfo } from "@/lib/types";

/** A pour-over tab asked for from the menu while the Pour-over page is already open */
export const POUR_TAB_EVENT = "not9bar-pour-tab";

interface PageLink { href: string; label: string; icon: React.ElementType; pourTab?: "brew" | "history" | "recipes" }

/** The menu in three groups: espresso, pour-over, and what both share (coffees, water, setup) */
export const MENU: { title: string; pages: PageLink[] }[] = [
  { title: "Espresso", pages: [
    { href: "/station", label: "Station", icon: Tablet },
    { href: "/shots", label: "Shots", icon: History },
    { href: "/profiles", label: "Profiles", icon: Layers },
    { href: "/stats", label: "Stats", icon: Target },
  ] },
  { title: "Pour-over", pages: [
    { href: "/pour-over/?tab=brew", label: "Brew", icon: Droplet, pourTab: "brew" },
    { href: "/pour-over/?tab=history", label: "History", icon: ScrollText, pourTab: "history" },
    { href: "/pour-over/?tab=recipes", label: "Recipes", icon: BookOpen, pourTab: "recipes" },
  ] },
  { title: "Coffee, water and setup", pages: [
    { href: "/coffees", label: "Coffees", icon: Coffee },
    { href: "/water", label: "Water", icon: GlassWater },
    { href: "/refractometer", label: "TDS", icon: TestTube },
    { href: "/bluetooth", label: "Setup", icon: SlidersHorizontal },
    { href: "/community", label: "Community", icon: Users },
    { href: "/?about", label: "About", icon: Info },
  ] },
];

/** `dot`: news not seen yet (firmware, company update), read on Community */
export function StationMenuButton({ dot = false }: { dot?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label={dot ? "Menu (news on Community)" : "Menu"}
        className="relative flex h-10 w-10 items-center justify-center rounded-md border border-[var(--ink)]/20 text-[var(--ink)]/70 active:scale-95">
        <Menu className="h-5 w-5" />
        {dot && <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-[var(--paper)] bg-[var(--stop)]" />}
      </button>
      {open && <StationMenu onClose={() => setOpen(false)} news={dot} />}
    </>
  );
}

function StationMenu({ onClose, news }: { onClose: () => void; news: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const [info, setInfo] = useState<MachineInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const ip = getSavedIp();

  useEffect(() => {
    if (!ip) return;
    getMachineInfo().then(setInfo).catch(() => setFailed(true));
  }, [ip]);

  function changeMachine() {
    // The saved IP stays until a new one answers (the connect dialog saves only on success)
    router.replace("/?about&connect");
  }

  const row = (label: string, value: string | undefined) => (
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/60">{label}</p>
      <p className="truncate font-mono text-sm text-[var(--ink)]">{value || "—"}</p>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-start bg-black/40" onClick={onClose}>
      <div className="m-2 flex max-h-[calc(100dvh-1rem)] w-full max-w-sm flex-col overflow-y-auto rounded-xl bg-[var(--paper)] p-4 text-[var(--ink)] shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <p className="flex-1 text-lg font-bold">{APP_NAME}</p>
          <button onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-md text-[var(--ink)]/70">
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="mt-2 space-y-3">
          {MENU.map((group) => (
            <div key={group.title}>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink)]/60">{group.title}</p>
              <div className="grid grid-cols-2 gap-2">
                {group.pages.map(({ href, label, icon: Icon, pourTab }) => {
                  const onPour = path.startsWith("/pour-over");
                  const here = pourTab
                    ? onPour && (new URLSearchParams(window.location.search).get("tab") ?? "brew") === pourTab
                    : href !== "/?about" && path.startsWith(href);
                  return (
                    <Link key={href} href={href} aria-current={here ? "page" : undefined}
                      onClick={() => {
                        onClose();
                        // Already on Pour-over: the page switches tab itself (the route doesn't reload)
                        if (pourTab && onPour) window.dispatchEvent(new CustomEvent(POUR_TAB_EVENT, { detail: pourTab }));
                      }}
                      className={`flex h-12 items-center gap-2.5 rounded-md border px-3 text-base font-semibold active:scale-[0.98] ${
                        here ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]" : "border-[var(--ink)]/20"}`}>
                      <Icon className={`h-5 w-5 ${here ? "" : "text-[var(--accent)]"}`} /> {label}
                      {news && href === "/community" && <span className="ml-auto h-2.5 w-2.5 rounded-full bg-[var(--stop)]" aria-label="news" />}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {ip && <div className="mt-4 rounded-md border border-[var(--ink)]/15 p-3">
          <p className="text-sm font-semibold uppercase tracking-wider text-[var(--ink)]/70">Machine</p>
          {!info && !failed && <Loader2 className="mt-2 h-5 w-5 animate-spin text-[var(--ink)]/50" />}
          {failed && <p className="mt-1 text-sm text-[var(--ink)]/70">Couldn&apos;t read the machine ({ip}).</p>}
          {info && (
            <>
              <p className="mt-1 text-base font-semibold">{info.name} <span className="font-normal text-[var(--ink)]/60">· {ip}</span></p>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
                {row("Firmware", info.firmware)}
                {row("Serial", info.serial)}
                {row("Voltage", info.mainVoltage ? `${info.mainVoltage} V` : undefined)}
                {row("Channel", info.image_build_channel)}
                {row("Image", info.image_version?.slice(0, 14))}
                {row("Color", info.color)}
              </div>
            </>
          )}
          <button onClick={changeMachine}
            className="mt-3 h-10 w-full rounded-md border border-[var(--ink)]/25 text-sm font-semibold text-[var(--ink)]/80 active:scale-[0.98]">
            Connect another machine
          </button>
        </div>}
      </div>
    </div>
  );
}
