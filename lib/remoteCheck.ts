/**
 * The pure half of the remote-action log (lib/remoteLog.ts): its record types and the cross-check
 * that flags a request its named sender has no record of sending. No imports, so
 * scripts/test-remote-log.mjs and the Fleet page can both use it.
 */

export type RemoteKind = "reply" | "new" | "thread" | "stop" | "import" | "export" | "check" | "update" | "setup" | "local" | "permission" | "skill" | "talos" | "work" | "web" | "backup" | "code" | "wake" | "heal" | "write";

export interface RemoteAction {
  /** the job id (the same on both ends), or perm-<id> for a permission answer */
  id: string;
  at: number;
  dir: "in" | "out";
  /** the machine the action was carried out on */
  host: string;
  hostLabel?: string;
  /** the machine that asked for it */
  from: string;
  fromLabel?: string;
  kind: RemoteKind;
  via?: "lan" | "vault";
  /** one line: the session, folder, setup change or permission */
  what: string;
  access?: "answer" | "edit";
  outcome: "accepted" | "refused" | "sent" | "failed";
  reason?: string;
  /** filled in when shared: the job's final state on this machine */
  status?: string;
}

export interface SharedLog {
  v: 1;
  host: string;
  label: string;
  publishedAt: number;
  /** entries from this time on are all here (older ones were dropped by the cap) */
  coversFrom: number;
  entries: RemoteAction[];
}

// ─── the cross-check ───

export interface CheckedAction extends RemoteAction {
  /** where this record came from (whose log) */
  loggedBy: string;
  /** set when the asking machine's own log should show this request and doesn't */
  unmatched?: string;
}

/**
 * Until 10 Dec 2026 three kinds of request were recorded under DIFFERENT ids on the two ends (rule 138): an update
 * that joined one already waiting (the sender took the target's id), a build hand-off (the taker logged nothing) and
 * closing idle sessions (each end made its own id). 23 of the owner's own requests showed as "not sent". For records
 * from before the fix only, an "out" of the same kind to the same machine within two minutes counts as the match,
 * and a build hand-off is not judged (its taker kept no record then). Newer records must match by id.
 */
export const IDS_FIXED_AT = Date.UTC(2026, 11, 10, 18, 0);
export function legacyMatch(r: RemoteAction, senderOuts: RemoteAction[]): boolean {
  if (r.at >= IDS_FIXED_AT) return false;
  if (r.id.startsWith("build-")) return true;
  return senderOuts.some((o) => o.kind === r.kind && o.host.toLowerCase() === r.host.toLowerCase() && Math.abs(o.at - r.at) <= 2 * 60_000);
}

/**
 * Doors over the home network where each end writes its own id (`<door>-<time>`), so the two can't be matched by it: a
 * machine woken, a window check, a backup started, a key handed on, a change in Work. There an "out" of the same kind to
 * the same machine at that time is the match (some senders write theirs when the answer is back, a restart of OneDrive
 * after up to two minutes). Until rule 349 each of these stood as "nobody says they sent it", for good.
 */
const OWN_ID = /^(?:webfront|modelkey|glmkey|winwatch|wake|bypass|backup|outfill|work|work-move|heal)-[a-z0-9]{6,10}$/;
const SAME_TIME_MS = 3 * 60_000;
/** A machine is often woken by a third one that is near it: the sender writes down which machine, the third one itself. Both name it in `what`. */
const toWake = (a: RemoteAction): string | undefined => (a.kind === "wake" ? /^Wake ([\w.-]{1,64})/.exec(a.what)?.[1].toLowerCase() : undefined);
const sentThen = (r: RemoteAction, senderOuts: RemoteAction[]): boolean =>
  OWN_ID.test(r.id) &&
  senderOuts.some((o) => o.kind === r.kind && Math.abs(o.at - r.at) <= SAME_TIME_MS && (o.host.toLowerCase() === r.host.toLowerCase() || (toWake(r) !== undefined && toWake(o) === toWake(r))));

/**
 * Until then a change on the Email page or in Work, made on another machine than the one they live on, was written down
 * only where it arrived: 15 in two days read as requests from nobody (2027-01-01). Those records
 * can't be judged any more; newer ones have both ends. A few days on from the release, for the machine that was off when it came.
 */
export const SENDERS_LOG_AT = Date.UTC(2027, 0, 5, 12, 0);
const neverWritten = (r: RemoteAction): boolean => r.at < SENDERS_LOG_AT && (/^(?:work|outfill|work-move)-/.test(r.id) || /^Talos: POST \/api\/mail\b/.test(r.what));

/**
 * Merge every machine's log, one row per action (the target's "in" record preferred, with the
 * sender's "out" folded into it), and flag an accepted request the named sender has no record of
 * sending. Only judged when the sender's log is recent and covers that moment, so a machine on an
 * older version (no log at all) or a slow vault sync doesn't raise false alarms.
 */
export function crossCheck(logs: SharedLog[], now = Date.now()): CheckedAction[] {
  const byHost = new Map(logs.map((l) => [l.host.toLowerCase(), l]));
  const outIds = new Map<string, Set<string>>();
  for (const l of logs) outIds.set(l.host.toLowerCase(), new Set(l.entries.filter((e) => e.dir === "out").map((e) => e.id)));
  const outs = new Map<string, RemoteAction[]>();
  for (const l of logs) outs.set(l.host.toLowerCase(), l.entries.filter((e) => e.dir === "out"));

  const rows = new Map<string, CheckedAction>();
  for (const l of logs) {
    for (const e of l.entries) {
      const key = `${e.id}|${e.host.toLowerCase()}`;
      const prev = rows.get(key);
      if (prev && prev.dir === "in") {
        if (e.dir === "out" && !prev.status && e.status) prev.status = e.status;
        continue;
      }
      rows.set(key, { ...e, loggedBy: l.host, status: e.status ?? prev?.status });
    }
  }
  for (const r of rows.values()) {
    if (r.dir !== "in" || r.outcome === "refused") continue;
    const sender = byHost.get(r.from.toLowerCase());
    if (!sender) continue; // it keeps no log (older version) or isn't sharing one: nothing to compare
    const covered = sender.coversFrom <= r.at - 60_000 && sender.publishedAt >= r.at + 2 * 60_000 && now - sender.publishedAt < 24 * 3_600_000;
    const sent = outs.get(r.from.toLowerCase()) ?? [];
    if (covered && !outIds.get(r.from.toLowerCase())?.has(r.id) && !legacyMatch(r, sent) && !sentThen(r, sent) && !neverWritten(r)) {
      r.unmatched = `${sender.label || r.fromLabel || r.from} has no record of sending this.`;
    }
  }
  return [...rows.values()].sort((a, b) => b.at - a.at);
}
