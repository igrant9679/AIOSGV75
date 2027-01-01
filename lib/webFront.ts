import crypto from "crypto";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import zlib from "zlib";
import { connectorAllows, describeRequest, frontAllows, SETUP_ALPHABET, type FrontMode } from "./webFrontRules";
import { PERSON_ID_RE, roleAllows, type Actor } from "./peopleRules";
import { readPeople } from "./people";
import { envIdOfKey } from "./environmentsRules";
import { readSwitch, replaceFile } from "./safeWrite";

/**
 * The hosted web front (rule 55): Mission Control's pages served from a web host, for the owner, from any
 * browser. This machine still listens on 127.0.0.1 only. It CALLS OUT: one WebSocket to the front
 * (front/server.mjs), opened from the scheduler's instance, down which the front sends the browser's API
 * requests; each is checked here (lib/webFrontRules.ts), carried out against this machine's own server, and
 * streamed back. Nothing about the fleet is stored on the front.
 *
 * data/web-front.json (this machine only; a credential: never shared, logged or put in the vault):
 *   url, key        where the front is and the key that lets a machine connect to it
 *   mode            "full" (the owner's default) | "view" | "off": this machine's own switch
 *   passkeys        the owner's sign-in passkeys (public keys), kept here so the front holds no state
 *   setup           a one-time code (hash + expiry) that lets a browser register the first passkey
 * data/web-front-state.json: what the connection is doing, for the page (route handlers are another
 * module instance, rule 1).
 *
 * Environments (rule 62): a machine whose key is an ENVIRONMENT key (mce_<id>_…) belongs to a fleet that the
 * owner manages from another Mission Control. It connects the same way and answers the owner's requests under its
 * own rules, but it holds no passkeys, answers no setup codes and takes no passkey lists from the front: signing in
 * is the managing fleet's business. A home machine tells the front which environments it manages (id, name, key
 * fingerprint) and may ask an environment for a GET (its reports) over this same connection (`envFetch`).
 */

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "web-front.json");
const STATE = path.join(DATA, "web-front-state.json");

export interface Passkey { id: string; publicKey: string; counter: number; transports?: string[]; name?: string; addedAt: number; /** the person it belongs to (rule 84); unset = the owner's */ person?: string }
export interface FrontConfig { url?: string; key?: string; mode: FrontMode; passkeys: Passkey[]; setup?: { hash: string; exp: number; /** the person the code is for; unset = the owner */ person?: string }; /** passkeys removed by the owner: told to the front and, through it, to the other machines */ revoked?: string[]; /** disconnected on purpose: the primary machine doesn't reconnect it (rule 75) */ optOut?: boolean; /** rule 142: the Claude connector refused on this machine */ connectorOff?: boolean; /** rule 142: "Sign Claude out" count; tokens made before it are void */ connectorEpoch?: number }
export interface FrontState { connected: boolean; at: number; note?: string; served?: number; lastRequestAt?: number }

