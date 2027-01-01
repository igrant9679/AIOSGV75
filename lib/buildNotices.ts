import { ghAccountsKept, ghToken, GitHubError, rest } from "./github";
import { askAgainIn, buildNotice, buildSays, passedOnRerun, runOf, type BuildNotice, type BuildSays, type Pull, type Run } from "./buildNoticeRules";

/**
 * Rule 338: asks GitHub whether a build a notice was about has passed since. Only reads, with the sign-ins of this
 * machine's GitHub CLI (lib/github.ts), only while such a notice is open, and each one at most every ten minutes.
 * Without a sign-in, or when GitHub doesn't show that repository, nothing is known and the notice stays as it is.
 */

/** id → when it may be asked about again; shared by every copy of this module (rule 1) */
const next = ((globalThis as unknown as { __mcBuildAsk?: Map<string, number> }).__mcBuildAsk ??= new Map());
/** how many are asked about in one turn, and how long GitHub is left alone after it refused */
const AT_ONCE = 6;
const REFUSED = 60 * 60_000;

export interface Asked {
  id: string;
  from: string;
  subject: string;
  at: number;
}

async function ask(n: BuildNotice, token: string, at: number): Promise<BuildSays | null> {
  const repo = `/repos/${n.repo}`;
  const { sha } = await rest<{ sha: string }>(`${repo}/commits/${n.sha}`, token);
  const { workflow_runs } = await rest<{ workflow_runs: Run[] }>(`${repo}/actions/runs?head_sha=${sha}&per_page=50`, token);
  const failed = runOf(n, workflow_runs ?? [], at);
  if (!failed) return null;
  if (passedOnRerun(failed)) return buildSays(failed, [], []);
  let later: Run[] = [];
  if (failed.head_branch) {
    const q = new URLSearchParams({ branch: failed.head_branch, event: failed.event, status: "success", created: `>=${failed.created_at}`, per_page: "1" });
    const page = async (p: number) => rest<{ total_count: number; workflow_runs: Run[] }>(`${repo}/actions/workflows/${failed.workflow_id}/runs?${q}&page=${p}`, token);
    const first = await page(1);
    // they come newest first, and the one that settled it is the oldest (GitHub lists a thousand at most)
    const last = first.total_count > 1 ? await page(Math.min(first.total_count, 1000)).catch(() => null) : null;
    later = [...(first.workflow_runs ?? []), ...(last?.workflow_runs ?? [])];
  }
  const says = buildSays(failed, later, []);
  return says.over ? says : buildSays(failed, later, (await rest<Pull[]>(`${repo}/commits/${sha}/pulls?per_page=20`, token).catch(() => [])) ?? []);
}

/** What GitHub says of each notice whose turn it is; those it says nothing of are left out. */
export async function askBuilds(open: Asked[]): Promise<Map<string, BuildSays>> {
  const out = new Map<string, BuildSays>();
  const now = Date.now();
  for (const id of next.keys()) if (!open.some((x) => x.id === id)) next.delete(id);
  const due = open.flatMap((x) => ((n) => (n && (next.get(x.id) ?? 0) <= now ? [{ x, n }] : []))(buildNotice(x.from, x.subject))).sort((a, b) => b.x.at - a.x.at).slice(0, AT_ONCE);
  if (!due.length) return out;
  const wait = (x: Asked, ms = askAgainIn(now - x.at)) => void next.set(x.id, now + ms);
  const { accounts } = await ghAccountsKept();
  if (!accounts.length) return due.forEach(({ x }) => wait(x)), out;
  const tokens = new Map<string, string | null>();
  for (const { x, n } of due) {
    wait(x);
    // the account the repository belongs to first: most often it is the only one that sees it
    const owner = n.repo.split("/")[0].toLowerCase();
    for (const { login } of [...accounts].sort((a, b) => Number(b.login.toLowerCase() === owner) - Number(a.login.toLowerCase() === owner))) {
      if (!tokens.has(login)) tokens.set(login, await ghToken(login));
      const token = tokens.get(login);
      if (!token) continue;
      try {
        const says = await ask(n, token, x.at);
        if (says) out.set(x.id, says);
        wait(x);
        break;
      } catch (e) {
        const status = e instanceof GitHubError ? e.status : undefined;
        if (status === 429 || (e instanceof GitHubError && e.tooMany)) {
          for (const d of due) if (!out.has(d.x.id)) wait(d.x, REFUSED); // too many questions: GitHub is left alone
          return out;
        }
        // this account may not look there (a company's own sign-in): another one may, and the other notices are asked about all the same
        if (status === 403) wait(x, REFUSED);
        if (status === undefined || status >= 500) break; // no internet, or GitHub has trouble: asked again in its turn
        // 401, 403, 404, 422: this account doesn't see it
      }
    }
  }
  return out;
}
