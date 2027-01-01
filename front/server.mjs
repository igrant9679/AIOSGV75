// The hosted web front (AGENTS.md rule 55). Run on a web host: `node front/server.mjs`.
//
// It serves Mission Control's pages to the signed-in owner and RELAYS every /api request to one of the
// owner's machines, which called out to it (lib/webFront.ts). It never runs Mission Control's own API
// routes, and it stores nothing: passkeys live on the machines and arrive with each connection.
//
//   MC_RELAY_KEY     the key a machine presents to connect (32+ characters; required)
//   SESSION_SECRET   signs the sign-in cookie (32+ characters; required)
//   PUBLIC_HOST      the address people open, e.g. my-front.up.railway.app (else RAILWAY_PUBLIC_DOMAIN, else the Host header)
//   PORT             default 8080
//
// Environments (rule 62): besides the owner's own machines ("home", the relay key), machines of OTHER fleets the
// owner manages connect with an environment key (mce_<id>_…) that a home machine vouches for (it tells the front
// each environment's id, name and key fingerprint). The signed-in owner picks an environment (cookie mcenv) and
// their requests go to that environment's machines, which apply their own rules. Environment machines hold no
// passkeys and answer no setup codes. A home machine may ask an environment for a GET (reports) through here.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { makeConnector } from "./connector.mjs";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const PORT = Number(process.env.PORT || 8080);
const RELAY_KEY = process.env.MC_RELAY_KEY || "";
const SESSION_SECRET = process.env.SESSION_SECRET || "";
if (RELAY_KEY.length < 32 || SESSION_SECRET.length < 32) {
  console.error("[front] MC_RELAY_KEY and SESSION_SECRET must be set (32+ characters each).");
  process.exit(1);
}
const NO_NEXT = process.env.FRONT_NO_NEXT === "1"; // tests: the relay and sign-in without the pages
const SESSION_DAYS = 7;
const MAX_BODY = 12 * 1024 * 1024;

