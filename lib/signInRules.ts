/**
 * Rule 200: a machine whose Claude Code sign-in ran out. Pure (no imports), so scripts/test-sign-ins.mjs covers it.
 *
 * Claude Code's own sign-in (the CLI's, not the Claude app's) runs out after a while and is not renewed by itself:
 * "OAuth session expired and could not be refreshed", "this login reached its time limit and cannot be renewed".
 * From then on every task Daedalus sends to that machine fails, and nothing reached the owner: CommunityForce's
 * self-test failed every morning for eight days (2026-12-15..22) on four machines. Each machine's Health says so in
 * its "claude-login" check (`signIn`, `since`, `account`), the Board turns that into a "Sign in again" card on its
 * own network, and the owner's home master asks each network it manages for its list (GET /api/hub/signins) so the
 * owner's own Inbox, and phone, have it too.
 *
 * Rule 256: it is also seen coming. A sign-in lasts at most 30 days and using it doesn't extend it (Claude Code's own
 * documentation); from 2.1.318 on `claude auth status` says when it ends, so the card comes days before ("soon").
 *
 * Rule 261: a sign-in made with an older Claude Code has no end date, on any version. Legion7's ended without a warning
 * on 2026-12-29. The day it is first known to have worked (Daedalus's own proof) gives the latest day it can end
 * (`latestEnd`), and while one is out another machine writes Daedalus's own texts (lib/standIn.ts; `standIn` here).
 */

export type SignInProblem = "out" | "failing" | "soon";

const DAY = 24 * 3600e3;
/** A card comes this long before the first day the sign-in may end. */
export const SOON_MS = 3 * DAY;
/** Claude Code gives a first and a last day, three days apart; with only the last one known, the first is taken from it. */
export const END_SPREAD_MS = 3 * DAY;
/** Claude Code before this could lose its sign-in when the machine woke from sleep (its own troubleshooting page). */
export const KEEPS_SIGNIN = "2.1.211";
/** From this version on `claude auth status` says when the sign-in ends. */
export const SAYS_END = "2.1.318";

