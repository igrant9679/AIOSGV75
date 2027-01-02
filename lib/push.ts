import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { readRing, writeRing } from "./alertRing";
import { audienceOf, briefFrom, briefNote, freshToRing, freshWaiting, inWindow, letterForLetter, MANY_TAG, mayTell, settledTags, waitingNote, type Audience, type Gather, type Hold, type PushNote, type Ring } from "./inboxRules";
import { firstPoints } from "./morningRules";
import { readPeople } from "./people";
import { plainAlert } from "./plainAlertRules";
import { encryptPush, newVapidKeys, pushEndpointOk, vapidHeader, type VapidKeys } from "./pushCrypto";
import { vaultAvailable, vaultInfo } from "./vault";
import { mustRead, readStored, replaceFile } from "./safeWrite";

/**
 * Phone notifications for the Inbox (rule 86): Web Push, sent by the machine, which calls OUT to the browser
 * maker's push service (Google, Apple, Mozilla, Microsoft). Nothing calls in, and the web front holds nothing.
 *
 * The network's signing keys and the browsers that asked for notifications live in the vault's Cluster folder
 * (Cluster/push.json: with the network's other shared credentials, never in the GitHub backup), so whichever
 * machine is master can send. A message is encrypted for the one browser it goes to; the push service sees
 * only that something was sent. What is sent is a title and one line (what waits, on which machine).
 *
 * Who gets what (2026-12-21): an alert reaches the OWNER's devices only, unless the caller names other audiences
 * (`to`). Only the Inbox's own tick does: a member is told what waits in their Inbox (the Board without the owner's
 * agents) and gets their brief, a viewer gets the brief. Before, every device got every alert, an assistant's too.
 *
 * Rule 257: every notification says which network it is about (`front`), because the web front opens a bare page in the
 * network looked at last. And one can arrive here already sealed for its device by another network (`sealed`): it is
 * signed and sent as it is, and what is written down is the general sentence.
 */
interface Sub {
  endpoint: string;
  p256dh: string;
  auth: string;
  at: number;
  /** what the browser called itself, shortened: "iPhone", "Android", "Windows" */
  label?: string;
  /** rule 223: has it a touch screen, as its own page said (or the owner)? Unset = signed up before it was asked */
  touch?: boolean;
  /** who asked, when not the owner: their name, and (devices signed up since 2026-12-21) their id */
  person?: string;
  pid?: string;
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
    const j = await readStored(file());
    return { v: 1, keys: j.keys?.publicKey && j.keys?.privateJwk ? j.keys : undefined, subs: Array.isArray(j.subs) ? j.subs.filter((s: Sub) => pushEndpointOk(s?.endpoint) && typeof s.p256dh === "string" && typeof s.auth === "string") : [] };
  } catch {
    return { v: 1, subs: [] };
  }
}
async function writeStore(s: Store): Promise<void> {
  const f = file();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify(s)); // OneDrive may hold the file for a moment (rule 24)
}

let chain: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (s: Store) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine, so notifications can't be set up here.");
    const s = await readStore();
    mustRead(file());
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
export async function subscribePush(sub: unknown, label?: string, person?: { id: string; name: string }, touch?: unknown): Promise<{ id: string; count: number }> {
  const b = sub as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (!pushEndpointOk(b?.endpoint)) throw new Error("That isn't a notification address from a browser this app knows (Chrome, Safari, Firefox, Edge).");
  const p256dh = typeof b.keys?.p256dh === "string" ? b.keys.p256dh : "";
  const auth = typeof b.keys?.auth === "string" ? b.keys.auth : "";
  if (!/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,40}$/.test(auth)) throw new Error("The browser's notification keys are missing.");
  const endpoint = b.endpoint;
  return mutate((s) => {
    s.keys ??= newVapidKeys();
    s.subs = s.subs.filter((x) => x.endpoint !== endpoint);
    s.subs.push({ endpoint, p256dh, auth, at: Date.now(), label: label?.replace(/[^\w .,()-]/g, "").slice(0, 40) || undefined, ...(typeof touch === "boolean" ? { touch } : {}), person: person?.name.slice(0, 60) || undefined, pid: person?.id.slice(0, 40) || undefined });
    s.subs = s.subs.slice(-MAX_SUBS);
    return { id: idOf(endpoint), count: s.subs.length };
  });
}

