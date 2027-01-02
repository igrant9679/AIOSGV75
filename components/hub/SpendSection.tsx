"use client";

import { counted } from "@/lib/countWords";
import Link from "next/link";
import { useState } from "react";
import { amountsWords, lookingWords, type LookBack } from "@/lib/lookBackRules";
import { agentGlyph } from "@/lib/glyphRules";
import { companyWords, inMoneyOf, knownMonths, moneyWords, monthWords, together, totalsWords, unsaidWords, whatWords, type Month } from "@/lib/spendRules";
import FewFirst from "../ui/FewFirst";
import Nothing from "../ui/Nothing";
import { SmallButton } from "./SessionPanel";
import { ago, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";

type Money = { value: number; currency: string };
type Sub = { key: string; name: string; domain: string; cadence: string; amount?: Money; monthly?: number; count: number; first: number; last: number; next?: number; priceUp?: { from: number; to: number }; mark?: "keep" | "cancel" };
type Flag = { key: string; kind: string; text: string; sub?: string; auto?: true; here?: true };
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  subscriptions?: Sub[];
  flags?: Flag[];
  months?: Month[];
  perMonth?: Record<string, number>;
  recent?: { id: string; at: number; merchant: string; amount?: string; /** rule 379 */ what?: string; not?: "back" | "card"; subject: string; account?: string }[];
  payments?: number;
  mailboxes?: number;
  lookBack?: LookBack | null;
  /** rules 375, 379: receipts that still wait to be read whole */
  amounts?: { count: number; why?: string } | null;
  aiPlans?: { id: string; name: string; plan?: string; monthly: number; renewDay?: number }[];
};
const fmt = totalsWords;
/** "2026-12" -> "Dec 2026" */
const monthName = (ym: string) => new Date(`${ym}-15T12:00:00`).toLocaleDateString("en-US", { month: "short", year: "numeric" });
/** rule 375: why a payment in the list is in no total */
const WHY_NOT = { back: "money back, not counted", card: "pays off a card, not counted" };
const money = (m?: Money) => (m ? moneyWords(m) : "?");

