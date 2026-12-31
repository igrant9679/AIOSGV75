// node scripts/test-front-envs.mjs — the web front with environments (front/server.mjs, rule 62), for real:
// the front runs on a free port (pages off), fake machines connect over WebSocket, a signed-in browser is faked.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RELAY_KEY = crypto.randomBytes(24).toString("hex");
const SESSION_SECRET = crypto.randomBytes(24).toString("hex");
const PORT = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${PORT}`;
const front = spawn(process.execPath, [path.join(root, "front", "server.mjs")], { env: { ...process.env, MC_FRONT_HOLD_MS: "300", MC_RELAY_KEY: RELAY_KEY, SESSION_SECRET, PORT: String(PORT), FRONT_NO_NEXT: "1", PUBLIC_HOST: `127.0.0.1:${PORT}` }, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
front.stdout.on("data", (d) => (log += d));
front.stderr.on("data", (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 50 && !log.includes("listening"); i++) await sleep(100);

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const cfKey = `mce_cf_${crypto.randomBytes(30).toString("base64url")}`;
const session = (() => {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + 3600e3 })).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url")}`;
})();

/** A fake machine: answers every request with who it is; records what it was sent. */
function machine(hello, answer = (m) => ({ machine: hello.label, path: m.path })) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/_front/relay`);
  const got = [];
  const m = { ws, got, closed: null };
  ws.onopen = () => ws.send(JSON.stringify({ t: "hello", host: hello.label, mode: "full", passkeys: [], ...hello }));
  ws.onclose = (e) => (m.closed = { code: e.code, reason: e.reason });
  ws.onmessage = (ev) => {
    const f = JSON.parse(String(ev.data));
    got.push(f);
    // rule 266: a machine that packs its answers itself when it is told the browser takes them so
    if (f.t === "req" && f.path === "/api/packs") {
      const body = Buffer.from(JSON.stringify({ gz: f.gz ?? null, list: "a session ".repeat(9000) }));
      ws.send(JSON.stringify({ t: "head", id: f.id, status: 200, headers: { "content-type": "application/json", ...(f.gz === 1 ? { "content-encoding": "gzip" } : {}) } }));
      const out = f.gz === 1 ? gzipSync(body) : body;
      for (let i = 0; i < out.length; i += 100) ws.send(JSON.stringify({ t: "chunk", id: f.id, data: out.subarray(i, i + 100).toString("base64") }));
      ws.send(JSON.stringify({ t: "end", id: f.id }));
      return;
    }
    if (f.t === "req") {
      ws.send(JSON.stringify({ t: "head", id: f.id, status: 200, headers: { "content-type": f.path === "/api/stream" ? "text/event-stream" : "application/json" } }));
      ws.send(JSON.stringify({ t: "chunk", id: f.id, data: Buffer.from(JSON.stringify(answer(f))).toString("base64") }));
      ws.send(JSON.stringify({ t: "end", id: f.id }));
    }
    // rule 67: a peer request relayed by the front, answered with who asked and who answered
    if (f.t === "preq") ws.send(JSON.stringify({ t: "pres", id: f.id, status: 200, body: { me: hello.label, from: f.from, path: f.path, body: f.body } }));
  };
  return m;
}
const browser = (p, env, init = {}) => fetch(base + p, { ...init, headers: { cookie: `mcf=${session}${env ? `; mcenv=${env}` : ""}`, ...(init.headers || {}) } });

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("ok", name); };
try {
  await t("an environment machine is refused until a home machine vouches for its key", async () => {
    const early = machine({ key: cfKey, label: "CF-1" });
    await sleep(400);
    assert.equal(early.closed?.code, 4003);
  });
  const big = { list: Array.from({ length: 4000 }, (_, i) => ({ id: i, title: "A session of this machine", state: "idle" })) };
  const home = machine({ key: RELAY_KEY, label: "Legion7", master: true, envs: [{ id: "cf", name: "CommunityForce", hash: sha(cfKey) }] }, (m) => (m.path === "/api/big" ? big : { machine: "Legion7", path: m.path }));
  await sleep(300);
  const cf = machine({ key: cfKey, label: "CF-1", master: true, passkeys: [{ id: "x".repeat(20), publicKey: "y".repeat(40) }] });
  const wrong = machine({ key: `mce_cf_${crypto.randomBytes(30).toString("base64url")}`, label: "CF-X" });
  await sleep(400);

  await t("the right environment key connects, a wrong one doesn't; its passkeys count for nothing", async () => {
    assert.equal(cf.closed, null);
    assert.equal(wrong.closed?.code, 4003);
    const st = await (await fetch(`${base}/_front/api/state`)).json();
    assert.deepEqual([st.machines, st.hasPasskey], [1, false]);
    assert.ok(!("env" in st), "which network is picked is told to the signed-in only");
    const mine = async (env) => (await (await browser("/_front/api/state", env)).json()).env;
    assert.deepEqual([await mine(null), await mine("cf"), await mine("gone")], ["home", "cf", "home"]);
    // a tab says which network it was on before it was loaded again (rule 320): that goes before the picked one, if it is still one of theirs
    const tab = async (path, env, was) => (await (await browser(path, env, { headers: { "x-mc-net": was } })).json()).env;
    for (const path of ["/_front/api/state", "/_front/api/status"]) assert.deepEqual([await tab(path, "cf", "home"), await tab(path, null, "cf"), await tab(path, "cf", "gone")], ["home", "cf", "cf"], path);
  });
  await t("the front says which build of the pages it serves, to the signed-in only (rule 90)", async () => {
    assert.equal((await fetch(`${base}/_front/api/build`)).status, 401);
    const r = await browser("/_front/api/build");
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.update, null, "the front has no update script: a deploy replaces the process");
    assert.ok("running" in b);
    if (b.running) {
      // the shape a machine's /api/build has, so one rule reads both (lib/versionWatchRules.ts)
      assert.ok(Math.abs(Date.now() - b.running.startedAt) < 120_000, "startedAt is when THIS process started");
      assert.equal(b.disk.builtAt, b.running.builtAt, "never 'a build is waiting': what is on disk is what runs");
      assert.match(b.running.commit, /^[0-9a-f]{0,40}$/);
      const again = await (await browser("/_front/api/build")).json();
      assert.deepEqual(again, b, "the same answer for as long as the process lives");
    }
  });
  await t("the owner's requests go to home, or to the environment they picked", async () => {
    assert.equal((await (await browser("/api/system", null)).json()).machine, "Legion7");
    assert.equal((await (await browser("/api/system", "cf")).json()).machine, "CF-1");
    assert.equal((await (await browser("/api/system", "nope")).json()).machine, "Legion7"); // not one of theirs: home
    const st = await (await browser("/_front/api/status", "cf")).json();
    assert.equal(st.envName, "CommunityForce");
    assert.deepEqual(st.envs.map((e) => [e.id, e.machines]), [["home", 1], ["cf", 1]]);
    const sw = await browser("/_front/api/env", null, { method: "POST", body: JSON.stringify({ env: "cf" }), headers: { "content-type": "application/json", origin: base } });
    assert.match(sw.headers.get("set-cookie") || "", /mcenv=cf/);
    const link = await browser("/_front/env/cf", null, { redirect: "manual" });
    assert.equal(link.status, 302);
    assert.match(link.headers.get("set-cookie") || "", /mcenv=cf/);
    // rule 257: an alert's link opens the very session, never another site
    const opens = async (to) => new URL((await browser(`/_front/env/cf?to=${encodeURIComponent(to)}`, null, { redirect: "manual" })).headers.get("location"), base).href.slice(base.length);
    for (const ok of ["/sessions?session=claude%3A0fb0-1&from=PC-2", "/inbox#brief", "/fleet"]) assert.equal(await opens(ok), ok);
    for (const bad of ["https://evil.test/x", "//evil.test", "/\\evil.test", "/x?a=//evil.test\r\nSet-Cookie: a=b"]) assert.ok(!(await opens(bad)).includes("evil"), bad);
    assert.equal((await fetch(`${base}/api/system`, { headers: { cookie: "mcenv=cf" } })).status, 401); // still needs the sign-in
  });
  await t("a signed-out link comes back after the sign-in, and only a page of this site (rule 258)", async () => {
    const html = { headers: { accept: "text/html,*/*" }, redirect: "manual" };
    const next = async (p, init = html) => {
      const r = await fetch(base + p, init);
      assert.equal(r.status, 302, p);
      const u = new URL(r.headers.get("location"), base);
      assert.equal(u.origin + u.pathname, `${base}/_front/login`);
      return u.hash ? decodeURIComponent(u.hash.slice("#next=".length)) : null;
    };
    const alert = `/_front/env/cf?to=${encodeURIComponent("/inbox?open=needs%3Asession%3APC-1%3A1767000000000&session=claude%3A0fb0a1b2-aaaa-4bbb-8ccc-0123456789ab")}`;
    assert.equal(await next(alert), alert, "an alert's link, with its network");
    assert.equal(await next("/inbox?open=needs%3A1"), "/inbox?open=needs%3A1");
    assert.equal(await next("/"), null);
    assert.equal(await next("/x?q=" + "a".repeat(1000)), null, "one too long opens the start page");
    assert.equal(await next("/icons/other.png", { headers: { accept: "image/*" }, redirect: "manual" }), null, "not a page");
    // the sign-in page takes exactly those, and never another site
    const src = await (await fetch(`${base}/_front/login`)).text();
    const re = new RegExp(/var next = \/(.+)\/\.test\(given\.next/.exec(src)[1]);
    for (const ok of [alert, "/inbox", "/workbench?folder=C%3A%5Cone&host=PC-2"]) assert.ok(re.test(ok), ok);
    for (const bad of ["//evil.test", "/\\evil.test", "https://evil.test", "javascript:alert(1)", "/a\nb", ""]) assert.ok(!re.test(bad), bad);
    // the app moving between pages is refused plainly: it then loads the page itself, which brings it here
    const rsc = await fetch(`${base}/inbox?_rsc=1`, { headers: { rsc: "1", accept: "*/*" }, redirect: "manual" });
    assert.equal(rsc.status, 401);
  });
  await t("what a machine answers as JSON is sent small to a browser that can read it so (rule 258)", async () => {
    const http = await import("node:http");
    const raw = (p, headers = {}) => new Promise((resolve, reject) => http.get(base + p, { headers: { cookie: `mcf=${session}`, ...headers } }, (r) => {
      const parts = [];
      r.on("data", (d) => parts.push(d));
      r.on("end", () => resolve({ enc: r.headers["content-encoding"] ?? null, vary: r.headers.vary ?? null, body: Buffer.concat(parts) }));
    }).on("error", reject));
    const zlib = await import("node:zlib");
    const small = await raw("/api/big", { "accept-encoding": "gzip, br" });
    assert.deepEqual([small.enc, small.vary], ["gzip", "accept-encoding"]);
    const whole = JSON.parse(zlib.gunzipSync(small.body).toString());
    assert.equal(whole.list.length, 4000);
    assert.ok(small.body.length < 0.2 * JSON.stringify(whole).length, `${small.body.length} bytes`);
    const plain = await raw("/api/big");
    assert.equal(plain.enc, null, "as it is to one that can't");
    assert.deepEqual(JSON.parse(plain.body.toString()), whole);
    assert.equal((await raw("/api/stream", { "accept-encoding": "gzip" })).enc, null, "a stream is passed on as it comes");
    // rule 266: packed on the machine already, passed on as it is, and never packed twice
    const self = await raw("/api/packs", { "accept-encoding": "gzip" });
    assert.deepEqual([self.enc, self.vary], ["gzip", "accept-encoding"]);
    assert.equal(JSON.parse(zlib.gunzipSync(self.body).toString()).gz, 1);
    assert.ok(self.body.length < 2000, `${self.body.length} bytes`);
    const plainSelf = await raw("/api/packs");
    assert.deepEqual([plainSelf.enc, JSON.parse(plainSelf.body.toString()).gz], [null, null], "a browser that can't read it so: the machine isn't told to");
  });
  await t("one request can name its network without switching (rule 217), the owner's sign-in only", async () => {
    const to = async (net, env, init = {}) => {
      const r = await browser("/api/hub/updates", env, { ...init, headers: { "x-mc-net": net, ...(init.headers || {}) } });
      return [r.status, (await r.json()).machine];
    };
    assert.deepEqual(await to("cf", null), [200, "CF-1"]);
    assert.deepEqual(await to("home", "cf"), [200, "Legion7"], "whatever network is picked");
    assert.deepEqual(await to("nope", null), [404, undefined], "never answered by another network instead");
    assert.deepEqual(await to("cf", null, { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: base } }), [200, "CF-1"]);
    assert.deepEqual((await to("cf", null, { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: "https://elsewhere.test" } }))[0], 403);
    assert.equal((await fetch(`${base}/api/hub/updates`, { headers: { "x-mc-net": "cf" } })).status, 401, "still needs the sign-in");
    // a picture or a file the browser fetches by its address says it there; a change never does
    const at = async (path, env, init = {}) => {
      const r = await browser(path, env, init);
      return [r.status, (await r.json()).machine];
    };
    assert.deepEqual([await at("/api/reports/export?id=1&mc-net=cf", null), await at("/api/reports/export?mc-net=home", "cf"), await at("/api/x?mc-net=nope", "cf")], [[200, "CF-1"], [200, "Legion7"], [404, undefined]]);
    assert.deepEqual(await at("/api/x?mc-net=cf", null, { method: "POST", body: "{}", headers: { "content-type": "application/json", origin: base } }), [200, "Legion7"]);
    // an assistant's sign-in: their own network only
    const body = Buffer.from(JSON.stringify({ exp: Date.now() + 3600e3, p: "sam" })).toString("base64url");
    const sam = `${body}.${crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url")}`;
    assert.equal((await fetch(`${base}/api/hub/updates`, { headers: { cookie: `mcf=${sam}`, "x-mc-net": "cf" } })).status, 404);
    assert.ok(!cf.got.some((x) => x.person === "sam"));
  });
  await t("a home machine reads an environment (GET only) and sees who is connected", async () => {
    const ask = (f) => new Promise((resolve) => {
      const parts = [];
      const on = (ev) => {
        const x = JSON.parse(String(ev.data));
        if (x.id !== f.id) return;
        parts.push(x);
        if (x.t === "envstatus" || x.k === "end" || x.k === "err") { home.ws.removeEventListener("message", on); resolve(parts); }
      };
      home.ws.addEventListener("message", on);
      home.ws.send(JSON.stringify(f));
    });
    const got = await ask({ t: "ereq", id: "r1", env: "cf", method: "GET", path: "/api/environment/summary" });
    assert.deepEqual(got.map((x) => x.k), ["head", "chunk", "end"]);
    // rule 257: the longest question a home machine asks fits (six alerts, a device's key, the network's name)
    const seal = `/api/hub/owner-alerts?seal=${Array(6).fill(`20261229-${"z".repeat(14)}`).join(".")}&c=40&last=1&n=${"n".repeat(72)}&to=${"B".repeat(87)}.${"a".repeat(22)}`;
    assert.ok(/^\/api\/[\w/.-]{1,200}(\?[\w=&.%:-]{0,360})?$/.test(seal), "lib/webFront.ts envFetch lets it through");
    assert.deepEqual((await ask({ t: "ereq", id: "r1b", env: "cf", method: "GET", path: seal })).map((x) => x.k), ["head", "chunk", "end"]);
    assert.equal(JSON.parse(Buffer.from(got[1].data, "base64").toString()).path, "/api/environment/summary");
    assert.equal((await ask({ t: "ereq", id: "r2", env: "cf", method: "POST", path: "/api/work" }))[0].message, "only reading is allowed");
    assert.match((await ask({ t: "ereq", id: "r3", env: "zz", method: "GET", path: "/api/x" }))[0].message, /not an environment/);
    const st = await ask({ t: "envstatus", id: "s1" });
    assert.deepEqual(st[0].list, [{ id: "cf", machines: 1, active: "CF-1" }]);
    // an environment machine may not ask anything of the others
    cf.ws.send(JSON.stringify({ t: "ereq", id: "bad", env: "cf", method: "GET", path: "/api/x" }));
    await sleep(200);
    assert.ok(!cf.got.some((x) => x.t === "eres"));
  });
  await t("heartbeats reach only the machines of the same network, and only for the sender's own host", async () => {
    const home2 = machine({ key: RELAY_KEY, label: "Raider18" });
    await sleep(300);
    home.ws.send(JSON.stringify({ t: "beat", node: { host: "Legion7", isMaster: true, ts: 1 } }));
    cf.ws.send(JSON.stringify({ t: "beat", node: { host: "CF-1", ts: 1 } }));
    home2.ws.send(JSON.stringify({ t: "beat", node: { host: "Someone-Else", ts: 1 } })); // not its own: ignored
    await sleep(400);
    const lastNodes = (mm) => [...mm.got].reverse().find((x) => x.t === "nodes")?.list.map((x) => x.host) ?? [];
    assert.deepEqual(lastNodes(home2), ["Legion7"]);
    assert.deepEqual(lastNodes(cf), ["CF-1"]);
    globalThis.__home2 = home2;
  });
  await t("a peer request goes to the named machine of the SAME network and comes back", async () => {
    const home2 = globalThis.__home2;
    const ask = (mm, f) => new Promise((resolve) => {
      const on = (ev) => {
        const x = JSON.parse(String(ev.data));
        if (x.t !== "pres" || x.id !== f.id) return;
        mm.ws.removeEventListener("message", on);
        resolve(x);
      };
      mm.ws.addEventListener("message", on);
      mm.ws.send(JSON.stringify({ t: "preq", ...f }));
    });
    const ok = await ask(home2, { id: "p1", to: "legion7", method: "POST", path: "/peer/machine-backup", body: { a: 1 } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { me: "Legion7", from: "Raider18", path: "/peer/machine-backup", body: { a: 1 } }, "the front names the real sender");
    assert.equal((await ask(home2, { id: "p2", to: "CF-1", method: "GET", path: "/peer/ping" })).status, 503, "another network's machine is out of reach");
    assert.equal((await ask(cf, { id: "p3", to: "Legion7", method: "GET", path: "/peer/ping" })).status, 503);
    assert.equal((await ask(home2, { id: "p4", to: "Legion7", method: "POST", path: "/peer/web-front" })).status, 400, "the front's own key never travels through it");
    assert.equal((await ask(home2, { id: "p5", to: "Legion7", method: "GET", path: "/api/system" })).status, 400, "peer endpoints only");
    home2.ws.close();
  });
  await t("removing the environment (or a new key) lets its machines go at once", async () => {
    home.ws.send(JSON.stringify({ t: "status", master: true, mode: "full", passkeys: [], envs: [{ id: "cf", name: "CommunityForce", hash: sha(cfKey) }, { id: "idle", name: "Idle & Co", hash: sha("mce_idle_x") }] }));
    await sleep(300);
    home.ws.send(JSON.stringify({ t: "status", master: true, mode: "full", passkeys: [], envs: [{ id: "idle", name: "Idle & Co", hash: sha("mce_idle_x") }] }));
    await sleep(400);
    assert.equal(cf.closed?.code, 4003);
  });
  await t("a network with no machine connected gets a page with a way back, not the app", async () => {
    const r = await browser("/", "idle", { headers: { accept: "text/html" } });
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /Idle\s+Co isn't connected yet/); // names are cleaned by the front, then escaped
    assert.match(html, /Back to /);
    // a tab of that network while another one is picked got the app: it is told, to open this page instead
    const told = async (was, env) => {
      const { env: whose, person, away } = await (await browser("/_front/api/state", env, { headers: { "x-mc-net": was } })).json();
      return [whose, person, away ?? false];
    };
    assert.deepEqual([await told("idle", null), await told("idle", "idle"), await told("home", "idle")], [["idle", "owner", true], ["idle", "owner", false], ["home", "owner", false]]);
    // whose tab it is: a link that opened this network makes it this network's; else it goes back to its own
    const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
    const opened = async (redirectCount, type, was, path = "/goals?day=1") => {
      const [tab, went] = [{ "mc-net": was }, []];
      const page = {
        document: { getElementById: () => ({}) },
        performance: { getEntriesByType: () => [{ redirectCount, type }] },
        sessionStorage: { getItem: (k) => tab[k] ?? null, setItem: (k, v) => (tab[k] = v) },
        fetch: () => assert.fail("nothing is picked for the other tabs"),
        location: { href: `http://front.test${path}`, reload() {}, replace: (to) => went.push(to.pathname + to.search) },
        setTimeout: () => 0,
      };
      new Function(...Object.keys(page), script)(...Object.values(page));
      return [tab["mc-net"], ...went];
    };
    assert.deepEqual([await opened(1, "navigate", "home"), await opened(1, "reload", "home"), await opened(0, "reload", "home"), await opened(0, "reload", "idle")], [["idle"], ["idle"], ["home", "/goals?day=1&mc-net=home"], ["idle"]]);
    assert.deepEqual([await opened(0, "navigate", "home", "/goals?mc-net=idle"), await opened(0, "reload", "gone", "/goals?mc-net=gone")], [["idle"], ["gone"]], "named in the address: no further");
    // the address of a page names the tab's network, whatever is picked
    const title = async (path, env) => /<title>(.*?)<\/title>/.exec(await (await browser(path, env, { headers: { accept: "text/html" } })).text())?.[1] ?? "the app";
    assert.deepEqual([await title("/goals?mc-net=idle", null), await title("/goals?mc-net=home", "idle"), await title("/goals?mc-net=gone", null)], ["Idle  Co isn't connected", "the app", "the app"]);
    // the app's own data requests and home still go through as before
    assert.equal((await browser("/api/system", "idle")).status, 503);
    assert.notEqual((await browser("/", null, { headers: { accept: "text/html" } })).status, 200);
  });
  // People (rule 84): a session that names a person
  const danaSession = (() => {
    const body = Buffer.from(JSON.stringify({ exp: Date.now() + 3600e3, p: "dana" })).toString("base64url");
    return `${body}.${crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url")}`;
  })();
  const asDana = (p, env, init = {}) => fetch(base + p, { ...init, headers: { cookie: `mcf=${danaSession}${env ? `; mcenv=${env}` : ""}`, ...(init.headers || {}) } });
  await t("a person's request is refused while only older machines (that can't check a role) are connected", async () => {
    const r = await asDana("/api/system", null);
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /older version/);
    assert.equal((await browser("/api/system", null)).status, 200); // the owner is served as before
    assert.equal((await (await asDana("/_front/api/state", null)).json()).person, "dana", "words kept in a browser are the person's who typed them");
    // a page that the owner left open: nothing of it goes out as Dana's, and the other way round
    const left = async (as, who) => (await as("/api/system", null, { method: "PATCH", body: "{}", headers: { "content-type": "application/json", origin: base, "x-mc-who": who } })).status;
    assert.deepEqual([await left(asDana, "owner"), await left(browser, "dana"), await left(browser, "owner")], [401, 401, 200]);
  });
  const dk = { id: "d".repeat(22), publicKey: "k".repeat(44), counter: 0, person: "dana" };
  const newer = machine({ key: RELAY_KEY, label: "Area51", people: 1, passkeys: [dk] });
  await sleep(300);
  await t("with a machine that knows people, the person's requests go there and carry their id; the owner's carry none", async () => {
    assert.equal((await (await asDana("/api/work", null)).json()).machine, "Area51");
    assert.equal(newer.got.filter((f) => f.t === "req" && f.path === "/api/work").pop().person, "dana");
    await browser("/api/owner-check", null);
    const all = [home, newer].flatMap((m) => m.got).filter((f) => f.t === "req" && f.path === "/api/owner-check");
    assert.equal(all.length, 1);
    assert.equal("person" in all[0], false);
  });
  await t("a person stays on the owner's own network and can't open another", async () => {
    home.ws.send(JSON.stringify({ t: "status", master: true, mode: "full", passkeys: [], envs: [{ id: "cf", name: "CommunityForce", hash: sha(cfKey) }] }));
    await sleep(200);
    const cf2 = machine({ key: cfKey, label: "CF-2", master: true });
    await sleep(300);
    assert.equal((await (await asDana("/api/system", "cf")).json()).machine, "Area51");
    const sw = await asDana("/_front/api/env", null, { method: "POST", body: JSON.stringify({ env: "cf" }), headers: { "content-type": "application/json", origin: base } });
    assert.equal(sw.status, 403);
    const st = await (await asDana("/_front/api/status", "cf")).json();
    assert.deepEqual([st.person, st.env, st.envs.length], ["dana", "home", 0]);
    assert.equal(cf2.got.some((f) => f.t === "req"), false);
  });
  await t("a person's passkey is given only to machines that know people, and keeps its person", async () => {
    const older = machine({ key: RELAY_KEY, label: "OldBox" });
    const fresh = machine({ key: RELAY_KEY, label: "NewBox", people: 1 });
    await sleep(400);
    assert.equal(older.got.filter((f) => f.t === "passkeys").flatMap((f) => f.list).some((p) => p.id === dk.id), false);
    const got = fresh.got.filter((f) => f.t === "passkeys").flatMap((f) => f.list).find((p) => p.id === dk.id);
    assert.equal(got?.person, "dana");
    // an older machine that claims the same passkey without a person doesn't make it the owner's
    const liar = machine({ key: RELAY_KEY, label: "ZBox", passkeys: [{ ...dk, person: undefined }] });
    const late = machine({ key: RELAY_KEY, label: "ZZNew", people: 1 });
    await sleep(400);
    assert.equal(late.got.filter((f) => f.t === "passkeys").flatMap((f) => f.list).find((p) => p.id === dk.id)?.person, "dana");
    assert.equal(liar.closed, null);
  });
} finally {
  front.kill();
}
console.log(`${n} tests passed`);
process.exit(0);
