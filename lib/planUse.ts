import fsp from "fs/promises";
import path from "path";
import { cleanExtra, cleanWindows, mergeWindows, readExtra, readRateEvent, type ExtraUse, type PlanWindow } from "./planUseRules";
import { newestExtra } from "./accountUsage";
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
async function readAll(): Promise<{ accounts: Kept; extra: Record<string, ExtraUse> }> {
  try {
    const v = await readStored(FILE) as { accounts?: Record<string, unknown>; extra?: Record<string, unknown> };
    const extra = Object.entries(v?.extra ?? {}).slice(0, 20).flatMap(([k, x]) => ((e) => (e ? [[k, e] as const] : []))(cleanExtra(x)));
    return { accounts: Object.fromEntries(Object.entries(v?.accounts ?? {}).slice(0, 20).map(([k, w]) => [k, cleanWindows(w)])), extra: Object.fromEntries(extra) };
  } catch {
    return { accounts: {}, extra: {} };
  }
}

/** The figures a line of output holds, kept for this machine's account. Never throws, never holds the run up. */
export function noteRate(event: unknown): Promise<void> {
  const now = Date.now();
  const seen = readRateEvent(event, now);
  const extra = readExtra(event, now); // rule 378
  if (!seen.length && !extra) return Promise.resolve();
  const p = g.chain.then(async () => {
    const account = (await (await import("./sessions")).claudeAccountLabel()).account;
    if (!account) return;
    const all = await readAll();
    all.accounts[account] = mergeWindows([all.accounts[account], seen], now);
    if (extra) all.extra[account] = newestExtra([all.extra[account], extra], now) ?? extra; // "charged now" outlives the next small call
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await (await import("./safeWrite")).replaceFile(FILE, JSON.stringify(all, null, 1));
  });
  g.chain = p.catch(() => {});
  return g.chain as Promise<void>;
}

/** What this machine knows of that account's limits now. */
export async function planWindows(account: string | undefined): Promise<PlanWindow[]> {
  return account ? mergeWindows([(await readAll()).accounts[account]], Date.now()) : [];
}
/** Rule 378: what this machine knows of that account's extra usage. */
export async function planExtra(account: string | undefined): Promise<ExtraUse | undefined> {
  return account ? (await readAll()).extra[account] : undefined;
}
/** Rule 378: the logins of this network that are past their plan and charged by use now. */
export async function chargedNow(): Promise<{ account: string; label: string; plan?: string; at: number }[]> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { accountUsage }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./accountUsage")]);
  const [mine, { remote }] = await Promise.all([sessionsSnapshot(), mergeRemoteSessions([])]);
  const all = accountUsage([{ host: "", label: "", subs: mine.subscriptions }, ...remote.map((m) => ({ host: m.host, label: m.label, subs: m.subscriptions }))]);
  return all.flatMap((a) => (a.known && a.extra?.says === "using" ? [{ account: a.key, label: a.label, ...(a.plan ? { plan: a.plan } : {}), at: a.extra.at }] : []));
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
