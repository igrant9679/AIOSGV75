import { counted } from "./countWords";
import fsp from "fs/promises";
import path from "path";
import { findSubscriptions, flagsFor, monthlyTotals, subscriptionTotals, type Flag } from "./spendRules";
import { readStored, replaceFile } from "./safeWrite";

/**
 * Rule 145: subscriptions & spend, built on the email agent's ledger (lib/mailAgent.ts `payments`, every receipt the
 * classifier saw). It runs on the agents' home with the mail. No model of its own: the classifier already read the
 * mail. Each new flag (a renewal within days, a price that went up, a bill due, a subscription that only sends
 * receipts) is told once: phone + Telegram. On the 1st, last month's total. The 12-month look-back reads only mail
 * that looks like money and moves nothing (runMail ledgerOnly); it is a request the scheduler instance carries out,
 * the same instance that sorts mail, so the two never run at once (rule 1).
 */

const FILE = path.join(process.cwd(), "data", "spend.json");
interface SpendStore {
  marks: Record<string, "keep" | "cancel">;
  told: Record<string, number>;
  lookBack?: { requestedAt?: number; startedAt?: number; finishedAt?: number; result?: string };
  lastMonthly?: string;
}
async function read(): Promise<SpendStore> {
  try {
    const j = await readStored(FILE);
    return { marks: j.marks ?? {}, told: j.told ?? {}, lookBack: j.lookBack, lastMonthly: j.lastMonthly };
  } catch {
    return { marks: {}, told: {} };
  }
}
async function write(s: SpendStore): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const told = Object.fromEntries(Object.entries(s.told).filter(([, t]) => t > Date.now() - 400 * 86_400_000));
  await replaceFile(FILE, JSON.stringify({ ...s, told }, null, 1));
}

async function compute() {
  const { spendData } = await import("./mailAgent");
  const { dayOf } = await import("./mailRules");
  const [d, st] = await Promise.all([spendData(), read()]);
  const subs = findSubscriptions(d.payments);
  const dues = d.dues.map((f) => ({ id: f.id, at: f.at, text: f.text, amount: f.amount, by: dayOf(f.by, f.at) ?? f.by, from: f.from, status: f.status, autopay: f.autopay, subject: f.subject }));
  const flags = flagsFor(subs, dues, d.domains, st.marks);
  return { d, st, subs, flags, months: monthlyTotals(d.payments, 12), perMonth: subscriptionTotals(subs, st.marks) };
}

export async function spendView() {
  const { subs, flags, months, perMonth, st, d } = await compute();
  const { readSubscriptions } = await import("./connections");
  const recent = [...d.payments].sort((a, b) => b.at - a.at).slice(0, 80).map((p) => ({ id: p.id, at: p.at, merchant: p.merchant, amount: p.amount, subject: p.subject, account: d.accounts.find((a) => a.id === p.account)?.label }));
  return { subscriptions: subs.map((s) => ({ ...s, mark: st.marks[s.key] })), flags, months, perMonth, recent, payments: d.payments.length, mailboxes: d.accounts.length, lookBack: st.lookBack ?? null, aiPlans: readSubscriptions() };
}

export async function spendPost(b: Record<string, unknown>): Promise<unknown> {
  const st = await read();
  if (b.action === "mark") {
    const key = String(b.key ?? "").slice(0, 120);
    if (b.mark === "keep" || b.mark === "cancel") st.marks[key] = b.mark;
    else delete st.marks[key];
    await write(st);
    return { ok: true };
  }
  if (b.action === "look-back") {
    if (st.lookBack?.startedAt && !st.lookBack.finishedAt) return { ok: true, already: true };
    st.lookBack = { requestedAt: Date.now() };
    await write(st);
    return { ok: true };
  }
  throw Object.assign(new Error("Unknown action."), { status: 400 });
}

const money = (t: Record<string, number>) => Object.entries(t).map(([c, v]) => `${c} ${v.toFixed(2)}`).join(" + ") || "nothing";

async function tell(title: string, lines: string[], tag: string): Promise<void> {
  await import("./push").then((m) => m.sendPush({ title, body: lines.join(" ").slice(0, 280), tag, url: "/spend" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`💳 ${title}\n${lines.map((l) => `- ${l}`).join("\n")}`.slice(0, 3500), { pushed: true })).catch(() => {});
}

let busy = false;
export async function spendTick(): Promise<void> {
  if (busy) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("spend") || !moduleOn("mail")) return;
  busy = true;
  try {
    const st0 = await read();
    // the 12-month look-back, asked for on the page. Begun and not ended = the server was restarted in the middle (every update does that):
    // it goes on, and what it had read isn't read again
    if (st0.lookBack?.requestedAt && !st0.lookBack.finishedAt) {
      st0.lookBack.startedAt = Date.now();
      await write(st0);
      const { runMail } = await import("./mailAgent");
      const r = await runMail({ force: true, backlogDays: 365, ledgerOnly: true }).catch((e: Error) => ({ read: 0, acted: 0, asked: 0, errors: [e.message] }));
      const st1 = await read();
      // the mail agent is reading new mail just now: the next look in a minute tries again
      if ("busy" in r && r.busy) st1.lookBack = { requestedAt: st1.lookBack?.requestedAt ?? Date.now() };
      else st1.lookBack = { ...st1.lookBack, finishedAt: Date.now(), result: `Read ${counted(r.read, "message")} that looked like money.${r.errors.length ? ` ${r.errors.join("; ")}` : ""}` };
      await write(st1);
    }
    const { flags, st, months } = await compute();
    const fresh = flags.filter((f: Flag) => !st.told[f.key] && !f.auto); // what pays itself stands in the brief
    if (fresh.length) {
      await tell(fresh.length === 1 ? "Spending: one thing to look at" : `Spending: ${fresh.length} things to look at`, fresh.slice(0, 8).map((f) => f.text), "spend");
      for (const f of fresh) st.told[f.key] = Date.now();
      await write(st);
    }
    // on the 1st, after 9:00: last month's total
    const now = new Date();
    const last = months[1];
    if (now.getDate() === 1 && now.getHours() >= 9 && st.lastMonthly !== last?.month && last?.count) {
      await tell(`Spending in ${last.month}`, [`${money(last.totals)} across ${counted(last.count, "payment")} seen in your mail.`], "spend-month");
      const st2 = await read();
      st2.lastMonthly = last.month;
      await write(st2);
    }
  } finally {
    busy = false;
  }
}