/**
 * Is this browser's address on the list (rule 219)? Asked by the page before it says "On". A device filed under
 * another name gets the right one, if it is the same person's; one the owner removed is never put back by looking.
 */
export async function knownPush(endpoint: unknown, label: unknown, pid?: string, touch?: unknown): Promise<{ known: boolean; id?: string }> {
  if (typeof endpoint !== "string" || !endpoint) return { known: false };
  const have = (await readStore()).subs.find((x) => x.endpoint === endpoint);
  if (!have) return { known: false };
  const name = typeof label === "string" ? label.replace(/[^\w .,()-]/g, "").slice(0, 40) : "";
  const says = typeof touch === "boolean" ? touch : have.touch;
  if (name && (name !== have.label || says !== have.touch) && (have.pid ?? "") === (pid ?? ""))
    await mutate((s) => {
      const x = s.subs.find((y) => y.endpoint === endpoint);
      if (x) Object.assign(x, { label: name, touch: says });
    }).catch(() => {});
  return { known: true, id: idOf(endpoint) };
}

/** Rule 223: the owner says what a device on the list is, when its own page can't have said it yet. */
export async function sayDevice(id: string, kind: "phone" | "computer"): Promise<{ label: string }> {
  const { saidLabel } = await import("./alertRouteRules");
  return mutate((s) => {
    const x = s.subs.find((y) => idOf(y.endpoint) === id);
    if (!x) throw new Error("That device is no longer on the list.");
    x.label = saidLabel(x.label, kind);
    x.touch = kind === "phone";
    return { label: x.label };
  });
}

/** Rule 223: ring one device from the list, saying which entry it is. */
export async function testDevice(id: string): Promise<{ sent: number; failed: number; gone: number; label: string }> {
  const x = (await readStore()).subs.find((y) => idOf(y.endpoint) === id);
  if (!x) throw new Error("That device is no longer on the list.");
  const { deviceTestNote } = await import("./alertRouteRules");
  return { ...(await sendPush({ ...deviceTestNote(x), tag: "test", url: "/inbox" }, id)), label: x.label || "that browser" };
}

/** By the address itself (the browser unsubscribing) or its short id (the owner removing a device). */
export async function unsubscribePush(which: string): Promise<number> {
  return mutate((s) => {
    const before = s.subs.length;
    s.subs = s.subs.filter((x) => x.endpoint !== which && idOf(x.endpoint) !== which);
    return before - s.subs.length;
  });
}

/** The owner's own devices: the ones alerts reach (Health asks whether any is a phone). */
export async function ownerDevices(): Promise<{ label: string; touch?: boolean; at: number }[]> {
  const s = await readStore();
  const people = readPeople();
  return s.subs.filter((x) => audienceOf(x, people) === "owner").map((x) => ({ label: x.label || "A browser", touch: x.touch, at: x.at }));
}

/** The owner's own devices as another of their networks needs them to write to one (rule 257): the newest eight. */
export async function ownerBoxes(): Promise<{ id: string; p256dh: string; auth: string }[]> {
  const [{ effectiveNetSettings }, { pushAllowed }] = await Promise.all([import("./netSettings"), import("./alertRouteRules")]);
  if (!pushAllowed(effectiveNetSettings().alertsTo, false)) return [];
  const s = await readStore();
  const people = readPeople();
  return s.subs.filter((x) => audienceOf(x, people) === "owner").slice(-8).map((x) => ({ id: idOf(x.endpoint), p256dh: x.p256dh, auth: x.auth }));
}

/** The same page, opened in the network this machine is in, whichever one the browser looked at last (rule 257). */
async function inItsNetwork(note: PushNote): Promise<PushNote> {
  if (note.front) return note;
  const [{ frontLink, HOME_NETWORK }, { readFront }, { envIdOfKey }] = await Promise.all([import("./frontLinkRules"), import("./webFront"), import("./environmentsRules")]);
  const c = await readFront().catch(() => null);
  return c?.url && c.mode !== "off" ? { ...note, front: frontLink(envIdOfKey(c.key) ?? HOME_NETWORK, note.url) } : note;
}

/**
 * Rule 197: how many of the owner's own PHONES and tablets get notifications (people's devices aren't counted, and
 * neither is a computer's browser, which shows them only while it runs): until there is one, Telegram stands in.
 */
