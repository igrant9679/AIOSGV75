import { plainEnd } from "./claudeSignInRules";

/**
 * Rule 267: Codex's sign-in on each machine: whether it really works, and signing it in again from any browser. Pure, used
 * at both ends and in the browser; tested by scripts/test-codex-signin.mjs.
 *
 * What Codex 0.180 does (tried with a made-up sign-in in a throwaway folder, 2026-12-30):
 *  - `codex login status` says "Logged in using ChatGPT" for ANY sign-in file, a made-up one too. Asking its app-server for
 *    the plan's limits (`account/rateLimits/read`) goes to OpenAI with that sign-in, answers in a second and uses nothing of
 *    the plan: that is the proof.
 *  - `codex login --device-auth` deletes the old sign-in the moment it starts. The same sign-in through the app-server
 *    (`account/login/start`, "chatgptDeviceCode") leaves it alone until the owner has approved: that is the way in.
 */

export const CODEX_SIGNIN_MINUTES = 15;
/** Asked again after this long while it works; Codex renews its sign-in when it is used, and this is a use. */
export const PROVE_EVERY_MS = 12 * 3600e3;
/** …and after this long while it doesn't: only a new sign-in helps, and that changes the file (asked at once then). */
export const PROVE_AGAIN_MS = 3600e3;

// ─── the page and the code ───

export interface CodexPage {
  url: string;
  code: string;
}
/** OpenAI's own page for a device code and nothing else: checked where it is read, and again where a browser is sent to it. */
export function codexPageOk(x: unknown): string | null {
  if (typeof x !== "string" || x.length > 300) return null;
  let u: URL;
  try {
    u = new URL(x);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.hash || u.search) return null;
  return u.hostname === "auth.openai.com" && /^\/codex\/device\/?$/.test(u.pathname) ? u.href : null;
}
export const codexCodeOk = (x: unknown): string | null => (typeof x === "string" && /^[A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8}){1,3}$/.test(x) ? x : null);
/** From Codex's own answer (`verificationUrl`, `userCode`) or from another machine (`url`, `code`). */
export function codexPage(x: unknown): CodexPage | null {
  const o = (x ?? {}) as Record<string, unknown>;
  const url = codexPageOk(o.verificationUrl ?? o.url);
  const code = codexCodeOk(o.userCode ?? o.code);
  return url && code ? { url, code } : null;
}

/** What a request names: "codex", nothing else. */
export const codexTarget = (x: unknown): boolean => x === "codex";

