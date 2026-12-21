import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { briefFrom, briefNote, freshWaiting, inWindow, waitingNote, type PushNote } from "./inboxRules";
import { encryptPush, newVapidKeys, pushEndpointOk, vapidHeader, type VapidKeys } from "./pushCrypto";
import { vaultAvailable, vaultInfo } from "./vault";

/**
 * Phone notifications for the Inbox (rule 86): Web Push, sent by the machine, which calls OUT to the browser
 * maker's push service (Google, Apple, Mozilla, Microsoft). Nothing calls in, and the web front holds nothing.
 *
 * The network's signing keys and the browsers that asked for notifications live in the vault's Cluster folder
 * (Cluster/push.json: with the network's other shared credentials, never in the GitHub backup), so whichever
 * machine is master can send. A message is encrypted for the one browser it goes to; the push service sees
 * only that something was sent. What is sent is a title and one line (what waits, on which machine).
 */
interface Sub {
  endpoint: string;
  p256dh: string;
  auth: string;
  at: number;
  /** what the browser called itself, shortened: "iPhone", "Android", "Windows" */
  label?: string;
  /** who asked, when not the owner */
  person?: string;
  failed?: number;
}
interface Store {
  v: 1;
  keys?: VapidKeys;
  subs: Sub[];
}

const file = () => path.join(vaultInfo().base, "Cluster", "push.json");
const idOf = (endpoint: string) => crypto.createHash("sha256").update(endpoint).digest("hex").slice(0, 12);

async function readStore(): Promise<Store> {
  try {
    const j = JSON.parse(await fsp.readFile(file(), "utf8"));
    return { v: 1, keys: j.keys?.publicKey && j.keys?.privateJwk ? j.keys : undefined, subs: Array.isArray(j.subs) ? j.subs.filter((s: Sub) => pushEndpointOk(s?.endpoint) && typeof s.p256dh === "string" && typeof s.auth === "string") : [] };
  } catch {
    return { v: 1, subs: [] };
  }
}
async function writeStore(s: Store): Promise<void> {
  const f = file();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(s), "utf8");
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, f); // OneDrive may hold the file for a moment (rule 24)
      return;
    } catch (e) {
      if (i >= 6) throw e;
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}

let chain: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (s: Store) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine, so notifications can't be set up here.");
    const s = await readStore();
    const out = await fn(s);
    await writeStore(s);
    return out;
  });
  chain = run.catch(() => {});
  return run;
}

/** The key a browser subscribes with (made the first time it is asked for). */
export async function pushPublicKey(): Promise<string> {
  const have = (await readStore()).keys;
  if (have) return have.publicKey;
  return mutate((s) => (s.keys ??= newVapidKeys()).publicKey);
}

const MAX_SUBS = 40;
export async function subscribePush(sub: unknown, label?: string, person?: string): Promise<{ id: string; count: number }> {
  const b = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (!pushEndpointOk(b?.endpoint)) throw new Error("That isn't a notification address from a browser this app knows (Chrome, Safari, Firefox, Edge).");
  const p256dh = typeof b.keys?.p256dh === "string" ? b.keys.p256dh : "";
  const auth = typeof b.keys?.auth === "string" ? b.keys.auth : "";
  if (!/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,40}$/.test(auth)) throw new Error("The browser's notification keys are missing.");
  const endpoint = b.endpoint;
  return mutate((s) => {
    s.keys ??= newVapidKeys();
    s.subs = s.subs.filter((x) => x.endpoint !== endpoint);
    s.subs.push({ endpoint, p256dh, auth, at: Date.now(), label: label?.replace(/[^\w .,()-]/g, "").slice(0, 40) || undefined, person: person?.slice(0, 60) || undefined });
    s.subs = s.subs.slice(-MAX_SUBS);
    return { id: idOf(endpoint), count: s.subs.length };
  });
}

/** By the address itself (the browser unsubscribing) or its short id (the owner removing a device). */
export async function unsubscribePush(which: string): Promise<number> {
  return mutate((s) => {
    const before = s.subs.length;
    s.subs = s.subs.filter((x) => x.endpoint !== which && idOf(x.endpoint) !== which);
    return before - s.subs.length;
  });
}

/** Rule 197: how many of the owner's own devices get notifications (people's devices aren't counted). */
export async function ownerPhones(): Promise<number> {
  const s = await readStore();
  return s.keys ? s.subs.filter((x) => !x.person).length : 0;
}

export async function pushView(): Promise<{ publicKey: string | null; devices: { id: string; label: string; person?: string; at: number }[] }> {
  const s = await readStore();
  return { publicKey: s.keys?.publicKey ?? null, devices: s.subs.map((x) => ({ id: idOf(x.endpoint), label: x.label || "A browser", person: x.person, at: x.at })) };
}

async function subject(): Promise<string> {
  // a push service wants a way to reach the sender: the network's own web front address, nothing personal
  try {
    const { frontView } = await import("./webFront");
    const u = (await frontView()).url;
    if (u && u.startsWith("https://")) return new URL(u).origin;
  } catch {
    /* not connected */
  }
  return "https://localhost";
}

async function sendOne(sub: Sub, keys: VapidKeys, sub2: string, note: PushNote): Promise<number> {
  try {
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: { TTL: "43200", Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: vapidHeader(sub.endpoint, keys, sub2) },
      body: new Uint8Array(encryptPush(JSON.stringify(note), sub.p256dh, sub.auth)),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    return r.status;
  } catch {
    return 0;
  }
}