export async function readFront(): Promise<FrontConfig> {
  try {
    const j = (await readSwitch(FILE)) ?? {};
    return { url: typeof j.url === "string" ? j.url : undefined, key: typeof j.key === "string" ? j.key : undefined, mode: j.mode === "view" || j.mode === "off" ? j.mode : "full", passkeys: Array.isArray(j.passkeys) ? j.passkeys : [], setup: j.setup, revoked: Array.isArray(j.revoked) ? j.revoked.filter((x: unknown) => typeof x === "string").slice(-50) : [], optOut: j.optOut === true || undefined, connectorOff: j.connectorOff === true || undefined, connectorEpoch: Number.isInteger(j.connectorEpoch) && j.connectorEpoch >= 0 ? j.connectorEpoch : undefined };
  } catch {
    return { mode: "off", passkeys: [] }; // it is there, but was never read: maybe it says off
  }
}
async function writeFront(c: FrontConfig): Promise<void> {
  await fsp.mkdir(DATA, { recursive: true });
  await replaceFile(FILE, JSON.stringify(c, null, 1));
}
export async function readFrontState(): Promise<FrontState> {
  try {
    return JSON.parse(await fsp.readFile(STATE, "utf8"));
  } catch {
    return { connected: false, at: 0 };
  }
}
async function writeState(s: FrontState): Promise<void> {
  try {
    await fsp.mkdir(DATA, { recursive: true });
    await replaceFile(STATE, JSON.stringify(s));
  } catch {
    /* for the page only */
  }
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Connect this machine to a front (or change its address / key). */
export async function connectFront(url: string, key: string): Promise<FrontConfig> {
  const u = new URL(url.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("The web front's address must start with https://");
  if (!/^[A-Za-z0-9_-]{32,200}$/.test(key.trim())) throw new Error("That doesn't look like a web-front key.");
  const c = await readFront();
  const next = { ...c, url: u.origin, key: key.trim(), optOut: undefined };
  await writeFront(next);
  (await import("./keyHome")).keyChanged();
  return next;
}
export async function disconnectFront(): Promise<void> {
  const c = await readFront();
  await writeFront({ mode: c.mode, passkeys: c.passkeys, revoked: c.revoked, optOut: true, connectorOff: c.connectorOff, connectorEpoch: c.connectorEpoch });
}
/** Rule 142: allow or refuse the Claude connector's requests on this machine. */
export async function setConnector(on: boolean): Promise<FrontConfig> {
  const c = await readFront();
  const next = { ...c, connectorOff: on ? undefined : true };
  await writeFront(next);
  return next;
}
/** Rule 142: every Claude connection made so far stops working (within the 20 s this machine takes to tell the front). */
export async function signOutConnector(): Promise<FrontConfig> {
  const c = await readFront();
  const next = { ...c, connectorEpoch: (c.connectorEpoch ?? 0) + 1 };
  await writeFront(next);
  return next;
}
export async function setFrontMode(mode: FrontMode): Promise<FrontConfig> {
  const c = await readFront();
  const next = { ...c, mode };
  await writeFront(next);
  return next;
}
/** A one-time code (15 minutes) that lets a browser on the front register a passkey. Shown once, here. */
export async function newSetupCode(person?: string): Promise<string> {
  const bytes = crypto.randomBytes(8);
  const code = [...bytes].map((b) => SETUP_ALPHABET[b % SETUP_ALPHABET.length]).join("");
  const c = await readFront();
  if (!c.url || !c.key) throw new Error("This machine isn't connected to the web front (Fleet → Web front).");
  await writeFront({ ...c, setup: { hash: sha(`mc-front-setup:${code}`), exp: Date.now() + 15 * 60_000, ...(person && PERSON_ID_RE.test(person) ? { person } : {}) } });
  return code;
}
/** Is this the code made here? Says who it was made for (a person's id; nobody = the owner). Single use. */
async function claimSetup(code: string): Promise<{ ok: boolean; person?: string }> {
  const c = await readFront();
  if (!c.setup || c.setup.exp < Date.now()) return { ok: false };
  const a = Buffer.from(c.setup.hash, "hex"), b = Buffer.from(sha(`mc-front-setup:${code}`), "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false };
  const person = typeof c.setup.person === "string" && PERSON_ID_RE.test(c.setup.person) ? c.setup.person : undefined;
  await writeFront({ ...c, setup: undefined }); // single use
  // a code for someone who was removed or switched off meanwhile is worth nothing
  if (person && !readPeople().some((p) => p.id === person && !p.off)) return { ok: false };
  return { ok: true, person };
}
/** A person was removed or switched off: their passkeys stop working everywhere. */
export async function removePasskeysOf(person: string): Promise<number> {
  const c = await readFront();
  const gone = c.passkeys.filter((p) => p.person === person).map((p) => p.id);
  if (!gone.length) return 0;
  await writeFront({ ...c, passkeys: c.passkeys.filter((p) => p.person !== person), revoked: [...new Set([...(c.revoked ?? []), ...gone])].slice(-50) });
  return gone.length;
}
export async function removePasskey(id: string): Promise<FrontConfig> {
  const c = await readFront();
  const next = { ...c, passkeys: c.passkeys.filter((p) => p.id !== id), revoked: [...new Set([...(c.revoked ?? []), id])].slice(-50) };
  await writeFront(next);
  return next;
}
function cleanPasskeys(list: unknown): Passkey[] {
  if (!Array.isArray(list)) return [];
  const out: Passkey[] = [];
  for (const p of list.slice(0, 20)) {
    if (!p || typeof p.id !== "string" || typeof p.publicKey !== "string" || !/^[A-Za-z0-9_-]{8,1024}$/.test(p.id) || !/^[A-Za-z0-9_-]{16,4096}$/.test(p.publicKey)) continue;
    out.push({ id: p.id, publicKey: p.publicKey, counter: Number(p.counter) || 0, transports: Array.isArray(p.transports) ? p.transports.filter((t: unknown) => typeof t === "string").slice(0, 6) : undefined, name: typeof p.name === "string" ? p.name.slice(0, 60) : undefined, addedAt: Number(p.addedAt) || Date.now(), ...(typeof p.person === "string" && PERSON_ID_RE.test(p.person) && p.person !== "owner" ? { person: p.person } : {}) });
  }
  return out;
}

// ─── the connection (scheduler instance only) ───

let started = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Frame = Record<string, unknown> & { t: string };

export function startWebFront(): void {
  if (started) return;
  started = true;
  void (async () => {
    let wait = 5_000;
    for (;;) {
      const c = await readFront();
      if (!c.url || !c.key || c.mode === "off") {
        await writeState({ connected: false, at: Date.now(), note: !c.url ? "not set up" : "switched off" });
        await sleep(15_000);
        continue;
      }
      const began = Date.now();
      const note = await session(c).catch((e: Error) => e.message);
      await writeState({ connected: false, at: Date.now(), note: `disconnected${note ? `: ${String(note).slice(0, 160)}` : ""}` });
      wait = Date.now() - began > 60_000 ? 5_000 : Math.min(wait * 2, 60_000);
      await sleep(wait);
    }
  })();
}

async function hello(c: FrontConfig): Promise<Frame> {
  const { readConfig, isMasterNow } = await import("./cluster");
  const cfg = await readConfig().catch(() => null);
  const name = await import("./netSettings").then((m) => m.productName()).catch(() => "");
  // the owner's name for this network (Settings -> This network), for the front's Network switcher (rule 62)
  const network = await import("./netSettings").then((m) => m.effectiveNetSettings().networkName).catch(() => "");
  const managed = envIdOfKey(c.key);
  let envs: unknown = undefined;
  if (!managed) envs = await import("./environments").then((m) => m.envListForFront()).catch(() => []);
  return { t: "hello", name: managed ? "" : name, network: managed ? "" : network, key: c.key, host: os.hostname(), label: cfg?.label || os.hostname(), master: await isMasterNow().catch(() => false), mode: c.mode, passkeys: managed ? [] : c.passkeys, revoked: managed ? [] : (c.revoked ?? []), envs, v: 2, ...(managed ? { connector: c.connectorOff ? 0 : 1 } : { people: 1, connector: c.connectorOff ? 0 : 1, connectorEpoch: c.connectorEpoch ?? 0 }) };
}

// ─── asking another environment (reports), over this machine's connection ───

type Wait = { status: number; chunks: Buffer[]; resolve: (r: { status: number; json: unknown }) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
type PWait = { resolve: (r: { status: number; body: unknown }) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
type Link = { send: (f: Frame) => void; waits: Map<string, Wait>; status: Map<string, (list: unknown) => void>; pwaits: Map<string, PWait>; managed: boolean; /** the last frame from the front */ heardAt: number };
/**
 * The live connection. Opened by the scheduler's instance, but kept process-wide (rule 1: route handlers are another
 * module instance in the same process), so a route handler's peerFetch can use it too (rule 67).
 */
const linkG = globalThis as { __mcFrontLink?: Link | null };
const getLink = () => linkG.__mcFrontLink ?? null;
const setLink = (l: Link | null) => {
  linkG.__mcFrontLink = l;
};

/**
 * A peer request to another machine of this network through the web front (rule 67): for when the LAN can't reach it
 * (another network, a blocked link). The target treats it as a peer request vouched for by the front (both machines
 * connect with this network's key) and applies its own rules, as over the LAN.
 */
export function frontPeerFetch<T>(host: string, p: string, init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const l = getLink();
  if (!l) return Promise.reject(new Error("this machine isn't connected to the web front"));
  const id = crypto.randomBytes(10).toString("hex");
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      l.pwaits.delete(id);
      reject(new Error("no answer through the web front in time"));
    }, Math.max(8_000, init.timeoutMs ?? 0));
    l.pwaits.set(id, {
      timer,
      reject,
      resolve: (r) => {
        if (r.status >= 200 && r.status < 300) return resolve(r.body as T);
        reject(Object.assign(new Error(String((r.body as { error?: string })?.error ?? `HTTP ${r.status}`)), { peerAnswered: r.status !== 503, peerStatus: r.status }));
      },
    });
    l.send({ t: "preq", id, to: host, method: init.method ?? (init.body === undefined ? "GET" : "POST"), path: p, body: init.body === undefined ? null : init.body });
  });
}

/** Is this machine connected to the front right now (so frontPeerFetch can be tried)? */
export const frontLinked = () => Boolean(getLink());
/**
 * Is the front really heard, not just a connection nobody has noticed is dead? It answers this machine's own heartbeat
 * (every 20 s) with the list of machines, so 90 s without a word means the connection is gone (rule 215).
 */
export const frontHearing = () => Date.now() - (getLink()?.heardAt ?? 0) < 90_000;

/** A GET on another environment's machines, through the front. Only a home machine (relay key) may ask. */
export function envFetch(env: string, apiPath: string, timeoutMs = 60_000): Promise<{ status: number; json: unknown }> {
  const link = getLink();
  if (!link) return Promise.reject(new Error("this machine isn't connected to the web front"));
  if (link.managed) return Promise.reject(new Error("a managed environment can't ask other environments"));
  if (!/^\/api\/[\w/.-]{1,200}(\?[\w=&.%:-]{0,360})?$/.test(apiPath)) return Promise.reject(new Error("bad path"));
  const l = link;
  const id = crypto.randomBytes(10).toString("hex");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      l.waits.delete(id);
      reject(new Error("no answer in time"));
    }, timeoutMs);
    l.waits.set(id, { status: 0, chunks: [], resolve, reject, timer });
    l.send({ t: "ereq", id, env, method: "GET", path: apiPath });
  });
}
/** Which environments have machines connected to the front right now. */
export function frontEnvStatus(): Promise<{ id: string; machines: number; active: string | null }[]> {
  const link = getLink();
  if (!link || link.managed) return Promise.reject(new Error("not connected"));
  const l = link;
  const id = crypto.randomBytes(8).toString("hex");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      l.status.delete(id);
      reject(new Error("no answer"));
    }, 8000);
    l.status.set(id, (list) => {
      clearTimeout(timer);
      resolve(Array.isArray(list) ? list.filter((x) => x && typeof x.id === "string").map((x) => ({ id: String(x.id), machines: Number(x.machines) || 0, active: typeof x.active === "string" ? x.active : null })) : []);
    });
    l.send({ t: "envstatus", id });
  });
}