/** Rule 377: a month with who got it, the most first. `bar` is its share of the largest month; all months together have none. */
function MonthRow({ m, name, bar, open, onPress }: { m: Month; name: string; bar?: number; open: boolean; onPress: () => void }) {
  const line = "flex min-h-[32px] w-full items-center gap-2 text-left text-[12px]";
  const says = <span className="min-w-[8.5rem] shrink-0 text-right text-ink-dim sm:min-w-[12rem]">{m.count ? `${fmt(m.totals)} · ${m.count}` : m.unsaid ? `${counted(m.unsaid, "payment")}, no amount` : "nothing seen"}</span>;
  const inside = (
    <>
      <span aria-hidden className={`inline-block w-2.5 shrink-0 text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>{m.who.length ? "›" : ""}</span>
      <span className={`shrink-0 text-ink-dim ${bar === undefined ? "flex-1" : "w-16"}`}>{name}</span>
      {bar !== undefined && (
        <span className="h-2 min-w-0 flex-1 rounded-full" style={{ background: "var(--color-line)" }}>
          <span className="block h-2 rounded-full" style={{ width: `${bar}%`, background: "var(--page-accent, var(--ac-cyan))" }} />
        </span>
      )}
      {says}
    </>
  );
  if (!m.who.length) return <div className={line}>{inside}</div>;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onPress} title={`Who got it${m.month ? ` in ${monthWords(m.month)}` : ""}`} className={`${line} cursor-pointer rounded hover:bg-white/[0.04]`}>{inside}</button>
      {open && (
        <div className="mb-2 ml-[5px] flex flex-col border-l border-line pl-3.5">
          <FewFirst
            of={m.who}
            few={8}
            step={25}
            className="py-1"
            draw={(c) => (
              <div key={c.key} className="py-1 leading-snug">
                <p className="flex items-baseline gap-3 text-[12.5px]">
                  <span className="min-w-0 flex-1 break-words text-ink">{c.name}</span>
                  <span className="max-w-[60%] shrink-0 text-right text-ink-dim">{companyWords(c)}</span>
                </p>
                {!!c.what?.length && <p className="break-words text-[12px] text-ink-faint" title="What it was for, as the receipts name it">{whatWords(c.what)}</p>}
              </div>
            )}
          />
        </div>
      )}
    </div>
  );
}

export default function SpendSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/spend", 20_000, "the spend agent");
  const lb = v?.lookBack;
  const lbRunning = !!lb?.requestedAt && !lb.finishedAt;
  const months = knownMonths(v?.months ?? []);
  const unsaid = months.reduce((n, m) => n + m.unsaid, 0);
  const older = (v?.payments ?? 0) - (v?.recent?.length ?? 0);
  const sumOf = (m: Month) => Object.values(m.totals).reduce((a, b) => a + b, 0);
  const top = Math.max(1, ...months.map(sumOf));
  // the newest month that has more than one company in it stands open, until another one is pressed
  const first = (months.find((m) => (m.who?.length ?? 0) > 1) ?? months.find((m) => m.who?.length))?.month;
  const [pressed, setPressed] = useState<string | null>();
  const openMonth = pressed === undefined ? first : pressed;
  const press = (month: string) => setPressed(openMonth === month ? null : month);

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
              <span className="mr-2 text-[11px] uppercase" style={f.auto || f.here ? undefined : f.kind === "due" || f.kind === "price-up" || f.kind === "extra-use" ? ROSE : AMBER}>{f.auto ? "pays itself" : f.kind.replace("-", " ")}</span>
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
                {s.name} <span className="text-[12px] text-ink-faint">{s.cadence} · {money(s.amount)}{s.monthly && s.cadence !== "monthly" && s.amount ? ` (≈${inMoneyOf(s.monthly, s.amount)}/month)` : ""}</span>
                {s.priceUp && <span className="ml-2 text-[12px]" style={ROSE}>up from {inMoneyOf(s.priceUp.from, s.amount)}</span>}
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
        <p className="text-[12px] text-ink-dim">Press a month to see who got it, the most first, and what it was for.</p>
        <div className="flex flex-col">
          {months.map((m) => (
            <MonthRow key={m.month} m={{ ...m, who: m.who ?? [] }} name={monthName(m.month)} bar={(sumOf(m) / top) * 100} open={openMonth === m.month} onPress={() => press(m.month)} />
          ))}
          {months.filter((m) => m.who?.length).length > 1 && <MonthRow m={{ ...together(months), month: "" }} name={`All ${months.length} months together`} open={openMonth === "all"} onPress={() => press("all")} />}
        </div>
        <p className="text-[11px] text-ink-faint">{unsaid ? `${unsaidWords(unsaid)} ` : ""}Money that came back and payments of a card&apos;s own bill don&apos;t count: what was bought with the card has its own receipts. Each currency is added up on its own; a receipt and its invoice on the same day count once.</p>
      </div>}

      {!!v?.aiPlans?.length && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">AI plans (your notes in Connections)</p>
          {v.aiPlans.map((p) => (
            <p key={p.id} className="border-b border-line px-4 py-1.5 text-[13px] text-ink-dim last:border-b-0">
              {p.name}{p.plan ? ` · ${p.plan}` : ""} · {moneyWords({ value: p.monthly, currency: "USD" })} a month{p.renewDay ? ` · renews on the ${p.renewDay}` : ""}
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
                <span className="text-ink-faint">{when(p.at)}</span> · <span className="text-ink">{p.merchant}{p.amount ? ` ${p.amount}` : ""}</span>{p.not || !p.amount ? <span className="text-ink-faint"> ({p.not ? WHY_NOT[p.not] : "no amount in the email"})</span> : ""}{p.what ? <> · <span className="text-ink">{p.what}</span></> : ""} · {p.subject}{p.account ? ` · ${p.account}` : ""}
              </p>
            )}
          />
          {older > 0 && <p className="px-4 py-1.5 text-[11px] text-ink-faint">{counted(older, "older payment")} {older === 1 ? "isn't" : "aren't"} listed here; the totals have {older === 1 ? "it" : "them"}.</p>}
        </div>
      )}
    </div>
  );
}