// ─── helpers ───
const b64u = (b) => Buffer.from(b).toString("base64url");
const sign = (s) => crypto.createHmac("sha256", SESSION_SECRET).update(s).digest("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const cookies = (req) => Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p.length === 2));
const hostOf = (req) => process.env.PUBLIC_HOST || process.env.RAILWAY_PUBLIC_DOMAIN || String(req.headers.host || "localhost");
const isLocal = (host) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
const originOf = (req) => `${isLocal(hostOf(req)) ? "http" : "https"}://${hostOf(req)}`;
const rpIdOf = (req) => hostOf(req).replace(/:\d+$/, "");
const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

// People (rule 84): a passkey may belong to one of the owner's assistants. The session then names that person
// (`p`, their id) and every request relayed for it carries the id, so the MACHINE applies the person's role.
// A session without `p` is the owner's.
const PERSON_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const personOk = (p) => (typeof p === "string" && PERSON_RE.test(p) && p !== "owner" ? p : undefined);
// `a`: when the passkey was last used for this sign-in. A machine asks for it to be recent before the terminal works
// through here (rule 136); a cookie from before has none, so it counts as not recent.
function makeSession(person, authAt) {
  const p = personOk(person);
  const body = b64u(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 86400e3, ...(p ? { p } : {}), ...(authAt ? { a: authAt } : {}) }));
  return `${body}.${sign(body)}`;
}
/** the signed-in session: { person? } or null */
function sessionOf(req) {
  const v = cookies(req).mcf;
  if (!v) return null;
  const [body, mac] = v.split(".");
  if (!body || !mac || !safeEq(mac, sign(body))) return null;
  try {
    const j = JSON.parse(Buffer.from(body, "base64url").toString());
    return j.exp > Date.now() ? { person: personOk(j.p), authAt: typeof j.a === "number" ? j.a : undefined } : null;
  } catch {
    return null;
  }
}
const hasSession = (req) => Boolean(sessionOf(req));
const cookieLine = (req, name, value, maxAge) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isLocal(hostOf(req)) ? "" : "; Secure"}`;
function json(res, status, obj, extra = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...extra });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on("data", (c) => {
      n += c.length;
      if (n > limit) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
// a few tries per address per 15 minutes, for sign-in and setup codes
const tries = new Map();
function limited(key, max) {
  const now = Date.now();
  const t = (tries.get(key) || []).filter((x) => now - x < 15 * 60e3);
  t.push(now);
  tries.set(key, t);
  if (tries.size > 5000) tries.clear();
  return t.length > max;
}

// ─── the machines that called out ───
/** the app's name: fixed on every machine and network (Mission Control AGENTS.md rule 71), never what a machine reports */
const appName = "Daedalus";
const noteName = () => {};
/** what the owner calls their own network (Settings -> This network); the switcher's name for "home" */
let homeNet = "";
const noteNet = (n) => {
  if (typeof n === "string" && n.length <= 80) homeNet = n.trim().replace(/[<>&"]/g, "");
};
const homeName = () => homeNet || appName;
/** "<env>|<host>" → { ws, key, env, host, label, master, mode, passkeys, at, since, envs?, hash? } */
const machines = new Map();
const HOME = "home";
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const ENV_KEY_RE = /^mce_([a-z0-9][a-z0-9-]{1,29})_[A-Za-z0-9_-]{32,120}$/;
/** the environments the owner's machines manage: id → { name, hash } (from the home machines that are connected) */
function envRegistry() {
  const reg = new Map();
  for (const m of machines.values()) {
    if (m.env !== HOME || !Array.isArray(m.envs)) continue;
    for (const e of m.envs) if (e && typeof e.id === "string" && /^[a-z0-9][a-z0-9-]{1,29}$/.test(e.id) && e.id !== HOME && /^[0-9a-f]{64}$/.test(String(e.hash))) reg.set(e.id, { name: String(e.name || e.id).slice(0, 60).replace(/[<>&"]/g, ""), hash: String(e.hash) });
  }
  return reg;
}
const homeUp = () => [...machines.values()].some((m) => m.env === HOME && m.ws.readyState === 1);
/** an environment machine whose key the owner replaced, or whose environment they removed, is let go */
function dropUnvouched() {
  if (!homeUp()) return; // nobody to vouch either way: wait
  const reg = envRegistry();
  for (const m of machines.values()) if (m.env !== HOME && (!reg.has(m.env) || reg.get(m.env).hash !== m.hash)) m.ws.close(4003, "this environment's key is no longer accepted");
}
const homeMachines = () => [...machines.values()].filter((m) => m.env === HOME);
/** request id → { res, timer, host } */
const pending = new Map();

// ─── machine to machine (rule 67): heartbeats and peer requests between machines of ONE network ───

/** A heartbeat as passed on: plain fields only, size-capped (it is the machines' own data, held in memory only). */
function cleanNode(n) {
  if (!n || typeof n !== "object" || typeof n.host !== "string") return null;
  const t = JSON.stringify(n);
  return t.length <= 16_000 ? JSON.parse(t) : null;
}
/** Tell every connected machine of a network which of its machines are here, with their latest heartbeat. */
function tellNodes(env) {
  const here = [...machines.values()].filter((m) => m.env === env && m.ws.readyState === 1);
  const list = here.filter((m) => m.node).map((m) => ({ host: m.host, label: m.label, node: m.node, at: m.beatAt }));
  const msg = JSON.stringify({ t: "nodes", list });
  for (const m of here) m.ws.send(msg);
}
/** peer request id (as sent to the target) → { origin ws, oid, target key, timer } */
const peerWaits = new Map();
/** setup-code check id → resolve */
const setupWaits = new Map();

function activeMachine(env = HOME, needPeople = false) {
  const up = [...machines.values()].filter((m) => m.env === env && m.ws.readyState === 1 && m.mode !== "off" && (!needPeople || m.people));
  return up.filter((m) => m.master).sort((a, b) => b.at - a.at)[0] || up.sort((a, b) => a.since - b.since)[0] || null;
}
/**
 * Rule 283: every release restarts this front, and then one machine after the other. For a few seconds nobody is connected:
 * what is asked just then waits for a machine instead of failing. Only while one is likely to come: soon after this front
 * started, or after the network's last machine left.
 */
const SOON_MS = 90_000;
const HOLD_MS = Math.min(60_000, Number(process.env.MC_FRONT_HOLD_MS) || 25_000);
/** how long after the first of the owner's machines the networks it knows are taken as all of them */
const SETTLE_MS = Math.min(3_000, HOLD_MS);
const STARTED_AT = Date.now();
const lastGone = new Map(); // network → when its last machine left
const comingBack = (env) => Date.now() - Math.max(STARTED_AT, lastGone.get(env) ?? 0) < SOON_MS;
/** What `pick` finds, now or within HOLD_MS; null when nobody comes, or `gone()` says nobody waits for it any more. */
async function whenThere(pick, env = () => HOME, gone = () => false) {
  for (const end = Date.now() + HOLD_MS; ; ) {
    const m = pick();
    if (m) return m;
    if (Date.now() >= end || gone() || !comingBack(env())) return null;
    await new Promise((r) => setTimeout(r, 250));
  }
}
/** passkey ids the owner removed on some machine: never accepted again, and every machine is told */
const revoked = new Set();
function noteRevoked(ids) {
  const fresh = (Array.isArray(ids) ? ids : []).filter((x) => typeof x === "string" && !revoked.has(x)).slice(0, 50);
  if (!fresh.length) return;
  for (const id of fresh) revoked.add(id);
  for (const m of homeMachines()) {
    m.passkeys = (m.passkeys || []).filter((p) => !revoked.has(p.id));
    if (m.ws.readyState === 1) m.ws.send(JSON.stringify({ t: "revoke", ids: [...revoked].slice(-50) }));
  }
}
function allPasskeys() {
  const byId = new Map();
  for (const m of homeMachines())
    for (const p of m.passkeys || []) {
      if (!p || !p.id || !p.publicKey || revoked.has(p.id)) continue;
      // a passkey that belongs to a person stays that person's, whichever machine's copy is read last
      const prev = byId.get(p.id);
      const person = personOk(m.people ? p.person : undefined) || prev?.person;
      byId.set(p.id, person ? { ...p, person } : { ...p, person: undefined });
    }
  return [...byId.values()];
}
/**
 * A person's passkey goes only to machines that know about people (`people` in their hello): an older version
 * would store it without its owner's name, and the next sign-in with it would count as the owner's.
 */
const passkeysFor = (m, list) => (m.people ? list : list.filter((p) => !p.person));
function tellPasskeys(list) {
  for (const m of homeMachines()) {
    const mine = passkeysFor(m, list);
    if (m.ws.readyState === 1 && mine.length) m.ws.send(JSON.stringify({ t: "passkeys", list: mine }));
  }
}

/** rule 366: how much of a clip may wait here for its browser before the machine is asked to hold on */
const HOLD_OVER = 1_500_000;
const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
wss.on("connection", (ws) => {
  let me = null;
  const late = setTimeout(() => !me && ws.close(4001, "no hello"), 8000);
  ws.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!me) {
      if (m.t !== "hello" || typeof m.host !== "string") return ws.close(4003, "wrong key");
      // the owner's own machine (relay key), or an environment's, vouched for by a home machine
      let env = null, hash = null;
      if (safeEq(m.key || "", RELAY_KEY)) env = HOME;
      else {
        const k = ENV_KEY_RE.exec(String(m.key || ""));
        const reg = k && k[1] !== HOME ? envRegistry().get(k[1]) : null;
        if (reg && safeEq(sha256(m.key), reg.hash)) [env, hash] = [k[1], reg.hash];
      }
      if (!env) return ws.close(4003, homeUp() ? "wrong key" : "wrong key, or none of the managing fleet's machines is connected yet");
      clearTimeout(late);
      const key = `${env}|${m.host.slice(0, 80)}`;
      const old = machines.get(key);
      if (old && old.ws !== ws) old.ws.close(4000, "replaced by a newer connection");
      const home = env === HOME;
      me = { ws, key, env, hash, host: m.host.slice(0, 80), label: String(m.label || m.host).slice(0, 80), master: m.master === true, mode: m.mode === "view" ? "view" : "full", people: home && m.people === 1, passkeys: home && Array.isArray(m.passkeys) ? m.passkeys : [], envs: home && Array.isArray(m.envs) ? m.envs.slice(0, 50) : undefined, connector: m.connector === 1, cEpoch: home ? epochOf(m.connectorEpoch) : 0, at: Date.now(), since: Date.now() };
      machines.set(key, me);
      console.log(`[front] ${me.label} connected${home ? "" : ` (environment ${env})`}${me.master ? " (master)" : ""}`);
      if (!home) return;
      noteName(m.name);
      if ("network" in m) noteNet(m.network);
      noteRevoked(m.revoked);
      dropUnvouched();
      if (revoked.size) ws.send(JSON.stringify({ t: "revoke", ids: [...revoked].slice(-50) }));
      // a machine that joins later learns the passkeys the others hold
      const all = passkeysFor(me, allPasskeys());
      if (all.length > me.passkeys.length) ws.send(JSON.stringify({ t: "passkeys", list: all }));
      return;
    }
    me.at = Date.now();
    if (m.t === "beat") {
      const node = cleanNode(m.node);
      if (!node || node.host !== me.host) return;
      me.node = node;
      me.beatAt = Date.now();
      return tellNodes(me.env);
    }
    // a machine asks another machine of ITS network for a peer endpoint; the answer comes back in one piece
    if (m.t === "preq") {
      const back = (status, body) => ws.readyState === 1 && ws.send(JSON.stringify({ t: "pres", id: m.id, status, body }));
      const to = String(m.to || "").toLowerCase();
      if (typeof m.path !== "string" || !m.path.startsWith("/peer/") || m.path.length > 600 || m.path.includes("..") || m.path.startsWith("/peer/web-front") || !["GET", "POST"].includes(m.method)) return back(400, { error: "not a peer request" });
      const target = [...machines.values()].find((x) => x.env === me.env && x.host.toLowerCase() === to && x.ws.readyState === 1);
      if (!target || target === me) return back(503, { error: `${m.to} isn't connected to the web front` });
      const id = crypto.randomBytes(12).toString("hex");
      const w = { origin: ws, oid: m.id, target: target.key, timer: setTimeout(() => {
        if (peerWaits.get(id) === w) {
          peerWaits.delete(id);
          back(504, { error: `${target.label} took too long to answer` });
        }
      }, 120_000) };
      peerWaits.set(id, w);
      target.ws.send(JSON.stringify({ t: "preq", id, from: me.host, method: m.method, path: m.path, body: m.body ?? null }));
      return;
    }
    if (m.t === "pres") {
      const w = peerWaits.get(m.id);
      if (!w || w.target !== me.key) return;
      clearTimeout(w.timer);
      peerWaits.delete(m.id);
      if (w.origin.readyState === 1) w.origin.send(JSON.stringify({ t: "pres", id: w.oid, status: Number(m.status) || 502, body: m.body ?? null }));
      return;
    }
    if (m.t === "status") {
      me.master = m.master === true;
      me.mode = m.mode === "view" ? "view" : m.mode === "off" ? "off" : "full";
      if ("connector" in m) me.connector = m.connector === 1; // managed networks too (rule 162)
      if (me.env !== HOME) return;
      if (Array.isArray(m.passkeys)) me.passkeys = m.passkeys;
      if (Array.isArray(m.envs)) me.envs = m.envs.slice(0, 50);
      if ("connectorEpoch" in m) me.cEpoch = epochOf(m.connectorEpoch);
      if ("connector" in m) me.connector = m.connector === 1;
      noteName(m.name);
      if ("network" in m) noteNet(m.network);
      noteRevoked(m.revoked);
      dropUnvouched();
      return;
    }
    // a home machine asks which environments have machines here
    if (m.t === "envstatus" && me.env === HOME) {
      const list = [...envRegistry().keys()].map((id) => ({ id, machines: [...machines.values()].filter((x) => x.env === id && x.ws.readyState === 1).length, active: activeMachine(id)?.label ?? null }));
      return ws.send(JSON.stringify({ t: "envstatus", id: m.id, list }));
    }
    // a home machine asks an environment for a GET (its reports); the answer comes back in pieces
    if (m.t === "ereq" && me.env === HOME) {
      const back = (f) => ws.readyState === 1 && ws.send(JSON.stringify({ t: "eres", id: m.id, ...f }));
      const env = String(m.env || "");
      if (!envRegistry().has(env)) return back({ k: "err", message: "not an environment this fleet manages" });
      if (m.method !== "GET" || typeof m.path !== "string" || !m.path.startsWith("/api/") || m.path.length > 400 || m.path.includes("..")) return back({ k: "err", message: "only reading is allowed" });
      const target = activeMachine(env);
      if (!target) return back({ k: "err", message: "none of its machines is connected to the web front" });
      const id = crypto.randomBytes(12).toString("hex");
      const p = { origin: ws, oid: m.id, host: target.key, started: false, timer: setTimeout(() => {
        if (pending.get(id) === p) {
          pending.delete(id);
          back({ k: "err", message: `${target.label} took too long to answer` });
        }
      }, 100_000) };
      pending.set(id, p);
      target.ws.send(JSON.stringify({ t: "req", id, method: "GET", path: m.path, ctype: "", accept: "application/json", body: "" }));
      return;
    }
    if (m.t === "setup-result") {
      const done = setupWaits.get(m.id);
      if (done) done({ ok: m.ok === true, host: me.host });
      return;
    }
    const p = pending.get(m.id);
    if (!p || p.host !== me.key) return;
    if (p.origin) {
      // the answer to a home machine's request: passed back to it as it comes
      const back = (f) => p.origin.readyState === 1 && p.origin.send(JSON.stringify({ t: "eres", id: p.oid, ...f }));
      if (m.t === "head") back({ k: "head", status: Number(m.status) || 502 });
      else if (m.t === "chunk") back({ k: "chunk", data: String(m.data || "") });
      else if (m.t === "end" || m.t === "err") {
        clearTimeout(p.timer);
        pending.delete(m.id);
        back(m.t === "end" ? { k: "end" } : { k: "err", message: String(m.message || "").slice(0, 200) });
      }
      return;
    }
    if (m.t === "head") {
      clearTimeout(p.timer);
      const headers = { "x-mc-machine": encodeURIComponent(me.label) };
      for (const h of ["content-type", "cache-control", "content-disposition"]) if (m.headers && typeof m.headers[h] === "string") headers[h] = m.headers[h];
      if (!headers["cache-control"]) headers["cache-control"] = "no-store";
      // rule 366: a clip or another file, in the part the browser asked for; its length is known, so a player can jump in it
      if (m.headers && m.headers["accept-ranges"] === "bytes") {
        p.parts = true;
        for (const h of ["accept-ranges", "content-range", "content-length", "etag", "last-modified"]) if (typeof m.headers[h] === "string") headers[h] = m.headers[h];
      }
      // Rule 258: lists and threads are text of up to a megabyte and shrink to about a tenth; the host sends what it is given.
      // Rule 266: a machine that was told `gz` packs them itself, so they leave its house small too; passed on as they are.
      if (p.gzip && m.headers && m.headers["content-encoding"] === "gzip") {
        headers["content-encoding"] = "gzip";
        headers.vary = "accept-encoding";
      } else if (p.gzip && /^application\/json\b/.test(headers["content-type"] || "")) {
        headers["content-encoding"] = "gzip";
        headers.vary = "accept-encoding";
        p.zip = zlib.createGzip({ level: 5 });
        p.zip.pipe(p.res);
        p.zip.on("error", () => p.res.destroy());
      }
      p.res.writeHead(Number(m.status) || 502, headers);
      p.started = true;
    } else if (m.t === "chunk" && p.started) {
      (p.zip ?? p.res).write(Buffer.from(String(m.data || ""), "base64"));
      // whoever pauses a clip takes no more of it: the machine waits too, or all of it would pile up here
      if (p.parts && !p.held && p.res.writableLength > HOLD_OVER) {
        p.held = true;
        const tell = (t) => ws.readyState === 1 && ws.send(JSON.stringify({ t, id: m.id }));
        tell("hold");
        p.res.once("drain", () => {
          p.held = false;
          tell("go");
        });
      }
    }
    else if (m.t === "end") {
      (p.zip ?? p.res).end();
      pending.delete(m.id);
    } else if (m.t === "err") {
      clearTimeout(p.timer);
      if (!p.started) json(p.res, 502, { error: `${me.label} couldn't answer: ${String(m.message || "").slice(0, 200)}` });
      else if (p.parts) p.res.destroy(); // a part that broke off: the browser must not take it for all of it
      else (p.zip ?? p.res).end();
      pending.delete(m.id);
    }
  });
  ws.on("close", () => {
    clearTimeout(late);
    if (!me) return;
    if (machines.get(me.key) === me) machines.delete(me.key);
    if (!activeMachine(me.env)) lastGone.set(me.env, Date.now());
    console.log(`[front] ${me.label} disconnected`);
    tellNodes(me.env);
    for (const [id, w] of peerWaits) {
      if (w.target !== me.key && w.origin !== me.ws) continue;
      clearTimeout(w.timer);
      if (w.origin !== me.ws && w.origin.readyState === 1) w.origin.send(JSON.stringify({ t: "pres", id: w.oid, status: 503, body: { error: `${me.label} went away before answering` } }));
      peerWaits.delete(id);
    }
    for (const [id, p] of pending) {
      if (p.host !== me.key && p.origin !== me.ws) continue;
      clearTimeout(p.timer);
      if (p.origin) {
        if (p.origin !== me.ws && p.origin.readyState === 1) p.origin.send(JSON.stringify({ t: "eres", id: p.oid, k: "err", message: `${me.label} went away before answering` }));
      } else if (!p.started && p.again) {
        // only reading: asked again, of whoever is there next
        pending.delete(id);
        void p.again();
        continue;
      } else if (!p.started) json(p.res, 502, { error: `${me.label} went away before answering. Try again.` });
      else if (p.parts) p.res.destroy();
      else (p.zip ?? p.res).end();
      pending.delete(id);
    }
  });
});

