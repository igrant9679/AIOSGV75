import { counted } from "./countWords";
import { few, type Says } from "./fleetSaysRules";

/**
 * Rule 353: what the Command page says. It was 8,600 pixels on a phone: the same sessions twice, whole answers from a week ago, and what was wrong on the
 * other machines only in a mouse tip. Pure, tested by scripts/test-command-page.mjs.
 */
type Check = { id: string; label: string; level: string; detail: string };
type Machine<C> = { host: string; label: string; online: boolean; self?: boolean; isMaster?: boolean; report?: { checkedAt: number; checks: C[] } | null };

export const isTrouble = (c: { level: string }): boolean => c.level === "fail" || c.level === "warn";
const worstFirst = (a: { level: string }, b: { level: string }) => Number(b.level === "fail") - Number(a.level === "fail");
const same = (a: Check, b: Check) => a.id === b.id && a.detail === b.detail;

/** A report older than this is as of then. */
export const REPORT_OLD = 30 * 60_000;

export interface MachineTrouble<C> { host: string; label: string; master: boolean; checks: C[]; /** when it was found out, if that is a while ago */ asOf?: number }

/**
 * The other machines: what is wrong on each, without what is the same everywhere and told above (the day's self-test stood there six times). What only
 * some of them share (two sign-ins that end on one day) is each one's own. `off`: switched off or not heard from, which is no fault.
 */
export function otherMachines<C extends Check>(machines: Machine<C>[], here: C[], now: number): { trouble: MachineTrouble<C>[]; fine: string[]; off: string[]; silent: string[] } {
  const told = here.filter((c) => isTrouble(c) && everywhere(c, machines));
  const out = { trouble: [] as MachineTrouble<C>[], fine: [] as string[], off: [] as string[], silent: [] as string[] };
  for (const m of machines) {
    if (m.self) continue;
    if (!m.online) out.off.push(m.label);
    else if (!m.report) out.silent.push(m.label);
    else {
      const checks = m.report.checks.filter((c) => isTrouble(c) && !told.some((t) => same(t, c))).sort(worstFirst);
      if (!checks.length) out.fine.push(m.label);
      else out.trouble.push({ host: m.host, label: m.label, master: Boolean(m.isMaster), checks, ...(now - m.report.checkedAt > REPORT_OLD ? { asOf: m.report.checkedAt } : {}) });
    }
  }
  out.trouble.sort((a, b) => worstFirst(a.checks[0], b.checks[0]));
  return out;
}

/** The same matter on every machine that reports (the self-test): told once, and said to be the whole network's. */
export function everywhere<C extends Check>(c: C, machines: Machine<C>[]): boolean {
  const others = machines.filter((m) => !m.self && m.online && m.report);
  return others.length > 1 && others.every((m) => m.report!.checks.some((x) => same(x, c)));
}

/** The line under the machines: who has nothing of their own, who is off. */
export function restSays(o: { fine: string[]; off: string[]; silent: string[] }): string {
  const is = (names: string[]) => `${few(names, 3)} ${names.length === 1 ? "is" : "are"}`;
  return [o.fine.length ? `${is(o.fine)} fine.` : "", o.off.length ? `${is(o.off)} off.` : "", o.silent.length ? `No report from ${few(o.silent, 3)} yet.` : ""].filter(Boolean).join(" ");
}

type Live = { status: string; stuck?: string; looping?: string; lastActivity: number };
const turn = (l: Live) => (l.status === "waiting" ? 0 : l.stuck || l.looping ? 1 : l.status === "running" ? 2 : 3);
/** Open sessions: who waits first, then who may be stuck, then who works, then who is idle. */
export const liveOrder = <L extends Live>(live: L[]): L[] => [...live].sort((a, b) => turn(a) - turn(b) || b.lastActivity - a.lastActivity);

/** Programs whose steps can be read while they work: their open sessions are in the live list. */
const WITH_STEPS = ["claude", "glm", "codex"];
/**
 * What is under way and has no row among the live sessions: a mission, and a session of a program whose steps can't be read (Hermes, an ACP agent) or on
 * a machine that sent no live list. "Running now" counts them, so they have to stand somewhere. `live` null = not asked yet: nothing is said of a session.
 */
export function alsoUnderWay<I extends { id: string; host: string; source: string; status: string }>(items: I[], isSession: (i: I) => boolean, live: { live: { key: string; host: string }[]; machines: { host: string }[] } | null): I[] {
  const drawn = new Set((live?.live ?? []).map((l) => `${l.host}|${l.key}`));
  const told = new Set((live?.machines ?? []).map((m) => m.host));
  return items.filter((i) => {
    if (!isSession(i)) return i.status === "running" || i.status === "waiting" || i.status === "idle";
    if (!live || (i.status !== "running" && i.status !== "waiting") || drawn.has(`${i.host}|${i.id}`)) return false;
    return !WITH_STEPS.includes(i.source) || !told.has(i.host); // one the list would have drawn has just ended
  });
}

