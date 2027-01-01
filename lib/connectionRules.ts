/**
 * Connections (rules 51 and 346): what the page says of a sign-in, a shared key and a lent model. Pure and client-safe;
 * tested by scripts/test-connections.mjs.
 *
 * Whether a sign-in needs the owner is not worked out here a second time: the Inbox's own "Sign in again" cards say it
 * (Claude, Codex, a Hermes Bot), so a card that was put off or closed there stands the same way here.
 */
import { counted } from "./countWords";
import { providerName } from "./hermesModelRules";
import { dayWords, endWords } from "./signInRules";
import { waitGroup } from "./waitGroups";

interface CardLike {
  id: string;
  kind: string;
  kindLabel: string;
  title: string;
  detail?: string;
  draft?: string;
  state: string;
  href?: string;
  hrefLabel?: string;
  ends?: number;
  endsFirst?: boolean;
  snooze?: { until: number };
}
/** A sign-in the owner has to do again. */
export interface Renewal {
  id: string;
  title: string;
  detail?: string;
  href?: string;
  /** what its button says in the Inbox: it does the same here */
  label?: string;
  /** when it ends, while it still works */
  ends?: number;
  /** that is the first moment it may end, not the last */
  endsFirst?: boolean;
  /** put off until then, in the Inbox */
  until?: number;
}
/** The Inbox's sign-in cards: those that wait first, then those that were put off, the next one back first. */
export function renewalsOf(items: CardLike[]): Renewal[] {
  return (items ?? [])
    .filter((i) => (i.state === "waiting" || i.state === "snoozed") && waitGroup(i) === "signins")
    .map((i) => ({ id: i.id, title: i.title, ...(i.detail ? { detail: i.detail } : {}), ...(i.href ? { href: i.href, label: i.hrefLabel ?? "Open" } : {}), ...(i.ends ? { ends: i.ends, ...(i.endsFirst ? { endsFirst: true } : {}) } : {}), ...(i.state === "snoozed" && i.snooze ? { until: i.snooze.until } : {}) }))
    .sort((a, b) => (a.until ?? 0) - (b.until ?? 0) || (a.ends ?? 0) - (b.ends ?? 0) || a.title.localeCompare(b.title));
}

/** Which machine's sign-in a card is about, by its id (lib/board.ts). Another network's are not on this page's table. */
export function cardOf(id: string): { tool: string; host: string; bot?: string; soon?: boolean } | null {
  const m = id.match(/^fleet:(signin|codex|ultra):([^:]+):([^:]*)(?::([^:]*))?/);
  if (!m) return null;
  const soon = (m[1] === "signin" ? m[3] : m[1] === "ultra" ? m[4] : "") === "soon"; // it still works
  return { tool: m[1] === "signin" ? "claude" : m[1] === "codex" ? "codex" : "hermes", host: m[2].toLowerCase(), ...(m[1] === "ultra" ? { bot: m[3] } : {}), ...(soon ? { soon } : {}) };
}

export interface Cell {
  machine: string;
  host?: string;
  online?: boolean;
  status: string;
  plan?: string;
  usedPercent?: number;
  resetsAt?: string;
  note?: string;
  signedOut?: boolean;
  /** its "Sign in again" card: `soon` = it still works, and when it ends; the Hermes Bot it is about */
  renew?: { soon?: boolean; ends?: number; endsFirst?: boolean; bot?: string };
}
/** Puts the cards on the machines they are about. */
export function withRenewals<T extends { tool: string; machines: Cell[] }>(signins: T[], cards: Pick<Renewal, "id" | "ends" | "endsFirst">[]): T[] {
  const by = new Map<string, NonNullable<Cell["renew"]>>();
  const when = (r: NonNullable<Cell["renew"]>) => (r.soon ? (r.ends ?? 1) : 0);
  for (const c of cards) {
    const of = cardOf(c.id);
    if (!of) continue;
    const k = `${of.tool}:${of.host}`, was = by.get(k);
    const now = { ...(of.soon ? { soon: true, ...(c.ends ? { ends: c.ends } : {}), ...(c.ends && c.endsFirst ? { endsFirst: true } : {}) } : {}), ...(of.bot ? { bot: of.bot } : {}) };
    if (!was || when(now) < when(was)) by.set(k, now); // the more pressing one of a machine with two
  }
  return signins.map((t) => ({ ...t, machines: t.machines.map((m) => { const renew = by.get(`${t.tool}:${String(m.host ?? "").toLowerCase()}`); return renew ? { ...m, renew } : m; }) }));
}

/** "by 4 Jan", "from 6 Jan on" (the first day it may), "any day now": it works until the machine itself says it doesn't. */
export const endsSay = (r: { ends?: number; endsFirst?: boolean }, now: number): string => (r.endsFirst && r.ends && r.ends > now ? `from ${dayWords(r.ends)} on` : endWords({ endsAt: r.ends }, now));