/** Rule 258: a signed-out link comes back after the sign-in. The page asked for goes along in the fragment, which stays in
 *  the browser; login.html takes only a page of this site. */
function toSignIn(req, res) {
  const page = req.method === "GET" && /text\/html/.test(String(req.headers.accept || "")) && !String(req.url).startsWith("/_next/") ? String(req.url) : "/";
  res.writeHead(302, { location: `/_front/login${page !== "/" && page.length <= 900 ? `#next=${encodeURIComponent(page)}` : ""}`, "cache-control": "no-store" });
  res.end();
}
/** the environment the signed-in owner picked (cookie mcenv), if it is still one of theirs; else home */
function envOf(req) {
  // an assistant's sign-in works on the owner's own network only: other networks don't know them
  if (sessionOf(req)?.person) return HOME;
  const v = cookies(req).mcenv;
  return v && v !== HOME && envRegistry().has(v) ? v : HOME;
}
/** The network a request names: in x-mc-net, or, for a picture or a file the browser fetches by its address, in there. */
function namedNet(req) {
  const inside = () => (req.method === "GET" && /[?&]mc-net=/.test(String(req.url)) ? new URL(req.url, "http://x").searchParams.get("mc-net") ?? undefined : undefined);
  return req.headers["x-mc-net"] ?? inside();
}
/** The network one request is for: the one the page names in x-mc-net (rule 217: Update every network asks each of
 *  them without switching), else the one the owner picked. Null = it names one that isn't the owner's, or isn't theirs
 *  to name: never answered by another network instead. A page of another site can't send that header. */
function netOf(req) {
  const named = namedNet(req);
  if (named === undefined) return envOf(req);
  if (named === HOME) return HOME;
  return !sessionOf(req)?.person && envRegistry().has(named) ? named : null;
}
function whosePage(req) {
  const env = netOf(req) ?? envOf(req);
  return { env, person: sessionOf(req)?.person ?? "owner", ...(env !== HOME && env !== envOf(req) && !activeMachine(env) ? { away: true } : {}) };
}
/** Right after a start the networks of the owner aren't known yet: a page of one of them must not be answered by another. */
function netUnsure(req) {
  const v = namedNet(req) ?? cookies(req).mcenv;
  return Boolean(v) && v !== HOME && !sessionOf(req)?.person && !envRegistry().has(v) && comingBack(HOME) && !homeMachines().some((m) => Date.now() - m.since > SETTLE_MS);
}
async function relay(req, res, url) {
  const sess = sessionOf(req);
  const person = sess?.person;
  // a page that somebody else left open here: what they typed doesn't go out under this name
  const who = req.headers["x-mc-who"];
  if (who && who !== (person ?? "owner")) return json(res, 401, { error: "Somebody else is signed in at this browser now. Load the page again." });
  // a person's request goes only to a machine that will apply their role (an older version would not)
  const asPerson = Boolean(person);
  let env = null;
  let left = false;
  res.on("close", () => (left = true));
  // looked up anew each time: machines and networks come and go while it waits (rule 283)
  const pick = () => {
    env = netOf(req);
    return env && !netUnsure(req) ? activeMachine(env, asPerson) : null;
  };
  const there = () => whenThere(pick, () => env || HOME, () => left || (asPerson && Boolean(env && activeMachine(env))));
  const nobody = () => {
    if (!env) return json(res, 404, { error: "Not one of your networks (or none of your own machines is connected to vouch for it)." });
    if (asPerson && activeMachine(env)) return json(res, 503, { error: "The machines that are connected right now run an older version that can't check your role. Ask the owner to update them." });
    return json(res, 503, { error: env === HOME ? "None of your machines is connected to the web front right now." : `None of ${envRegistry().get(env)?.name || env}'s machines is connected to the web front right now.` });
  };
  let m = await there();
  if (left) return;
  if (!m) return nobody();
  let body;
  try {
    body = req.method === "GET" || req.method === "HEAD" ? null : await readBody(req);
  } catch (e) {
    return json(res, e.status || 400, { error: "That request is too large for the web front." });
  }
  // a changing request must come from this site's own pages
  if (body !== null) {
    const o = req.headers.origin;
    if (o && o !== originOf(req)) return json(res, 403, { error: "bad origin" });
    m = await there(); // reading it may have taken a while
    if (left) return;
    if (!m) return nobody();
  }
  const send = (to) => {
    const id = crypto.randomBytes(12).toString("hex");
    const p = { res, host: to.key, started: false, gzip: req.method !== "HEAD" && /\bgzip\b/.test(String(req.headers["accept-encoding"] || "")), timer: setTimeout(() => {
      if (pending.get(id) === p && !p.started) {
        pending.delete(id);
        json(res, 504, { error: `${to.label} took too long to answer.` });
      }
    }, 150_000) };
    // reading a second time does no harm; a change may have been made already, so it is never sent twice
    if (body === null)
      p.again = async () => {
        const next = await there();
        if (left || res.headersSent) return;
        if (next) send(next);
        else nobody();
      };
    pending.set(id, p);
    res.on("close", () => {
      if (pending.get(id) === p) {
        pending.delete(id);
        clearTimeout(p.timer);
        if (to.ws.readyState === 1) to.ws.send(JSON.stringify({ t: "abort", id }));
      }
    });
    to.ws.send(JSON.stringify({ t: "req", id, method: req.method, path: url.pathname + url.search, ctype: req.headers["content-type"] || "", accept: req.headers.accept || "", ...(req.headers.range ? { range: String(req.headers.range) } : {}), ...(req.headers["if-range"] ? { ifr: String(req.headers["if-range"]) } : {}), ...(req.headers["if-none-match"] ? { ifn: String(req.headers["if-none-match"]) } : {}), ...(p.gzip ? { gz: 1 } : {}), body: body && body.length ? body.toString("base64") : "", ...(person ? { person } : {}), ...(sess?.authAt ? { authAt: sess.authAt } : {}) }));
  };
  send(m);
}

// ─── the Claude connector (rule 142, front/connector.mjs) ───
const epochOf = (v) => (Number.isInteger(v) && v >= 0 && v < 1e9 ? v : 0);
/** the highest "Sign Claude out" count the owner's connected machines report: tokens from before it are void */
const connectorEpoch = () => Math.max(0, ...homeMachines().filter((m) => m.ws.readyState === 1).map((m) => m.cEpoch || 0));
/** The owner's networks for the connector (rule 162): their own, and every managed one a home machine vouches for. */
function connectorNetworks() {
  const count = (env) => [...machines.values()].filter((m) => m.env === env && m.ws.readyState === 1);
  const row = (id, name) => {
    const up = count(id);
    const m = activeMachine(id);
    return { id, name, own: id === HOME, machines: up.map((x) => ({ host: x.host, label: x.label, master: x.master, connector: x.connector === true })), answeredBy: m ? m.label : null };
  };
  return [row(HOME, homeName()), ...[...envRegistry()].map(([id, e]) => row(id, e.name))];
}
/** "home", an environment id, or its name: the network a connector request is for. Null = not one of the owner's. */
function connectorNet(net) {
  const want = String(net ?? "").trim().toLowerCase();
  if (!want || want === HOME || want === homeName().toLowerCase()) return HOME;
  for (const [id, e] of envRegistry()) if (id === want || e.name.toLowerCase() === want) return id;
  return null;
}
/** One request to the owner's machine for a connector tool, answered in one piece. Only a machine that says it checks
 *  connector requests itself (`connector` in its hello) is used: an older one would treat it as the owner's own page.
 *  `net` picks the network (rule 162): that network's master, else its longest-connected machine, applies its OWN rules. */
async function machineCall(method, path, bodyObj, net, still = () => true, once = false) {
  let env = connectorNet(net);
  const ready = () => {
    env = connectorNet(net);
    return Boolean(env) && [...machines.values()].some((m) => m.env === env && m.ws.readyState === 1 && m.connector && m.mode !== "off");
  };
  await whenThere(ready, () => env || HOME);
  if (!still()) return Promise.reject(new Error("this sign-in was ended in Daedalus: connect Daedalus again in Claude"));
  if (!env) return Promise.reject(new Error(`there is no network called "${String(net).slice(0, 40)}" (daedalus_networks lists them)`));
  const all = [...machines.values()].filter((m) => m.env === env);
  const up = all.filter((m) => m.ws.readyState === 1 && m.connector && m.mode !== "off");
  const m = up.find((x) => x.master) || up.sort((a, b) => a.since - b.since)[0];
  const where = env === HOME ? "your" : `the ${envRegistry().get(env)?.name ?? env} network's`;
  if (!m) return Promise.reject(new Error(all.length ? `${where} machines connected right now run an older version of Daedalus, or have the Claude connector switched off` : `none of ${where} machines is connected to the web front right now`));
  return new Promise((resolve, reject) => {
    const chunks = [];
    let status = 502;
    let cap;
    const res = { headersSent: false, writeHead(st) { status = st; this.headersSent = true; }, write(b) { chunks.push(Buffer.from(b)); }, end(b) { if (b) chunks.push(Buffer.from(b)); clearTimeout(cap); resolve({ status, text: Buffer.concat(chunks).toString("utf8") }); }, setHeader() {}, on() {} };
    const id = crypto.randomBytes(12).toString("hex");
    // reading only (an op "get" is one): asked again when the machine left before it answered
    const reads = method === "GET" || bodyObj?.op === "get";
    const again = () => {
      clearTimeout(cap);
      machineCall(method, path, bodyObj, net, still, true).then(resolve, reject);
    };
    const p = { res, host: m.key, started: false, again: reads && !once ? again : undefined, timer: setTimeout(() => {
      if (pending.get(id) === p && !p.started) {
        pending.delete(id);
        reject(new Error(`${m.label} took too long to answer`));
      }
    }, 150_000) };
    cap = setTimeout(() => {
      if (pending.get(id) === p) {
        pending.delete(id);
        if (m.ws.readyState === 1) m.ws.send(JSON.stringify({ t: "abort", id }));
        reject(new Error(`${m.label} took too long to answer`));
      }
    }, 290_000);
    pending.set(id, p);
    const body = bodyObj === undefined ? "" : Buffer.from(JSON.stringify(bodyObj)).toString("base64");
    m.ws.send(JSON.stringify({ t: "req", id, method, path, ctype: body ? "application/json" : "", accept: "application/json", body, connector: true }));
  });
}
/** is one of the owner's own machines connected, or here within a few seconds? Only they know which sign-ins are void */
const homeThere = async () => Boolean(await whenThere(homeUp));
const connector = makeConnector({ secret: SESSION_SECRET, json, readBody, sessionOf, originOf, limited, ipOf, epoch: connectorEpoch, homeThere, machineCall, networks: connectorNetworks });

// ─── sign-in (passkeys) ───
const challenges = new Map(); // temp id → { challenge, exp, register?: true }
function newChallenge(req, res, challenge, extra = {}) {
  const tid = crypto.randomBytes(16).toString("hex");
  challenges.set(tid, { challenge, exp: Date.now() + 5 * 60e3, ...extra });
  if (challenges.size > 2000) for (const [k, v] of challenges) if (v.exp < Date.now()) challenges.delete(k);
  return cookieLine(req, "mcfc", tid, 300);
}
function takeChallenge(req) {
  const tid = cookies(req).mcfc;
  const c = tid && challenges.get(tid);
  if (tid) challenges.delete(tid);
  return c && c.exp > Date.now() ? c : null;
}
function askSetup(code) {
  // every connected machine is asked; the one that issued the code says yes (once)
  const up = homeMachines().filter((m) => m.ws.readyState === 1);
  if (!up.length) return Promise.resolve(null);
  return new Promise((resolve) => {
    let left = up.length, ok = false, person;
    const ids = [];
    const finish = () => {
      for (const i of ids) setupWaits.delete(i);
      // null = no machine knows the code; else who the code was made for (undefined = the owner)
      resolve(ok ? { person } : null);
    };
    const timer = setTimeout(finish, 8000);
    for (const m of up) {
      const id = crypto.randomBytes(8).toString("hex");
      ids.push(id);
      setupWaits.set(id, (r) => {
        if (r.ok) {
          ok = true;
          person = personOk(r.person);
        }
        if (--left <= 0 || ok) {
          clearTimeout(timer);
          finish();
        }
      });
      m.ws.send(JSON.stringify({ t: "setup", id, code }));
    }
  });
}

let builtCache; // the stamp scripts/stamp-build.mjs wrote when this deploy was built; read once, it cannot change under a running front
function frontBuild() {
  if (builtCache !== undefined) return builtCache;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, ".next", "mc-build.json"), "utf8"));
    // the host builds from a copy without git, so the stamp may have no commit: the host's own variable names it
    const commit = String(j.commit || process.env.RAILWAY_GIT_COMMIT_SHA || "").replace(/[^0-9a-f]/gi, "").slice(0, 40);
    builtCache = { commit, short: commit.slice(0, 7), builtAt: Number(j.builtAt) || 0, startedAt: STARTED_AT };
  } catch {
    builtCache = null; // no stamp (a test without the pages): the pages then say nothing
  }
  return builtCache;
}