function session(c: FrontConfig): Promise<string> {
  return new Promise((resolve) => {
    const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
    if (!WS) return resolve("this machine's Node is too old for the web front (22 or newer)");
    const ws = new WS(`${c.url!.replace(/^http/, "ws")}/_front/relay`);
    const live = new Map<string, AbortController>();
    const held = new Set<string>();
    let served = 0;
    let done = false;
    const send = (f: Frame) => {
      try {
        if (ws.readyState === 1) ws.send(JSON.stringify(f));
      } catch {
        /* closing */
      }
    };
    const managed = Boolean(envIdOfKey(c.key));
    const mine: Link = { send, waits: new Map<string, Wait>(), status: new Map<string, (list: unknown) => void>(), pwaits: new Map<string, PWait>(), managed, heardAt: Date.now() };
    // this machine's heartbeat, through the front, so the others hear it even when OneDrive is stopped (rule 67)
    const beatNow = async () => {
      const node = await (await import("./cluster")).heartbeatNow().catch(() => null);
      if (node) send({ t: "beat", node });
    };
    const finish = (why: string) => {
      if (done) return;
      done = true;
      clearInterval(beat);
      if (getLink() === mine) setLink(null);
      for (const w of mine.waits.values()) {
        clearTimeout(w.timer);
        w.reject(new Error("the web-front connection closed"));
      }
      for (const w of mine.pwaits.values()) {
        clearTimeout(w.timer);
        w.reject(new Error("the web-front connection closed"));
      }
      for (const a of live.values()) a.abort();
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      resolve(why);
    };
    // every 20 s: say who is master and what this machine allows; leave when the settings changed
    const beat = setInterval(() => {
      void (async () => {
        const now = await readFront();
        if (now.url !== c.url || now.key !== c.key || now.mode === "off") return finish("settings changed");
        c = now;
        const h = await hello(now);
        send({ ...h, t: "status", key: undefined });
        await beatNow();
        await writeState({ connected: ws.readyState === 1, at: Date.now(), served, note: ws.readyState === 1 ? undefined : "connecting" });
      })().catch(() => {});
    }, 20_000);
    ws.onopen = () => void hello(c).then((h) => (send(h), (mine.heardAt = Date.now()), setLink(mine), void beatNow(), writeState({ connected: true, at: Date.now(), served })));
    ws.onclose = (e) => finish(e.reason || `closed (${e.code})`);
    ws.onerror = () => finish("couldn't reach the web front");
    ws.onmessage = (ev) => {
      mine.heardAt = Date.now();
      let m: Frame;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (m.t === "req") {
        served++;
        void relay(c, m, send, live, { held, waiting: () => ws.bufferedAmount }).catch(() => {});
      } else if (m.t === "abort" && typeof m.id === "string") live.get(m.id)?.abort();
      else if (m.t === "hold" && typeof m.id === "string") held.add(m.id);
      else if (m.t === "go" && typeof m.id === "string") held.delete(m.id);
      else if (m.t === "eres" && typeof m.id === "string") {
        // the answer to one of our envFetch requests, in pieces
        const w = mine.waits.get(m.id);
        if (!w) return;
        if (m.k === "head") w.status = Number(m.status) || 502;
        else if (m.k === "chunk" && typeof m.data === "string") w.chunks.push(Buffer.from(m.data, "base64"));
        else if (m.k === "end" || m.k === "err") {
          clearTimeout(w.timer);
          mine.waits.delete(m.id);
          if (m.k === "err") return w.reject(new Error(String(m.message ?? "it couldn't answer").slice(0, 200)));
          let json: unknown = null;
          try {
            json = JSON.parse(Buffer.concat(w.chunks).toString("utf8"));
          } catch {
            /* not JSON */
          }
          w.resolve({ status: w.status, json });
        }
      } else if (m.t === "envstatus" && typeof m.id === "string") mine.status.get(m.id)?.(m.list);
      // rule 67: this network's machines as the front hears them; a peer request relayed to us; the answer to ours
      else if (m.t === "nodes") void import("./cluster").then((x) => x.noteFrontNodes(m.list)).catch(() => {});
      else if (m.t === "preq" && typeof m.id === "string") {
        void import("./peer")
          .then((x) => x.handlePeerOverFront(String(m.method ?? "GET"), String(m.path ?? ""), m.body, String(m.from ?? "")))
          .then((r) => send({ t: "pres", id: m.id, status: r.status, body: r.body }))
          .catch((e: Error) => send({ t: "pres", id: m.id, status: 500, body: { error: e.message.slice(0, 200) } }));
      } else if (m.t === "pres" && typeof m.id === "string") {
        const w = mine.pwaits.get(m.id);
        if (w) {
          clearTimeout(w.timer);
          mine.pwaits.delete(m.id);
          w.resolve({ status: Number(m.status) || 502, body: m.body });
        }
      }
      else if (managed) return; // a managed environment's machine takes no setup codes or passkeys from the front
      else if (m.t === "setup" && typeof m.id === "string") void claimSetup(String(m.code ?? "")).then((r) => send({ t: "setup-result", id: m.id, ok: r.ok, ...(r.person ? { person: r.person } : {}) })).catch(() => send({ t: "setup-result", id: m.id, ok: false }));
      else if (m.t === "passkeys") {
        // the front registered (or used) a passkey: keep the list here, so the front holds nothing
        void (async () => {
          const cur = await readFront();
          const gone = new Set(cur.revoked ?? []);
          const got = cleanPasskeys(m.list).filter((p) => !gone.has(p.id));
          const byId = new Map(cur.passkeys.map((p) => [p.id, p]));
          // whose passkey it is never changes after it is first stored here: a list that leaves the person out
          // (an older machine's copy) must not turn an assistant's passkey into the owner's
          for (const p of got) {
            const had = byId.get(p.id);
            byId.set(p.id, { ...had, ...p, addedAt: had?.addedAt ?? p.addedAt, person: had ? had.person : p.person });
          }
          const next = { ...cur, passkeys: [...byId.values()].slice(0, 20) };
          await writeFront(next);
          c = next;
        })().catch(() => {});
      }
      else if (m.t === "revoke" && Array.isArray(m.ids)) {
        // a passkey removed on another machine: gone here too
        void (async () => {
          const ids = (m.ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 50);
          const cur = await readFront();
          const next = { ...cur, passkeys: cur.passkeys.filter((p) => !ids.includes(p.id)), revoked: [...new Set([...(cur.revoked ?? []), ...ids])].slice(-50) };
          await writeFront(next);
          c = next;
        })().catch(() => {});
      }
    };
  });
}

