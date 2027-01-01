import crypto from "crypto";
import fs from "fs";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import fsp from "fs/promises";
import http from "http";
import os from "os";
import path from "path";
import { clusterStatus, readConfig } from "./cluster";
import { vaultAvailable, vaultInfo } from "./vault";
import { PEER_PORT } from "./netAddrs";
import { midUpdateError } from "./versionWatchRules";
import { updateAtWork } from "./versionRules";
import { handlePhone } from "./phoneAccess";
import { BACKOFF_MS, callPlan, THERE_TIMEOUT_MS, thereWait } from "./peerWaitRules";
import { readStored, readText, replaceFile } from "./safeWrite";
import { lighten, placeOf } from "./threadPartsRules";

/**
 * Direct machine-to-machine link over the local network, so the machine group
 * doesn't have to wait for OneDrive (1-2 minutes) when machines share a LAN.
 *
 *  - Each Mission Control runs a small listener on 0.0.0.0:3101 that serves
 *    ONLY peer endpoints (/peer/...). The app UI and its API stay on
 *    127.0.0.1:3000, unreachable from the network.
 *  - Every call carries a shared key, created once in the vault
 *    (Agentic OS/Cluster/peer-key.txt), so only your own machines - which all
 *    sync that vault - can use the listener.
 *  - Addresses come from each machine's cluster heartbeat (its LAN IPs), or
 *    from an address you set. Per machine you choose (Fleet → Network):
 *      lan     try the LAN first, fall back to OneDrive when unreachable
 *      offlan  OneDrive only (a machine away from the main LAN)
 *      auto    same as lan (the default)
 *    Stored in Agentic OS/Cluster/network.json so every machine agrees.
 *  - Everything that can go over the LAN also still works through the vault.
 */

export type NetMode = "lan" | "offlan" | "auto";

export interface NetworkFile {
  v: 1;
  hosts: Record<string, { mode: NetMode; address?: string }>;
}

const clusterDir = () => path.join(vaultInfo().base, "Cluster");
const netFile = () => path.join(clusterDir(), "network.json");
const keyFile = () => path.join(clusterDir(), "peer-key.txt");

export async function readNetwork(): Promise<NetworkFile> {
  try {
    const f = await readStored(netFile()) as NetworkFile;
    if (f && f.hosts) return f;
  } catch {
    /* none yet */
  }
  return { v: 1, hosts: {} };
}

export async function setHostNetwork(host: string, patch: { mode?: NetMode; address?: string }): Promise<NetworkFile> {
  const f = await readNetwork();
  const cur = f.hosts[host] ?? { mode: "auto" as NetMode };
  const next = { ...cur };
  if (patch.mode === "lan" || patch.mode === "offlan" || patch.mode === "auto") next.mode = patch.mode;
  if (patch.address !== undefined) {
    const a = patch.address.trim();
    if (a && !/^[A-Za-z0-9.:_-]{1,100}$/.test(a)) throw new Error("That doesn't look like an IP address or host name.");
    if (a) next.address = a;
    else delete next.address;
  }
  f.hosts[host] = next;
  await fsp.mkdir(clusterDir(), { recursive: true });
  await replaceFile(netFile(), JSON.stringify(f, null, 2));
  good.delete(host);
  bad.delete(host);
  return f;
}

export function modeOf(net: NetworkFile, host: string): NetMode {
  const k = Object.keys(net.hosts).find((h) => h.toLowerCase() === host.toLowerCase());
  return (k && net.hosts[k].mode) || "auto";
}

// ─── shared key ───

let keyCache: { key: string; at: number } | null = null;
async function peerKey(): Promise<string | null> {
  if (keyCache && Date.now() - keyCache.at < 60_000) return keyCache.key;
  if (!(await vaultAvailable())) return null;
  let key: string;
  try {
    key = ((await readText(keyFile(), 3)) ?? "").trim();
  } catch {
    return keyCache?.key ?? null; // busy: the one from before. Taken for none, a made-up key would shut every machine out for a minute
  }
  if (!key) {
    key = crypto.randomBytes(24).toString("hex");
    await fsp.mkdir(clusterDir(), { recursive: true });
    // wx: if another machine created it at the same moment, keep theirs
    await fsp.writeFile(keyFile(), key, { encoding: "utf8", flag: "wx" }).catch(() => {});
    const theirs = (await readText(keyFile(), 3).catch(() => null))?.trim();
    if (!theirs) return null; // not sure whose it is: asked again at the next call
    key = theirs;
  }
  keyCache = { key, at: Date.now() };
  return key;
}

const safeEq = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ─── client ───

// on globalThis: each route is a bundle of its own, and each used to find out for itself that a machine is off (rule 265)
const reach = ((globalThis as unknown as { __mcPeerReach?: { good: Map<string, string>; bad: Map<string, number>; asking: Map<string, Promise<string | null>> } }).__mcPeerReach ??= { good: new Map(), bad: new Map(), asking: new Map() });
const { good, bad } = reach; // host → address that worked, with its port; host → not called again before
const bare = (a: string) => a.replace(/:\d+$/, "");

/** Is a machine there at this address? A renamed PC answering at its old name's address is not (see probePeer). */
async function thereAt(host: string, address: string, key: string): Promise<string> {
  const res = await fetch(`http://${address}/peer/ping`, { headers: { "x-mc-peer-key": key, "x-mc-peer-from": os.hostname() }, signal: AbortSignal.timeout(THERE_TIMEOUT_MS) });
  const j = (await res.json().catch(() => ({}))) as { host?: string };
  if (res.ok && j.host && j.host.toLowerCase() !== host.toLowerCase()) throw new Error(`that address now belongs to ${j.host}`);
  return address;
}
/** Which of its addresses answers: all asked at once, one question for everybody who wants to know at that moment. */
function findAddress(host: string, addrs: string[], key: string): Promise<string | null> {
  const going = reach.asking.get(host);
  if (going) return going;
  const p = Promise.any(addrs.map((a) => thereAt(host, a, key)))
    .then(
      (a) => {
        good.set(host, a);
        bad.delete(host);
        return a as string | null;
      },
      () => {
        good.delete(host);
        bad.set(host, Date.now() + BACKOFF_MS);
        return null;
      },
    )
    .finally(() => reach.asking.delete(host));
  reach.asking.set(host, p);
  return p;
}

