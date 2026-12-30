import path from "path";
import { promises as fsp } from "fs";
import type { Ring } from "./inboxRules";
import { replaceFile } from "./safeWrite";

/**
 * Rule 264: when the owner's phone last rang for something that waits, and for what. The Inbox's tick (lib/push.ts) and the one
 * that passes on another network's alerts (lib/netAlerts.ts) share it, so the two together ring no more often than the owner
 * chose. Only the master sends either; after a change of master the first alert rings at once.
 */
const FILE = path.join(process.cwd(), "data", "alert-ring.json");

export async function readRing(): Promise<Ring | null> {
  try {
    const j = JSON.parse(await fsp.readFile(FILE, "utf8")) as { at?: unknown; ids?: unknown } | null;
    if (typeof j?.at !== "number") return null;
    return { at: j.at, ids: Array.isArray(j.ids) ? j.ids.filter((x): x is string => typeof x === "string").slice(0, 60) : [] };
  } catch {
    return null;
  }
}

export async function writeRing(ring: Ring | null): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify(ring)).catch(() => {}); // not written: the next alert rings at once, as it always did
}