/**
 * Rule 366: all answers leave this house one after the other, and a clip is as fast as the line. So it only adds a piece while no more than this waits
 * to leave: everything else then goes out between two pieces, under half a second later on a line of 10 Mbit/s (with 4 MB waiting: six seconds).
 */
const CLIP_WAITS = 96_000;
const CLIP_PIECE = 48_000;
interface Line {
  /** answers the browser can't take more of just now */
  held: Set<string>;
  /** bytes that still wait to leave this machine */
  waiting: () => number;
}

/** Carry out one request from the front against this machine's own server, and stream the answer back. */
async function relay(c: FrontConfig, m: Frame, send: (f: Frame) => void, live: Map<string, AbortController>, line: Line): Promise<void> {
  const id = String(m.id ?? "");
  const method = String(m.method ?? "GET").toUpperCase();
  const ctl = new AbortController();
  // Known from its first moment: whoever lets go at once, or while this machine is busy, says so only once, and a clip nobody waits for any more would
  // leave the house whole. A change (POST …) is different: it is carried out even when its page has been left.
  if (method === "GET" || method === "HEAD") live.set(id, ctl);
  try {
    await carryOut(c, m, send, live, line, { id, method, ctl });
  } finally {
    live.delete(id);
    line.held.delete(id);
  }
}