/** Where a card's button leads (as claudeLink does): this network's Settings, or another's through the web front. */
export function codexLink(host: string, other?: { front: string; env: string }): string {
  const at = `#codex=${encodeURIComponent(host)}`;
  return other ? `${other.front.replace(/\/+$/, "")}/_front/env/${encodeURIComponent(other.env)}?to=/settings${at}` : `/settings${at}`;
}
export function codexFromHash(hash: string): string | null {
  const m = String(hash ?? "").match(/^#codex=([\w.-]{1,80})$/);
  return m ? m[1] : null;
}

// ─── does it work? ───

export interface CodexLimits {
  /** when OpenAI said so */
  at: number;
  plan?: string;
  primary?: { used_percent: number; window_minutes: number; resets_at: number } | null;
  secondary?: { used_percent: number; window_minutes: number; resets_at: number } | null;
  reached?: string | null;
}
export type CodexAnswer = { kind: "yes"; accountId?: string; limits: CodexLimits } | { kind: "no"; error: string } | { kind: "unknown"; why: string };

const win = (x: unknown): CodexLimits["primary"] => {
  const o = (x ?? {}) as Record<string, unknown>;
  return typeof o.usedPercent === "number" && typeof o.windowDurationMins === "number" ? { used_percent: o.usedPercent, window_minutes: o.windowDurationMins, resets_at: typeof o.resetsAt === "number" ? o.resetsAt : 0 } : null;
};
/** The words OpenAI and Codex use for a sign-in that is no good any more (not: no network, a busy server, an older Codex). */
const REFUSED = /\b401\b|unauthori[sz]ed|authentication required|could not be refreshed|refresh token (?:was |has been |is )?(?:already used|revoked|expired|invalid)|(?:log|sign) in again|token[^.\n]{0,40}(?:revoked|invalidated|expired)/i;

/** What `account/rateLimits/read` came back with. */
export function codexAnswer(r: { result?: unknown; error?: string }, now: number): CodexAnswer {
  if (r.error !== undefined) return REFUSED.test(r.error) ? { kind: "no", error: refusedWords(r.error) } : { kind: "unknown", why: plainEnd(r.error).slice(0, 160) || "no answer" };
  const o = (r.result ?? {}) as { rateLimits?: Record<string, unknown>; accountId?: unknown };
  if (!o.rateLimits || typeof o.rateLimits !== "object") return { kind: "unknown", why: "an answer Daedalus doesn't know" };
  const l = o.rateLimits;
  return {
    kind: "yes",
    ...(typeof o.accountId === "string" && o.accountId ? { accountId: o.accountId } : {}),
    limits: { at: now, ...(typeof l.planType === "string" && l.planType !== "unknown" ? { plan: l.planType } : {}), primary: win(l.primary), secondary: win(l.secondary), reached: typeof l.rateLimitReachedType === "string" ? l.rateLimitReachedType : null },
  };
}
/** Its reason in a few words: OpenAI's answer is a page of JSON. */
function refusedWords(e: string): string {
  if (/already used/i.test(e)) return "another program had already renewed it";
  if (/revoked|invalidated/i.test(e)) return "it was ended at OpenAI";
  if (/expired/i.test(e)) return "it ran out";
  return "OpenAI doesn't accept it any more";
}

/** data/codex-signin.json: what is known about this machine's sign-in. No token, no address. */
export interface CodexMemory {
  state: "ok" | "failing" | "out" | "never";
  /** when it was last asked */
  at: number;
  /** the sign-in file's time then: another time = signed in, out or renewed since */
  fileAt: number;
  /** when it was first seen not to work */
  since?: number;
  /** the last time it worked */
  okAt?: number;
  error?: string;
  /** the account, as a fingerprint (rule 34) */
  account?: string;
  limits?: CodexLimits;
}

/** Is it time to ask OpenAI again? `fresh`: the owner pressed Re-check, or it was just signed in. */
export function timeToProve(m: CodexMemory | null, fileAt: number, now: number, fresh: boolean): boolean {
  if (!m || m.at > now + 60_000) return true;
  if (m.state === "out" || m.state === "never") return true; // it was signed out then and has a sign-in now
  if (fresh) return now - m.at > 30_000;
  if (m.fileAt !== fileAt) return true;
  return now - m.at > (m.state === "ok" ? PROVE_EVERY_MS : PROVE_AGAIN_MS);
}

/** What to remember after a look. "unknown" changes nothing: no network says nothing about a sign-in. */
export function nextCodex(prev: CodexMemory | null, look: { signedIn: boolean; before?: boolean; answer?: CodexAnswer; account?: string; fileAt: number }, now: number): CodexMemory | null {
  const bad = (state: "failing" | "out", error?: string): CodexMemory => {
    // signed out after failing is still one stretch without a working sign-in
    const same = prev && (prev.state === "failing" || prev.state === "out") && typeof prev.since === "number" && prev.since <= now;
    return { state, at: now, fileAt: look.fileAt, since: same ? prev.since : now, ...(prev?.okAt ? { okAt: prev.okAt } : {}), ...(error ? { error } : {}), ...(prev?.account ? { account: prev.account } : {}), ...(prev?.limits ? { limits: prev.limits } : {}) };
  };
  if (!look.signedIn) return prev?.okAt || prev?.state === "failing" || prev?.state === "out" || look.before ? bad("out") : { state: "never", at: now, fileAt: look.fileAt };
  const a = look.answer;
  if (!a || a.kind === "unknown") return prev && prev.state !== "out" && prev.state !== "never" ? prev : null;
  if (a.kind === "no") return bad("failing", a.error);
  return { state: "ok", at: now, fileAt: look.fileAt, okAt: now, ...(look.account ? { account: look.account } : {}), limits: a.limits };
}

/** Can Codex's work run here? Not while its sign-in is known not to work and nobody signed in since. */
export const codexOutNow = (m: CodexMemory | null, fileAt: number): "out" | "failing" | undefined => (m && (m.state === "out" || m.state === "failing") && m.fileAt === fileAt ? m.state : undefined);

const PLANS: Record<string, string> = { prolite: "Pro Lite", promax: "Pro Max", pro: "Pro", plus: "Plus", go: "Go", team: "Team", business: "Business", enterprise: "Enterprise", free: "Free", edu: "Edu" };
export const codexPlan = (plan?: string): string | undefined => (plan ? (PLANS[plan.toLowerCase()] ?? plan) : undefined);
/** "Pro Lite plan, 12% of the week used" */
export function limitWords(l?: CodexLimits): string {
  if (!l) return "";
  const w = l.secondary && l.secondary.used_percent > (l.primary?.used_percent ?? 0) ? l.secondary : l.primary;
  const span = !w ? "" : w.window_minutes >= 10_000 ? "the week" : w.window_minutes >= 1_400 ? "the day" : `its ${Math.max(1, Math.round(w.window_minutes / 60))} hours`;
  return [l.plan ? `${codexPlan(l.plan)} plan` : "", w ? `${Math.round(w.used_percent)}% of ${span} used` : ""].filter(Boolean).join(", ");
}

// ─── how a sign-in ended ───

export const CODEX_SIGNED_IN_RE = / is signed in to Codex\b/;

export function codexOutcome(i: {
  machine: string;
  stopped?: "again" | "time" | "cancel";
  /** what Codex said when it ended */
  success: boolean;
  error?: string;
  answer?: CodexAnswer;
  /** fingerprints of the account before and after, and their names when the owner gave them one */
  before?: { account?: string; name?: string };
  after?: { account?: string; name?: string };
}): { ok: boolean; say: string } {
  const same = `Nothing was changed on ${i.machine}.`;
  if (i.stopped === "again") return { ok: false, say: "A newer sign-in was started, so this one was ended." };
  if (i.stopped === "cancel") return { ok: false, say: `Cancelled. ${same}` };
  if (i.stopped === "time") return { ok: false, say: `Nobody entered the code within ${CODEX_SIGNIN_MINUTES} minutes. ${same}` };
  if (!i.success) {
    if (/timed out|expired/i.test(i.error ?? "")) return { ok: false, say: `The code ran out before it was entered. ${same}` };
    const why = plainEnd(i.error ?? "").replace(/\.$/, "");
    return { ok: false, say: `The sign-in on ${i.machine} didn't work${why ? `: ${why}` : ""}. ${same}` };
  }
  const as = i.after?.name ? ` as ${i.after.name}` : "";
  if (i.answer?.kind === "no") return { ok: false, say: `Codex on ${i.machine} took the sign-in${as}, but OpenAI didn't answer for it: ${i.answer.error}. Press "Sign in again".` };
  const known = i.answer?.kind === "yes" ? limitWords(i.answer.limits) : "";
  const other = !!i.before?.account && !!i.after?.account && i.before.account !== i.after.account;
  return {
    ok: true,
    say:
      `${i.machine} is signed in to Codex${as}` +
      (i.answer?.kind === "yes" ? `, and OpenAI answered for it${known ? ` (${known})` : ""}.` : ". It couldn't be tried just now; Health does that within the hour.") +
      (other ? ` This is a different ChatGPT account than it had${i.before?.name && i.before.name !== i.after?.name ? ` (${i.before.name})` : ""}, so its work now counts against that account's limits.` : ""),
  };
}

// ─── every machine's, from its own Health report ───

export interface CodexLogin {
  /** "none": Codex isn't installed there; "api": billed per use, not with ChatGPT */
  state: "ok" | "failing" | "out" | "never" | "api" | "none" | "unknown";
  /** it was really tried, not only read from its file */
  tried?: number;
  since?: number;
  error?: string;
  account?: string;
  /** "Pro Lite plan, 12% of the week used" */
  plan?: string;
  at?: number;
}
interface CheckLike {
  id?: string;
  level?: string;
  detail?: string;
  codex?: unknown;
}
const text = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() && !/@/.test(v) ? v.replace(/[<>\n\r]/g, " ").trim().slice(0, max) : undefined);
const time = (v: unknown): number | undefined => (typeof v === "number" && v > 0 && v < 8.64e15 ? v : undefined);
const STATES = ["ok", "failing", "out", "never", "api", "none", "unknown"];