/** Addresses to try for a host, best first; [] when it's Off-LAN or unknown. */
export async function addressesFor(host: string): Promise<string[]> {
  const net = await readNetwork();
  if (modeOf(net, host) === "offlan") return [];
  const k = Object.keys(net.hosts).find((h) => h.toLowerCase() === host.toLowerCase());
  const manual = k ? net.hosts[k].address : undefined;
  const st = await clusterStatus().catch(() => null);
  const node = st?.nodes.find((n) => n.host.toLowerCase() === host.toLowerCase()) as { lanAddrs?: string[]; peerPort?: number } | undefined;
  const port = node?.peerPort ?? PEER_PORT;
  const list = [manual, good.get(host), ...(node?.lanAddrs ?? [])].filter((a): a is string => Boolean(a));
  return [...new Set(list.map((a) => (/:\d+$/.test(a) && !a.includes("::") ? a : `${a}:${port}`)))];
}

export class PeerUnavailable extends Error {}

/**
 * Call another machine's peer endpoint over the LAN. Throws PeerUnavailable
 * when it's Off-LAN, has no known address, or can't be reached (then it isn't
 * called again for 20 s, and after that asked whether it is there first, so
 * callers fall back to the vault without waiting: rule 265, lib/peerWaitRules.ts).
 */
/**
 * Peer calls that never go through the web front (rule 67): the full session summary and event broadcasts are fetched
 * every few seconds from every machine and are covered by the vault copy, so through the front they would only add
 * megabytes a minute; the front's address and key travel over the LAN only (rule 55).
 */
const NOT_VIA_FRONT = new Set(["/peer/summary", "/peer/event", "/peer/web-front", "/peer/glm-key", "/peer/model-key", "/peer/hermes-signin", "/peer/claude-text"]);

/** The same call through the web front, when the target is connected to it; else the LAN's reason stands. */
async function viaFront<T>(host: string, p: string, init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number; lanOnly?: boolean }, why: string): Promise<T> {
  if (init.lanOnly || NOT_VIA_FRONT.has(p.split("?")[0])) throw new PeerUnavailable(why);
  const wf = await import("./webFront");
  const heard = [...(await import("./cluster")).frontHeard().keys()].some((h) => h.toLowerCase() === host.toLowerCase());
  if (!wf.frontLinked() || !heard) throw new PeerUnavailable(why);
  try {
    return await wf.frontPeerFetch<T>(host, p, init);
  } catch (e) {
    if ((e as { peerAnswered?: boolean }).peerAnswered) throw e; // it answered through the front: a real error
    throw new PeerUnavailable(`${why}; through the web front: ${(e as Error).message}`);
  }
}

export async function peerFetch<T>(host: string, p: string, init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number; /** something the owner is waiting on: try even if a quick background check just failed */ force?: boolean; /** never through the web front */ lanOnly?: boolean } = {}): Promise<T> {
  if (host === os.hostname()) throw new PeerUnavailable("that's this machine");
  // A background ping that timed out must not block what the owner just clicked: a machine that is busy for
  // two seconds (just restarted, building) is not off. Found 2026-11-28: choosing an area in Work did nothing
  // because a 2-second ping to the Work home had failed a moment before.
  const online = init.force ? undefined : (await clusterStatus().catch(() => null))?.nodes.find((n) => n.host.toLowerCase() === host.toLowerCase())?.online;
  const quietUntil = bad.get(host);
  const plan = callPlan({ force: Boolean(init.force), quietUntil, online, now: Date.now() });
  if (plan === "skip") return viaFront<T>(host, p, init, "unreachable on the LAN a moment ago");
  const key = await peerKey();
  if (!key) return viaFront<T>(host, p, init, "vault unavailable (no shared key)");
  const addrs = await addressesFor(host);
  if (!addrs.length) return viaFront<T>(host, p, init, "Off-LAN or no LAN address known");
  let tries = addrs;
  if (plan === "ask") {
    const a = await Promise.race([findAddress(host, addrs, key), new Promise<null>((r) => setTimeout(() => r(null), thereWait({ quietUntil, online })))]);
    if (!a) return viaFront<T>(host, p, init, "unreachable on the LAN");
    tries = [a];
  } else if (addrs.length > 1 && !good.has(host)) {
    // several addresses and none known to work: ask them all at once instead of waiting for each in turn
    const a = await findAddress(host, addrs, key);
    if (!a && !init.force) return viaFront<T>(host, p, init, "unreachable on the LAN");
    if (a) tries = [a];
  }
  let lastErr = "";
  for (let i = 0; i < tries.length; i++) {
    const a = tries[i];
    try {
      const res = await fetch(`http://${a}${p}`, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: { "x-mc-peer-key": key, "x-mc-peer-from": os.hostname(), ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(init.timeoutMs ?? 2_500),
      });
      const data = (await res.json().catch(() => ({}))) as T & { error?: string };
      good.set(host, a);
      bad.delete(host);
      if (!res.ok) throw Object.assign(new Error(data?.error ?? `HTTP ${res.status}`), { peerAnswered: true, peerStatus: res.status, updating: (data as { updating?: boolean })?.updating === true });
      return data;
    } catch (e) {
      if ((e as { peerAnswered?: boolean }).peerAnswered) throw e; // it answered: a real error, not a network one
      lastErr = (e as Error).message;
      // The address that used to work doesn't: has the machine another one now? Only when this one is really dead, so
      // that a request to a slow machine is never sent to it twice.
      if (i === 0 && tries.length === addrs.length && addrs.length > 1) {
        const [here, other] = await Promise.all([thereAt(host, a, key).catch(() => null), Promise.any(addrs.slice(1).map((x) => thereAt(host, x, key))).catch(() => null)]);
        tries = !here && other ? [a, other] : [a];
      }
    }
  }
  bad.set(host, Date.now() + BACKOFF_MS);
  good.delete(host);
  return viaFront<T>(host, p, init, lastErr || "unreachable");
}

/**
 * Rule 124: download a file another machine streams (its build), over the LAN only: 116 MB never goes through the web
 * front. Written to `dest`; returns its size and the SHA-256 the other machine announced (the caller checks it).
 * `stallMs` is how long it may go with NO progress (no answer yet, or
 * no bytes arriving) before it is given up; `maxMs` caps the whole download. A slow machine is not a stuck one: Idris-2,
 * its processor at 100% for an hour, was cut off by a single 15-minute limit while bytes were still arriving
 * (2026-12-10), and then had to build on that same busy processor.
 */