async function carryOut(c: FrontConfig, m: Frame, send: (f: Frame) => void, live: Map<string, AbortController>, line: Line, { id, method, ctl }: { id: string; method: string; ctl: AbortController }): Promise<void> {
  const rawPath = String(m.path ?? "");
  const bodyB64 = typeof m.body === "string" ? m.body : "";
  const body = bodyB64 ? Buffer.from(bodyB64, "base64") : undefined;
  const ctype = typeof m.ctype === "string" ? m.ctype : "";
  const refuse = (status: number, error: string) => {
    send({ t: "head", id, status, headers: { "content-type": "application/json" } });
    send({ t: "chunk", id, data: Buffer.from(JSON.stringify({ error })).toString("base64") });
    send({ t: "end", id });
  };
  if (!id || !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return refuse(400, "bad request");
  let parsed: unknown;
  if (body && /json/i.test(ctype)) {
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      /* not JSON: the endpoint will say so */
    }
  }
  const mode = (await readFront()).mode; // read fresh: the switch applies at once
  // People (rule 84): the front says whose sign-in this is; this machine decides what that person may do,
  // from the People list read fresh, so switching someone off works at once whatever their browser holds
  const named = typeof m.person === "string" ? m.person : undefined;
  let who: Actor | undefined;
  let personDeny: string | null = null;
  if (named !== undefined) {
    const p = PERSON_ID_RE.test(named) ? readPeople().find((x) => x.id === named) : undefined;
    if (envIdOfKey(c.key)) personDeny = "This network is managed from another one; only its owner works here through the web front.";
    else if (!p || p.off) personDeny = "This sign-in has been switched off. Ask the owner.";
    else {
      who = { id: p.id, name: p.name, role: p.role };
      personDeny = roleAllows(who, method, rawPath, parsed);
    }
  }
  // the Claude connector (rules 142, 162): ask, read and propose (never confirm), whatever the front says, only while allowed here; managed networks too
  const viaConnector = m.connector === true;
  if (viaConnector && named !== undefined) personDeny = "The Claude connector acts for the owner only.";
  const connectorDeny = viaConnector ? ((await readFront()).connectorOff ? "The Claude connector is switched off on this machine (Fleet → Web front)." : connectorAllows(method, rawPath, parsed)) : null;
  const deny = personDeny ?? connectorDeny ?? frontAllows(mode, method, rawPath, parsed);
  const changing = method !== "GET" && method !== "HEAD";
  if (changing) {
    const { logRemote } = await import("./remoteLog");
    const env = envIdOfKey(c.key);
    await logRemote({ id: `web-${id}`, dir: "in", host: os.hostname(), from: "web-front", fromLabel: viaConnector ? "Claude (connector, through the web front)" : env ? `Web front (network "${env}", managed from another network)` : who ? `Web front (${who.name})` : "Web front", kind: "web", what: describeRequest(method, rawPath, parsed), outcome: deny ? "refused" : "accepted", reason: deny ?? undefined });
  }
  if (deny) return refuse(403, deny);
  live.set(id, ctl);
  try {
    if (ctl.signal.aborted) return;
    const target = new URL(rawPath, `http://127.0.0.1:${process.env.PORT || 3000}`);
    if (target.hostname !== "127.0.0.1") return refuse(400, "bad address");
    const r = await fetch(target, { method, headers: { ...(ctype ? { "content-type": ctype } : {}), accept: typeof m.accept === "string" ? m.accept : "*/*", ...(typeof m.range === "string" && method === "GET" && /^bytes=[\d-]{2,40}$/.test(m.range) ? { range: m.range } : {}), ...(typeof m.ifr === "string" && method === "GET" ? { "if-range": m.ifr.slice(0, 200) } : {}), ...(typeof m.ifn === "string" && method === "GET" ? { "if-none-match": m.ifn.slice(0, 500) } : {}), "x-mc-web-front": "1", ...(viaConnector ? { "x-mc-connector": "1", "x-mc-origin": "talos" } : {}), ...(who ? { "x-mc-person": who.id } : {}), ...(typeof m.authAt === "number" && !who && !envIdOfKey(c.key) ? { "x-mc-front-auth-at": String(Math.floor(m.authAt)) } : {}) }, body: changing ? body : undefined, signal: ctl.signal });
    const headers: Record<string, string> = {};
    for (const h of ["content-type", "cache-control", "content-disposition"]) {
      const v = r.headers.get(h);
      if (v) headers[h] = v;
    }
    // rule 366: a clip or another file is asked for in parts, and is sent no faster than the browser takes it
    const inParts = r.headers.get("accept-ranges") === "bytes" && !r.headers.get("content-encoding");
    if (inParts)
      for (const h of ["accept-ranges", "content-range", "content-length", "etag", "last-modified"]) {
        const v = r.headers.get(h);
        if (v) headers[h] = v;
      }
    const pass = (value: Uint8Array) => {
      for (let i = 0; i < value.length; i += 200_000) send({ t: "chunk", id, data: Buffer.from(value.subarray(i, i + 200_000)).toString("base64") });
    };
    // rule 266: the front says when the browser takes packed answers (`gz`): a list then leaves this house at a tenth
    const pack = m.gz === 1 && r.body !== null && /^application\/json\b/.test(headers["content-type"] ?? "");
    if (pack) headers["content-encoding"] = "gzip";
    send({ t: "head", id, status: r.status, headers });
    if (r.body && pack) {
      const zip = zlib.createGzip({ level: 5 });
      const done = pipeline(Readable.fromWeb(r.body as never), zip); // ends the packing with an error when the answer breaks off
      done.catch(() => {});
      for await (const part of zip) pass(part as Buffer);
      await done;
    } else if (r.body) {
      const reader = r.body.getReader();
      const may = async () => {
        while (!ctl.signal.aborted && (line.held.has(id) || line.waiting() > CLIP_WAITS)) await new Promise((ok) => setTimeout(ok, line.held.has(id) ? 40 : 5));
      };
      for (;;) {
        if (inParts) await may();
        const { done, value } = await reader.read();
        if (done) break;
        if (!inParts) pass(value);
        else
          for (let i = 0; i < value.length; i += CLIP_PIECE) {
            await may();
            if (ctl.signal.aborted) return;
            pass(value.subarray(i, i + CLIP_PIECE));
          }
      }
    }
    send({ t: "end", id });
  } catch (e) {
    if (!ctl.signal.aborted) send({ t: "err", id, message: (e as Error).message.slice(0, 200) });
  }
}

