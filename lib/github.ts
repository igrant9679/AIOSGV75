import { cleanEnv } from "./runners";
import { runQuiet, type Ran } from "./runQuiet";

/**
 * GitHub access for the GitHub dashboard (lib/githubReport.ts), through the official GitHub CLI's
 * sign-ins. Each account is signed in by the owner with `gh auth login` (the CLI keeps several);
 * Mission Control asks the CLI for that account's token when it collects and keeps it in memory for
 * that collection only: never written to disk, never logged, never sent anywhere but api.github.com.
 * Without a sign-in only public repositories can be listed (60 requests an hour).
 *
 * gh must be signed in from a NORMAL terminal: one inside the packaged Claude desktop app keeps its
 * settings in that app's private folder, which Mission Control can't see (AGENTS.md rule 39 note).
 */

export interface GhAccount {
  login: string;
  active: boolean;
}

const API = "https://api.github.com";

const gh = (args: string[], timeoutMs = 15_000): Promise<Ran> => runQuiet("gh", args, { timeoutMs, env: cleanEnv() });

export interface GhSignIn {
  installed: boolean;
  accounts: GhAccount[];
  note?: string;
}

const kept = ((globalThis as unknown as { __mcGh?: { at: number; asking: Promise<GhSignIn> | null; is?: GhSignIn } }).__mcGh ??= { at: 0, asking: null });
const KEEP_MS = 5 * 60_000;

/**
 * The same, for a page: `gh auth status` asks GitHub about every account, half a second each time, and nothing a page
 * shows changes that fast. The last answer is given at once and looked at again behind the page after five minutes, or
 * after one when nobody was signed in: the owner may be signing in right now (rules 2, 295).
 */
export async function ghAccountsKept(): Promise<GhSignIn> {
  const age = Date.now() - kept.at;
  if (kept.is && age < (kept.is.accounts.length ? KEEP_MS : 60_000)) return kept.is;
  const now = (kept.asking ??= ghAccounts().finally(() => (kept.asking = null)));
  return kept.is?.accounts.length && age < 60 * 60_000 ? kept.is : now;
}

/** The accounts the GitHub CLI is signed in to on github.com, asked now. */
export async function ghAccounts(): Promise<GhSignIn> {
  const is = await askAccounts();
  kept.at = Date.now();
  kept.is = is;
  return is;
}

async function askAccounts(): Promise<GhSignIn> {
  const r = await gh(["auth", "status", "--hostname", "github.com"]);
  if (r.code === -1) return { installed: false, accounts: [], note: "The GitHub CLI (gh) isn't installed on this machine." };
  const text = `${r.out}\n${r.err}`;
  const accounts: GhAccount[] = [];
  const blocks = text.split(/(?=Logged in to github\.com)/);
  for (const b of blocks) {
    const m = b.match(/Logged in to github\.com (?:account|as) ([\w-]+)/);
    if (m) accounts.push({ login: m[1], active: /Active account:\s*true/i.test(b) });
  }
  return { installed: true, accounts, note: accounts.length ? undefined : "The GitHub CLI isn't signed in. In a normal PowerShell window run: gh auth login --hostname github.com --git-protocol https --web" };
}

/** That account's token, from the CLI, for this collection only. */
export async function ghToken(login: string): Promise<string | null> {
  if (!/^[\w-]{1,39}$/.test(login)) return null;
  const r = await gh(["auth", "token", "--hostname", "github.com", "--user", login]);
  const tok = r.out.trim();
  return r.code === 0 && /^[\w-]{20,}$/.test(tok) ? tok : null;
}

export class GitHubError extends Error {
  /** `tooMany`: GitHub asks to be left alone for a while, which a plain 403 ("not for you") doesn't */
  constructor(message: string, readonly status?: number, readonly tooMany = false) {
    super(message);
  }
}

const headers = (token?: string, accept = "application/vnd.github+json"): Record<string, string> => ({
  Accept: accept,
  "User-Agent": "mission-control",
  "X-GitHub-Api-Version": "2022-11-28",
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

/** One GraphQL query. Partial data with field errors (e.g. no access to security alerts) is returned, not thrown. */
export async function graphql<T>(token: string, query: string, variables: Record<string, unknown> = {}): Promise<{ data: T; errors: string[] }> {
  const res = await fetch(`${API}/graphql`, { method: "POST", headers: { ...headers(token), "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(45_000) });
  const body = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message?: string }[]; message?: string };
  if (!res.ok && !body.data) throw new GitHubError(body.message || `GitHub answered ${res.status}`, res.status);
  if (!body.data) throw new GitHubError((body.errors ?? []).map((e) => e.message).join("; ") || "no data", res.status);
  return { data: body.data, errors: (body.errors ?? []).map((e) => e.message ?? "error") };
}

/** One REST GET. `raw` returns the file bytes of a contents request. */
export async function rest<T = unknown>(path: string, token?: string, opts: { raw?: boolean } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: headers(token, opts.raw ? "application/vnd.github.raw" : undefined), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    const msg = ((await res.json().catch(() => ({}))) as { message?: string }).message;
    const tooMany = res.status === 429 || (res.status === 403 && (res.headers.has("retry-after") || res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(msg ?? "")));
    throw new GitHubError(msg || `GitHub answered ${res.status}`, res.status, tooMany);
  }
  return (opts.raw ? Buffer.from(await res.arrayBuffer()) : await res.json()) as T;
}