export async function peerDownload(host: string, p: string, dest: string, o: { stallMs: number; maxMs: number }): Promise<{ bytes: number; sha: string }> {
  if (host === os.hostname()) throw new PeerUnavailable("that's this machine");
  const key = await peerKey();
  if (!key) throw new PeerUnavailable("vault unavailable (no shared key)");
  const addrs = await addressesFor(host);
  if (!addrs.length) throw new PeerUnavailable("Off-LAN or no LAN address known");
  // static imports above: in a webpack build (every machine since rule 239) `await import("stream")` gave a
  // namespace without the classes, and the first live take of a build failed with "j is not a constructor" (2026-12-14)
  let lastErr = "";
  for (const a of addrs) {
    const ctl = new AbortController();
    let why = "";
    const stop = (w: string) => {
      why = w;
      ctl.abort();
    };
    const cap = setTimeout(() => stop(`it took longer than ${Math.round(o.maxMs / 60_000)} minutes`), o.maxMs);
    let stall = setTimeout(() => stop(`no answer for ${Math.round(o.stallMs / 60_000)} minutes`), o.stallMs);
    const moved = () => {
      clearTimeout(stall);
      stall = setTimeout(() => stop(`nothing arrived for ${Math.round(o.stallMs / 60_000)} minutes`), o.stallMs);
    };
    try {
      let res: Response;
      try {
        res = await fetch(`http://${a}${p}`, { headers: { "x-mc-peer-key": key, "x-mc-peer-from": os.hostname() }, signal: ctl.signal });
      } catch (e) {
        lastErr = why || (e as Error).message;
        if (why) throw new Error(`the download stopped: ${why}`);
        continue;
      }
      moved();
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      const sha = res.headers.get("x-mc-sha256") ?? "";
      const want = Number(res.headers.get("content-length") ?? 0);
      const progress = new Transform({
        transform(chunk, _enc, cb) {
          moved();
          cb(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(res.body as never), progress, fs.createWriteStream(dest), { signal: ctl.signal });
      } catch (e) {
        throw new Error(why ? `the download stopped: ${why}` : (e as Error).message);
      }
      const bytes = (await fsp.stat(dest)).size;
      if (!sha || !want || bytes !== want) throw new Error(`the download was cut off (${bytes} of ${want} bytes)`);
      return { bytes, sha };
    } finally {
      clearTimeout(cap);
      clearTimeout(stall);
    }
  }
  throw new PeerUnavailable(lastErr || "unreachable");
}

/** Why that machine could not be reached, in words the owner can act on (lib/reachRules.ts). */
export async function explainUnreachable(host: string, reason: string): Promise<string> {
  const [{ unreachableWords }, wf, st] = await Promise.all([import("./reachRules"), import("./webFront"), clusterStatus().catch(() => null)]);
  const n = st?.nodes.find((x) => x.host.toLowerCase() === host.toLowerCase());
  return unreachableWords({ label: n?.label || host, online: Boolean(n?.online), onFront: Boolean(n?.viaFront), selfOnFront: wf.frontLinked(), reason });
}

/** Is this host reachable over the LAN right now? (Fleet → Network) */
export async function probePeer(host: string): Promise<{ ok: boolean; ms?: number; address?: string; error?: string }> {
  const t = Date.now();
  try {
    // `force`: really asked now. What others know about it stays: clearing that made them all wait for it again (rule 265)
    const r = await peerFetch<{ host: string }>(host, "/peer/ping", { timeoutMs: 2_000, force: true });
    // a renamed PC answers at its old name's address: that is not the old name answering. CommunityForce's
    // NUCBOX_M5Ultra (renamed WIN-AI1) showed "on, OneDrive not syncing" because WIN-AI1 answered (2026-11-30)
    if (r?.host && r.host.toLowerCase() !== host.toLowerCase()) return { ok: false, error: `that address now belongs to ${r.host}` };
    return { ok: true, ms: Date.now() - t, address: good.has(host) ? bare(good.get(host)!) : undefined };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Fire-and-forget to every LAN peer (e.g. a new session event). */
export async function broadcastPeers(p: string, body: unknown): Promise<void> {
  const st = await clusterStatus().catch(() => null);
  const others = (st?.nodes ?? []).filter((n) => !n.self && n.online);
  await Promise.allSettled(others.map((n) => peerFetch(n.host, p, { body, timeoutMs: 2_000 })));
}

// ─── server ───

type Handler = (q: URLSearchParams, body: unknown, from: string) => Promise<unknown>;

/** A permission request in a few words, for the remote-action log: "Bash: $ npm test in mission-control". */
const permWhat = (r: { toolName?: string; summary?: string; cwd?: string }) =>
  `${r.toolName ?? "tool"}: ${(r.summary ?? "").slice(0, 80)}${r.cwd ? ` in ${path.basename(r.cwd)}` : ""}`;

async function routes(): Promise<Record<string, Handler>> {
  const actions = await import("./sessionActions");
  const share = await import("./sessionShare");
  const events = await import("./sessionEvents");
  const search = await import("./sessionSearch");
  const handoff = await import("./handoff");
  const perms = await import("./permissions");
  const { logRemote } = await import("./remoteLog");
  const cfg = await readConfig();
  const gate = async () => {
    const s = await share.readShareSettings();
    if (s.remoteReplies === "off") throw Object.assign(new Error(`Replies from other machines are turned off on ${cfg.label || os.hostname()}.`), { status: 403 });
    return s;
  };
  return {
    "GET /peer/ping": async () => ({ host: os.hostname(), label: cfg.label || os.hostname(), at: Date.now() }),
    // rule 124: what this machine serves, so a small machine knows whom to take its build from
    "GET /peer/build-has": async () => (await import("./buildShare")).buildHas(),
    "GET /peer/summary": async () => share.localSummary(),
    "POST /peer/request": async (_q, body) => {
      const b = body as { job: never; content?: never };
      return { job: await actions.acceptRequest(b.job, "lan", b.content) };
    },
    "GET /peer/job": async (q) => actions.jobForPeer(q.get("id") ?? ""),
    // Work home (rule 48): Work is kept on one machine; the others' Work pages are answered from here
    "GET /peer/work": async (q) => {
      await gate();
      // only the page's own views travel: the archive and the picks (rule 175)
      const view = q.get("picks") === "1" ? "?picks=1" : q.get("archived") === "1" ? "?archived=1" : "";
      return (await import("./talos")).callLocalApi("GET", `/api/work${view}`, undefined, { "x-mc-work-proxied": "1" });
    },
    "POST /peer/work": async (_q, body, from) => {
      const s = await gate();
      const entry = { id: `work-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "work" as const, via: "lan" as const, what: `Work: ${String((body as { action?: string })?.action ?? "?")}` };
      if (s.remoteReplies !== "edit") {
        await logRemote({ ...entry, outcome: "refused", reason: "changes from the fleet aren't allowed here" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} (the Work home) doesn't allow changes from your other machines: set its "Replies from my other machines" to edit.`), { status: 403 });
      }
      const r = await (await import("./talos")).callLocalApi("POST", "/api/work", body, { "x-mc-work-proxied": "1" });
      await logRemote({ ...entry, outcome: "accepted" });
      return r;
    },
    "POST /peer/work-import": async (_q, body, from) => {
      const s = await gate();
      if (s.remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines (set it to edit first)."), { status: 403 });
      const wh = await import("./workHome");
      const r = await wh.unpackWork((body as { files?: Record<string, unknown> })?.files ?? {});
      await logRemote({ id: `work-move-${Date.now().toString(36)}`, dir: "in", host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "work", via: "lan", what: `Work moved here (${r.written.join(", ") || "nothing new"})`, outcome: "accepted" });
      return r;
    },
    // The hosted web front (rule 55): another of the owner's machines passes on where the front is and its key,
    // over the LAN only, so backups can stand in for the master. It is a credential: never through the vault.
    "POST /peer/web-front": async (_q, body, from) => {
      const s = await gate();
      const entry = { id: `webfront-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "web" as const, via: "lan" as const, what: "Connect this machine to the web front" };
      if (s.remoteReplies !== "edit") {
        await logRemote({ ...entry, outcome: "refused", reason: "changes from the fleet aren't allowed here" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't allow changes from your other machines (set its "Replies from my other machines" to edit), so connect it to the web front there.`), { status: 403 });
      }
      const b = body as { url?: string; key?: string };
      await (await import("./webFront")).connectFront(String(b?.url ?? ""), String(b?.key ?? ""));
      await logRemote({ ...entry, outcome: "accepted" });
      return { ok: true, label: cfg.label || os.hostname() };
    },
    // A model key (rule 75: every Settings model key except Anthropic's and OpenAI's), passed on by another of the
    // owner's machines over the LAN only: taken only where changes from the fleet are allowed, checked, stored, logged.
    "POST /peer/model-key": async (_q, body, from) => {
      const s = await gate();
      const b = (body ?? {}) as { name?: string };
      const entry = { id: `modelkey-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "setup" as const, via: "lan" as const, what: `Store the ${String(b.name ?? "model").slice(0, 40)} key` };
      if (s.remoteReplies !== "edit") {
        await logRemote({ ...entry, outcome: "refused", reason: "changes from the fleet aren't allowed here" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't allow changes from your other machines (its "Replies from my other machines" isn't edit), so add the key in Settings there.`), { status: 403 });
      }
      const kh = await import("./keyHome");
      const result = await kh.storeModelKey(body as Partial<import("./keyHome").SharedModel>);
      await logRemote({ ...entry, outcome: "accepted" });
      if (result !== "same") kh.keyChanged();
      return { ok: true, result, label: cfg.label || os.hostname() };
    },
    // The GLM Coding Plan key (rule 74), passed on by another of the owner's machines over the LAN only. A credential:
    // taken only where changes from the fleet are allowed, checked, stored in this machine's own registry, logged.
    "POST /peer/glm-key": async (_q, body, from) => {
      const s = await gate();
      const entry = { id: `glmkey-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "setup" as const, via: "lan" as const, what: "Store the GLM Coding Plan key" };
      if (s.remoteReplies !== "edit") {
        await logRemote({ ...entry, outcome: "refused", reason: "changes from the fleet aren't allowed here" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't allow changes from your other machines (its "Replies from my other machines" isn't edit), so add the key in Settings there.`), { status: 403 });
      }
      const result = await (await import("./glm")).storeGlmKey(String((body as { key?: string })?.key ?? ""));
      await logRemote({ ...entry, outcome: "accepted" });
      // on the primary machine (rule 75) a new key is passed on to the rest
      if (result !== "same") (await import("./keyHome")).keyChanged();
      return { ok: true, result, label: cfg.label || os.hostname() };
    },
    // Project outputs, the first run (rule 60): another machine asks this one to copy its own recent documents
    // into the shared outputs folder. Names no files: this machine picks them from its own sessions. Started in
    // the background; the outcome is GET /api/outputs here.
    "POST /peer/outputs-backfill": async (_q, body, from) => {
      const s = await gate();
      const days = Math.min(365, Math.max(1, Math.round(Number((body as { days?: number })?.days) || 30)));
      const entry = { id: `outfill-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "work" as const, via: "lan" as const, what: `Copy the last ${days} days' documents to the outputs folder` };
      if (s.remoteReplies !== "edit") {
        await logRemote({ ...entry, outcome: "refused", reason: "changes from the fleet aren't allowed here" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't allow changes from your other machines.`), { status: 403 });
      }
      await logRemote({ ...entry, outcome: "accepted" });
      void (await import("./outputsBackfill")).backfillOutputs(days).catch(() => {});
      return { started: true };
    },
    // Machine backup (rule 65): another machine asks this one to back itself up now. Names nothing: this machine
    // copies its own files into its own copy of the backup folder. Copies only, so "answer" access is enough.
    "POST /peer/machine-backup": async (_q, _body, from) => {
      const s = await gate();
      const entry = { id: `backup-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "backup" as const, via: "lan" as const, what: "Back up this machine now" };
      if (s.remoteReplies === "off") {
        await logRemote({ ...entry, outcome: "refused", reason: "this machine doesn't answer the fleet" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't answer your other machines.`), { status: 403 });
      }
      await (await import("./machineBackup")).requestBackup(from || "another machine");
      await logRemote({ ...entry, outcome: "accepted" });
      return { started: true };
    },
    // Self-healing (rule 173): the master asks this machine to restart its own OneDrive, because its heartbeat stopped
    // arriving through the vault or today's self-test note didn't reach it. The request names the problem and nothing
    // else; this machine runs Microsoft's own remedy on itself (no files or settings change), refuses when its owner
    // switched OneDrive restarts off or it restarted one in the last 30 minutes, and logs it. Answering the fleet at all is enough.
    "POST /peer/self-heal": async (_q, body, from) => {
      const s = await gate();
      const problem = String((body as { problem?: unknown })?.problem ?? "");
      const entry = { id: `heal-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "heal" as const, via: "lan" as const, what: "Restart OneDrive (self-healing)" };
      if (problem !== "onedrive") throw Object.assign(new Error("Unknown problem."), { status: 400 });
      if (s.remoteReplies === "off") {
        await logRemote({ ...entry, outcome: "refused", reason: "this machine doesn't answer the fleet" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't answer your other machines.`), { status: 403 });
      }
      const { readHealSettings } = await import("./selfHeal");
      const { healAllowed } = await import("./selfHealRules");
      if (!healAllowed(readHealSettings(), "onedrive")) {
        await logRemote({ ...entry, outcome: "refused", reason: "OneDrive restarts are switched off" });
        return { ok: false, detail: "OneDrive restarts are switched off in self-healing." };
      }
      const r = await (await import("./machineUpkeep")).restartOneDrive();
      await logRemote({ ...entry, outcome: r.ok ? "accepted" : "refused", ...(r.ok ? {} : { reason: r.detail.slice(0, 200) }) });
      return r;
    },
    // Rule 261: a machine whose Claude is signed out asks this one, on the same account, to write a text for it. Claude
    // writes it with every tool off; nothing is kept here. Answering the fleet at all is enough. Logged once an hour.
    "POST /peer/claude-text": async (_q, body, from) => {
      await gate();
      return (await import("./standIn")).writeFor(body, from || "unknown", cfg.label || os.hostname());
    },
    // The window recorder (rule 89): another of the owner's machines asks what this one's last recording found,
    // or asks it to record now. The request names a number of seconds and nothing else: this machine runs its
    // own script, which reads and changes nothing, so answering the fleet at all is enough. Logged like any
    // request that starts something here.
    "GET /peer/window-watch": async () => {
      await gate();
      return (await import("./windowWatch")).watchView();
    },
    // rule 252: which boxes are on this machine's screen now, and whose they are. A read: names, sizes and places, nothing kept.
    "GET /peer/window-look": async () => {
      await gate();
      return (await import("./windowWatch")).lookNow();
    },
    "POST /peer/window-watch": async (_q, body, from) => {
      await gate();
      const { cleanSeconds } = await import("./windowWatchRules");
      const seconds = cleanSeconds((body as { seconds?: unknown })?.seconds);
      const entry = { id: `winwatch-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "check" as const, via: "lan" as const, what: `Record which windows appear for ${seconds} seconds` };
      const r = (await import("./windowWatch")).startWatch(seconds, from || "another machine");
      await logRemote({ ...entry, outcome: r.ok ? "accepted" : "refused", ...(r.ok ? {} : { reason: r.error }) });
      if (!r.ok) throw Object.assign(new Error(`${cfg.label || os.hostname()}: ${r.error}`), { status: 409 });
      return r.view;
    },
    // rule 206: send one alert to the Hermes phone app, because this machine's Hermes is the one the phone is paired with.
    // A title and a line of text, nothing else; Hermes's own command sends it.
    "POST /peer/hermes-push": async (_q, body, from) => {
      await gate();
      const b = (body ?? {}) as { id?: unknown; note?: unknown };
      const note = (await import("./hermesPushRules")).cleanNote(b.note);
      if (!note) throw Object.assign(new Error("Nothing to send."), { status: 400 });
      const id = typeof b.id === "string" && /^hpush-[a-z0-9]{4,16}$/.test(b.id) ? b.id : `hpush-${Date.now().toString(36)}`;
      const r = await (await import("./hermesPush")).sendHermesHere(note);
      await logRemote({ id, dir: "in", host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "check", via: "lan", what: `Alert to the Hermes app: ${note.title}`, outcome: r.ok ? "accepted" : "failed", ...(r.ok ? {} : { reason: r.error }) });
      return r;
    },
    // rule 222: a Google AI Ultra sign-in that waits here for the owner, who approves it in another of their machines'
    // browser. GET gives that machine Google's address; POST brings Google's answer, which Hermes checks. LAN only,
    // never logged; the sign-in itself was started, checked and logged as a setup job.
    "GET /peer/hermes-signin": async (q) => {
      if ((await gate()).remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines."), { status: 403 });
      return { url: (await import("./hermesSignIn")).waitingPage(q.get("bot") ?? "")?.url };
    },
    "POST /peer/hermes-signin": async (_q, body) => {
      if ((await gate()).remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines."), { status: 403 });
      const b = (body ?? {}) as { bot?: unknown; answer?: unknown; drop?: unknown };
      const h = await import("./hermesSignIn");
      const bot = typeof b.bot === "string" ? b.bot : "";
      if (b.drop === true) {
        h.dropSignIn(bot);
        return { ok: true, say: "" };
      }
      return h.giveAnswer(bot, b.answer && typeof b.answer === "object" ? (b.answer as Record<string, unknown>) : {});
    },
    // rule 256: a Claude sign-in that waits here for the owner, who approves it on Claude's page in any browser. GET gives
    // that page's address; POST brings the code Claude showed, which the Claude Code here checks. Never logged; the
    // sign-in itself was started, checked and logged as a setup job.
    "GET /peer/claude-signin": async () => {
      if ((await gate()).remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines."), { status: 403 });
      return { url: (await import("./claudeSignIn")).waitingClaudePage() };
    },
    "POST /peer/claude-signin": async (_q, body) => {
      if ((await gate()).remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines."), { status: 403 });
      const b = (body ?? {}) as { code?: unknown; drop?: unknown };
      const c = await import("./claudeSignIn");
      if (b.drop === true) {
        c.dropClaudeSignIn();
        return { ok: true, say: "" };
      }
      return c.giveClaudeCode(b.code);
    },
    // rule 267: the same for Codex: OpenAI's page and the code to enter there, for the owner's browser. Never logged
    "GET /peer/codex-signin": async () => {
      if ((await gate()).remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines."), { status: 403 });
      return (await import("./codexSignIn")).waitingCodexPage() ?? {};
    },
    "POST /peer/codex-signin": async (_q, body) => {
      if ((await gate()).remoteReplies !== "edit") throw Object.assign(new Error("This machine doesn't allow changes from your other machines."), { status: 403 });
      if ((body as { drop?: unknown })?.drop === true) (await import("./codexSignIn")).dropCodexSignIn();
      return { ok: true };
    },
    // Wake a machine that is off (rule 94): another of the owner's machines, on another network or the web front's,
    // asks this one to send the wake signal because it is on the target's network. The request names the machine
    // only: the card addresses come from THIS machine's own records, and only a machine on its network sends.
    "POST /peer/wake": async (_q, body, from) => {
      await gate();
      const host = String((body as { host?: unknown })?.host ?? "");
      if (!/^[\w.-]{1,64}$/.test(host)) throw Object.assign(new Error("Name a machine."), { status: 400 });
      const r = await (await import("./wake")).wakeMachine(host, { relayed: true });
      await logRemote({ id: `wake-${Date.now().toString(36)}`, dir: "in", host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "wake", via: "lan", what: `Wake ${host}`, outcome: r.ok ? "accepted" : "refused", ...(r.ok ? {} : { reason: r.message.slice(0, 200) }) });
      return r;
    },
    // meaning search for a machine without its own index (rule 67): passages of the shared vault, so nothing new leaves
    "GET /peer/semantic": async (q) => {
      await gate();
      const k = Math.max(1, Math.min(80, Number(q.get("k")) || 40));
      return { hits: await (await import("./semanticIndex")).localSemanticHits(String(q.get("q") ?? "").slice(0, 300), k) };
    },
    "GET /peer/github-report": async () => {
      await gate();
      return { report: await (await import("./githubReport")).readGithubReport() };
    },
    // Talos (rule 47): this machine's local-only picture (Work, GitHub report, LevelUp link), a read, and a confirmed change
    "GET /peer/talos-local": async () => {
      await gate();
      return (await import("./fleetSnapshot")).localPart();
    },
    // Flow (lib/flowData.ts): this machine's own job list, trimmed, so one page can show every machine's line
    "GET /peer/flow": async () => {
      await gate();
      return { host: os.hostname(), jobs: await (await import("./flowData")).localFlowJobs() };
    },
    "GET /peer/talos-get": async (q) => (await import("./talos")).peerGet(q.get("path") ?? ""),
    "POST /peer/talos-call": async (_q, body, from) => (await import("./talos")).runPeerCard(body, from),
    "POST /peer/event": async (_q, body) => ({ ok: await events.ingestRemote((body as { events?: never[] }).events ?? []) }),
    "GET /peer/search": async (q) => {
      await gate();
      return { results: await search.searchLocal(q.get("q") ?? "", 30) };
    },
    "GET /peer/thread": async (q) => {
      await gate();
      const id = q.get("entry"); // one tool call, for the row that was opened (rule 318)
      if (id) {
        const entry = await actions.localEntry(q.get("key") ?? "", id, placeOf(q.get("at")));
        if (!entry) throw Object.assign(new Error("That step isn't in the session any more."), { status: 404 });
        return { entry };
      }
      const t = await actions.localThread(q.get("key") ?? "", q.get("limit") === "0" ? 0 : undefined);
      if (!t) throw Object.assign(new Error("That session isn't on this machine."), { status: 404 });
      return q.get("light") ? { ...t, entries: t.entries.map(lighten) } : t;
    },
    // the Workbench (rule 80): reads of a project folder this machine's sessions use; changes need edit access
    "GET /peer/code": async (q) => {
      await gate();
      const api = await import("./codeApi");
      const op = q.get("op") ?? "";
      if (!api.isReadOp(op)) throw Object.assign(new Error("unknown op"), { status: 400 });
      return api.codeRead(op, { folder: q.get("folder"), path: q.get("path") ?? undefined, base: q.get("base") ?? undefined, run: q.get("run") ?? undefined, from: q.get("from") ?? undefined, length: q.get("length") ?? undefined }, true);
    },
    "POST /peer/code": async (_q, body, from) => {
      const s = await gate();
      const api = await import("./codeApi");
      const b = (body ?? {}) as import("./codeApi").CodeBody & { rid?: unknown };
      const op = String(b.op ?? "");
      if (!api.isWriteOp(op)) throw Object.assign(new Error("unknown action"), { status: 400 });
      const rid = typeof b.rid === "string" && /^code-[a-z0-9]{6,20}$/.test(b.rid) ? b.rid : `code-${Date.now().toString(36)}`;
      const entry = { id: rid, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "code" as const, via: "lan" as const, what: api.describeCode(op, b) };
      if (s.remoteReplies !== "edit") {
        await logRemote({ ...entry, outcome: "refused", reason: "file edits from the fleet aren't allowed here" });
        throw Object.assign(new Error(`${cfg.label || os.hostname()} only allows answers from your other machines. Branches, commits and undo there need "Answers + file edits" (Fleet → Sharing on that machine).`), { status: 403 });
      }
      try {
        const r = await api.codeWrite(op, b);
        await logRemote({ ...entry, outcome: "accepted" });
        return r;
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message.slice(0, 200) });
        throw Object.assign(e as Error, { status: 400 });
      }
    },
    // voice input (rule 135): a recording from a machine that can't transcribe; turned into text here, never stored
    "POST /peer/voice": async (_q, body) => {
      await gate();
      const [{ audioFrom, cleanMime }, { transcribeHere }] = await Promise.all([import("./voiceRules"), import("./voice")]);
      const b = (body ?? {}) as { audio?: unknown; mime?: unknown };
      const audio = audioFrom(b.audio);
      if (!audio) throw Object.assign(new Error("no recording"), { status: 400 });
      return transcribeHere(audio, cleanMime(b.mime));
    },
    "GET /peer/image": async (q) => {
      // one picture of a session's thread (rule 77): read where the session lives, sent as it is stored
      await gate();
      const img = await (await import("./sessionThread")).readThreadImage(q.get("key") ?? "", q.get("ref") ?? "");
      if (!img) throw Object.assign(new Error("That picture isn't in the session any more."), { status: 404 });
      return img;
    },
    "GET /peer/export": async (q, _b, from) => {
      // a move: this session's content leaves for the asking machine (logged; lib/remoteLog.ts)
      const key = q.get("key") ?? "";
      const entry = { id: q.get("job") || `export-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "export" as const, via: "lan" as const, what: `send session ${key.replace(/^[a-z]+:/, "").slice(0, 8)} for a move` };
      try {
        await gate();
        const pkg = await handoff.exportSession(key);
        await logRemote({ ...entry, what: `send "${(pkg as { title?: string }).title ?? key}" for a move`, outcome: "accepted" });
        return pkg;
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
    // one of this machine's own skills, for Fleet → Setup → Copy (lib/skillCopy.ts; logged)
    "GET /peer/skill": async (q, _b, from) => {
      const name = q.get("name") ?? "";
      const entry = { id: q.get("job") || `skill-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", kind: "skill" as const, via: "lan" as const, what: `send skill ${name.slice(0, 80)}` };
      try {
        await gate();
        const { packSkill } = await import("./skillCopy");
        const pkg = packSkill(name, cfg.label || os.hostname());
        await logRemote({ ...entry, outcome: "accepted" });
        return pkg;
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
    // rule 117: requests this machine sent that nothing is starting, and acting on one (lib/stuckRequests.ts)
    // rule 118: close idle Claude sessions the owner picked on another machine's Board; judged again here
    "POST /peer/close-idle": async (_q, body, from) => {
      const b = body as { ids?: unknown; by?: string; id?: unknown };
      const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === "string") : [];
      // the sender's own id, so both ends' records match (rule 138)
      const sentId = typeof b.id === "string" && /^close-idle-[a-z0-9]{6,12}$/.test(b.id) ? b.id : null;
      const entry = { id: sentId ?? `close-idle-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", fromLabel: typeof b.by === "string" ? b.by.slice(0, 60) : undefined, kind: "stop" as const, via: "lan" as const, what: `close ${ids.length} idle Claude session${ids.length === 1 ? "" : "s"}` };
      try {
        await gate();
        const r = await (await import("./closeIdle")).closeIdleLocal(ids);
        await logRemote({ ...entry, outcome: "accepted" });
        return r;
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
    // rule 332: stop a project's test server the owner picked on another machine's Board; looked up again here
    "POST /peer/stop-server": async (_q, body, from) => {
      const b = body as { server?: unknown; by?: string; id?: unknown };
      const sentId = typeof b.id === "string" && /^stop-server-[a-z0-9]{6,12}$/.test(b.id) ? b.id : null;
      const entry = { id: sentId ?? `stop-server-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", fromLabel: typeof b.by === "string" ? b.by.slice(0, 60) : undefined, kind: "stop" as const, via: "lan" as const, what: "stop a project's test server" };
      try {
        await gate();
        const r = await (await import("./stopServer")).stopServerLocal(b.server);
        await logRemote({ ...entry, outcome: "accepted" });
        return r;
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
    // rule 276: this machine's Autopilot runs (lib/autopilotFleet.ts), and what this version can do with one
    "GET /peer/autopilot": async () => {
      await gate();
      return await import("./autopilot").then(async (m) => ({ can: m.PILOT_CAN, runs: await m.pilotsHere(), sent: await (await import("./autopilotFleet")).sentHere() }));
    },
    "GET /peer/stuck": async () => {
      await gate();
      return { items: await (await import("./stuckRequests")).stuckLocal() };
    },
    "POST /peer/stuck": async (_q, body, from) => {
      const b = body as { id?: string; action?: string; by?: string };
      const what = b.action === "stop" ? "stop" : "relocate";
      const entry = { id: `stuck-${String(b.id ?? "").slice(0, 60)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", fromLabel: b.by, kind: (what === "stop" ? "stop" : "new") as "stop" | "new", via: "lan" as const, what: `${what === "stop" ? "stop" : "send elsewhere"} a request that hadn't started` };
      try {
        await gate();
        if (typeof b.id !== "string" || (b.action !== "stop" && b.action !== "relocate")) throw Object.assign(new Error("id and action (relocate/stop) required"), { status: 400 });
        const r = await (await import("./stuckRequests")).actLocal(b.id, what);
        await logRemote({ ...entry, outcome: "accepted" });
        return r;
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
    // permission prompts waiting on this machine, and answering one (lib/permissions.ts)
    "GET /peer/permissions": async () => {
      await gate();
      return { items: await perms.pendingLocal(), missed: await perms.missedLocal() };
    },
    // Bypass permissions on this machine (rule 111): a guard coming off, so only where changes from the fleet are allowed
    "POST /peer/permission-bypass": async (_q, body, from) => {
      const b = body as { level?: unknown; by?: string };
      const { cleanLevel } = await import("./permissionBypassRules");
      const entry = { id: `bypass-${Date.now().toString(36)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", fromLabel: b.by, kind: "permission" as const, via: "lan" as const, what: `Bypass permissions: ${cleanLevel(b.level)}` };
      try {
        const s = await gate();
        if (s.remoteReplies !== "edit") throw Object.assign(new Error(`${cfg.label || os.hostname()} doesn't allow changes from your other machines (its "Replies from my other machines" isn't edit), so change Bypass permissions there.`), { status: 403 });
        const setting = await (await import("./permissionBypass")).writeBypass(b.level, String(b.by ?? from ?? "another machine"));
        await logRemote({ ...entry, outcome: "accepted" });
        return { setting };
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
    "POST /peer/permission": async (_q, body, from) => {
      const b = body as { id?: string; behavior?: string; always?: boolean; message?: string; by?: string };
      const entry = { id: `perm-${String(b.id ?? "").slice(0, 60)}`, dir: "in" as const, host: os.hostname(), hostLabel: cfg.label || os.hostname(), from: from || "unknown", fromLabel: b.by, kind: "permission" as const, via: "lan" as const, what: `${b.behavior ?? "?"}${b.always ? " (always)" : ""} a permission request` };
      try {
        await gate();
        if (b.id && (b.behavior === "revive" || b.behavior === "forget")) {
          // a request nobody answered in time, approved (or dismissed) afterwards (rule 86)
          const request = b.behavior === "revive" ? await perms.reviveLocal(b.id, b.by) : await perms.forgetLocal(b.id);
          await logRemote({ ...entry, what: `${b.behavior === "revive" ? "approved after it timed out" : "dismissed a missed request"} ${permWhat(request)}`, outcome: "accepted" });
          return { request };
        }
        if (!b.id || (b.behavior !== "allow" && b.behavior !== "deny")) throw Object.assign(new Error("id and behavior (allow/deny) required"), { status: 400 });
        const request = await perms.decideLocal(b.id, b.behavior, { always: b.always, message: b.message, by: b.by });
        await logRemote({ ...entry, what: `${b.behavior}${b.always ? " (always)" : ""} ${permWhat(request)}`, outcome: "accepted" });
        return { request };
      } catch (e) {
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
        throw e;
      }
    },
  };
}

let server: http.Server | null = null;
let peerRetry: ReturnType<typeof setTimeout> | null = null;
let routeTable: Promise<Record<string, Handler>> | null = null;

/**
 * A peer request that came through the web front from another machine of this network (rule 67): the same handlers
 * as the LAN listener, which apply this machine's own settings and log; the front vouched for the sender (it connected
 * with this network's key) instead of the vault's shared key. Never the front's own address and key (LAN only).
 */
export async function handlePeerOverFront(method: string, rawPath: string, body: unknown, from: string): Promise<{ status: number; body: unknown }> {
  const url = new URL(rawPath, "http://peer");
  if (!url.pathname.startsWith("/peer/") || NOT_VIA_FRONT.has(url.pathname)) return { status: 403, body: { error: "not through the web front" } };
  routeTable ??= routes();
  const h = (await routeTable)[`${method.toUpperCase()} ${url.pathname}`];
  if (!h) return { status: 404, body: { error: "unknown peer endpoint" } };
  try {
    return { status: 200, body: await h(url.searchParams, method.toUpperCase() === "POST" ? (body ?? {}) : undefined, from.slice(0, 80)) };
  } catch (e) {
    const busy = midUpdateError((e as Error).message, await updateRunning());
    if (busy) return { status: 503, body: { error: busy, updating: true } };
    return { status: (e as { status?: number }).status ?? 400, body: { error: (e as Error).message } };
  }
}

/**
 * Is an update script at work here? Read straight from its report file: in a damaged build (rule 127) a dynamic
 * import may be the very thing that fails, so this needs nothing that isn't loaded already.
 */
async function updateRunning(): Promise<boolean> {
  try {
    const raw = await fsp.readFile(path.join(process.cwd(), "data", "update-status.json"), "utf8");
    const st = JSON.parse(raw.replace(/^\uFEFF/, "")) as { state?: string; at?: number; startedAt?: number; pid?: unknown };
    let alive: boolean | undefined;
    if (typeof st.pid === "number" && st.pid > 0) {
      try {
        process.kill(st.pid, 0);
        alive = true;
      } catch (e) {
        alive = (e as NodeJS.ErrnoException).code === "EPERM";
      }
    }
    return updateAtWork(st, Date.now(), alive);
  } catch {
    return true; // unknown: keep the old wording
  }
}

/** Only meaningful in the module instance that started the server - use peerListening() elsewhere. */
export function peerServerRunning(): boolean {
  return Boolean(server?.listening);
}

// The listener's state, shared by every module instance in this process (Next.js loads lib/ more than once).
const peerState = globalThis as { __mcPeerListening?: { listening: boolean; error?: string; at: number } };
/** Why the listener isn't up, when it failed (Health). */
export const peerListenError = () => (peerState.__mcPeerListening?.listening === false ? peerState.__mcPeerListening.error : undefined);

/**
 * Is the LAN listener up on this machine? The process's own record first: a 1.5-second ping to itself said "isn't
 * running" on Idris-2 while it was only too busy to answer in time (2026-12-07, its Health took 16 minutes). The
 * port is asked only when nothing is recorded.
 */
export async function peerListening(): Promise<boolean> {
  const st = peerState.__mcPeerListening;
  if (st) return st.listening;
  try {
    await fetch(`http://127.0.0.1:${PEER_PORT}/peer/ping`, { signal: AbortSignal.timeout(5_000) });
    return true; // any answer (a 401 without the key) means it's listening
  } catch {
    return false;
  }
}

export function startPeerServer(): void {
  if (server || process.env.MC_NO_PEER === "1") return;
  server = http.createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    // everything else on this port is Phone access (off unless turned on, PIN-protected)
    if (!(req.url ?? "/").startsWith("/peer/")) {
      return void handlePhone(req, res).catch((e) => {
        if (!res.headersSent) send(500, { error: (e as Error).message });
        else res.end();
      });
    }
    try {
      const key = await peerKey();
      const given = String(req.headers["x-mc-peer-key"] ?? "");
      if (!key || !given || !safeEq(given, key)) return send(401, { error: "not a Mission Control peer" });
      // it is on: ask whether it can be reached at the next call instead of keeping it out for the rest of its 20 s
      const caller = String(req.headers["x-mc-peer-from"] ?? "");
      if ((bad.get(caller) ?? 0) > Date.now()) bad.set(caller, 0);
      const url = new URL(req.url ?? "/", "http://peer");
      // rule 124: the one endpoint that streams a file instead of answering JSON
      if (req.method === "GET" && url.pathname === "/peer/build-pack") return void (await (await import("./buildShare")).servePack(url.searchParams, res, String(req.headers["x-mc-peer-from"] ?? "")));
      routeTable ??= routes();
      const h = (await routeTable)[`${req.method} ${url.pathname}`];
      if (!h) return send(404, { error: "unknown peer endpoint" });
      let body: unknown = undefined;
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > 60 * 1024 * 1024) return send(413, { error: "too large" });
          chunks.push(c as Buffer);
        }
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      }
      send(200, await h(url.searchParams, body, String(req.headers["x-mc-peer-from"] ?? "")));
    } catch (e) {
      // mid-update the handler's code may be gone from disk (rule 90): say that, not the loader's sentence
      const busy = midUpdateError((e as Error).message, await updateRunning());
      if (busy) return send(503, { error: busy, updating: true });
      send((e as { status?: number }).status ?? 400, { error: (e as Error).message });
    }
  });
  const retry = () => {
    // it starts again by itself: before, a listener that failed once (the port still held by a server being
    // replaced) stayed down until the next restart, and every machine fell back to OneDrive for this one
    if (peerRetry) return;
    peerRetry = setTimeout(() => {
      peerRetry = null;
      startPeerServer();
    }, 60_000);
    peerRetry.unref?.();
  };
  server.on("error", (e) => {
    console.error(`[mission-control] LAN peer listener on :${PEER_PORT} failed: ${(e as Error).message}; trying again in a minute`);
    peerState.__mcPeerListening = { listening: false, error: (e as Error).message, at: Date.now() };
    server = null;
    retry();
  });
  server.on("close", () => {
    if (peerState.__mcPeerListening?.listening) peerState.__mcPeerListening = { listening: false, error: "it closed", at: Date.now() };
    server = null;
    retry();
  });
  server.listen(PEER_PORT, "0.0.0.0", () => {
    peerState.__mcPeerListening = { listening: true, at: Date.now() };
    console.log(`[mission-control] LAN peer listener on 0.0.0.0:${PEER_PORT}`);
  });
}