/** What came with a report, from this network or another: nothing in it is trusted. */
export function cleanCodex(x: unknown): CodexLogin | null {
  const o = (x ?? {}) as Record<string, unknown>;
  if (!STATES.includes(o.state as string)) return null;
  const out: CodexLogin = { state: o.state as CodexLogin["state"] };
  for (const k of ["tried", "since", "at"] as const) if (time(o[k]) !== undefined) out[k] = time(o[k]);
  for (const k of ["error", "account", "plan"] as const) if (text(o[k], 120)) out[k] = text(o[k], 120);
  return out;
}
export function codexLoginOf(report: { checkedAt?: number; checks?: CheckLike[] } | undefined): CodexLogin {
  const c = (report?.checks ?? []).find((x) => x?.id === "codex-login");
  const at = time(report?.checkedAt);
  const said = c && cleanCodex(c.codex);
  if (said) return { ...said, ...(at ? { at } : {}) };
  // a machine from before rule 267 says it in words, and never tried it
  if (!c) return { state: "unknown" };
  const state = c.level === "skip" ? "none" : /^signed in using [^,]*api/i.test(c.detail ?? "") ? "api" : c.level === "ok" ? "ok" : "unknown";
  return { state, ...(at ? { at } : {}) };
}

export interface CodexMachine extends CodexLogin {
  host: string;
  label: string;
  online: boolean;
  /** it can be signed in from Daedalus */
  button?: boolean;
}
/** A report older than this says nothing about now (each machine looks every 10 minutes while it runs). */
const REPORT_MAX_AGE_MS = 6 * 3600e3;
/** The machines whose Codex worked before and doesn't now. One that was never signed in is no problem to report. */
export function codexProblems(nodes: { host: string; label?: string; online?: boolean; button?: boolean }[], reports: Record<string, { checkedAt?: number; checks?: CheckLike[] } | undefined>, now: number): CodexMachine[] {
  return (nodes ?? [])
    .map((n) => ({ ...codexLoginOf(reports[n.host]), host: n.host, label: (n.label || n.host).slice(0, 60), online: n.online !== false, ...(n.button ? { button: true } : {}) }))
    .filter((m) => (m.state === "out" || m.state === "failing") && m.at !== undefined && now - m.at <= REPORT_MAX_AGE_MS)
    .sort((a, b) => a.label.localeCompare(b.label));
}
/** The same list from another network. */
export function cleanCodexMachines(x: unknown, now: number): CodexMachine[] {
  const list = Array.isArray(x) ? x : [];
  const out: CodexMachine[] = [];
  for (const m of list.slice(0, 50)) {
    const o = (m ?? {}) as Record<string, unknown>;
    const c = cleanCodex(o);
    if (!c || (c.state !== "out" && c.state !== "failing") || typeof o.host !== "string" || !/^[\w.-]{1,64}$/.test(o.host)) continue;
    if (c.since !== undefined && c.since > now + 60_000) delete c.since;
    const label = typeof o.label === "string" ? o.label.replace(/[^\w .()-]/g, "").trim().slice(0, 60) : "";
    out.push({ ...c, host: o.host, label: label || o.host, online: o.online !== false, ...(o.button === true ? { button: true } : {}) });
  }
  return out;
}

