"use client";

import FewFirst from "@/components/ui/FewFirst";
import HowItWorks from "@/components/ui/HowItWorks";
import { counted } from "@/lib/countWords";
import { useState } from "react";
import Link from "next/link";
import { fixPrompt } from "@/lib/siteHealthRules";
import { SmallButton } from "./SessionPanel";
import { agentInput, agentNumber, ago, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";

type Issue = { key: string; severity: "high" | "medium" | "low"; kind: string; text: string; url?: string; on?: string };
type Site = { id: string; name: string; url: string; everyHours: number; maxPages: number; enabled: boolean; external: boolean };
type Result = { at: number; tookMs: number; issues: Issue[]; pages: number; links: number; slowest?: { url: string; ms: number }; homeMs?: number; certDays?: number; wordpress?: { version?: string; latest?: string }; error?: string; fixed?: number; added?: number };
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  sites?: Site[];
  results?: Record<string, Result>;
  requested?: Record<string, number>;
  running?: { id: string; at: number; step?: string } | null;
  history?: { id: string; at: number; headline: string; issues: number }[];
};
const SEV = { high: ROSE, medium: AMBER, low: { color: "var(--color-ink-faint)" } };
const blank = { id: "", name: "", url: "", everyHours: 24, maxPages: 40, external: false, enabled: true };

