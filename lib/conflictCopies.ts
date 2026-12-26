import fsp from "fs/promises";
import path from "path";
import { vaultInfo } from "./vault";

/**
 * OneDrive keeps both sides of a write conflict as "<name>-<PC>-<n>.<ext>" copies. The app
 * never creates names like Status-*.md or lease-*.json itself, so any such file is a stale
 * duplicate that only confuses readers (agents took old copies for a second master).
 * Deleted files go to the OneDrive recycle bin.
 */
export async function sweepConflictCopies(dir: string, pattern: RegExp, opts: { dryRun?: boolean } = {}): Promise<number> {
  let n = 0;
  for (const f of await fsp.readdir(dir).catch(() => [] as string[])) {
    if (!pattern.test(f)) continue;
    if (opts.dryRun) {
      n++;
      continue;
    }
    await fsp
      .unlink(path.join(dir, f))
      .then(() => n++)
      .catch(() => {});
  }
  return n;
}

/** State files of the shared folder that are rewritten from what is true now: a copy never holds anything of its own. */
const STATE_FILES = "push|no-master|quiet|self-heal|self-test|vault-backup|morning|wifi-drops|auto-update-state|owner-relay";
export function stateCopyOf(file: string, hosts: string[]): string | null {
  const m = new RegExp(`^(${STATE_FILES})-(.+)\\.json$`, "i").exec(file);
  if (!m) return null;
  // the rest of the name must be a machine of this network, with OneDrive's number after it or not ("WIN-06",
  // "WIN-06-2"): "self-test-notes.json" would be somebody's own file
  const rest = m[2].toLowerCase();
  const ours = hosts.some((h) => rest === h.toLowerCase() || (rest.startsWith(`${h.toLowerCase()}-`) && /^\d{1,4}$/.test(rest.slice(h.length + 1))));
  return ours ? `${m[1].toLowerCase()}.json` : null;
}

/** A copy of the devices' list that names a device the list has lost, and no later sign-up of the same kind: kept. */
export function losesDevice(copy: unknown, list: unknown): boolean {
  type D = { endpoint?: string; label?: string; pid?: string; at?: number };
  const subs = (x: unknown) => (Array.isArray((x as { subs?: D[] })?.subs) ? (x as { subs: D[] }).subs : []);
  const have = subs(list);
  return subs(copy).some((c) => !have.some((h) => h.endpoint === c.endpoint || (h.label === c.label && (h.pid ?? "") === (c.pid ?? "") && (h.at ?? 0) > (c.at ?? 0))));
}

/** vault-backup.json holds the owner's own choices beside the last run's result: a copy that differs in those is kept. */
export function otherChoice(copy: unknown, real: unknown): boolean {
  const c = (copy ?? {}) as Record<string, unknown>;
  const r = (real ?? {}) as Record<string, unknown>;
  return ["repo", "enabled", "hour"].some((k) => c[k] !== r[k]);
}

/**
 * Rule 227: 66 such copies lay in Agentic OS/Cluster on 2026-12-25 (Idris-2 alone left 30 that morning, each time its
 * Wi-Fi dropped and came back), beside the 40 files that count. The master removes them once an hour: only when the
 * real file is there, only an hour after the copy was made (OneDrive may still be sorting it out), and never one of
 * the devices' list that holds a device the list no longer has, or of the backup's with another choice of the owner's.
 * Settings, people, networks, the front door and dismissed cards are left alone: a copy of those can be the only place
 * a change survives.
 */
export async function sweepStateCopies(dir: string, hosts: string[], now = Date.now()): Promise<number> {
  let n = 0;
  const files = await fsp.readdir(dir).catch(() => [] as string[]);
  for (const f of files) {
    const main = stateCopyOf(f, hosts);
    if (!main || !files.includes(main)) continue;
    const st = await fsp.stat(path.join(dir, f)).catch(() => null);
    if (!st || now - st.mtimeMs < 3_600_000) continue;
    if (main === "push.json" || main === "vault-backup.json") {
      const read = async (x: string) => JSON.parse(await fsp.readFile(path.join(dir, x), "utf8")) as unknown;
      const [copy, list] = await Promise.all([read(f).catch(() => null), read(main).catch(() => null)]);
      if (!copy || !list || (main === "push.json" ? losesDevice(copy, list) : otherChoice(copy, list))) continue;
    }
    await fsp
      .unlink(path.join(dir, f))
      .then(() => n++)
      .catch(() => {});
  }
  return n;
}

/**
 * Conflict copies of notes the app GENERATES under one fixed name. Each of them is
 * rebuilt from data, so the copy is never the only place something lives:
 *
 *   Home-<PC>.md, Guide-<PC>.md             rewritten daily (Guide copies alone were ~1,000
 *                                           passages of the search index — duplicates of the manual)
 *   <date> Machines-<PC>.md                 the daily machines summary
 *   <YYYY>-W<ww>-<PC>.md                    the weekly roll-up
 *   <date> <time> <slug>-<PC>.md            a mission log: two masters ran the same scheduled
 *                                           job in the same minute. The app's own slugs are
 *                                           lower-case, so a capital letter after the timestamp
 *                                           can only be a machine name.
 *
 * NOT swept, on purpose: Memory, Goals, Tasks, Rules, Journal, the profile. Those hold what
 * you or an agent wrote, and a conflict copy of one may be the only place an edit survives.
 */
export async function sweepGeneratedCopies(opts: { dryRun?: boolean } = {}): Promise<number> {
  const base = vaultInfo().base;
  const jobs: [string, RegExp][] = [
    [base, /^(Home|Guide)-.+\.md$/],
    [path.join(base, "Daily Summaries"), /^\d{4}-\d{2}-\d{2} Machines-.+\.md$/],
    [path.join(base, "Weekly"), /^\d{4}-W\d{2}-.+\.md$/],
    [path.join(base, "Missions"), /^\d{4}-\d{2}-\d{2} \d{2}-\d{2} \S*-\S*[A-Z]\S*\.md$/],
  ];
  let n = 0;
  for (const [dir, pattern] of jobs) n += await sweepConflictCopies(dir, pattern, opts).catch(() => 0);
  return n;
}
