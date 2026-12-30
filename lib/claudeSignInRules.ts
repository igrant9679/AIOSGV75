/**
 * Rule 256: signing Claude Code in again from Daedalus. Pure (no imports), used at both ends and in the browser, tested by
 * scripts/test-claude-signin.mjs.
 *
 * `claude auth login` needs no terminal: it prints an address, waits for the code Claude shows after the owner approves,
 * and says plainly when a code isn't the one it waits for. So the owner can do it from any browser, a phone too: the
 * address goes to them, the code comes back, and that machine's own Claude Code checks it and keeps the sign-in. An
 * unfinished sign-in, or a wrong code, leaves the old one as it was (tried with made-up credentials, 2026-12-29).
 */

/**
 * Did a sign-in started from here work after this report was made? Another machine's Health reaches this one through the
 * vault, minutes later: without this the card stayed after it was done, and asked to be pressed again.
 */
export const SIGNED_IN_RE = / is signed in to Claude again\b/;
export function signedInSince(jobs: { setupAction?: string; host?: string; status?: string; reply?: string; finishedAt?: number }[], host: string, checkedAt: number, action = "claude-signin", said = SIGNED_IN_RE): number | undefined {
  const at = jobs.filter((j) => j.setupAction === action && j.status === "done" && j.host?.toLowerCase() === host.toLowerCase() && said.test(j.reply ?? "") && typeof j.finishedAt === "number" && j.finishedAt > checkedAt).map((j) => j.finishedAt!);
  return at.length ? Math.max(...at) : undefined;
}

/** How long a sign-in waits for the owner. */
export const CLAUDE_SIGNIN_MINUTES = 15;

/** What the request names: "claude" = Claude's page opens on that machine's screen; "claude/code" = in the browser that asked, which brings back the code. */
export function claudeTarget(x: unknown): { code: boolean } | null {
  return x === "claude" ? { code: false } : x === "claude/code" ? { code: true } : null;
}

/**
 * Where a card's "Sign in again" leads: this network's Settings, or another network's through the web front, which switches
 * to that network and opens the page. The machine is named after the #, because the front passes on plain page paths only.
 */
export function claudeLink(host: string, other?: { front: string; env: string }): string {
  const at = `#claude=${encodeURIComponent(host)}`;
  return other ? `${other.front.replace(/\/+$/, "")}/_front/env/${encodeURIComponent(other.env)}?to=/settings${at}` : `/settings${at}`;
}
export function claudeFromHash(hash: string): string | null {
  const m = String(hash ?? "").match(/^#claude=([\w.%-]{1,120})$/);
  if (!m) return null;
  try {
    const h = decodeURIComponent(m[1]);
    return /^[\w.-]{1,80}$/.test(h) ? h : null;
  } catch {
    return null;
  }
}

/** Claude's own sign-in page and nothing else: checked where it is read, and again where a browser is sent to it. */
export function claudePageOk(x: unknown): string | null {
  if (typeof x !== "string" || x.length > 4000) return null;
  let u: URL;
  try {
    u = new URL(x);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password) return null;
  if (!["claude.ai", "claude.com"].includes(u.hostname) || !/^\/(?:cai\/)?oauth\/authorize$/.test(u.pathname) || !u.search) return null;
  return u.href;
}

/** The page in what `claude auth login` has printed so far. A line that isn't finished yet doesn't count: the address may go on. */
export function claudePageFrom(out: string): string | null {
  const text = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  for (const m of text.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)) {
    const ok = claudePageOk(m[0]);
    if (ok) return ok;
  }
  return null;
}

/** The code as the owner pasted it: spaces and line breaks gone, and the whole address of Claude's code page taken too. */
export function claudeCode(x: unknown): string | null {
  if (typeof x !== "string" || x.length > 4000) return null;
  let s = x.replace(/\s+/g, "");
  if (/^https:\/\//i.test(s)) {
    try {
      const q = new URL(s).searchParams;
      const code = q.get("code");
      if (!code) return null;
      s = q.get("state") ? `${code}#${q.get("state")}` : code;
    } catch {
      return null;
    }
  }
  return /^[A-Za-z0-9._~#=+/-]{8,2000}$/.test(s) ? s : null;
}

/** The last words of a command, fit to show: no address of a page, no e-mail address. */
export function plainEnd(out: string): string {
  const lines = out
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/https?:\/\/\S+/g, "").replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "").replace(/^\s*Paste code here if prompted >\s*/i, "").replace(/\s+/g, " ").trim())
    .filter((l) => l && !/^(?:opening browser|if the browser didn't open)/i.test(l));
  return lines.slice(-2).join(" ").slice(0, 300);
}

export interface ClaudeAccount {
  /** fingerprint of the login (rule 34), never an address */
  account?: string;
  /** the owner's name for it, or Claude's display name; never an address */
  name?: string;
  plan?: string;
}

const who = (a?: ClaudeAccount) => (a?.name ? `${a.name}${a.plan ? ` (${a.plan})` : ""}` : a?.plan ? `a ${a.plan} account` : "");

/** How a sign-in ended, in words. "Signed in" is what Claude Code says afterwards, not what the page said. */
export function claudeOutcome(i: {
  machine: string;
  code: number | null;
  out: string;
  stopped?: "again" | "time" | "cancel";
  before?: ClaudeAccount;
  after?: ClaudeAccount & { loggedIn: boolean };
  proof?: { proof: "yes" | "no" | "unknown"; why?: string };
  /** "28 Jan", when Claude Code says when it ends */
  ends?: string;
}): { ok: boolean; say: string } {
  const same = `Nothing was changed on ${i.machine}.`;
  if (i.stopped === "again") return { ok: false, say: "A newer sign-in was started, so this one was ended." };
  if (i.stopped === "cancel") return { ok: false, say: `Cancelled. ${same}` };
  if (i.stopped === "time") return { ok: false, say: `Nobody finished the sign-in within ${CLAUDE_SIGNIN_MINUTES} minutes. ${same}` };
  if (i.code !== 0) {
    if (/code (?:wasn't|was not|isn't) accepted|invalid (?:code|authorization)/i.test(i.out)) return { ok: false, say: `Claude didn't accept that code: it may be incomplete, already used, or from an earlier page. Open Claude's page again for a new one. ${same}` };
    const why = plainEnd(i.out);
    return { ok: false, say: `The sign-in on ${i.machine} didn't work${why ? `: ${why}` : "."}` };
  }
  if (!i.after?.loggedIn) return { ok: false, say: `Claude Code took the sign-in, but still says ${i.machine} is signed out. Press "Sign in again".` };
  const other = !!i.before?.account && !!i.after.account && i.before.account !== i.after.account;
  const as = who(i.after);
  if (i.proof?.proof === "no") return { ok: false, say: `${i.machine} is signed in${as ? ` as ${as}` : ""}, but a small test task failed: ${plainEnd(i.proof.why ?? "") || "no reason given"}` };
  return {
    ok: true,
    say:
      `${i.machine} is signed in to Claude again${as ? ` as ${as}` : ""}` +
      (i.proof?.proof === "yes" ? ", and a small test task worked." : `. A test task couldn't be tried${i.proof?.why ? ` (${plainEnd(i.proof.why)})` : ""}.`) +
      (i.ends ? ` It lasts until about ${i.ends}.` : "") +
      (other ? ` This is a different Claude account than it had${who(i.before) && who(i.before) !== as ? ` (${who(i.before)})` : ""}, so its work now counts against that account's limits. If you meant the old one, press "Sign in again" and pick that one.` : ""),
  };
}
