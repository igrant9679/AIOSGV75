"use client";

import { counted } from "@/lib/countWords";
import Link from "next/link";
import { amountsWords, lookingWords, type LookBack } from "@/lib/lookBackRules";
import { agentGlyph } from "@/lib/glyphRules";
import { knownMonths, unsaidWords, type Month } from "@/lib/spendRules";
import FewFirst from "../ui/FewFirst";
import Nothing from "../ui/Nothing";
import { SmallButton } from "./SessionPanel";
import { ago, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";

type Money = { value: number; currency: string };
type Sub = { key: string; name: string; domain: string; cadence: string; amount?: Money; monthly?: number; count: number; first: number; last: number; next?: number; priceUp?: { from: number; to: number }; mark?: "keep" | "cancel" };
type Flag = { key: string; kind: string; text: string; sub?: string; auto?: true };
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  subscriptions?: Sub[];
  flags?: Flag[];
  months?: Month[];
  perMonth?: Record<string, number>;
  recent?: { id: string; at: number; merchant: string; amount?: string; not?: "back" | "card"; subject: string; account?: string }[];
  payments?: number;
  mailboxes?: number;
  lookBack?: LookBack | null;
  /** rule 375: receipts that still wait to be read for their amount */
  amounts?: { count: number; why?: string } | null;
  aiPlans?: { id: string; name: string; plan?: string; monthly: number; renewDay?: number }[];
};
const fmt = (t: Record<string, number>) => Object.entries(t).map(([c, v]) => `${c} ${v.toFixed(2)}`).join(" + ") || "nothing";
/** "2026-12" -> "Dec 2026" */
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });
/** rule 375: why a payment in the list is in no total */
const WHY_NOT = { back: "money back, not counted", card: "pays off a card, not counted" };
const money = (m?: Money) => (m ? `${m.currency} ${m.value.toFixed(2)}` : "?");

