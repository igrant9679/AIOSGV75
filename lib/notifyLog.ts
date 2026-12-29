/**
 * The notifications log (rule 113): every phone notification and Telegram message this machine sends, with whether
 * it got through. Recorded where they are sent (lib/push.ts sendPush, lib/telegram.ts sendTelegram), so every
 * sender is covered. Append-only JSON lines (data/notify-log.jsonl): the scheduler's instance and route handlers both
 * send (rule 1). The newest entries are shared in the vault (Agentic OS/Cluster/notify-log/<host>.json, next to the
 * network's other coordination files and, like them, never in the GitHub backup) so any machine can say what was
 * sent by whichever machine was speaking. Text that looks like it holds a key is not kept.
 */
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";
import { cleanShared, cleanWhole, clip, mergeNotify, type NotifyEntry, type NotifyView, type SharedNotifyLog } from "./notifyLogRules";

export type { NotifyEntry, NotifyView } from "./notifyLogRules";

const LOG = path.join(process.cwd(), "data", "notify-log.jsonl");
const KEEP = 600;
const SHARE = 200;
/** a notification is news: shared within two minutes, and every 6 hours regardless */
const PUBLISH_EVERY_MS = 2 * 60_000;

/** Record one send. Never throws: a log that can't be written must not stop the notification. */
export async function logNotify(e: Omit<NotifyEntry, "at" | "host" | "label"> & { at?: number }): Promise<void> {
  try {
    const { secretIn } = await import("./vaultBackupRules");
    const what = clip(e.what, 160);
    const whole = e.ok ? undefined : cleanWhole(e.note);
    const entry: NotifyEntry = {
      at: e.at ?? Date.now(),
      channel: e.channel,
      what: secretIn(what) ? "(text not kept: it looked like it held a key)" : what,
      tag: e.tag,
      ok: e.ok,
      detail: clip(e.detail, 200),
      ...(whole && !secretIn(`${whole.title} ${whole.body}`) ? { note: whole } : {}),
    };
    await fsp.mkdir(path.dirname(LOG), { recursive: true });
    await fsp.appendFile(LOG, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    /* best effort */
  }
}

/** Newest first. Trims the file when it has grown well past the cap. */
export async function readNotifyLog(limit = KEEP): Promise<NotifyEntry[]> {
  let raw = "";
  try {
    raw = await fsp.readFile(LOG, "utf8");
  } catch {
    return [];
  }
  const lines = raw.split("\n").filter(Boolean);
  const out: NotifyEntry[] = [];
  for (const l of lines) {
    try {
      out.push(JSON.parse(l) as NotifyEntry);
    } catch {
      /* a torn line */
    }
  }
  if (lines.length > KEEP * 2) {
    const tmp = `${LOG}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, lines.slice(-KEEP).join("\n") + "\n", "utf8").then(() => fsp.rename(tmp, LOG)).catch(() => {});
  }
  return out.reverse().slice(0, limit);
}

const shareDir = () => path.join(vaultInfo().base, "Cluster", "notify-log");
const fileFor = (host: string) => path.join(shareDir(), `${host.replace(/[^A-Za-z0-9_-]+/g, "_")}.json`);
const KEY = "__mcNotifyPublished";
const g = globalThis as unknown as Record<string, number | undefined>;

/** Scheduler instance, every minute: share when something new was sent ("new" is the file's own time: rule 35). */
export async function maybePublishNotify(label: string, force = false): Promise<void> {
  const last = g[KEY] ?? 0;
  const changed = await fsp.stat(LOG).then((s) => s.mtimeMs > last, () => false);
  const due = (changed && Date.now() - last >= PUBLISH_EVERY_MS) || (last > 0 && Date.now() - last >= 6 * 3_600_000);
  if (!force && !due) return;
  if (!(await vaultAvailable())) return;
  g[KEY] = Date.now();
  const data: SharedNotifyLog = { v: 1, host: os.hostname(), label, publishedAt: Date.now(), entries: await readNotifyLog(SHARE) };
  await fsp.mkdir(shareDir(), { recursive: true });
  const tmp = `${fileFor(data.host)}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(data), "utf8");
  for (let i = 0; i < 5; i++) {
    try {
      await fsp.rename(tmp, fileFor(data.host));
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  await fsp.rm(tmp, { force: true }).catch(() => {});
}

async function sharedLogs(): Promise<SharedNotifyLog[]> {
  if (!(await vaultAvailable())) return [];
  const names = await fsp.readdir(shareDir()).catch(() => [] as string[]);
  const out: SharedNotifyLog[] = [];
  await Promise.all(
    names
      .filter((n) => n.endsWith(".json"))
      .map(async (n) => {
        try {
          const f = cleanShared(JSON.parse(await fsp.readFile(path.join(shareDir(), n), "utf8")));
          if (f) out.push(f);
        } catch {
          /* mid-sync */
        }
      }),
  );
  return out;
}

/** What was sent across the fleet in the last `spanMs`: this machine live, the others from their shared copies. */
export async function notifyView(spanMs: number, opts: { localOnly?: boolean } = {}): Promise<NotifyView> {
  const { readConfig } = await import("./cluster");
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  const own = await readNotifyLog(KEEP);
  return mergeNotify({ host: os.hostname(), label, entries: own }, opts.localOnly ? [] : await sharedLogs(), Date.now() - spanMs);
}