/** Send a notification to every browser that asked (or just `only`, by id). Browsers that went away are dropped. */
export async function sendPush(note: PushNote, only?: string, opts: { ownerOnly?: boolean } = {}): Promise<{ sent: number; failed: number; gone: number }> {
  // rule 197: alerts set to go to Telegram only reach none of the owner's devices (a test to one device still
  // does); a person's own devices are theirs and keep what they get
  let ownerOff = false;
  if (!only) {
    const [{ effectiveNetSettings }, { pushAllowed }] = await Promise.all([import("./netSettings"), import("./alertRouteRules")]);
    ownerOff = !pushAllowed(effectiveNetSettings().alertsTo, false);
  }
  const s = await readStore();
  const to = s.subs.filter((x) => (!only || idOf(x.endpoint) === only || x.endpoint === only) && (!opts.ownerOnly || !x.person) && !(ownerOff && !x.person));
  if (ownerOff && !to.length) return { sent: 0, failed: 0, gone: 0 };
  const r = await sendTo(s, to, note);
  // rule 113: every send is recorded, including one that reached nobody
  const labels = [...new Set(to.filter((x) => r.okEndpoints.includes(x.endpoint)).map((x) => x.label || "a browser"))];
  const { phoneDetail } = await import("./notifyLogRules");
  void import("./notifyLog").then((m) =>
    m.logNotify({ channel: "phone", what: `${note.title}: ${note.body}`, tag: note.tag, ok: r.sent > 0, detail: only && !to.length ? "that device no longer gets notifications" : phoneDetail({ ...r, total: s.keys ? to.length : 0, labels }) }),
  );
  return { sent: r.sent, failed: r.failed, gone: r.gone };
}

async function sendTo(s: Store, to: Sub[], note: PushNote): Promise<{ sent: number; failed: number; gone: number; okEndpoints: string[] }> {
  if (!s.keys || !to.length) return { sent: 0, failed: 0, gone: 0, okEndpoints: [] };
  const sub2 = await subject();
  const res = await Promise.all(to.map(async (x) => ({ x, status: await sendOne(x, s.keys!, sub2, note) })));
  const gone = res.filter((r) => r.status === 404 || r.status === 410).map((r) => r.x.endpoint);
  const bad = res.filter((r) => !(r.status >= 200 && r.status < 300) && !gone.includes(r.x.endpoint)).map((r) => r.x.endpoint);
  const ok = res.filter((r) => r.status >= 200 && r.status < 300).map((r) => r.x.endpoint);
  if (gone.length || bad.length || res.some((r) => r.x.failed))
    await mutate((cur) => {
      for (const x of cur.subs) {
        if (bad.includes(x.endpoint)) x.failed = (x.failed ?? 0) + 1;
        else if (ok.includes(x.endpoint)) x.failed = undefined;
      }
      // told it is gone, or refused twenty times in a row
      cur.subs = cur.subs.filter((x) => !gone.includes(x.endpoint) && (x.failed ?? 0) < 20);
    }).catch(() => {});
  return { sent: ok.length, failed: bad.length, gone: gone.length, okEndpoints: ok };
}

// ─── the tick: the master tells phones what started waiting, and sends the morning brief ───
const STATE = path.join(process.cwd(), "data", "inbox-push.json");
interface TickState {
  seeded: boolean;
  seen: Record<string, number>;
  lastBrief?: string;
}
async function readState(): Promise<TickState> {
  try {
    const j = JSON.parse(await fsp.readFile(STATE, "utf8"));
    return { seeded: Boolean(j.seeded), seen: j.seen && typeof j.seen === "object" ? j.seen : {}, lastBrief: typeof j.lastBrief === "string" ? j.lastBrief : undefined };
  } catch {
    return { seeded: false, seen: {} };
  }
}

let busy = false;
/** Scheduler instance, the master only, every minute. Costs nothing while no browser has asked for notifications. */
export async function inboxPushTick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    if (!(await vaultAvailable())) return;
    const store = await readStore();
    if (!store.keys || !store.subs.length) return;
    const { readTalosSettings } = await import("./talosNotify");
    const settings = await readTalosSettings();
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const quiet = inWindow(hhmm, settings.quietFrom, settings.quietTo);
    const { buildBoard } = await import("./board");
    const board = await buildBoard();
    const st = await readState();
    const before = JSON.stringify(st);
    if (!st.seeded) {
      freshWaiting(board.items, st.seen, now.getTime()); // what already waits isn't news
      st.seeded = true;
    } else if (!quiet) {
      // held through quiet hours: whatever still waits when they end is told then, as one notification
      const note = waitingNote(freshWaiting(board.items, st.seen, now.getTime()));
      if (note) await sendPush(note);
    }
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const [h, m] = settings.digestAt.split(":").map(Number);
    const sinceBrief = now.getHours() * 60 + now.getMinutes() - (h * 60 + m);
    // the morning brief, once a day, within three hours of its time (a machine switched on at five isn't "this morning")
    if (settings.digest && !quiet && st.lastBrief !== today && sinceBrief >= 0 && sinceBrief < 180) {
      st.lastBrief = today;
      const brief = briefFrom(board, now.getTime());
      brief.agents = await import("./agentWaiting").then((m) => m.agentDayView()).catch(() => null);
      await sendPush(briefNote(brief));
    }
    if (JSON.stringify(st) !== before) {
      await fsp.mkdir(path.dirname(STATE), { recursive: true });
      await fsp.writeFile(STATE, JSON.stringify(st), "utf8");
    }
  } finally {
    busy = false;
  }
}