/** How the machines' live state gets here: only worth a word when it isn't direct. */
export function wayHere(machines: { label: string; via: string }[]): string {
  const slow = machines.filter((m) => m.via !== "self" && m.via !== "lan").map((m) => m.label);
  return slow.length ? `${few(slow)} through OneDrive: a little later` : "";
}

/** A task sent from "Run somewhere" stays whole for a day; an older one is a line that opens. */
export const RUN_FRESH = 24 * 3_600_000;
const ACTIVE = ["queued", "sent", "running"];
export function runsSent<J extends { status: string; createdAt: number; finishedAt?: number }>(jobs: J[], now: number): { fresh: J[]; before: J[] } {
  const isFresh = (j: J) => ACTIVE.includes(j.status) || now - (j.finishedAt ?? j.createdAt) < RUN_FRESH;
  return { fresh: jobs.filter(isFresh), before: jobs.filter((j) => !isFresh(j)) };
}

/** Its first line, cut between words. */
export function firstWords(text: string, most = 110): string {
  const line = text.trim().split("\n")[0].trim();
  if (line.length <= most) return line;
  return `${line.slice(0, most).replace(/\s+\S*$/, "")}…`;
}

// ─── the folded parts ───

/** The machines a chart names: those with something to show, each with the colour of its place in the fixed order, so a quiet
 *  machine coming back doesn't repaint the others. With more than `most`, those with the least stand together as the rest. */
export function machineSeries(hosts: string[], totals: Record<string, number>, most = 8): { named: { host: string; slot: number }[]; rest: string[] } {
  const some = hosts.filter((h) => totals[h] > 0);
  if (hosts.length <= most) return { named: some.map((h) => ({ host: h, slot: hosts.indexOf(h) + 1 })), rest: [] };
  const kept = new Set(some.length <= most ? some : [...some].sort((a, b) => totals[b] - totals[a]).slice(0, most));
  return { named: some.filter((h) => kept.has(h)).map((h, i) => ({ host: h, slot: i + 1 })), rest: some.filter((h) => !kept.has(h)) };
}

export function newSessionsSay(totals: { label: string; n: number }[], days: number): Says {
  const all = totals.reduce((n, t) => n + t.n, 0);
  if (!all) return { text: `None in the last ${days} days` };
  const top = [...totals].sort((a, b) => b.n - a.n)[0];
  return { text: `${all} in the last ${days} days${totals.filter((t) => t.n).length > 1 ? `, most on ${top.label === "This machine" ? "this machine" : top.label === "Other machines" ? "the other machines" : top.label}` : ""}` };
}

export function teamSays(members: { id: string; name: string }[], messages: { to?: string; status?: string }[]): Says {
  if (!members.length) return { text: "No teammates yet" };
  const has = (id: string, status: string) => messages.some((x) => x.to === id && x.status === status);
  const busy = members.filter((m) => has(m.id, "working"));
  const due = members.filter((m) => !has(m.id, "working") && has(m.id, "waiting")).map((m) => m.name); // sent, and its session hasn't begun on it
  const line = [
    busy.length ? `${few(busy.map((m) => m.name))} ${busy.length === 1 ? "is" : "are"} at work` : "",
    due.length ? `${few(due)} ${due.length === 1 ? "has" : "have"} a message waiting` : "",
  ].filter(Boolean);
  if (line.length) return { text: line.join(", ") };
  return { text: `${counted(members.length, "teammate")}: ${few(members.map((m) => m.name), 3)}` };
}

export const pauseSays = (s: { paused: boolean; until?: number }, when: (ts: number) => string): Says =>
  s.paused ? { text: s.until ? `Paused until ${when(s.until)}` : "Paused until you resume", bad: true } : { text: "Nothing is held" };

export const latestSays = (items: { title: string }[]): Says => ({ text: items.length ? `Last: ${firstWords(items[0].title, 70)}` : "Nothing yet" });

/** The fullest plan, for the tile: a login that says how much of it is used, a full one first. */
export function fullestPlan(accounts: { label: string; status: string; usedPercent?: number }[]): { value: string; accent: "lime" | "amber" | "rose"; label: string } | null {
  const at = accounts.find((a) => a.status === "limited");
  if (at) return { value: "full", accent: "rose", label: at.label };
  const most = accounts.filter((a) => a.usedPercent !== undefined).sort((a, b) => b.usedPercent! - a.usedPercent!)[0];
  return most ? { value: `${Math.round(most.usedPercent!)}%`, accent: most.status === "near" ? "amber" : "lime", label: most.label } : null;
}