export async function ownerPhones(): Promise<number> {
  const s = await readStore();
  if (!s.keys) return 0;
  const { isPhoneLabel } = await import("./alertRouteRules");
  return (await ownerDevices()).filter((d) => isPhoneLabel(d.label)).length;
}

export async function pushView(): Promise<{ publicKey: string | null; devices: { id: string; label: string; person?: string; at: number; unsure?: boolean }[] }> {
  const s = await readStore();
  const { maybePhone } = await import("./alertRouteRules");
  return { publicKey: s.keys?.publicKey ?? null, devices: s.subs.map((x) => ({ id: idOf(x.endpoint), label: x.label || "A browser", person: x.person, at: x.at, ...(maybePhone(x) ? { unsure: true } : {}) })) };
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

async function sendOne(sub: Sub, keys: VapidKeys, sub2: string, note: PushNote, sealed?: string): Promise<number> {
  try {
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: { TTL: "43200", Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: vapidHeader(sub.endpoint, keys, sub2) },
      body: new Uint8Array(sealed ? Buffer.from(sealed, "base64url") : encryptPush(JSON.stringify(note), sub.p256dh, sub.auth)),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    return r.status;
  } catch {
    return 0;
  }
}

/**
 * Send a notification to the owner's devices, or to the audiences in `to` (only the Inbox's tick names others), or
 * to the one device `only` names (its own test). Browsers that went away are dropped. `sealed`: by device, a message
 * another network wrote and sealed for it, sent instead of `note` (rule 257); the rest of this function sees `note`.
 */
export async function sendPush(plain: PushNote, only?: string, opts: { to?: Audience[]; sealed?: Record<string, string>; /** rule 259: what is settled, when the caller has just looked */ done?: string[]; /** rule 363: a step the owner is asked to allow: its words stay letter for letter */ exact?: boolean } = {}): Promise<{ sent: number; failed: number; gone: number }> {
  const s = await readStore();
  const asked = opts.exact ? plain : { ...plain, ...plainAlert(plain) };
  const note: PushNote = { ...(await inItsNetwork(asked).catch(() => asked)) };
  // kept whole only when it reached nobody: the owner's own network may ask for it (rule 257)
  const kept = { title: note.title, body: note.body, url: note.url };
  const done = (opts.done ?? (await readState()).settled ?? []).filter((t) => t !== note.tag);
  if (done.length) note.done = done;
  let to: Sub[];
  // rule 206: the owner's phone reached through the Hermes app instead of the browser
  let hermes: { ok: boolean; tried: boolean; detail: string } | null = null;
  if (only) to = s.subs.filter((x) => idOf(x.endpoint) === only || x.endpoint === only);
  else {
    // rule 197: alerts set to go to Telegram only reach none of the owner's devices; a member's are theirs
    const [{ effectiveNetSettings }, { pushAllowed }] = await Promise.all([import("./netSettings"), import("./alertRouteRules")]);
    const mode = effectiveNetSettings().alertsTo;
    const want = opts.to ?? ["owner"];
    if (mode === "hermes" && want.includes("owner")) {
      hermes = await import("./hermesPush").then((m) => m.sendHermes(note)).catch((e: Error) => ({ ok: false, tried: true, detail: e.message.slice(0, 200) }));
      if (hermes.tried) void import("./notifyLog").then((m) => m.logNotify({ channel: "phone", what: `${note.title}: ${note.body}`, tag: note.tag, ok: hermes!.ok, detail: hermes!.detail, note: kept }));
    }
    const ownerOff = !pushAllowed(mode, false) || hermes?.ok === true;
    const people = readPeople();
    to = s.subs.filter((x) => mayTell(audienceOf(x, people), want, ownerOff));
    if (ownerOff && want.includes("owner") && !to.length) return { sent: hermes?.ok ? 1 : 0, failed: 0, gone: 0 };
  }
  const r = await sendTo(s, to, note, opts.sealed);
  // rule 113: every send is recorded, including one that reached nobody
  const labels = [...new Set(to.filter((x) => r.okEndpoints.includes(x.endpoint)).map((x) => x.label || "a browser"))];
  const { phoneDetail } = await import("./notifyLogRules");
  void import("./notifyLog").then((m) =>
    m.logNotify({ channel: "phone", what: `${note.title}: ${note.body}`, tag: note.tag, ok: r.sent > 0, detail: only && !to.length ? "that device no longer gets notifications" : phoneDetail({ ...r, total: s.keys ? to.length : 0, labels }) + (r.sealed ? ", in full: the words were sealed there and aren't kept here" : ""), note: kept }),
  );
  if (hermes?.tried && !hermes.ok) {
    // the app didn't get it: a phone's browser did, or Telegram stands in, so choosing the app never loses an alert
    const { isPhoneLabel } = await import("./alertRouteRules");
    if (!to.some((x) => !x.person && isPhoneLabel(x.label) && r.okEndpoints.includes(x.endpoint))) {
      const sent = await import("./telegram").then((m) => m.sendTelegram(`${note.title}\n${note.body}`, { standIn: true, exact: true })).catch(() => false);
      return { sent: r.sent + (sent ? 1 : 0), failed: r.failed, gone: r.gone };
    }
  }
  return { sent: r.sent + (hermes?.ok ? 1 : 0), failed: r.failed, gone: r.gone };
}

/** `failed` counts every send that didn't get through; `unreached` is how many of them never got an answer at all. */
async function sendTo(s: Store, to: Sub[], note: PushNote, sealed: Record<string, string> = {}): Promise<{ sent: number; failed: number; unreached: number; gone: number; okEndpoints: string[]; /** of `sent`: with another network's own words */ sealed: number }> {
  if (!s.keys || !to.length) return { sent: 0, failed: 0, unreached: 0, gone: 0, okEndpoints: [], sealed: 0 };
  const sub2 = await subject();
  const res = await Promise.all(to.map(async (x) => ({ x, status: await sendOne(x, s.keys!, sub2, note, sealed[idOf(x.endpoint)]) })));
  const gone = res.filter((r) => r.status === 404 || r.status === 410).map((r) => r.x.endpoint);
  // rule 215: no answer (status 0) is this machine's own connection, not the device's: it never counts towards
  // dropping it. The list is shared through the vault, so an offline PC could have signed the owner's devices out.
  const unreached = res.filter((r) => r.status === 0).length;
  const bad = res.filter((r) => r.status !== 0 && !(r.status >= 200 && r.status < 300) && !gone.includes(r.x.endpoint)).map((r) => r.x.endpoint);
  const ok = res.filter((r) => r.status >= 200 && r.status < 300).map((r) => r.x.endpoint);
  if (gone.length || bad.length || res.some((r) => r.x.failed && ok.includes(r.x.endpoint)))
    await mutate((cur) => {
      for (const x of cur.subs) {
        if (bad.includes(x.endpoint)) x.failed = (x.failed ?? 0) + 1;
        else if (ok.includes(x.endpoint)) x.failed = undefined;
      }
      // told it is gone, or refused twenty times in a row
      cur.subs = cur.subs.filter((x) => !gone.includes(x.endpoint) && (x.failed ?? 0) < 20);
    }).catch(() => {});
  return { sent: ok.length, failed: bad.length + unreached, unreached, gone: gone.length, okEndpoints: ok, sealed: ok.filter((e) => sealed[idOf(e)]).length };
}

// ─── the tick: the master tells phones what started waiting, and sends the morning brief ───
const STATE = path.join(process.cwd(), "data", "inbox-push.json");
interface TickState {
  seeded: boolean;
  /** what the owner was told about */
  seen: Record<string, number>;
  /** what members were told about (their Inbox shows less); missing until the first tick that keeps it */
  seenMember?: Record<string, number>;
  lastBrief?: string;
  /** rule 259: questions waiting out their minutes because the owner sits at the session, by session */
  held?: Hold["held"];
  heldMember?: Hold["held"];
  /** rule 264: what waits for the next ring, by session or id, and since when; the owner's last ring is shared (lib/alertRing.ts) */
  gathered?: Gather["held"];
  gatheredMember?: Gather["held"];
  ringMember?: Ring | null;
  /** what the notification for several things still stands for */
  many?: string[];
  /** notifications of things that no longer wait: a device takes them away with its next alert */
  settled?: string[];
  /** how many questions were settled before the phone had to ring, that day */
  spared?: { day: string; n: number };
}
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
async function readState(): Promise<TickState> {
  try {
    const j = await readStored(STATE);
    const map = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, number>) : undefined);
    const held = (v: unknown) => Object.fromEntries(Object.entries(map(v) ?? {}).filter(([, h]) => ["since", "here"].every((k) => typeof (h as unknown as Record<string, unknown>)?.[k] === "number"))) as unknown as Hold["held"];
    const times = (v: unknown) => Object.fromEntries(Object.entries(map(v) ?? {}).filter(([, t]) => typeof t === "number"));
    return {
      seeded: Boolean(j.seeded),
      seen: map(j.seen) ?? {},
      seenMember: map(j.seenMember),
      lastBrief: typeof j.lastBrief === "string" ? j.lastBrief : undefined,
      held: held(j.held),
      heldMember: held(j.heldMember),
      gathered: times(j.gathered),
      gatheredMember: times(j.gatheredMember),
      ringMember: typeof j.ringMember?.at === "number" && Array.isArray(j.ringMember.ids) ? { at: j.ringMember.at, ids: j.ringMember.ids.filter((x: unknown) => typeof x === "string") } : undefined,
      many: Array.isArray(j.many) ? j.many.filter((x: unknown) => typeof x === "string").slice(0, 60) : undefined,
      settled: Array.isArray(j.settled) ? j.settled.filter((t: unknown) => typeof t === "string" && t.length <= 60).slice(0, 40) : undefined,
      spared: typeof j.spared?.day === "string" && typeof j.spared?.n === "number" ? j.spared : undefined,
    };
  } catch {
    return { seeded: false, seen: {} };
  }
}

