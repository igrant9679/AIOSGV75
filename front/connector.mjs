// Claude connector (AGENTS.md rule 142): Daedalus as a remote MCP server on the web front, so Claude (the apps,
// Claude Duet, Claude Code) can ask Daedalus things and propose changes by voice or text.
//
// The front stays STATELESS (rule 55): client registrations, codes and tokens are signed with SESSION_SECRET, not
// stored. Sign-in is the owner's passkey: the consent page needs a passkey used in the last 10 minutes, and only the
// owner (not an assistant's sign-in) can connect. A token is good only while its epoch matches the highest
// `connectorEpoch` the owner's machines report, so "Sign Claude out" on any machine ends every token at once.
//
// The tools only ever send three requests to a machine, and the MACHINE checks that again (connectorAllows in
// lib/webFrontRules.ts): GET /api/inbox, GET /api/board, POST /api/talos {op:"command"}. A change becomes a confirm
// card that waits for the owner's own Yes in Daedalus (Inbox, phone, Board); nothing here can confirm one.

import crypto from "node:crypto";

export const CODE_MS = 5 * 60e3;
export const ACCESS_MS = 60 * 60e3;
export const REFRESH_MS = 30 * 86400e3;
export const RECENT_AUTH_MS = 10 * 60e3;
export const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** Only Claude's own callbacks, and loopback for Claude Code / the desktop app. */
export function redirectOk(uri) {
  let u;
  try {
    u = new URL(String(uri));
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === "https:" && ["claude.ai", "claude.com"].includes(u.hostname)) return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

export const pkceOk = (verifier, challenge) => typeof verifier === "string" && /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier) && crypto.createHash("sha256").update(verifier).digest("base64url") === challenge;

/** Signed, self-contained values: "<kind>.<body>.<mac>". */
export function signer(secret) {
  const mac = (s) => crypto.createHmac("sha256", `connector:${secret}`).update(s).digest("base64url");
  const make = (kind, obj) => {
    const body = Buffer.from(JSON.stringify(obj)).toString("base64url");
    return `${kind}.${body}.${mac(`${kind}.${body}`)}`;
  };
  const read = (kind, v) => {
    const parts = String(v || "").split(".");
    if (parts.length !== 3 || parts[0] !== kind) return null;
    const want = mac(`${parts[0]}.${parts[1]}`);
    const a = Buffer.from(parts[2]), b = Buffer.from(want);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const j = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      return typeof j.x === "number" && j.x < Date.now() ? null : j;
    } catch {
      return null;
    }
  };
  return { make, read };
}

const clientKey = (cid) => crypto.createHash("sha256").update(String(cid)).digest("base64url").slice(0, 16);

