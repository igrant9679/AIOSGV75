"use client";

import { useState } from "react";
import Link from "next/link";
import { byRenewal, type Plan } from "@/lib/connectionRules";
import { counted } from "@/lib/countWords";
import Panel from "../ui/Panel";

/** What the owner's plans cost and when they renew (rule 51), the next to renew first, each with how much of it is used (rule 346). */
const FEEDS: Record<string, string> = { claude: "Claude", codex: "ChatGPT / Codex", gemini: "Gemini", abacus: "Abacus AI", hermes: "Hermes", kimi: "Kimi", other: "Other" };
const field = "hub-field min-w-0 rounded-lg border border-line bg-transparent px-2.5 py-1.5 text-[13px] text-ink outline-none";
const label = "flex min-w-0 flex-col gap-1 text-[11px] text-ink-faint";
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayOf = (t: number) => new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

export default function PlanCosts({ plans, now, usage, post }: { plans: Plan[]; now: number; usage: (tool?: string) => { text: string; bad: boolean } | null; post: (body: object, ok: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<Partial<Plan> | null>(null);
  const [busy, setBusy] = useState(false);
  const total = plans.reduce((a, s) => a + s.monthly, 0);
  const save = async () => {
    setBusy(true);
    if (await post({ action: "sub-save", subscription: draft }, "Saved.")) setDraft(null);
    setBusy(false);
  };
  return (
    <Panel title="Subscriptions" right={!draft && <button type="button" className="small-btn shrink-0 cursor-pointer rounded-md border border-line px-2 py-1 text-[11px] text-ink-dim" onClick={() => setDraft({ name: "", monthly: 20, tool: "claude" })}>+ Add subscription</button>}>
      <div className="flex flex-col gap-2 p-5">
        {plans.length ? (
          <p className="text-[13px] text-ink-dim"><b className="text-[18px] text-ink">{money(total)}</b> a month for {counted(plans.length, "subscription")}, {money(total * 12)} a year.</p>
        ) : (
          <p className="text-[13px] text-ink-dim">None added. Add what a plan costs and the day it renews, and it stands here next to how much of it is used. What your receipts say is on <Link href="/spend" className="underline">Subscriptions &amp; spend</Link>.</p>
        )}
        {draft && (
          <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-3">
            <label className={label}>Name<input value={draft.name ?? ""} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Claude Max" className={`${field} w-40`} /></label>
            <label className={label}>Plan<input value={draft.plan ?? ""} onChange={(e) => setDraft({ ...draft, plan: e.target.value })} placeholder="Max 20x" className={`${field} w-28`} /></label>
            <label className={label}>Feeds
              <select value={draft.tool ?? "other"} onChange={(e) => setDraft({ ...draft, tool: e.target.value })} className={field}>
                {Object.entries(FEEDS).map(([k, l]) => <option key={k} value={k} style={{ background: "var(--color-panel)" }}>{l}</option>)}
              </select>
            </label>
            <label className={label}>A month ($)<input type="number" min={0} step="0.01" value={draft.monthly ?? 0} onChange={(e) => setDraft({ ...draft, monthly: Number(e.target.value) })} className={`${field} w-24`} /></label>
            <label className={label}>Renews on day<input type="number" min={1} max={31} value={draft.renewDay ?? ""} onChange={(e) => setDraft({ ...draft, renewDay: e.target.value ? Number(e.target.value) : undefined })} placeholder="11" className={`${field} w-20`} /></label>
            <span className="flex gap-2">
              <button type="button" disabled={busy || !draft.name?.trim()} className="cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50" style={{ background: "var(--ac-violet)" }} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
              <button type="button" className="cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim" onClick={() => setDraft(null)}>Cancel</button>
            </span>
          </div>
        )}
        {byRenewal(plans, now).map((s) => {
          const u = usage(s.tool);
          return (
            <div key={s.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-line pt-2 text-[13px]">
              <b className="min-w-0 text-ink">{s.name}</b>
              <span className="min-w-0 flex-1 text-[12px] text-ink-faint">{[s.plan, FEEDS[s.tool ?? "other"] ?? "Other"].filter(Boolean).join(" · ")}</span>
              <span className="text-ink">{money(s.monthly)}</span>
              <span className="flex w-full flex-wrap items-baseline gap-x-3 text-[12px] text-ink-dim">
                <span>
                {s.next ? `Renews ${dayOf(s.next.at)}, ${s.next.days === 0 ? "today" : s.next.days === 1 ? "tomorrow" : `in ${s.next.days} days`}` : "No renewal day"}
                {u && <span style={u.bad ? { color: "var(--ac-amber)" } : undefined}> · {u.text}</span>}
                </span>
                <button type="button" className="min-h-[28px] cursor-pointer text-ink-faint underline" onClick={() => setDraft({ ...s })}>edit</button>
                <button type="button" className="min-h-[28px] cursor-pointer text-ink-faint underline" onClick={() => confirm(`Remove ${s.name}?`) && void post({ action: "sub-delete", id: s.id }, "Removed.")}>remove</button>
              </span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