const howLong = (t: number, now: number): string => {
  const h = Math.round((now - t) / 3600e3);
  return h < 1 ? "in the last hour" : h < 36 ? `${h} hour${h === 1 ? "" : "s"} ago` : `${Math.round(h / 24)} days ago`;
};
/** The card. It rings no phone: Daedalus gives the work to another tool or machine meanwhile. */
export function codexCard(m: CodexMachine, network: { id: string; name: string } | null, now: number): { id: string; title: string; body: string } {
  const where = network ? `${m.label} (${network.name})` : m.label;
  const when = m.since !== undefined ? ` ${howLong(m.since, now)}` : "";
  const what = m.state === "out" ? `Codex on ${m.label} was signed out${when}.` : `Codex on ${m.label} still says it is signed in, but its sign-in stopped working${when}${m.error ? `: ${m.error}` : ""}.`;
  const meanwhile = " Daedalus gives its work to other tools and machines until then.";
  const how = m.button
    ? ` Press "Sign in again": you get a code and enter it on OpenAI's page in your own browser.`
    : ` At ${m.label}, open a new PowerShell window (not a terminal inside the Claude app) and run: codex login. If PowerShell doesn't know codex: & "$env:APPDATA\\npm\\codex.cmd" login.`;
  return { id: `fleet:codex${network ? `-net:${network.id}` : ""}:${m.host}:${m.since ?? 0}`, title: `Sign in to Codex again on ${where}`, body: `${what}${meanwhile}${how}${m.online ? "" : ` ${m.label} is off right now.`}` };
}
/** Rule 356: the same in a few words, for its row on the card of several machines. */
export const codexSays = (m: CodexMachine, now: number): { says: string } => {
  const when = m.since !== undefined ? ` ${howLong(m.since, now)}` : "";
  return { says: `${m.state === "out" ? `was signed out${when}` : `says it is signed in, but that stopped working${when}`}${m.online ? "" : " · off right now"}` };
};
/** This card may be put away: not every machine needs Codex. */
export const CODEX_CARD_RE = /^fleet:codex(?:-net)?:/;