export const TOOLS = [
  {
    name: "ask_daedalus",
    title: "Ask Daedalus",
    description:
      "Ask Daedalus (the owner's AI control center for their machines, coding sessions, projects, email agent, website watcher and past conversations) anything, or ask it to do something. Questions are answered. A request to change something comes back as a proposal that waits for the owner's own Yes in Daedalus (its Inbox or a phone notification): this tool can never confirm it. Pass the request in plain words, as the owner said it.",
    inputSchema: { type: "object", properties: { request: { type: "string", description: "The question or request, in plain words." } }, required: ["request"] },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "daedalus_status",
    title: "What's waiting in Daedalus",
    description: "What is waiting on the owner in Daedalus right now (questions from sessions, proposals to confirm, approvals), what is running, and a one-line brief of the last hours.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

/** The words a tool result says, from what the machine answered. Pure: tested. */
export function askText(j) {
  if (!j || typeof j !== "object") return "Daedalus didn't answer.";
  if (j.error) return `Daedalus couldn't do that: ${String(j.error).slice(0, 400)}`;
  const say = String(j.say || "").trim();
  if (j.card) return `${say}\n\nProposed change, waiting for the owner's Yes in Daedalus (Inbox or phone): ${String(j.card.text || "").slice(0, 600)}\nThe owner must confirm it there; it can't be confirmed from here.`.trim();
  return say || "Daedalus had nothing to say.";
}
export function statusText(j) {
  if (!j || typeof j !== "object") return "Daedalus didn't answer.";
  if (j.error) return `Daedalus couldn't say: ${String(j.error).slice(0, 300)}`;
  const w = Array.isArray(j.waiting) ? j.waiting : [];
  const lines = [String(j.brief?.line || "").trim(), `${w.length} waiting on you, ${Number(j.running) || 0} running.`];
  for (const i of w.slice(0, 12)) lines.push(`- ${String(i.kindLabel || "")}: ${String(i.title || "").slice(0, 160)}${i.machine ? ` (${i.machine})` : ""}`);
  if (w.length > 12) lines.push(`- and ${w.length - 12} more`);
  return lines.filter(Boolean).join("\n");
}

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * h: { secret, json, readBody, sessionOf, originOf, limited, ipOf, epoch(), machineCall(method, path, body) → {status, text} }
 * Returns handle(req, res, url) → true when it answered.
 */
export function makeConnector(h) {
  const S = signer(h.secret);
  const waits = new Map(); // short id → authorize params, while the owner signs in (in memory: a restart just asks again)
  const used = new Map(); // codes already exchanged (single use), until they expire
  const base = (req) => h.originOf(req);
  const meta = (req) => ({
    issuer: base(req),
    authorization_endpoint: `${base(req)}/_front/oauth/authorize`,
    token_endpoint: `${base(req)}/_front/oauth/token`,
    registration_endpoint: `${base(req)}/_front/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["daedalus"],
  });
  const resourceMeta = (req) => ({ resource: `${base(req)}/mcp`, authorization_servers: [base(req)], scopes_supported: ["daedalus"], bearer_methods_supported: ["header"], resource_name: "Daedalus" });
  const form = async (req) => {
    const raw = (await h.readBody(req, 64_000)).toString("utf8");
    if (/json/i.test(String(req.headers["content-type"] || ""))) return JSON.parse(raw || "{}");
    return Object.fromEntries(new URLSearchParams(raw));
  };
  const oauthErr = (res, status, error, description) => h.json(res, status, { error, error_description: description });
  const page = (res, status, title, body) => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*; base-uri 'none'; frame-ancestors 'none'" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f7f6fb;color:#1c1830;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
@media (prefers-color-scheme:dark){body{background:#14121c;color:#ece9f7}.card{background:#1d1a28!important;border-color:#2e2a3d!important}.ghost{color:#ece9f7!important;border-color:#3a3550!important}}
.card{max-width:32rem;background:#fff;border:1px solid #e4e1ee;border-radius:14px;padding:24px}h1{font-size:19px;margin:0 0 10px}p,li{margin:0 0 10px;opacity:.9}ul{padding-left:20px}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}button{font:inherit;font-weight:600;border-radius:9px;padding:9px 14px;cursor:pointer;border:1px solid #6d28d9;background:#6d28d9;color:#fff}.ghost{background:transparent;color:#1c1830;border-color:#d6d2e4}</style></head><body><div class="card">${body}</div></body></html>`);
  };
  const back = (res, redirectUri, params) => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
    res.writeHead(302, { location: u.toString(), "cache-control": "no-store" });
    res.end();
  };

  async function mcp(req, res) {
    const auth = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
    const tok = auth && S.read("at", auth[1].trim());
    const challenge = `Bearer resource_metadata="${base(req)}/.well-known/oauth-protected-resource"`;
    if (!tok || tok.e !== h.epoch()) {
      res.writeHead(401, { "content-type": "application/json", "www-authenticate": `${challenge}${auth ? ', error="invalid_token"' : ""}`, "cache-control": "no-store" });
      return res.end(JSON.stringify({ error: "invalid_token" }));
    }
    if (req.method === "GET") {
      res.writeHead(405, { allow: "POST", "cache-control": "no-store" });
      return res.end();
    }
    if (req.method === "DELETE") {
      res.writeHead(204);
      return res.end();
    }
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" });
      return res.end();
    }
    let msg;
    try {
      msg = JSON.parse((await h.readBody(req, 200_000)).toString("utf8"));
    } catch {
      return h.json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    const one = async (m) => {
      if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "Invalid request" } };
      if (m.id === undefined || m.id === null) return null; // a notification
      const ok = (result) => ({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") {
        const want = m.params?.protocolVersion;
        return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "daedalus", title: "Daedalus", version: "1.0.0" }, instructions: "Daedalus is the owner's AI control center. Use ask_daedalus for any question about their machines, sessions, projects, email, watched pages or past work, and for requests to do something (they come back as proposals the owner confirms in Daedalus). Use daedalus_status for what is waiting on them." });
      }
      if (m.method === "ping") return ok({});
      if (m.method === "tools/list") return ok({ tools: TOOLS });
      if (m.method === "tools/call") {
        const name = m.params?.name;
        const args = m.params?.arguments ?? {};
        const result = (text, isError = false) => ok({ content: [{ type: "text", text }], isError });
        try {
          if (name === "ask_daedalus") {
            const text = String(args.request ?? "").trim().slice(0, 4000);
            if (!text) return result("Say what to ask Daedalus.", true);
            const r = await h.machineCall("POST", "/api/talos", { op: "command", text, screen: true });
            const j = JSON.parse(r.text.trim() || "{}");
            return result(askText(j), r.status >= 400 || Boolean(j.error));
          }
          if (name === "daedalus_status") {
            const r = await h.machineCall("GET", "/api/inbox");
            const j = JSON.parse(r.text.trim() || "{}");
            return result(statusText(j), r.status >= 400 || Boolean(j.error));
          }
          return { jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `Unknown tool: ${String(name).slice(0, 60)}` } };
        } catch (e) {
          return result(`Daedalus couldn't be reached: ${String(e?.message || e).slice(0, 300)}`, true);
        }
      }
      return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } };
    };
    if (Array.isArray(msg)) {
      const out = (await Promise.all(msg.slice(0, 20).map(one))).filter(Boolean);
      if (!out.length) {
        res.writeHead(202);
        return res.end();
      }
      return h.json(res, 200, out);
    }
    const out = await one(msg);
    if (!out) {
      res.writeHead(202);
      return res.end();
    }
    return h.json(res, 200, out);
  }

  return async function handle(req, res, url) {
    const p = url.pathname;
    if (p === "/.well-known/oauth-authorization-server" || p === "/.well-known/openid-configuration") return h.json(res, 200, meta(req), { "access-control-allow-origin": "*" }), true;
    if (p === "/.well-known/oauth-protected-resource" || p === "/.well-known/oauth-protected-resource/mcp") return h.json(res, 200, resourceMeta(req), { "access-control-allow-origin": "*" }), true;
    if (p === "/mcp") return await mcp(req, res), true;

    // dynamic client registration (RFC 7591), stateless: the client id carries its own redirect addresses, signed
    if (p === "/_front/oauth/register") {
      if (req.method !== "POST") return oauthErr(res, 405, "invalid_request", "POST only"), true;
      if (h.limited(`reg:${h.ipOf(req)}`, 30)) return oauthErr(res, 429, "invalid_request", "too many registrations"), true;
      let b;
      try {
        b = JSON.parse((await h.readBody(req, 20_000)).toString("utf8") || "{}");
      } catch {
        return oauthErr(res, 400, "invalid_client_metadata", "not JSON"), true;
      }
      const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String).slice(0, 5) : [];
      if (!uris.length || !uris.every(redirectOk)) return oauthErr(res, 400, "invalid_redirect_uri", "Only Claude's own sign-in addresses (claude.ai, claude.com) and this computer's loopback can connect to Daedalus."), true;
      const name = String(b.client_name || "Claude").replace(/[^\p{L}\p{N} .,()'&-]/gu, "").slice(0, 60) || "Claude";
      const client_id = S.make("dc", { n: name, r: uris, at: Date.now() });
      h.json(res, 201, { client_id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
      return true;
    }

    if (p === "/_front/oauth/authorize" && req.method === "GET") {
      let q = Object.fromEntries(url.searchParams);
      if (q.rid) {
        q = waits.get(q.rid);
        if (!q) return page(res, 400, "Start again", "<h1>That sign-in expired</h1><p>Start connecting again from Claude.</p>"), true;
      }
      const client = S.read("dc", q.client_id);
      // an unknown client or a redirect address it didn't register: never redirect (RFC 6749 4.1.2.1)
      if (!client || !client.r?.includes(q.redirect_uri) || !redirectOk(q.redirect_uri)) return page(res, 400, "Can't connect", "<h1>This connection request isn't valid</h1><p>Start connecting again from Claude's own settings.</p>"), true;
      if (q.response_type !== "code") return back(res, q.redirect_uri, { error: "unsupported_response_type", state: q.state }), true;
      if (q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(String(q.code_challenge || ""))) return back(res, q.redirect_uri, { error: "invalid_request", error_description: "PKCE S256 is required", state: q.state }), true;
      const s = h.sessionOf(req);
      if (s?.person) return page(res, 403, "Owner only", "<h1>Only the owner can connect Claude</h1><p>Claude would act with the owner's rights, so an assistant's sign-in can't connect it.</p>"), true;
      if (!s || !s.authAt || Date.now() - s.authAt > RECENT_AUTH_MS) {
        const rid = crypto.randomBytes(9).toString("base64url");
        waits.set(rid, q);
        if (waits.size > 500) waits.delete(waits.keys().next().value);
        setTimeout(() => waits.delete(rid), 15 * 60e3).unref?.();
        res.writeHead(302, { location: `/_front/login#again=1&next=${encodeURIComponent(`/_front/oauth/authorize?rid=${rid}`)}`, "cache-control": "no-store" });
        res.end();
        return true;
      }
      const ticket = S.make("ok", { q, x: Date.now() + 10 * 60e3 });
      page(res, 200, "Connect Claude to Daedalus", `<h1>Connect ${esc(client.n)} to Daedalus?</h1>
<p>${esc(client.n)} will be able to:</p>
<ul><li>ask Daedalus anything about your machines, sessions, projects, email, watched pages and past work;</li><li>propose changes, which wait for <b>your own Yes</b> in Daedalus (Inbox or phone). It can never confirm one.</li></ul>
<p>It answers to <b>${esc(new URL(q.redirect_uri).host)}</b>. Sign it out any time on one of your machines: Fleet → Web front → Sign Claude out.</p>
<form method="post" action="/_front/oauth/approve" class="row"><input type="hidden" name="t" value="${esc(ticket)}"><button name="yes" value="1">Allow</button><button class="ghost" name="yes" value="0">Cancel</button></form>`);
      return true;
    }

    if (p === "/_front/oauth/approve" && req.method === "POST") {
      const o = req.headers.origin;
      if (o && o !== base(req)) return page(res, 403, "Refused", "<h1>Refused</h1>"), true;
      const s = h.sessionOf(req);
      const b = await form(req);
      const t = S.read("ok", b.t);
      if (!t) return page(res, 400, "Expired", "<h1>That took too long</h1><p>Start connecting again from Claude.</p>"), true;
      const q = t.q;
      if (b.yes !== "1") return back(res, q.redirect_uri, { error: "access_denied", state: q.state }), true;
      if (!s || s.person || !s.authAt || Date.now() - s.authAt > RECENT_AUTH_MS) return page(res, 403, "Sign in again", "<h1>Sign in again</h1><p>Start connecting again from Claude.</p>"), true;
      const code = S.make("cd", { c: clientKey(q.client_id), r: q.redirect_uri, ch: q.code_challenge, n: crypto.randomBytes(8).toString("hex"), x: Date.now() + CODE_MS });
      return back(res, q.redirect_uri, { code, state: q.state, iss: base(req) }), true;
    }

    if (p === "/_front/oauth/token") {
      if (req.method !== "POST") return oauthErr(res, 405, "invalid_request", "POST only"), true;
      if (h.limited(`tok:${h.ipOf(req)}`, 60)) return oauthErr(res, 429, "invalid_request", "too many tries"), true;
      let b;
      try {
        b = await form(req);
      } catch {
        return oauthErr(res, 400, "invalid_request", "bad body"), true;
      }
      const client = S.read("dc", b.client_id);
      if (!client) return oauthErr(res, 401, "invalid_client", "unknown client"), true;
      const ck = clientKey(b.client_id);
      const issue = () => {
        const e = h.epoch();
        h.json(res, 200, { access_token: S.make("at", { c: ck, e, x: Date.now() + ACCESS_MS }), token_type: "Bearer", expires_in: ACCESS_MS / 1000, refresh_token: S.make("rt", { c: ck, e, n: crypto.randomBytes(6).toString("hex"), x: Date.now() + REFRESH_MS }), scope: "daedalus" }, { pragma: "no-cache" });
      };
      if (b.grant_type === "authorization_code") {
        const c = S.read("cd", b.code);
        if (!c || c.c !== ck || c.r !== b.redirect_uri || used.has(c.n)) return oauthErr(res, 400, "invalid_grant", "that code isn't valid"), true;
        if (!pkceOk(b.code_verifier, c.ch)) return oauthErr(res, 400, "invalid_grant", "PKCE check failed"), true;
        used.set(c.n, c.x);
        for (const [k, x] of used) if (x < Date.now()) used.delete(k);
        issue();
        return true;
      }
      if (b.grant_type === "refresh_token") {
        const r = S.read("rt", b.refresh_token);
        if (!r || r.c !== ck || r.e !== h.epoch()) return oauthErr(res, 400, "invalid_grant", "signed out: connect again"), true;
        issue();
        return true;
      }
      return oauthErr(res, 400, "unsupported_grant_type", "authorization_code or refresh_token"), true;
    }
    return false;
  };
}