export default function SiteHealthSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/site-health", 10_000, "the site health agent");
  const [edit, setEdit] = useState<typeof blank | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const sites = v?.sites ?? [];
  const running = v?.running && v.running.id ? v.running : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton disabled={!!busy || !sites.length} onClick={() => void run("all", { action: "check", id: "all" }, (j) => `${j.queued} queued: one site at a time.`)}>
            Check all now
          </SmallButton>
          <SmallButton onClick={() => setEdit({ ...blank })}>+ Add a site</SmallButton>
          {running && <span className="text-[12px]" style={AMBER}>Checking {sites.find((s) => s.id === running.id)?.name ?? "a site"}: {running.step ?? "starting"}…</span>}
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
        <HowItWorks fresh={Boolean(v && !v.error && !sites.length)}>
          Daedalus reads your websites on a schedule (daily by default): pages that are down or slow, broken links and images, the security certificate&apos;s expiry, insecure content, WordPress and plugin updates, and whether each form&apos;s address answers. It never submits a form (that would send you mail). New problems go to your phone and Telegram. {v?.home && !v.home.isThis ? `It runs on ${v.home.label}.` : ""}
        </HowItWorks>
      </div>

      {edit && (
        <div className="panel flex flex-col gap-2 p-4 text-[13px]">
          <p className="text-sm font-semibold text-ink">{edit.id ? `Change ${edit.name}` : "Add a site"}</p>
          <label className="flex flex-col gap-1 text-ink-dim">Address<input className={agentInput} value={edit.url} placeholder="https://example.com" onChange={(e) => setEdit({ ...edit, url: e.target.value })} /></label>
          <label className="flex flex-col gap-1 text-ink-dim">Name<input className={agentInput} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <div className="flex flex-wrap gap-3">
            <label className="leading-9 text-ink-dim">Every<input className={agentNumber} type="number" min={1} max={168} value={edit.everyHours} onChange={(e) => setEdit({ ...edit, everyHours: Number(e.target.value) })} />hours</label>
            <label className="leading-9 text-ink-dim">Up to<input className={agentNumber} type="number" min={1} max={200} value={edit.maxPages} onChange={(e) => setEdit({ ...edit, maxPages: Number(e.target.value) })} />pages</label>
            <label className="flex items-center gap-2 text-ink-dim"><input type="checkbox" checked={edit.external} onChange={(e) => setEdit({ ...edit, external: e.target.checked })} />Check links to other sites too</label>
            <label className="flex items-center gap-2 text-ink-dim"><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} />On</label>
          </div>
          <div className="flex gap-2">
            <SmallButton accent disabled={!!busy} onClick={() => void run("save", { action: "save", site: edit.id ? edit : { ...edit, id: undefined } }, () => (edit.id ? "Saved." : "Added: its first check starts within a minute.")).then((j) => j && setEdit(null))}>Save</SmallButton>
            <SmallButton onClick={() => setEdit(null)}>Cancel</SmallButton>
          </div>
        </div>
      )}

      {sites.map((s) => {
        const r = v?.results?.[s.id];
        const counts = { high: 0, medium: 0, low: 0 };
        for (const i of r?.issues ?? []) counts[i.severity]++;
        const isOpen = open === s.id;
        return (
          <div key={s.id} className="panel flex flex-col p-0">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{s.name}{!s.enabled && <span className="ml-2 text-[11px] text-ink-faint">off</span>}</p>
                <p className="truncate text-[12px] text-ink-faint">{s.url}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                {r ? (
                  <>
                    {r.error ? <span style={ROSE}>{r.error}</span> : !r.issues.length ? <span style={{ color: "var(--ac-lime)" }}>All good</span> : (["high", "medium", "low"] as const).filter((k) => counts[k]).map((k) => <span key={k} style={SEV[k]}>{counts[k]} {k}</span>)}
                    <span className="text-ink-faint">· {counted(r.pages, "page")}, {counted(r.links, "link")} · {ago(r.at)}</span>
                  </>
                ) : (
                  <span className="text-ink-faint">{v?.requested?.[s.id] ? "Check queued" : "Not checked yet"}</span>
                )}
              </div>
              <div className="flex gap-1">
                <SmallButton disabled={!!busy || running?.id === s.id} onClick={() => void run(`c${s.id}`, { action: "check", id: s.id }, () => "Queued.")}>{running?.id === s.id ? "Checking…" : "Check now"}</SmallButton>
                <SmallButton onClick={() => setOpen(isOpen ? null : s.id)}>{isOpen ? "Hide" : "Details"}</SmallButton>
                <SmallButton onClick={() => setEdit({ id: s.id, name: s.name, url: s.url, everyHours: s.everyHours, maxPages: s.maxPages, external: s.external, enabled: s.enabled })}>Change</SmallButton>
                <SmallButton disabled={!!busy} onClick={() => { if (confirm(`Stop checking ${s.name}?`)) void run(`r${s.id}`, { action: "remove", id: s.id }, () => "Removed."); }}>Remove</SmallButton>
              </div>
            </div>
            {r && (
              <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-2 text-[12px] text-ink-dim">
                {typeof r.homeMs === "number" && <span>Home page {(r.homeMs / 1000).toFixed(1)} s</span>}
                {r.slowest && <span>Slowest {(r.slowest.ms / 1000).toFixed(1)} s</span>}
                {typeof r.certDays === "number" && <span style={r.certDays < 14 ? ROSE : undefined}>Certificate: {counted(r.certDays, "day")} left</span>}
                {r.wordpress?.version && <span style={r.wordpress.latest && r.wordpress.latest !== r.wordpress.version ? AMBER : undefined}>WordPress {r.wordpress.version}{r.wordpress.latest && r.wordpress.latest !== r.wordpress.version ? ` (${r.wordpress.latest} is out)` : ""}</span>}
                {(r.added || r.fixed) ? <span>Since last check: {r.added ?? 0} new, {r.fixed ?? 0} fixed</span> : null}
                <span className="text-ink-faint">took {Math.round(r.tookMs / 1000)} s</span>
              </div>
            )}
            {isOpen && r && (
              <div className="flex flex-col border-t border-line">
                {!r.issues.length && <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing found.</p>}
                {(["high", "medium", "low"] as const).flatMap((k) => r.issues.filter((i) => i.severity === k)).slice(0, 200).map((i) => (
                  <div key={i.key} className="flex flex-col gap-0.5 border-b border-line px-4 py-2 text-[13px] last:border-b-0">
                    <div className="flex items-start gap-2">
                      <p className="min-w-0 flex-1 text-ink"><span className="mr-2 text-[11px] uppercase" style={SEV[i.severity]}>{i.severity}</span>{i.text}</p>
                      {i.kind !== "external-link" && (
                        <Link href={`/?mode=agent&ask=${encodeURIComponent(fixPrompt(s, i))}`} className="shrink-0 rounded-md border border-line px-2 py-0.5 text-[11px] text-ink-dim hover:bg-white/[0.06]" title="Opens the Hub with this written as a request for a Claude session. You choose the machine and what it may do, then press Send.">
                          Fix with Claude
                        </Link>
                      )}
                    </div>
                    {(i.url || i.on) && (
                      <p className="truncate text-[12px] text-ink-faint">
                        {i.url && <a className="underline" href={i.url} target="_blank" rel="noreferrer noopener">{i.url}</a>}
                        {i.on && i.on !== i.url && <> · on <a className="underline" href={i.on} target="_blank" rel="noreferrer noopener">{i.on}</a></>}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {!!v?.history?.length && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Recent checks</p>
          <FewFirst
            of={v.history.slice(0, 30)}
            few={6}
            className="px-4 py-1.5"
            draw={(h, n) => (
              <p key={`${h.id}${h.at}${n}`} className="border-b border-line px-4 py-1.5 text-[12px] text-ink-dim last:border-b-0">
                <span className="text-ink-faint">{when(h.at)}</span> · {sites.find((s) => s.id === h.id)?.name ?? "removed site"}: {h.headline}
              </p>
            )}
          />
        </div>
      )}
    </div>
  );
}