async function frontApi(req, res, url) {
  const name = url.pathname.replace("/_front/api/", "");
  const body = req.method === "POST" ? JSON.parse((await readBody(req, 200_000)).toString("utf8") || "{}") : {};
  if (req.method === "POST" && req.headers.origin && req.headers.origin !== originOf(req)) return json(res, 403, { error: "bad origin" });
  const rpID = rpIdOf(req), origin = originOf(req);

  // Which build of the pages this front serves, for the pages themselves (rule 90): the front is redeployed on
  // every push, and an open page reloads when a new process serves a different build. Same shape as a machine's
  // GET /api/build. Signed-in only: which commit an internet-facing server runs is nobody else's business.
  if (name === "build") {
    if (!hasSession(req)) return json(res, 401, { error: "sign in" });
    const b = frontBuild();
    return json(res, 200, { running: b, disk: b ? { commit: b.commit, short: b.short, builtAt: b.builtAt } : null, update: null });
  }
  // `env`: whose page this is, which it names in all it asks from then on (rule 320): the network its tab was on before (x-mc-net), else the
  // picked one. Right after a start the networks aren't all known yet; then nothing is said, and the page asks again.
  // `away`: that network has no machine connected, and as another one is picked the page was opened all the same (see offlinePage).
  if (name === "state") return json(res, 200, { signedIn: hasSession(req), machines: homeMachines().length, hasPasskey: allPasskeys().length > 0, name: appName, ...(hasSession(req) && !netUnsure(req) ? whosePage(req) : {}) });
  if (name === "status") {
    if (!hasSession(req)) return json(res, 401, { error: "sign in" });
    const env = netOf(req) ?? envOf(req);
    const a = activeMachine(env);
    const reg = envRegistry();
    const envs = [{ id: HOME, name: homeName() }, ...[...reg].map(([id, e]) => ({ id, name: e.name }))].map((e) => ({ ...e, machines: [...machines.values()].filter((m) => m.env === e.id && m.ws.readyState === 1).length }));
    const who = sessionOf(req)?.person;
    if (who) return json(res, 200, { env: HOME, envName: homeName(), envs: [], person: who, active: a ? a.label : null, machines: [...machines.values()].filter((m) => m.env === HOME).map((m) => ({ label: m.label, master: m.master, mode: m.mode })) });
    return json(res, 200, { env, envName: env === HOME ? homeName() : reg.get(env)?.name ?? env, envs, active: a ? a.label : null, machines: [...machines.values()].filter((m) => m.env === env).map((m) => ({ label: m.label, master: m.master, mode: m.mode })) });
  }
  if (name === "env") {
    if (!hasSession(req)) return json(res, 401, { error: "sign in" });
    if (sessionOf(req)?.person) return json(res, 403, { error: "Other networks are the owner's to open." });
    const want = String(body.env || HOME);
    if (want !== HOME && !envRegistry().has(want)) return json(res, 404, { error: "Not one of your networks (or none of your own machines is connected to vouch for it)." });
    return json(res, 200, { ok: true, env: want }, { "set-cookie": cookieLine(req, "mcenv", want, 30 * 86400) });
  }
  if (name === "logout") return json(res, 200, { ok: true }, { "set-cookie": cookieLine(req, "mcf", "", 0) });

  if (name === "login-options") {
    if (limited(`login:${ipOf(req)}`, 30)) return json(res, 429, { error: "Too many tries. Wait a few minutes." });
    await homeThere();
    const keys = allPasskeys();
    if (!homeMachines().length) return json(res, 503, { error: "None of your machines is connected, so sign-in isn't possible right now." });
    if (!keys.length) return json(res, 409, { error: `No passkey is registered yet. Use a setup code from ${appName} on one of your machines.` });
    const options = await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: keys.map((k) => ({ id: k.id, transports: k.transports })) });
    return json(res, 200, options, { "set-cookie": newChallenge(req, res, options.challenge) });
  }
  if (name === "login-verify") {
    const c = takeChallenge(req);
    if (!c) return json(res, 400, { error: "That sign-in expired. Try again." });
    const key = allPasskeys().find((k) => k.id === body?.id);
    if (!key) return json(res, 400, { error: "That passkey isn't registered here." });
    let v;
    try {
      v = await verifyAuthenticationResponse({ response: body, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true, credential: { id: key.id, publicKey: Buffer.from(key.publicKey, "base64url"), counter: key.counter || 0, transports: key.transports } });
    } catch (e) {
      return json(res, 400, { error: `Sign-in failed: ${String(e.message).slice(0, 120)}` });
    }
    if (!v.verified) return json(res, 400, { error: "Sign-in failed." });
    if (v.authenticationInfo.newCounter > (key.counter || 0)) tellPasskeys([{ ...key, counter: v.authenticationInfo.newCounter }]);
    return json(res, 200, { ok: true }, { "set-cookie": cookieLine(req, "mcf", makeSession(key.person, Date.now()), SESSION_DAYS * 86400) });
  }
  if (name === "register-options") {
    // a new passkey needs a setup code from one of the machines, or an existing sign-in. A code made for a
    // person makes that person's passkey; someone already signed in adds a passkey for themselves only.
    let person = sessionOf(req)?.person;
    if (!hasSession(req)) {
      if (limited(`setup:${ipOf(req)}`, 8)) return json(res, 429, { error: "Too many tries. Wait a few minutes." });
      const code = String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      const claimed = code.length === 8 ? await askSetup(code) : null;
      if (!claimed) return json(res, 403, { error: `That setup code isn't right, or it has expired. Ask for a new one (${appName}: Fleet, Web front or People).` });
      person = claimed.person;
    }
    const options = await generateRegistrationOptions({ rpName: appName, rpID, userName: person || "owner", userDisplayName: person || "Owner", attestationType: "none", excludeCredentials: allPasskeys().map((k) => ({ id: k.id, transports: k.transports })), authenticatorSelection: { residentKey: "preferred", userVerification: "required" } });
    return json(res, 200, options, { "set-cookie": newChallenge(req, res, options.challenge, { register: true, name: String(body.name || "").slice(0, 60), person }) });
  }
  if (name === "register-verify") {
    const c = takeChallenge(req);
    if (!c || !c.register) return json(res, 400, { error: "That setup expired. Start again." });
    let v;
    try {
      v = await verifyRegistrationResponse({ response: body, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
    } catch (e) {
      return json(res, 400, { error: `Couldn't register that passkey: ${String(e.message).slice(0, 120)}` });
    }
    if (!v.verified || !v.registrationInfo) return json(res, 400, { error: "Couldn't register that passkey." });
    const cred = v.registrationInfo.credential;
    const who = personOk(c.person);
    const pk = { id: cred.id, publicKey: b64u(cred.publicKey), counter: cred.counter || 0, transports: body?.response?.transports, name: c.name || "Passkey", addedAt: Date.now(), ...(who ? { person: who } : {}) };
    for (const m of homeMachines()) m.passkeys = [...(m.passkeys || []).filter((p) => p.id !== pk.id), pk];
    tellPasskeys([pk]);
    return json(res, 200, { ok: true }, { "set-cookie": cookieLine(req, "mcf", makeSession(who, Date.now()), SESSION_DAYS * 86400) });
  }
  return json(res, 404, { error: "not found" });
}

const LOGIN = fs.readFileSync(path.join(here, "login.html"), "utf8");
const WEBAUTHN_JS = fs.readFileSync(path.join(here, "node_modules", "@simplewebauthn", "browser", "dist", "bundle", "index.umd.min.js"));
const SECURITY = { "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "same-origin", "strict-transport-security": "max-age=31536000" };

// ─── the pages (the same build the machines run), never its API routes ───
let handle = null;
if (!NO_NEXT) {
  process.env.MC_NO_BACKGROUND = "1"; // no scheduler, no daemons: this host runs nothing of the fleet's
  process.env.MC_FRONT = "1";
  const next = (await import("next")).default;
  const app = next({ dev: false, dir: root, hostname: "0.0.0.0", port: PORT });
  await app.prepare();
  handle = app.getRequestHandler();
}

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Shown instead of the app while the chosen network has no machine connected. */
function offlinePage(name, id) {
  const n = esc(name), home = esc(homeName());
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${n} isn't connected</title>
<style>body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f7f6fb;color:#1c1830;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
@media (prefers-color-scheme:dark){body{background:#14121c;color:#ece9f7}.card{background:#1d1a28!important;border-color:#2e2a3d!important}.ghost{color:#ece9f7!important;border-color:#3a3550!important}}
.card{max-width:30rem;background:#fff;border:1px solid #e4e1ee;border-radius:14px;padding:24px}h1{font-size:19px;margin:0 0 8px}p{margin:0 0 12px;color:inherit;opacity:.85}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}button{font:inherit;font-weight:600;border-radius:9px;padding:9px 14px;cursor:pointer;border:1px solid #6d28d9;background:#6d28d9;color:#fff}.ghost{background:transparent;color:#1c1830;border-color:#d6d2e4}</style></head>
<body><div class="card"><h1>${n} isn't connected yet</h1>
<p>None of ${n}'s machines is connected to this web front, so there is nothing to show yet.</p>
<p>To connect it: on one of ${n}'s machines open <b>Fleet &rarr; Web front</b>, paste this web front's address and the ${n} key (Networks &rarr; New key on one of your machines), then press <b>Connect</b>. This page opens its app by itself once it is connected.</p>
<div class="row"><button id="home">Back to ${home}</button><button class="ghost" id="again">Try again</button></div></div>
<script>
document.getElementById("home").onclick=function(){fetch("/_front/api/env",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({env:"home"})}).then(function(){try{sessionStorage.setItem("mc-net","home")}catch(e){}location.assign("/")})};
document.getElementById("again").onclick=function(){location.reload()};
// loaded again in a tab that belongs to another network, while a new one was picked elsewhere (rule 320): back to its own, which its address
// names; the picked one stays as it is, it is every tab's
try{var was=sessionStorage.getItem("mc-net"),nav=performance.getEntriesByType("navigation")[0],to=new URL(location.href),q=to.searchParams;
if((nav&&nav.redirectCount)||q.get("mc-net")===${JSON.stringify(id)})sessionStorage.setItem("mc-net",${JSON.stringify(id)});
else if(was&&was!==${JSON.stringify(id)}&&!q.has("mc-net")){q.set("mc-net",was);location.replace(to)}}catch(e){}
setTimeout(function(){location.reload()},30000);
</script></body></html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    const url = new URL(req.url || "/", "http://x");
    const p = url.pathname;
    if (p === "/_front/health") return json(res, 200, { ok: true, machines: homeMachines().length, environments: envRegistry().size });
    if (p === "/mcp" || p.startsWith("/.well-known/") || p.startsWith("/_front/oauth/")) {
      if (await connector(req, res, url)) return;
      if (p.startsWith("/.well-known/")) return json(res, 404, { error: "not found" });
    }
    if (p === "/_front/webauthn.js") {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "public, max-age=86400" });
      return res.end(WEBAUTHN_JS);
    }
    if (p === "/_front/login") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'" });
      return res.end(LOGIN);
    }
    if (p.startsWith("/_front/api/")) return await frontApi(req, res, url);
    // a link from Mission Control's Environments page: open the web front on that environment
    const ev = /^\/_front\/env\/([a-z0-9][a-z0-9-]{1,29})$/.exec(p);
    if (ev) {
      if (!hasSession(req)) return toSignIn(req, res);
      const want = ev[1] === HOME || envRegistry().has(ev[1]) ? ev[1] : HOME;
      // ?to=/incidents (rule 191's hand-off): a page of this app only, never another site. The #fragment the link
      // carries is kept by the browser across this redirect and never reaches the front.
      const to = url.searchParams.get("to") ?? "";
      // Rule 257: with what stands behind it (?session=…), so an alert opens the very thing it is about.
      const page = /^\/[a-z0-9][a-z0-9/-]{0,60}(?:\?[\w%=&:.,~!*'()+-]{1,400})?(?:#[\w%=&:.,~-]{1,120})?$/.test(to) && !to.includes("//") ? to : "/";
      res.writeHead(302, { location: page, "cache-control": "no-store", "set-cookie": cookieLine(req, "mcenv", want, 30 * 86400) });
      return res.end();
    }
    if (p.startsWith("/_front/")) return json(res, 404, { error: "not found" });
    // the build's static files carry nothing private (the code is public); everything else needs the sign-in
    const open = p.startsWith("/_next/static/") || /^\/(favicon\.ico|icon\.svg|apple-icon\.png|manifest\.webmanifest|offline\.html|inbox-sw\.js|icons\/(?:icon|maskable)-(?:192|512)\.png)$/.test(p);
    if (!open && !hasSession(req)) {
      if (p.startsWith("/api/")) return json(res, 401, { error: "Sign in to the web front again.", signIn: "/_front/login" });
      // the app moving from page to page (Next's own request): refused plainly, it loads the page itself and comes back here
      if (req.headers.rsc) return json(res, 401, { error: "Sign in to the web front again.", signIn: "/_front/login" });
      return toSignIn(req, res);
    }
    if (p.startsWith("/api/")) return await relay(req, res, url);
    // a network with no machine connected: every request it made came back 503 and the app crashed ("This page
    // couldn't load"), and the cookie kept it there. Say so, with a way back, instead of loading the app.
    // the tab's own network, when its address names one (rule 320), else the picked one
    const env = netOf(req) ?? envOf(req);
    if (env !== HOME && !activeMachine(env) && req.method === "GET" && !p.startsWith("/_next/") && !req.headers.rsc && /text\/html/.test(String(req.headers.accept || "")) && !(await whenThere(() => activeMachine(env), () => env))) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'" });
      return res.end(offlinePage(envRegistry().get(env)?.name || env, env));
    }
    if (!handle) return json(res, 404, { error: "pages are off in this mode" });
    return await handle(req, res);
  } catch (e) {
    console.error("[front]", e);
    if (!res.headersSent) json(res, 500, { error: "The web front hit an error." });
    else res.end();
  }
});
server.on("upgrade", (req, socket, head) => {
  if ((req.url || "").split("?")[0] !== "/_front/relay") return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});
server.listen(PORT, "0.0.0.0", () => console.log(`[front] listening on ${PORT}${NO_NEXT ? " (relay and sign-in only)" : ""}`));
