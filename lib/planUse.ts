import fsp from "fs/promises";
import path from "path";
import { cleanWindows, mergeWindows, readRateEvent, type PlanWindow } from "./planUseRules";
import { readStored } from "./safeWrite";

/**
 * Rule 277: this machine's newest readings of how much of its Claude plan is used (data/plan-use.json, by account: a
 * fingerprint, never the address). `noteRate` is given every line of a headless Claude run; most are something else.
 */
const FILE = path.join(process.cwd(), "data", "plan-use.json");
// on globalThis: the calls come from routes and from the scheduler, two instances of this module (rule 1)
const G = globalThis as unknown as { __mcPlanUse?: { chain: Promise<unknown> } };
const g = (G.__mcPlanUse ??= { chain: Promise.resolve() });

type Kept = Record<string, PlanWindow[]>;
async function readAll(): Promise<Kept> {
  try {
    const v = await readStored(FILE) as { accounts?: Record<string, unknown> };
    return Object.fromEntries(Object.entries(v?.accounts ?? {}).slice(0, 20).map(([k, w]) => [k, cleanWindows(w)]));
  } catch {
    return {};
  }
}

/** The figures a line of output holds, kept for this machine's account. Never throws, never holds the run up. */
export function noteRate(event: unknown): Promise<void> {
  const now = Date.now();
  const seen = readRateEvent(event, now);
  if (!seen.length) return Promise.resolve();
  const p = g.chain.then(async () => {
    const account = (await (await import("./sessions")).claudeAccountLabel()).account;
    if (!account) return;
    const all = await readAll();
    all[account] = mergeWindows([all[account], seen], now);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await (await import("./safeWrite")).replaceFile(FILE, JSON.stringify({ accounts: all }, null, 1));
  });
  g.chain = p.catch(() => {});
  return g.chain as Promise<void>;
}

/** What this machine knows of that account's limits now. */
export async function planWindows(account: string | undefined): Promise<PlanWindow[]> {
  return account ? mergeWindows([(await readAll())[account]], Date.now()) : [];
}

/**
 * The limits of the account a tool here is signed in to, from the newest reading of every machine on it. `freshMs`: with
 * nothing newer than that, Claude is asked a tiny question here, whose answer brings the figures. Empty: not known.
 */
export async function planOf(tool: string, freshMs?: number): Promise<PlanWindow[]> {
  const [{ sessionsSnapshot, claudeAccountLabel }, { mergeRemoteSessions }] = await Promise.all([import("./sessions"), import("./sessionShare")]);
  const mine = (await sessionsSnapshot()).subscriptions.find((m) => m.tool === tool);
  const account = tool === "claude" ? (await claudeAccountLabel()).account : mine?.account;
  if (!account) return [];
  const { remote } = await mergeRemoteSessions([]);
  const lists = [mine?.windows, ...remote.map((m) => m.subscriptions.find((s) => s.tool === tool && s.account === account)?.windows)].map(cleanWindows);
  const read = async () => mergeWindows([...lists, ...(tool === "claude" ? [await planWindows(account)] : [])], Date.now());
  const have = await read();
  if (tool !== "claude" || freshMs === undefined || have.some((w) => Date.now() - w.at < freshMs)) return have;
  const { claudeHere } = await import("./githubReport");
  await claudeHere("Answer with the word ok.", "haiku", 60_000).catch(() => {});
  await g.chain;
  return read();
}
