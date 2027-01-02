import fs from "fs";
import path from "path";
import type { Board, BoardItem } from "./board";
import type { SessionEvent } from "./sessionEvents";
import { checkUntil, isAbout, liveSnoozes, heldBySnooze, withSnoozes, boardOrder, canSnooze, STAYS_MS, type Snooze, type Snoozes } from "./snoozeRules";
import { vaultAvailable, vaultInfo } from "./vault";
import { readStoredSync } from "./safeWrite";

/**
 * Rule 275: the owner's snoozes (lib/snoozeRules.ts says what they do), kept in the vault beside what was dismissed: put off
 * on the phone, it is put off on every machine, and for the master that rings the phone. Read again for every list.
 */
const file = () => path.join(vaultInfo().base, "Cluster", "inbox-snoozes.json");

export function readSnoozes(): Snoozes {
  try {
    const j = readStoredSync(file()) as { items?: Record<string, Partial<Snooze>> };
    const items = j.items && typeof j.items === "object" ? j.items : {};
    return Object.fromEntries(Object.entries(items).filter((e): e is [string, Snooze] => typeof e[1]?.until === "number" && typeof e[1]?.at === "number"));
  } catch {
    return {};
  }
}

/** The Board with the snoozes as they are now. */
export function snoozedBoard(b: Board, now = Date.now()): Board {
  const items = withSnoozes(b.items, readSnoozes(), now);
  const counts: Board["counts"] = { waiting: 0, snoozed: 0, pending: 0, running: 0, done: 0, failed: 0 };
  for (const i of items) counts[i.state]++;
  return { ...b, items: boardOrder(items), counts };
}

/** What a snooze keeps on the list past its usual days: the sessions' own events, and how long each stands. */
export function snoozedEvents(all = readSnoozes()): SessionEvent[] {
  return Object.values(all).flatMap((s) => (s.event && typeof (s.event as SessionEvent).id === "string" && typeof (s.event as SessionEvent).key === "string" ? [s.event as SessionEvent] : []));
}
export const snoozeLasts = (id: string, ts: number, all = readSnoozes()): number => (all[id] ? all[id].until + STAYS_MS - ts : 0);
export const snoozeHolds = (id: string, all: Snoozes, now = Date.now()): boolean => heldBySnooze(id, all, now);

/** one at a time in this process: two quick taps each read the file the other is about to write */
const g = globalThis as { __mcSnoozing?: Promise<unknown> };

/** Put one off until `until`, or bring it back (`until` 0). Only what is on the list, so nothing else can be hidden by its id. */
export function snoozeItem(id: unknown, until: unknown): Promise<{ until: number | null }> {
  const run = async () => {
    if (typeof id !== "string" || !id) throw new Error("id required");
    if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
    const { currentBoard, freshBoard, snoozeCached } = await import("./boardCache");
    const { INBOX_SHOW_MS } = await import("./boardCacheRules");
    const find = (b: Board): BoardItem | undefined => b.items.find((i) => i.id === id);
    const item = find((await currentBoard(INBOX_SHOW_MS)).board) ?? find(await freshBoard());
    const now = Date.now();
    const all = readSnoozes();
    const others = Object.fromEntries(Object.entries(liveSnoozes(all, now)).filter(([k, s]) => k !== id && !(item && isAbout(item, k, s))));
    let next: Snoozes = others;
    let at: number | null = null;
    if (until !== 0) {
      if (!item) throw new Error("It is no longer on the list: it was settled meanwhile.");
      if (!canSnooze(item, now)) throw new Error("This one runs out soon, so it can't be put off.");
      const r = checkUntil(until, now, item.stands, item.ends);
      if ("why" in r) throw new Error(r.why);
      at = r.at;
      const event = item.kind === "session" ? await eventOf(id) : undefined;
      next = { ...others, [id]: { until: at, at: now, ...(item.kind === "session" ? { session: item.sessionKey, ask: item.kindLabel } : {}), ...(item.about ? { about: item.about } : {}), ...(item.ends ? { ends: item.ends } : {}), ...(event ? { event } : {}) } };
    }
    await fs.promises.mkdir(path.dirname(file()), { recursive: true });
    await (await import("./safeWrite")).replaceFile(file(), JSON.stringify({ v: 1, items: next }));
    snoozeCached();
    return { until: at };
  };
  const p = (g.__mcSnoozing ?? Promise.resolve()).then(run, run);
  g.__mcSnoozing = p.catch(() => {});
  return p;
}

async function eventOf(id: string): Promise<SessionEvent | undefined> {
  const m = /^(?:needs|next):(.+)$/.exec(id);
  if (!m) return undefined;
  const v = await import("./fleetLive").then((x) => x.fleetEvents()).catch(() => null);
  const e = [...(v?.needs ?? []), ...(v?.suggestions ?? [])].find((x) => x.id === m[1]) as (SessionEvent & { reason?: string }) | undefined;
  if (!e) return undefined;
  const { reason: _reason, ...event } = e;
  return event as SessionEvent;
}