export function olderThan(version: unknown, than: string): boolean {
  const n = (v: string) => v.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  const a = typeof version === "string" ? n(version) : undefined;
  const b = n(than);
  if (!a || !b) return false; // unknown is not old
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** `loginExpiresAt` from `claude auth status`: a date in words, or a number in seconds or milliseconds; null = not known. */
export function endsAtFrom(x: unknown, now: number): number | undefined {
  const t = typeof x === "number" ? (x < 1e11 ? x * 1000 : x) : typeof x === "string" && x ? Date.parse(x) : NaN;
  // a sign-in lasts 30 days: a date outside this isn't one
  return Number.isFinite(t) && t > now - 60 * DAY && t < now + 400 * DAY ? t : undefined;
}

/** The first day it may end, from `claude auth status --text`: "Sign-in ends: between 2026-11-20 and 2026-11-23 (…)". */
export function endsFromText(text: string): { from?: number; nearly?: boolean } {
  const line = String(text ?? "").split(/\r?\n/).find((l) => /^\s*sign-in\b/i.test(l)) ?? "";
  if (/any day now|may have ended/i.test(line)) return { nearly: true };
  const m = line.match(/between\s+(\d{4})-(\d{2})-(\d{2})/i);
  return m ? { from: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() } : {};
}

/** Is it time to say so? */
export function endsSoon(e: { endsAt?: number; endsFrom?: number; nearly?: boolean }, now: number): boolean {
  if (e.nearly) return true;
  const first = e.endsFrom ?? (e.endsAt !== undefined ? e.endsAt - END_SPREAD_MS : undefined);
  return first !== undefined && now >= first - SOON_MS;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayWords = (t: number): string => `${new Date(t).getDate()} ${MONTHS[new Date(t).getMonth()]}`;
/** "between 20 and 23 Jan", "by 23 Jan", "any day now". */
export function endWords(e: { endsAt?: number; endsFrom?: number }, now: number): string {
  if (e.endsAt === undefined) return "any day now";
  if (now >= (e.endsFrom ?? e.endsAt)) return "any day now";
  if (e.endsFrom === undefined || dayWords(e.endsFrom) === dayWords(e.endsAt)) return `by ${dayWords(e.endsAt)}`;
  const a = new Date(e.endsFrom), b = new Date(e.endsAt);
  return a.getMonth() === b.getMonth() ? `between ${a.getDate()} and ${dayWords(e.endsAt)}` : `between ${dayWords(e.endsFrom)} and ${dayWords(e.endsAt)}`;
}

/** The words Claude Code uses when its sign-in can't be used (not a plan limit, not a missing program). */
export const AUTH_EXPIRED_RE =
  /failed to authenticate|oauth (?:session|token)[^.\n]{0,40}expired|could not be refreshed|reached its time limit|cannot be renewed|not logged in|please run \/login|invalid api key|authentication_error|claude is signed out on /i;

export function isAuthExpired(text: unknown): boolean {
  return typeof text === "string" && AUTH_EXPIRED_RE.test(text);
}

export interface JobLike {
  tool?: string;
  host?: string;
  /** a job of Daedalus ends as "done" or "error" ("failed" is an agent run's word) */
  status?: string;
  error?: string;
  finishedAt?: number;
  live?: boolean;
}
const failed = (j: JobLike) => j.status === "error" || j.status === "failed";

/**
 * `claude auth status` can say "signed in" while every run fails to authenticate (the stored sign-in outlived its
 * renewal). So the newest finished Claude job THIS machine ran in the last day decides: failed with a sign-in error =
 * failing; anything else finished = fine. A job handed to an open window (`live`) ran nothing here. A failure from
 * before the sign-in file last changed (`signedInAt`: signed in again, or renewed since) no longer counts.
 */
export function jobsVerdict(jobs: JobLike[], me: string, now: number, signedInAt = 0, windowMs = 24 * 3600e3): { failing: boolean; at?: number; error?: string } {
  const mine = (jobs ?? [])
    .filter((j) => j && j.tool === "claude" && String(j.host ?? "").toLowerCase() === me.toLowerCase() && !j.live)
    .filter((j) => (j.status === "done" || failed(j)) && typeof j.finishedAt === "number" && now - j.finishedAt < windowMs)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const last = mine[0];
  if (!last || !failed(last) || !isAuthExpired(last.error)) return { failing: false };
  if (signedInAt && (last.finishedAt ?? 0) < signedInAt) return { failing: false };
  return { failing: true, at: last.finishedAt, error: shortError(last.error) };
}

/** The sign-in error, short and with nothing after the first sentence that tells the reader what to run. */
export function shortError(e: unknown): string {
  const s = String(e ?? "")
    .replace(/\s+/g, " ")
    .replace(/^(?:failed:\s*)+/i, "")
    .trim();
  const cut = s.search(/\.\s+(?:run|use|please)\b/i);
  return (cut > 0 ? s.slice(0, cut) : s).slice(0, 160);
}

/** The small unattended call that worked or failed (rule 78), as data/claude-headless.json keeps it. */
export interface RunProof {
  version: string;
  at: number;
  ok: boolean;
  error?: string;
  /** the sign-in stopped working after this: it says nothing about the next one */
  lost?: boolean;
  /** rule 261: the first time THIS sign-in is known to have worked (kept when Claude Code updates and is proved again) */
  first?: number;
}
/** A sign-in lasts 30 days at most, so an older proof can't be about the one in use now. */
export const PROOF_MAX_MS = 30 * DAY;

/**
 * Does a kept proof still say something? Only for the same Claude Code version AND the same sign-in: WIN-04 read
 * "runs unattended with your sign-in (proved 24d ago)" minutes after a new sign-in that nothing had tried (2026-12-29).
 */
export function proofStands(p: RunProof | null, version: string, now: number): boolean {
  return Boolean(p && p.version === version && !p.lost && now - p.at < PROOF_MAX_MS);
}

/** A new proof, with the day this sign-in was first known to work carried on while it is still the same one. */
export function nextProof(prev: RunProof | null, p: { version: string; at: number; ok: boolean; error?: string }): RunProof {
  const before = prev && !prev.lost ? (prev.first ?? (prev.ok ? prev.at : undefined)) : undefined;
  const first = before !== undefined && before <= p.at && p.at - before < PROOF_MAX_MS ? before : p.ok ? p.at : undefined;
  return { version: p.version, at: p.at, ok: p.ok, ...(p.error ? { error: p.error } : {}), ...(first !== undefined ? { first } : {}) };
}

/**
 * The latest day a sign-in without an end date can end: it was already in use on the day it was first proved, and none
 * lasts longer than 30 days. Undefined when nothing is known, or when that day has passed (then it was renewed since).
 */
export function latestEnd(p: RunProof | null, now: number): number | undefined {
  if (!p || p.lost || (!p.ok && p.first === undefined)) return undefined;
  const end = (p.first ?? p.at) + PROOF_MAX_MS;
  return end > now && p.at <= now ? end : undefined;
}

export interface SignInMemory {
  problem: SignInProblem | null;
  since?: number;
}

/** Keeps `since` while the same problem lasts; a new problem (or the first one) starts it now. */
export function nextMemory(prev: SignInMemory | null, problem: SignInProblem | null, now: number): SignInMemory {
  if (!problem) return { problem: null };
  if (prev?.problem === problem && typeof prev.since === "number" && prev.since <= now) return prev;
  // signed out after failing (or the other way round) is still one stretch without a working sign-in
  if (prev?.problem && typeof prev.since === "number" && prev.since <= now) return { problem, since: prev.since };
  return { problem, since: now };
}

/** An account's name fit to show: never an e-mail address (the label may be one when the account has no name). */
export function accountShown(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const s = name.replace(/^claude\s*·\s*/i, "").trim();
  if (!s || /@/.test(s) || /^claude$/i.test(s)) return undefined;
  return s.slice(0, 60);
}

export interface SignInMachine {
  host: string;
  label: string;
  online: boolean;
  problem: SignInProblem;
  since?: number;
  /** the account it was signed in with (its name, never an address) */
  account?: string;
  error?: string;
  /** rule 256: when it ends ("soon"), as Claude Code gives it: the last day, and the first when it said so */
  endsAt?: number;
  endsFrom?: number;
  /** rule 261: Claude Code gave no end; endsAt is the latest it can be (`latestEnd`) */
  latest?: boolean;
  /** rule 261: the machine (its label) that writes Daedalus's own texts while this one is signed out */
  standIn?: string;
  /** its Claude Code, when it is one that loses sign-ins or can't say when they end */
  version?: string;
  /** rule 256: it can be signed in from Daedalus */
  button?: boolean;
  checkedAt: number;
}

interface CheckLike {
  id?: string;
  level?: string;
  detail?: string;
  signIn?: string;
  since?: number;
  account?: string;
  signInError?: string;
  endsAt?: number;
  endsFrom?: number;
  latest?: boolean;
  standIn?: string;
  cli?: string;
}

/** A machine's label as it may arrive from another machine or network. */
const cleanLabel = (v: unknown): string => (typeof v === "string" ? v.replace(/[^\w .()-]/g, "").trim().slice(0, 60) : "");

/** How old a machine's health report may be and still count (it re-checks every 10 minutes while it runs). */
export const REPORT_MAX_AGE_MS = 6 * 3600e3;

/** Which machines of a network have a Claude sign-in problem, from their published health reports. */
export function signInsFrom(
  nodes: { host: string; label?: string; online?: boolean; button?: boolean }[],
  reports: Record<string, { checkedAt?: number; checks?: CheckLike[] } | undefined>,
  now: number,
): SignInMachine[] {
  const out: SignInMachine[] = [];
  for (const n of nodes ?? []) {
    const r = reports[n.host];
    if (!r || typeof r.checkedAt !== "number" || now - r.checkedAt > REPORT_MAX_AGE_MS) continue;
    const c = (r.checks ?? []).find((x) => x?.id === "claude-login");
    if (c?.level === "warn" && c.signIn === "soon") {
      out.push({
        host: n.host,
        label: (n.label || n.host).slice(0, 60),
        online: n.online !== false,
        problem: "soon",
        ...(typeof c.endsAt === "number" ? { endsAt: c.endsAt } : {}),
        ...(typeof c.endsFrom === "number" ? { endsFrom: c.endsFrom } : {}),
        ...(c.latest === true ? { latest: true, ...(versionOk(c.cli) ? { version: c.cli } : {}) } : {}),
        ...(accountShown(c.account) ? { account: accountShown(c.account) } : {}),
        ...(n.button ? { button: true } : {}),
        checkedAt: r.checkedAt,
      });
      continue;
    }
    if (!c || c.level !== "fail") continue;
    // older versions say it only in words: "Signed out — the login expired or was never set up."
    const problem: SignInProblem | null = c.signIn === "out" || c.signIn === "failing" ? c.signIn : !c.signIn && /^signed out\b/i.test(c.detail ?? "") ? "out" : null;
    if (!problem) continue; // not installed, or signed in with an API key: not a sign-in to renew
    out.push({
      host: n.host,
      label: (n.label || n.host).slice(0, 60),
      online: n.online !== false,
      problem,
      ...(typeof c.since === "number" && c.since <= now ? { since: c.since } : {}),
      ...(accountShown(c.account) ? { account: accountShown(c.account) } : {}),
      ...(problem === "failing" && c.signInError ? { error: shortError(c.signInError) } : {}),
      ...(cleanLabel(c.standIn) ? { standIn: cleanLabel(c.standIn) } : {}),
      ...(versionOk(c.cli) ? { version: c.cli } : {}),
      ...(n.button ? { button: true } : {}),
      checkedAt: r.checkedAt,
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

const versionOk = (v: unknown): v is string => typeof v === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,5}$/.test(v);

/** Every machine's Claude sign-in as its own Health last said it, for Settings (rule 256). */
export interface ClaudeLogin {
  state: "ok" | SignInProblem | "unknown";
  /** "Signed in (max subscription).": Health's own words */
  text?: string;
  since?: number;
  account?: string;
  endsAt?: number;
  endsFrom?: number;
  latest?: boolean;
  standIn?: string;
  version?: string;
  at?: number;
}
/** What stands for a machine's report between a sign-in made from here and its own next report. */
export const SETTLED = "Signed in again from Daedalus.";
export function loginOf(report: { checkedAt?: number; checks?: CheckLike[] } | undefined): ClaudeLogin {
  const c = (report?.checks ?? []).find((x) => x?.id === "claude-login");
  if (!c) return { state: "unknown" };
  const state: ClaudeLogin["state"] = c.signIn === "out" || c.signIn === "failing" || c.signIn === "soon" ? c.signIn : c.level === "fail" ? (/^signed out\b/i.test(c.detail ?? "") ? "out" : "unknown") : c.level === "ok" || c.level === "info" || /^signed in\b/i.test(c.detail ?? "") ? "ok" : "unknown";
  return {
    state,
    ...(typeof c.detail === "string" ? { text: c.detail.slice(0, 400) } : {}),
    ...(typeof c.since === "number" ? { since: c.since } : {}),
    ...(accountShown(c.account) ? { account: accountShown(c.account) } : {}),
    ...(typeof c.endsAt === "number" ? { endsAt: c.endsAt } : {}),
    ...(typeof c.endsFrom === "number" ? { endsFrom: c.endsFrom } : {}),
    ...(c.latest === true ? { latest: true } : {}),
    ...(cleanLabel(c.standIn) ? { standIn: cleanLabel(c.standIn) } : {}),
    ...(versionOk(c.cli) ? { version: c.cli } : {}),
    ...(typeof report?.checkedAt === "number" ? { at: report.checkedAt } : {}),
  };
}

/** A list from another network: nothing in it is trusted. */
export function cleanSignIns(x: unknown, now: number): SignInMachine[] {
  const list = Array.isArray((x as { machines?: unknown })?.machines) ? ((x as { machines: unknown[] }).machines) : [];
  const out: SignInMachine[] = [];
  for (const m of list.slice(0, 50)) {
    const o = m as Record<string, unknown>;
    if (!o || typeof o.host !== "string" || !/^[\w.-]{1,64}$/.test(o.host)) continue;
    if (o.problem !== "out" && o.problem !== "failing" && o.problem !== "soon") continue;
    const end = (v: unknown) => (typeof v === "number" ? endsAtFrom(v, now) : undefined);
    const checkedAt = typeof o.checkedAt === "number" && o.checkedAt <= now + 60_000 ? o.checkedAt : now;
    const label = cleanLabel(o.label);
    out.push({
      host: o.host,
      label: label || o.host,
      online: o.online !== false,
      problem: o.problem,
      ...(typeof o.since === "number" && o.since > 0 && o.since <= now + 60_000 ? { since: o.since } : {}),
      ...(accountShown(o.account) ? { account: accountShown(o.account) } : {}),
      ...(typeof o.error === "string" && o.error ? { error: shortError(o.error) } : {}),
      ...(end(o.endsAt) ? { endsAt: end(o.endsAt) } : {}),
      ...(end(o.endsFrom) ? { endsFrom: end(o.endsFrom) } : {}),
      ...(o.latest === true && end(o.endsAt) ? { latest: true } : {}),
      ...(cleanLabel(o.standIn) ? { standIn: cleanLabel(o.standIn) } : {}),
      ...(versionOk(o.version) ? { version: o.version } : {}),
      ...(o.button === true ? { button: true } : {}),
      checkedAt,
    });
  }
  return out;
}

/** "8 days", "2 hours", "a few minutes": how long, in words. */
export const howLong = (t: number, now: number): string => {
  const m = Math.round((now - t) / 60000);
  if (m < 5) return "a few minutes";
  if (m < 60) return `${m} minutes`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hour${h === 1 ? "" : "s"}`;
  return `${Math.round(h / 24)} days`;
};

/** The card: what is wrong, since when, and exactly what to type at that machine. */
export function cardText(m: SignInMachine, network: string | null, now: number): { title: string; body: string } {
  const where = network ? `${m.label} (${network})` : m.label;
  const title = m.problem === "soon" ? `Claude's sign-in on ${where} ends soon` : `Sign in to Claude again on ${where}`;
  // rule 261: no end date from Claude Code, only the latest day it can be. Before 2.1.318 it couldn't say that a newer
  // sign-in was made since, so the owner is told what would make this card wrong
  const used = m.latest && m.endsAt !== undefined ? dayWords(m.endsAt - PROOF_MAX_MS) : "";
  const what =
    m.problem === "soon" && used
      ? `It ends ${endWords(m, now)} at the latest: it was already in use on ${used}, a Claude sign-in lasts 30 days at most, and using it doesn't renew it. Then every task sent to ${m.label} fails.${m.version && olderThan(m.version, SAYS_END) ? ` Signed in there yourself since ${used}? Then it has longer, and you can dismiss this.` : ""}`
      : m.problem === "soon"
      ? `It ends ${endWords(m, now)}, and then every task sent to ${m.label} fails. A Claude sign-in lasts 30 days at most and isn't renewed by using it.`
      : m.problem === "out"
      ? `Claude Code's own sign-in on ${m.label} ran out${m.since ? ` ${howLong(m.since, now)} ago` : ""}, so every task sent there fails.`
      : `Claude Code on ${m.label} still says it is signed in, but its tasks have been failing to sign in${m.since ? ` for ${howLong(m.since, now)}` : ""}${m.error ? ` ("${m.error}")` : ""}.`;
  const who = m.account ? ` Sign in with the account it had: ${m.account}.` : " Sign in with the account it had, so it keeps its own plan and limits.";
  const off = m.online ? "" : ` ${m.label} is off right now.`;
  const meanwhile = m.standIn && m.problem !== "soon" ? ` Meanwhile ${m.standIn}, which has the same sign-in, writes Daedalus's own texts for it (updates, notes, briefs).` : "";
  // rule 256: from any browser. An old Claude Code would lose the new sign-in too, so it is updated first
  const old = m.version && olderThan(m.version, KEEPS_SIGNIN) ? ` Update Claude Code there first (it has ${m.version}): versions before ${KEEPS_SIGNIN} could lose their sign-in when the computer woke from sleep.` : "";
  if (m.button) return { title, body: `${what}${meanwhile}${who}${old} Press "Sign in again": you approve on Claude's page in your own browser and paste the code it shows.${off}` };
  // plain text: a card's detail is not Markdown, so no backticks
  const how =
    ` At ${m.label}, open a new PowerShell window (not a terminal inside the Claude app) and run: claude auth login.` +
    ` If PowerShell doesn't know claude, run it by its full path: & "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login (or & "$env:APPDATA\\npm\\claude.cmd" auth login).` +
    ` Then press Re-check in Health there; this card goes once it is signed in.`;
  return { title, body: `${what}${meanwhile}${who}${old}${how}${off}` };
}

/** Rule 356: the same in a few words, for its row on the card of several machines. What to do there first is kept: an old Claude Code would lose the new sign-in. */
export function cardSays(m: SignInMachine, now: number): { soon?: true; says: string } {
  const state =
    m.problem === "soon" ? `ends ${endWords(m, now)}${m.latest ? " at the latest" : ""}` : m.problem === "out" ? `ran out${m.since ? ` ${howLong(m.since, now)} ago` : ""}` : `says it is signed in, but its tasks can't sign in${m.since ? ` (for ${howLong(m.since, now)})` : ""}`;
  const old = m.version && olderThan(m.version, KEEPS_SIGNIN) ? `update Claude Code there first (it has ${m.version})` : "";
  return { ...(m.problem === "soon" ? { soon: true as const } : {}), says: [state, m.account ? `account ${m.account}` : "", old, m.online ? "" : "off right now"].filter(Boolean).join(" · ") };
}

/** When a sign-in that ends soon may end, from its first day on: the owner's snooze on its card is over before that (rule 275). */
export const cardEnds = (m: SignInMachine): { ends?: number; endsFirst?: boolean } => {
  const ends = m.problem === "soon" ? (m.endsFrom ?? m.endsAt) : undefined;
  return ends === undefined ? {} : { ends, ...(m.endsFrom !== undefined && m.endsFrom !== m.endsAt ? { endsFirst: true } : {}) };
};
/** A Board id that changes when a new stretch starts, so a dismissed card comes back the next time. */
export function cardId(m: SignInMachine, network: string | null): string {
  // "ends soon" is another card than "ran out", so dismissing the first never hides the second
  if (m.problem === "soon") return `fleet:signin${network ? `-net:${network}` : ""}:${m.host}:soon:${m.endsAt ? dayWords(m.endsAt).replace(" ", "") : 0}`;
  return network ? `fleet:signin-net:${network}:${m.host}:${m.since ?? 0}` : `fleet:signin:${m.host}:${m.since ?? 0}`;
}