/** green, amber (needs somebody, or rests), nothing there */
export type Mark = "ok" | "wait" | "none";
export function cellSay(c: Cell, now: number): { mark: Mark; say: string } {
  if (c.renew) return { mark: "wait", say: `${c.renew.bot ? `${c.renew.bot} ` : ""}${c.renew.soon ? `ends ${endsSay(c.renew, now)}` : "needs a sign-in"}` };
  if (c.signedOut) return { mark: "wait", say: "signed out" };
  if (c.status === "not_set_up") return { mark: "none", say: "not signed in" };
  if (c.status === "limited") return { mark: "wait", say: "at its limit" };
  if (c.status === "near") return { mark: "wait", say: "near its limit" };
  return { mark: "ok", say: "signed in" };
}
/** The plan under it: nothing for a tool that isn't signed in there. */
export const planSay = (tool: string, c: Cell): string | undefined => (c.status === "not_set_up" || !c.plan ? undefined : tool === "hermes" ? providerName(c.plan) : c.plan);

/** One tool on a phone: its machines by how they stand, what needs somebody first. */
export function byState(cells: Cell[], now: number): { mark: Mark; say: string; machines: string[] }[] {
  const out: { mark: Mark; say: string; machines: string[] }[] = [];
  for (const c of cells) {
    const s = cellSay(c, now);
    const name = `${c.machine}${c.online === false ? " (off)" : ""}`;
    const g = out.find((x) => x.say === s.say);
    if (g) g.machines.push(name);
    else out.push({ ...s, machines: [name] });
  }
  const order: Mark[] = ["wait", "ok", "none"];
  return out.sort((a, b) => order.indexOf(a.mark) - order.indexOf(b.mark));
}

/** "A", "A and B", "A, B and C" */
export const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export interface KeyMachine {
  host: string;
  label: string;
  primary?: boolean;
  /** the primary reaches it over the home network */
  lan?: boolean;
}
export interface KeyRow {
  id: string;
  name: string;
  cells: Record<string, string>;
}
/** One shared key in a line: where it is the same, and then only the machines where it isn't. */
export function keySay(row: KeyRow, machines: KeyMachine[]): { mark: Mark; say: string; rest: string[] } {
  const at = (...states: string[]) => machines.filter((m) => states.includes(row.cells[m.host] ?? "unknown"));
  const names = (ms: KeyMachine[], away = false) => listed(ms.map((m) => `${m.label}${away && !m.lan && !m.primary ? " (away)" : ""}`));
  const same = at("same"), other = at("different"), none = at("missing"), off = at("opted-out");
  const silent = machines.filter((m) => !["same", "different", "missing", "opted-out"].includes(row.cells[m.host] ?? ""));
  const rest = [
    ...(other.length ? [`a different one on ${names(other)}`] : []),
    ...(none.length ? [`none yet on ${names(none, true)}`] : []),
    ...(off.length ? [`disconnected on purpose on ${names(off)}`] : []),
    ...(silent.length ? [`not reported by ${names(silent)}`] : []),
  ];
  const all = machines.length;
  return { mark: other.length ? "wait" : same.length ? "ok" : "none", say: same.length === all ? `the same on ${all === 1 ? "its one machine" : `all ${all} machines`}` : `the same on ${same.length} of ${counted(all, "machine")}`, rest };
}

/** The models lent to runs, each once with its machines: five machines with one model were five times its long name. */
export function lentSay(machines: { label: string; localModel?: string }[]): { model: string; machines: string[] }[] {
  const by = new Map<string, string[]>();
  for (const m of machines ?? []) if (m.localModel) by.set(shortModel(m.localModel), [...(by.get(shortModel(m.localModel)) ?? []), m.label]);
  return [...by].map(([model, ms]) => ({ model, machines: ms })).sort((a, b) => b.machines.length - a.machines.length || a.model.localeCompare(b.model));
}
/** "maker/Name-GGUF:Q4_K" → "Name-GGUF:Q4_K" */
export const shortModel = (m: string): string => m.replace(/^[^/\s]+\/(?=[^/\s]+$)/, "");

/** A login without a name of its own: its tool and plan, with a number only when another one reads the same. */
export function loginName(tool: string, plan: string | undefined, taken: string[]): string {
  const t = ({ abacus: "Abacus AI", gemini: "Gemini", claude: "Claude", codex: "ChatGPT" } as Record<string, string>)[tool];
  const base = [t, plan].filter(Boolean).join(" ") || "Account";
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} (${n})`)) return `${base} (${n})`;
}

export interface Plan {
  id: string;
  name: string;
  plan?: string;
  tool?: string;
  monthly: number;
  renewDay?: number;
  note?: string;
}
/** The next time a day of the month comes round: the 31st is the last day of a shorter month. */
export function nextRenewal(day: number, now: number): { at: number; days: number } {
  const d = new Date(now), y = d.getFullYear(), m = d.getMonth();
  const on = (mm: number) => new Date(y, mm, Math.min(day, new Date(y, mm + 1, 0).getDate())).getTime();
  const today = new Date(y, m, d.getDate()).getTime();
  const at = on(m) < today ? on(m + 1) : on(m);
  return { at, days: Math.round((at - today) / 86400e3) };
}
/** The next to renew first, those without a day last. */
export const byRenewal = (plans: Plan[], now: number): (Plan & { next?: { at: number; days: number } })[] =>
  plans.map((p) => ({ ...p, ...(p.renewDay ? { next: nextRenewal(p.renewDay, now) } : {}) })).sort((a, b) => (a.next?.days ?? 99) - (b.next?.days ?? 99) || a.name.localeCompare(b.name));