export default function SpendSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/spend", 20_000, "the spend agent");
  const lb = v?.lookBack;
  const lbRunning = !!lb?.requestedAt && !lb.finishedAt;
  const months = knownMonths(v?.months ?? []);
  const unsaid = months.reduce((n, m) => n + m.unsaid, 0);
  const older = (v?.payments ?? 0) - (v?.recent?.length ?? 0);
  const top = Math.max(1, ...months.map((m) => Object.values(m.totals).reduce((a, b) => a + b, 0)));

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2.5 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          What you pay, from the receipts, invoices and bills in your mail. A few days before a renewal you are told (three weeks for a yearly one). Nothing is ever paid or cancelled for you.{v?.home && !v.home.isThis ? ` It runs on ${v.home.label}.` : ""}
        </p>
        {v && !v.error && !!v.mailboxes && !lb?.requestedAt && (
          <p className="max-w-3xl leading-relaxed text-ink">
            So far it has only seen mail that came in lately. <b>Look back 12 months</b> reads the older receipts too: that is how it finds your subscriptions. It looks in every folder but Trash and Spam, reads only mail that looks like money, and moves nothing.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <SmallButton accent={!!v?.mailboxes && !lb?.requestedAt} disabled={!!busy || lbRunning || !v?.mailboxes} onClick={() => void run("lb", { action: "look-back" }, () => "It goes on by itself, also when you leave this page.")}>
            Look back 12 months
          </SmallButton>
          {lbRunning && <span className="text-[12px] text-ink">{lookingWords(lb!)}</span>}
          <span className="text-[12px] text-ink-faint" hidden={!v}>{`${v?.payments ?? 0} payment${v?.payments === 1 ? "" : "s"} seen in ${v?.mailboxes ?? 0} mailbox${v?.mailboxes === 1 ? "" : "es"}`}{lb?.finishedAt ? ` · last look-back ${ago(lb.finishedAt)}: ${lb.result ?? ""}` : ""}</span>
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
        {v?.amounts && !lbRunning && <p className="text-[12px] text-ink">{amountsWords(v.amounts)}</p>}
        {v && !v.error && !v.mailboxes && (
          <p className="text-[12px]" style={AMBER}>
            No mailbox is connected yet: connect one in <Link className="underline" href="/mail?tab=settings">Email</Link> first.
          </p>
        )}
        {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
      </div>

      {!!v?.flags?.length && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Worth a look</p>
          {v.flags.map((f) => (
            <p key={f.key} className="border-b border-line px-4 py-2 text-[13px] text-ink last:border-b-0">
              <span className="mr-2 text-[11px] uppercase" style={f.auto ? undefined : f.kind === "due" || f.kind === "price-up" ? ROSE : AMBER}>{f.auto ? "pays itself" : f.kind.replace("-", " ")}</span>
              {f.text}
            </p>
          ))}
        </div>
      )}

      <div className="panel flex flex-col p-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-2.5">
          <p className="text-sm font-semibold text-ink">Subscriptions</p>
          <p className="text-[12px] text-ink-dim" hidden={!v?.subscriptions?.length}>About {fmt(v?.perMonth ?? {})} a month (not counting ones marked to cancel)</p>
        </div>
        {!v && <p className="px-4 py-3 text-[13px] text-ink-faint">Looking…</p>}
        {v && !v.error && !v.subscriptions?.length && <Nothing of={agentGlyph("spend")} seed="no charges" className="px-4 py-3 text-[13px] text-ink-faint">None found yet. Repeating charges show here once a merchant has billed you twice, or once with a receipt that says it renews.</Nothing>}
        {v?.subscriptions?.map((s) => (
          <div key={s.key} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2 text-[13px] last:border-b-0">
            <div className="min-w-0 flex-1">
              <p className="text-ink">
                {s.name} <span className="text-[12px] text-ink-faint">{s.cadence} · {money(s.amount)}{s.monthly && s.cadence !== "monthly" && s.amount ? ` (≈${s.amount.currency} ${s.monthly.toFixed(2)}/month)` : ""}</span>
                {s.priceUp && <span className="ml-2 text-[12px]" style={ROSE}>up from {s.priceUp.from.toFixed(2)}</span>}
                {s.mark === "cancel" && <span className="ml-2 text-[12px]" style={AMBER}>to cancel</span>}
                {s.mark === "keep" && <span className="ml-2 text-[12px] text-ink-faint">keeping</span>}
              </p>
              <p className="text-[12px] text-ink-faint">{counted(s.count, "payment")} since {new Date(s.first).toLocaleDateString()} · last {new Date(s.last).toLocaleDateString()}{s.next ? ` · next about ${new Date(s.next).toLocaleDateString()}` : ""}{s.domain ? ` · ${s.domain}` : ""}</p>
            </div>
            <div className="flex gap-1">
              <SmallButton disabled={!!busy} accent={s.mark === "keep"} onClick={() => void run(`k${s.key}`, { action: "mark", key: s.key, mark: s.mark === "keep" ? "clear" : "keep" }, () => "Saved.")}>Keep</SmallButton>
              <SmallButton disabled={!!busy} accent={s.mark === "cancel"} onClick={() => void run(`x${s.key}`, { action: "mark", key: s.key, mark: s.mark === "cancel" ? "clear" : "cancel" }, () => "Saved: cancelling is yours to do with them.")}>To cancel</SmallButton>
            </div>
          </div>
        ))}
      </div>

      {months.length > 0 && <div className="panel flex flex-col gap-2 p-4">
        <p className="text-sm font-semibold text-ink">By month</p>
        <div className="flex flex-col gap-1">
          {months.map((m) => {
            const sum = Object.values(m.totals).reduce((a, b) => a + b, 0);
            return (
              <div key={m.month} className="flex items-center gap-3 text-[12px]">
                <span className="w-16 shrink-0 text-ink-dim">{monthName(m.month)}</span>
                <div className="h-2 min-w-0 flex-1 rounded-full" style={{ background: "var(--color-line)" }}>
                  <div className="h-2 rounded-full" style={{ width: `${(sum / top) * 100}%`, background: "var(--page-accent, var(--ac-cyan))" }} />
                </div>
                <span className="w-36 shrink-0 text-right text-ink-dim sm:w-48">{m.count ? `${fmt(m.totals)} · ${m.count}` : m.unsaid ? `${counted(m.unsaid, "payment")}, no amount` : "nothing seen"}</span>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-ink-faint">{unsaid ? `${unsaidWords(unsaid)} ` : ""}Money that came back and payments of a card&apos;s own bill don&apos;t count: what was bought with the card has its own receipts. Each currency is added up on its own; a receipt and its invoice on the same day count once.</p>
      </div>}

      {!!v?.aiPlans?.length && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">AI plans (your notes in Connections)</p>
          {v.aiPlans.map((p) => (
            <p key={p.id} className="border-b border-line px-4 py-1.5 text-[13px] text-ink-dim last:border-b-0">
              {p.name}{p.plan ? ` · ${p.plan}` : ""} · {p.monthly.toFixed(2)} a month{p.renewDay ? ` · renews on the ${p.renewDay}` : ""}
            </p>
          ))}
        </div>
      )}

      {!!v?.recent?.length && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Recent payments</p>
          <FewFirst
            of={v.recent}
            few={15}
            step={50}
            className="px-4 py-1.5"
            draw={(p) => (
              <p key={p.id} className="border-b border-line px-4 py-1.5 text-[12px] text-ink-dim last:border-b-0">
                <span className="text-ink-faint">{when(p.at)}</span> · <span className="text-ink">{p.merchant}{p.amount ? ` ${p.amount}` : ""}</span>{p.not || !p.amount ? <span className="text-ink-faint"> ({p.not ? WHY_NOT[p.not] : "no amount in the email"})</span> : ""} · {p.subject}{p.account ? ` · ${p.account}` : ""}
              </p>
            )}
          />
          {older > 0 && <p className="px-4 py-1.5 text-[11px] text-ink-faint">{counted(older, "older payment")} {older === 1 ? "isn't" : "aren't"} listed here; the totals have {older === 1 ? "it" : "them"}.</p>}
        </div>
      )}
    </div>
  );
}
