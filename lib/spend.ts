import { counted } from "./countWords";
import fsp from "fs/promises";
import path from "path";
import { lookBackSays, type LookBack } from "./lookBackRules";
import { addsUp, chargedFlags, findSubscriptions, flagsFor, monthlyTotals, monthWords, mostWords, notSpent, subscriptionTotals, totalsWords, unsaidWords, whatFor, type Flag } from "./spendRules";
import { readStored, replaceFile } from "./safeWrite";

/**
 * Rule 145: subscriptions & spend, built on the email agent's ledger (lib/mailAgent.ts `payments`, every receipt the
 * classifier saw). It runs on the agents' home with the mail. No model of its own: the classifier already read the
 * mail. Each new flag (a renewal within days, a price that went up, a bill due, a subscription that only sends
 * receipts) is told once: phone + Telegram. On the 1st, last month's total. The 12-month look-back (lib/lookBack.ts) reads
 * only mail that looks like money and moves nothing; it is a request the scheduler instance carries out, a part a
 * minute, the same instance that sorts mail, so the two never run at once (rule 1).
 */

const FILE = path.join(process.cwd(), "data", "spend.json");
interface SpendStore {
  marks: Record<string, "keep" | "cancel">;
  told: Record<string, number>;
  lookBack?: LookBack;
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
  const months = monthlyTotals(d.payments, 12);
  const charged = await import("./planUse").then((m) => m.chargedNow()).catch((e: Error) => (console.error("[spend] extra usage can't be looked up:", e.message), []));
  const flags = [...chargedFlags(charged), ...flagsFor(subs, dues, d.domains, st.marks), ...addsUp(months, subs)];
  return { d, st, subs, flags, months, perMonth: subscriptionTotals(subs, st.marks) };
}

/** the page's list of payments; it says how many older ones it leaves out */
const RECENT = 200;
export async function spendView() {
  const { subs, flags, months, perMonth, st, d } = await compute();
  const { readSubscriptions } = await import("./connections");
  const recent = [...d.payments].sort((a, b) => b.at - a.at).slice(0, RECENT).map((p) => ({ id: p.id, at: p.at, merchant: p.merchant, amount: p.amount, what: whatFor(p), not: notSpent(p) ?? undefined, subject: p.subject, account: d.accounts.find((a) => a.id === p.account)?.label }));
  return { subscriptions: subs.map((s) => ({ ...s, mark: st.marks[s.key] })), flags, months, perMonth, recent, payments: d.payments.length, mailboxes: d.accounts.length, lookBack: st.lookBack ?? null, amounts: await import("./lookBack").then((m) => m.amountsWaiting()).catch(() => null), aiPlans: readSubscriptions() };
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


async function tell(title: string, lines: string[], tag: string): Promise<void> {
  await import("./push").then((m) => m.sendPush({ title, body: lines.join(" ").slice(0, 280), tag, url: "/spend" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`💳 ${title}\n${lines.map((l) => `- ${l}`).join("\n")}`.slice(0, 3500), { pushed: true })).catch(() => {});
}

/**
 * The 12-month look back, asked for on the page: one step of it. True: it goes on at the next tick. Begun and not ended = the server was
 * restarted in the middle (every update does that): it goes on, and what it had read isn't read again.
 */
async function lookBack(): Promise<boolean> {
  const lb = (await read()).lookBack;
  if (!lb?.requestedAt || lb.finishedAt) return false;
  const keep = async (now: LookBack) => {
    const st = await read(); // Keep / To cancel may have been pressed meanwhile
    st.lookBack = now;
    await write(st);
    return !now.finishedAt;
  };
  const { lookBackStep, forgetLookBack } = await import("./lookBack");
  const end = (read: number, found: number, left: number, trouble: string[]) => {
    forgetLookBack();
    return keep({ ...lb, read, found, finishedAt: Date.now(), result: lookBackSays({ read, found, left, trouble }) });
  };
  if ((lb.looks ?? 0) > LOOKS_MOST) return end(lb.read ?? 0, lb.found ?? 0, 0, ["It was cut off again and again, so it stopped. What was read stays: press it again to go on."]);
  if (!lb.startedAt) await keep({ ...lb, startedAt: (lb.startedAt = Date.now()) });
  try {
    const step = await lookBackStep(lb.requestedAt);
    if (!step) return true; // new mail is being read just now: in a minute again
    const before = lb.read ?? 0;
    const now: LookBack = step.looked ? { ...lb, looks: (lb.looks ?? 0) + 1, found: before + step.found } : { ...lb, read: before + step.read };
    return step.done ? await end(now.read ?? 0, now.found ?? 0, step.left, step.trouble) : await keep(now);
  } catch (e) {
    return end(lb.read ?? 0, lb.found ?? 0, 0, [`It stopped: ${(e as Error).message} What was read stays: press it again to go on.`]);
  }
}
/** every update restarts the server, and a look back takes minutes: more often than this something else is wrong */
const LOOKS_MOST = 6;

let busy = false;
export async function spendTick(): Promise<void> {
  if (busy) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("spend") || !moduleOn("mail")) return;
  busy = true;
  try {
    await import("./lookBack").then((m) => m.amountsStep()).catch((e: Error) => console.error("[spend] the missing amounts wait:", e.message)); // rule 375
    if (await lookBack()) return; // with half a year read, a price "went up" that didn't: what there is to say waits for the whole
    const { flags, st, months } = await compute();
    const fresh = flags.filter((f: Flag) => !st.told[f.key] && !f.auto && !f.here); // what pays itself stands in the brief
    if (fresh.length) {
      await tell(fresh.length === 1 ? "Spending: one thing to look at" : `Spending: ${fresh.length} things to look at`, fresh.slice(0, 8).map((f) => f.text), "spend");
      const then = await read(); // looking took a while: Keep, To cancel or a look back pressed meanwhile stays
      for (const f of fresh) then.told[f.key] = Date.now();
      await write(then);
    }
    // on the 1st, after 9:00: last month's total
    const now = new Date();
    const last = months[1];
    if (now.getDate() === 1 && now.getHours() >= 9 && st.lastMonthly !== last?.month && last?.count) {
      await tell(`Spending in ${monthWords(last.month)}`, [`${totalsWords(last.totals)} across ${counted(last.count, "payment")} seen in your mail. ${mostWords(last)}${last.unsaid ? ` ${unsaidWords(last.unsaid)}` : ""}`], "spend-month");
      const st2 = await read();
      st2.lastMonthly = last.month;
      await write(st2);
    }
  } finally {
    busy = false;
  }
}