/** Pass this machine's connection (address + key) to the owner's other machines over the LAN, so they can stand in. */
export async function shareFront(): Promise<{ sent: string[]; failed: string[] }> {
  const c = await readFront();
  if (!c.url || !c.key) throw new Error("Connect this machine to the web front first.");
  const { clusterStatus } = await import("./cluster");
  const { peerFetch } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const st = await clusterStatus();
  const sent: string[] = [], failed: string[] = [];
  for (const n of st.nodes as { host: string; label?: string }[]) {
    if (n.host === os.hostname()) continue;
    const label = n.label ?? n.host;
    try {
      await peerFetch(n.host, "/peer/web-front", { body: { url: c.url, key: c.key }, timeoutMs: 15_000, force: true });
      sent.push(label);
      await logRemote({ id: `webfront-${Date.now().toString(36)}-${n.host}`, dir: "out", host: n.host, hostLabel: label, from: os.hostname(), kind: "web", via: "lan", what: "Connect this machine to the web front", outcome: "sent" });
    } catch (e) {
      failed.push(`${label}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return { sent, failed };
}

/** For the page: settings without the key. */
export async function frontView() {
  const [c, s] = await Promise.all([readFront(), readFrontState()]);
  return { url: c.url ?? null, hasKey: Boolean(c.key), environment: envIdOfKey(c.key), mode: c.mode, connector: { on: !c.connectorOff, epoch: c.connectorEpoch ?? 0 }, passkeys: c.passkeys.map((p) => ({ id: p.id, name: p.name ?? "Passkey", addedAt: p.addedAt, person: p.person })), setupPending: Boolean(c.setup && c.setup.exp > Date.now()), state: { ...s, connected: s.connected && Date.now() - s.at < 60_000 } };
}