/** For the Inbox: how many questions were settled today before the phone had to ring (rule 259). Known on the master only. */
export async function sparedToday(): Promise<number> {
  const s = (await readState()).spared;
  return s && s.day === dayKey(new Date()) ? s.n : 0;
}
/** …and the notifications whose thing no longer waits, for a network that passes this one's alerts on (lib/netAlerts.ts). */
export const settledHere = async (): Promise<string[]> => (await readState()).settled ?? [];

let busy = false;
/** Scheduler instance, the master only, every minute. Costs nothing while no browser has asked for notifications. */
export async function inboxPushTick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    if (!(await vaultAvailable())) return;
    const store = await readStore();
    const { effectiveNetSettings } = await import("./netSettings");
    const viaApp = effectiveNetSettings().alertsTo === "hermes" && (await import("./hermesPush").then((m) => m.hermesPushMachines()).catch(() => [])).length > 0;
    // rule 216: nothing is set up on this network, but the owner's own network passes on what reached nobody
    const viaHome = !viaApp && (!store.keys || !store.subs.length) && (await import("./netAlerts").then((m) => m.onlyHomeTells()).catch(() => false));
    if (!viaApp && !viaHome && (!store.keys || !store.subs.length)) return;
    const { readTalosSettings } = await import("./talosNotify");
    const settings = await readTalosSettings();
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const quiet = inWindow(hhmm, settings.quietFrom, settings.quietTo);
    const [{ boardFor }, { rebuildBoard }] = await Promise.all([import("./board"), import("./boardCache")]);
    const board = await rebuildBoard(); // never an older one: an alert must not repeat what was settled
    // each device is told what its own Inbox shows: the owner everything; a member the Board without the owner's
    // agents (boardFor); a viewer, who can't answer, only the brief; a person switched off or removed nothing
    const memberView = boardFor(board, "member");
    const people = readPeople();
    const present = new Set(store.subs.map((x) => audienceOf(x, people)));
    if (viaApp || viaHome) present.add("owner");
    const st = await readState();
    const before = JSON.stringify(st);
    const t = now.getTime();
    const today = dayKey(now);
    if (!st.seeded) {
      freshWaiting(board.items, st.seen, t); // what already waits isn't news
      st.seenMember = {};
      freshWaiting(memberView.items, st.seenMember, t);
      st.seeded = true;
    } else {
      if (!st.seenMember) {
        // the first tick that tells members separately: what already waits isn't news to them either
        st.seenMember = {};
        freshWaiting(memberView.items, st.seenMember, t);
      }
      if (!quiet) {
        // held through quiet hours: whatever still waits when they end is told then, as one notification.
        // Both lists move on whether or not such a device is signed up, so signing one up later tells nothing old.
        const set = effectiveNetSettings();
        const ms = set.alertsWait * 60_000;
        const hold: Hold = { ms, held: st.held ?? {}, spared: 0 };
        const holdMember: Hold = { ms, held: st.heldMember ?? {}, spared: 0 };
        // rule 264: what comes close together rings once. A network whose alerts another one passes on leaves that to it
        const was = await readRing();
        const gather: Gather = { ms: viaHome ? 0 : set.alertsGather * 60_000, ring: was, held: st.gathered ?? {}, spared: 0 };
        const waits = board.items.filter((i) => i.state === "waiting");
        const ids = new Set(waits.map((i) => i.id));
        const fresh = freshToRing(board.items, st.seen, t, hold, gather);
        const note = waitingNote(fresh, waits.length);
        const many = [...(st.many ?? []).filter((id) => ids.has(id)), ...(note?.tag === MANY_TAG ? fresh.map((i) => i.id) : [])];
        if (st.many || many.length) st.many = many;
        st.settled = [...settledTags(board.items, st.seen, t), ...(st.many && !many.length ? [MANY_TAG] : [])];
        st.held = hold.held;
        st.gathered = gather.held;
        const spared = hold.spared + gather.spared;
        if (spared) st.spared = { day: today, n: (st.spared?.day === today ? st.spared.n : 0) + spared };
        if (note && present.has("owner")) {
          const r = await sendPush(note, undefined, { done: st.settled, exact: fresh.some(letterForLetter) });
          await writeRing(r.sent ? gather.ring : null); // it reached nobody: nothing rang, so nothing is kept waiting for it
        } else if (was?.ids.length && !was.ids.some((id) => ids.has(id))) await writeRing(null); // dealt with: the other network's may ring too
        const gatherMember: Gather = { ms: set.alertsGather * 60_000, ring: st.ringMember ?? null, held: st.gatheredMember ?? {}, spared: 0 };
        const forMembers = waitingNote(freshToRing(memberView.items, st.seenMember, t, holdMember, gatherMember), memberView.items.filter((i) => i.state === "waiting").length);
        st.heldMember = holdMember.held;
        st.gatheredMember = gatherMember.held;
        st.ringMember = gatherMember.ring;
        if (forMembers && present.has("member")) await sendPush(forMembers, undefined, { to: ["member"], done: st.settled });
      }
    }
    const [h, m] = settings.digestAt.split(":").map(Number);
    const sinceBrief = now.getHours() * 60 + now.getMinutes() - (h * 60 + m);
    // the morning brief, once a day, within three hours of its time (a machine switched on at five isn't "this morning")
    const { sentToday, noteSent } = await import("./morningOnce");
    if (settings.digest && !quiet && st.lastBrief !== today && sinceBrief >= 0 && sinceBrief < 180 && (await sentToday("brief", today))) st.lastBrief = today; // rule 215: another machine was master this morning
    else if (settings.digest && !quiet && st.lastBrief !== today && sinceBrief >= 0 && sinceBrief < 180 && !(await import("./morning").then((m) => m.briefComing(now, settings.digestAt)).catch(() => false))) {
      st.lastBrief = today;
      await noteSent("brief", today);
      // the owner's own network has its own brief; this one's isn't passed on
      if (present.has("owner") && !viaHome) {
        const elsewhere = await import("./netWaits").then((m) => m.waitsElsewhere()).catch(() => []);
        const brief = briefFrom({ ...board, elsewhere }, t, undefined, await (await import("./gotDone")).doneLines(board.items, "owner"));
        brief.agents = await import("./agentWaiting").then((m) => m.agentDayView()).catch(() => null);
        // rule 238: with a written brief, the first things it says stand on the phone; the Inbox shows it whole
        const written = await import("./morning").then((m) => m.todaysBrief()).catch(() => null);
        await sendPush(briefNote(brief, written ? firstPoints(written.text) : []));
      }
      // a member's and a viewer's brief is their own Inbox's: no agents, which are the owner's (rule 147)
      const others = (["member", "viewer"] as const).filter((a) => present.has(a));
      if (others.length) await sendPush(briefNote(briefFrom(memberView, t)), undefined, { to: [...others] });
    }
    if (JSON.stringify(st) !== before) {
      await fsp.mkdir(path.dirname(STATE), { recursive: true });
      await replaceFile(STATE, JSON.stringify(st));
    }
  } finally {
    busy = false;
  }
}
