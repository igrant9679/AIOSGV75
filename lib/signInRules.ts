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
 */

export type SignInProblem = "out" | "failing";

/** The words Claude Code uses when its sign-in can't be used (not a plan limit, not a missing program). */
export const AUTH_EXPIRED_RE =
  /failed to authenticate|oauth (?:session|token)[^.\n]{0,40}expired|could not be refreshed|reached its time limit|cannot be renewed|not logged in|please run \/login|invalid api key|authentication_error/i;

export function isAuthExpired(text: unknown): boolean {
  return typeof text === "string" && AUTH_EXPIRED_RE.test(text);
}

export interface JobLike {
  tool?: string;
  host?: string;
  status?: string;
  error?: string;
  finishedAt?: number;
  live?: boolean;
}

/**
 * `claude auth status` can say "signed in" while every run fails to authenticate (the stored sign-in outlived its
 * renewal). So the newest finished Claude job THIS machine ran in the last day decides: failed with a sign-in error =
 * failing; anything else finished = fine. A job handed to an open window (`live`) ran nothing here. A failure from
 * before the sign-in file last changed (`signedInAt`: signed in again, or renewed since) no longer counts.
 */
export function jobsVerdict(jobs: JobLike[], me: string, now: number, signedInAt = 0, windowMs = 24 * 3600e3): { failing: boolean; at?: number; error?: string } {
  const mine = (jobs ?? [])
    .filter((j) => j && j.tool === "claude" && String(j.host ?? "").toLowerCase() === me.toLowerCase() && !j.live)
    .filter((j) => (j.status === "done" || j.status === "failed") && typeof j.finishedAt === "number" && now - j.finishedAt < windowMs)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const last = mine[0];
  if (!last || last.status !== "failed" || !isAuthExpired(last.error)) return { failing: false };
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
}

/** How old a machine's health report may be and still count (it re-checks every 10 minutes while it runs). */
export const REPORT_MAX_AGE_MS = 6 * 3600e3;

/** Which machines of a network have a Claude sign-in problem, from their published health reports. */
export function signInsFrom(
  nodes: { host: string; label?: string; online?: boolean }[],
  reports: Record<string, { checkedAt?: number; checks?: CheckLike[] } | undefined>,
  now: number,
): SignInMachine[] {
  const out: SignInMachine[] = [];
  for (const n of nodes ?? []) {
    const r = reports[n.host];
    if (!r || typeof r.checkedAt !== "number" || now - r.checkedAt > REPORT_MAX_AGE_MS) continue;
    const c = (r.checks ?? []).find((x) => x?.id === "claude-login");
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
      checkedAt: r.checkedAt,
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** A list from another network: nothing in it is trusted. */
export function cleanSignIns(x: unknown, now: number): SignInMachine[] {
  const list = Array.isArray((x as { machines?: unknown })?.machines) ? ((x as { machines: unknown[] }).machines) : [];
  const out: SignInMachine[] = [];
  for (const m of list.slice(0, 50)) {
    const o = m as Record<string, unknown>;
    if (!o || typeof o.host !== "string" || !/^[\w.-]{1,64}$/.test(o.host)) continue;
    if (o.problem !== "out" && o.problem !== "failing") continue;
    const checkedAt = typeof o.checkedAt === "number" && o.checkedAt <= now + 60_000 ? o.checkedAt : now;
    const label = typeof o.label === "string" ? o.label.replace(/[^\w .()-]/g, "").trim().slice(0, 60) : "";
    out.push({
      host: o.host,
      label: label || o.host,
      online: o.online !== false,
      problem: o.problem,
      ...(typeof o.since === "number" && o.since > 0 && o.since <= now + 60_000 ? { since: o.since } : {}),
      ...(accountShown(o.account) ? { account: accountShown(o.account) } : {}),
      ...(typeof o.error === "string" && o.error ? { error: shortError(o.error) } : {}),
      checkedAt,
    });
  }
  return out;
}

/** "8 days", "2 hours", "a few minutes": how long, in words. */
const howLong = (t: number, now: number): string => {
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
  const title = `Sign in to Claude again on ${where}`;
  const what =
    m.problem === "out"
      ? `Claude Code's own sign-in on ${m.label} ran out${m.since ? ` ${howLong(m.since, now)} ago` : ""}, so every task sent there fails.`
      : `Claude Code on ${m.label} still says it is signed in, but its tasks have been failing to sign in${m.since ? ` for ${howLong(m.since, now)}` : ""}${m.error ? ` ("${m.error}")` : ""}.`;
  const who = m.account ? ` Sign in with the account it had: ${m.account}.` : " Sign in with the account it had, so it keeps its own plan and limits.";
  // plain text: a card's detail is not Markdown, so no backticks
  const how =
    ` At ${m.label}, open a new PowerShell window (not a terminal inside the Claude app) and run: claude auth login.` +
    ` If PowerShell doesn't know claude, run it by its full path: & "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login (or & "$env:APPDATA\\npm\\claude.cmd" auth login).` +
    ` Then press Re-check in Health there; this card goes once it is signed in.`;
  const off = m.online ? "" : ` ${m.label} is off right now.`;
  return { title, body: `${what}${who}${how}${off}` };
}

/** A Board id that changes when a new stretch starts, so a dismissed card comes back the next time. */
export function cardId(m: SignInMachine, network: string | null): string {
  return network ? `fleet:signin-net:${network}:${m.host}:${m.since ?? 0}` : `fleet:signin:${m.host}:${m.since ?? 0}`;
}
