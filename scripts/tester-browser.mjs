#!/usr/bin/env node
// The tester's browser (rule 157): a small MCP server (stdio, no dependencies) that drives a headless Edge or Chrome
// in a throwaway profile of its own (never the owner's), over the DevTools protocol. Daedalus starts one per test
// batch for a `claude -p` session and it ends with that session.
//
// Saved sign-ins: `login` fills in the ONE test account this batch may use (TESTER_LOGIN) and presses Enter. The
// password is decrypted here (Windows DPAPI, the owner's own Windows account) only while it is typed into the page,
// and only when the page is that sign-in's own site (its origin). It is never returned to the model, never in a
// page reading (password boxes are read as "(hidden)"), and masked before a screenshot even if the site has a
// "show password" button. There is deliberately no tool that runs JavaScript chosen by the model.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const SHOTS = process.env.TESTER_SHOTS || "";
const LOGINS = process.env.TESTER_LOGINS || "";
const LOGIN_ID = process.env.TESTER_LOGIN || "";
// Rule 308: people use this address for real. Every request that isn't a plain read is stopped here, whatever is clicked.
const LOOK_ONLY = process.env.TESTER_LOOK_ONLY === "1";

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const c = [
    process.env.TESTER_BROWSER,
    process.env.CHROME_PATH,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    path.join(os.homedir(), "AppData", "Local", "Google", "Chrome", "Application", "chrome.exe"),
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  return c.find((p) => fs.existsSync(p)) ?? null;
}

// ─── the browser ───

// One connection to the whole browser, and a session in it for each thing that can load or send: a tab, a frame of another
// site, a worker. `page` is the tab the tester is in, `tabs` all of them, the newest last.
let browser = null; // { proc, profile, ws, nextId, pending, listeners, tabs, page }

async function start() {
  if (browser) return browser;
  const exe = findBrowser();
  if (!exe) throw new Error("There is no Edge or Chrome on this machine for the tester to use.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mc-tester-"));
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--password-store=basic", "--mute-audio", "--disable-features=Prerender2", "--window-size=1366,900", "about:blank"];
  const proc = spawn(exe, args, { windowsHide: true, stdio: "ignore" });
  const portFile = path.join(profile, "DevToolsActivePort");
  let at = null;
  for (let i = 0; i < 100 && !at; i++) {
    await sleep(150);
    try {
      at = /^(\d+)\r?\n(\/devtools\/browser\/[\w-]+)/.exec(fs.readFileSync(portFile, "utf8"));
    } catch {
      /* not yet */
    }
  }
  if (!at) {
    kill(proc);
    throw new Error("The browser didn't start within 15 seconds.");
  }
  const ws = new WebSocket(`ws://127.0.0.1:${at[1]}${at[2]}`);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", () => rej(new Error("Couldn't connect to the browser.")), { once: true });
  });
  browser = { proc, profile, ws, nextId: 1, pending: new Map(), listeners: new Set(), tabs: [], page: undefined };
  ws.addEventListener("message", (ev) => {
    let m;
    try {
      m = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (m.id && browser.pending.has(m.id)) {
      const p = browser.pending.get(m.id);
      browser.pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message || "browser error")) : p.res(m.result);
    } else if (m.method) for (const l of browser.listeners) l(m);
  });
  browser.listeners.add((m) => {
    if (m.method === "Fetch.requestPaused") gate(m.params, m.sessionId);
    else if (m.method === "Target.attachedToTarget") void arrived(m.params);
    else if (m.method === "Target.detachedFromTarget") left(m.params.sessionId);
    else if (m.method === "Page.javascriptDialogOpening") box(m.params, m.sessionId);
  });
  await cdp("Target.setAutoAttach", { ...FOLLOW, filter: ["page", "iframe", "worker", "shared_worker", "service_worker"].map((type) => ({ type })) }, null);
  for (let i = 0; i < 100 && !browser.page; i++) await sleep(100);
  if (!browser.page) {
    stop();
    throw new Error("The browser has no page to use.");
  }
  return browser;
}

/** Whatever comes from here is met before it does anything: it stands still until `arrived` lets it go. */
const FOLLOW = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
/** what goes over a socket isn't a request that could be stopped */
const NO_SOCKETS = "WebSocket.prototype.send = function () {}; self.WebTransport = undefined;";

/** A tab, a frame of another site or a worker has come. At an address people use, one that can't be held to looking doesn't run. */
async function arrived({ sessionId, targetInfo }) {
  const { type, targetId, url } = targetInfo;
  const to = (method, params) => cdp(method, params, sessionId);
  const quiet = (p) => p.catch(() => {});
  const shows = type === "page" || type === "iframe";
  try {
    // the browser's own parts are none of the site's
    if (LOOK_ONLY && !/^(chrome|edge|chrome-extension|extension):/.test(url)) {
      // a page's own worker has no gate of its own: what it asks for comes by the page's
      if (type !== "worker") await to("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
      if (shows) {
        // a service worker would answer in the page's place, with requests of its own
        quiet(to("Network.enable"));
        quiet(to("Network.setBypassServiceWorker", { bypass: true }));
        quiet(to("Page.addScriptToEvaluateOnNewDocument", { source: NO_SOCKETS }));
      } else quiet(to("Runtime.evaluate", { expression: NO_SOCKETS }));
    }
    quiet(to("Target.setAutoAttach", FOLLOW));
    if (type === "page") {
      quiet(to("Page.enable"));
      quiet(to("Runtime.enable"));
      quiet(to("Emulation.setDeviceMetricsOverride", { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false }));
    }
    // known before it goes: a slow page answers nothing until it is there
    if (type === "page" && browser) {
      browser.tabs.push({ session: sessionId, id: targetId });
      browser.page ??= sessionId;
    }
    await to("Runtime.runIfWaitingForDebugger");
  } catch {
    if (LOOK_ONLY && browser) quiet(cdp("Target.closeTarget", { targetId }, null));
  }
}

/** A tab closed (by itself, or by `back`): the one before it is the tester's again. */
function left(session) {
  if (!browser?.tabs.some((t) => t.session === session)) return;
  browser.tabs = browser.tabs.filter((t) => t.session !== session);
  if (browser.page !== session) return;
  browser.page = browser.tabs.at(-1)?.session;
  if (!browser.page) cdp("Target.createTarget", { url: "about:blank" }, null).catch(() => {});
}

/** What was clicked may open a tab of its own: the tester goes along, as a person would. One that stays empty is closed. */
async function follow(before) {
  const tab = browser.tabs.filter((t) => !before.includes(t.session)).at(-1);
  if (!tab || browser.page === tab.session) return "";
  const was = browser.page;
  const held = gated;
  browser.page = tab.session;
  // a slow page is still an empty tab for a while; one whose page was stopped stays that way
  for (let i = 0; i < 30 && gated === held; i++) {
    const at = await where();
    if ((at && at !== "about:blank") || (i > 3 && (await evaluate("document.body?.innerText.trim() ?? ''").catch(() => "")))) {
      await settle();
      return " It opened in a new tab, and you are in it now: back closes it.";
    }
    await sleep(250);
  }
  browser.page = was;
  await cdp("Target.closeTarget", { targetId: tab.id }, null).catch(() => {});
  return "";
}

/** The page's own question ("Delete this?") holds everything up until it is answered: with Cancel, unless the click said ok. */
const boxes = [];
let okToBox = false;
function box({ type, message }, session) {
  const accept = type === "alert" || type === "beforeunload" || okToBox;
  cdp("Page.handleJavaScriptDialog", { accept }, session).catch(() => {});
  if (type !== "beforeunload" && boxes.length < 4) boxes.push(`“${clip(message, 200)}”${type === "alert" ? "" : `, answered ${accept ? "OK" : "Cancel"}`}`);
}
const boxesSay = () => (boxes.length ? `\n(The page showed a box: ${boxes.splice(0).join("; ")}.)` : "");

/** `session`: the tab the tester is in unless another is named; null: the browser itself. */
function cdp(method, params = {}, session = browser.page) {
  return new Promise((res, rej) => {
    const id = browser.nextId++;
    browser.pending.set(id, { res, rej });
    browser.ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
    setTimeout(() => {
      if (browser?.pending.has(id)) {
        browser.pending.delete(id);
        rej(new Error(`The browser didn't answer ${method} in 30 seconds.`));
      }
    }, 30_000);
  });
}

/** the saved test account is being signed in: that alone may send something */
let signingIn = false;
const stopped = [];
let gated = 0;
const DOES = /^(delete|remove|destroy|trash|archive|restore|cancel|approve|reject|accept|decline|confirm|verify|unsubscribe|opt-?out|activate|deactivate|enable|disable|publish|unpublish|send|resend|submit|pay|refund)$/i;
/** On some sites opening an address is enough to do something: /orders/5/delete, /unsubscribe?token=… A verb by itself is
 *  a page like any other (/publish/); with the one thing it is meant for, it is the doing. */
function actsWhenOpened(url) {
  try {
    const u = new URL(url);
    const q = [...u.searchParams];
    if (q.some(([k, v]) => /^(action|do|op|cmd|task)$/i.test(k) && DOES.test(v))) return true;
    const parts = u.pathname.split("/").filter(Boolean);
    const one = (x) => /^\d+$/.test(x) || (x.length >= 8 && /\d/.test(x) && !x.includes("."));
    return parts.some((x) => DOES.test(x)) && (parts.some(one) || q.some(([k]) => /^(id|.*token|key|code|.*nonce|hash|sig|signature|e|email|u|uid)$/i.test(k)));
  } catch {
    return false;
  }
}
function gate(p, session) {
  const read = /^(GET|HEAD|OPTIONS)$/i.test(p.request.method) && !actsWhenOpened(p.request.url);
  if (read || signingIn) return void cdp("Fetch.continueRequest", { requestId: p.requestId }, session).catch(() => {});
  gated++;
  // "nothing to show" leaves the page where it is; a refusal would put the browser's own error page in its place
  if (p.resourceType === "Document") cdp("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 204 }, session).catch(() => {});
  else cdp("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, session).catch(() => {});
  if (p.resourceType === "Ping") return;
  try {
    const u = new URL(p.request.url);
    const what = `${p.request.method} ${u.host}${u.pathname}`.slice(0, 160);
    if (!stopped.includes(what) && stopped.length < 6) stopped.push(what);
  } catch {
    /* not an address */
  }
}
/** what was stopped since the last answer, said once */
const stoppedSay = () => (stopped.length ? `\n(Look only: your browser stopped ${stopped.splice(0).join(", ")}. That is this browser's doing, not a fault of the app.)` : "");

const noted = () => boxesSay() + stoppedSay();

function kill(proc) {
  if (!proc?.pid) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else proc.kill("SIGTERM");
  } catch {
    /* gone */
  }
}

function stop() {
  if (!browser) return;
  // ended first: with the line closed, whatever stands still there would go on for a moment, and nothing would stop it
  kill(browser.proc);
  try {
    browser.ws.close();
  } catch {
    /* closed */
  }
  const dir = browser.profile;
  browser = null;
  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      break;
    } catch {
      spawnSync(process.execPath, ["-e", "setTimeout(()=>{},400)"]);
    }
  }
}

async function evaluate(expression) {
  const r = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(clip(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "page script failed", 200));
  return r.result?.value;
}

/** Wait for the page to settle after an action: a load if one starts, then a quiet moment. */
async function settle(ms = 8000) {
  const t0 = Date.now();
  await sleep(400);
  while (Date.now() - t0 < ms) {
    const state = await evaluate("document.readyState").catch(() => "loading");
    if (state === "complete") break;
    await sleep(250);
  }
  await sleep(500);
}

const where = async () => evaluate("location.href").catch(() => "");

// ─── page scripts (fixed: never text from the model) ───

const MASK = `(() => { for (const e of document.querySelectorAll('[data-mc-secret]')) { e.style.setProperty('-webkit-text-security', 'disc', 'important'); if (e.type !== 'password') e.type = 'password'; } return true; })()`;

const READ = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  for (const e of document.querySelectorAll('[data-mc-n]')) e.removeAttribute('data-mc-n');
  const sel = 'a[href],button,input,select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[contenteditable=true],summary';
  const items = []; let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    if (items.length >= 150) break;
    if (el.type === 'hidden' || !vis(el)) continue;
    n++; el.setAttribute('data-mc-n', String(n));
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    let label = el.getAttribute('aria-label') || '';
    if (!label && el.id) { const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) label = l.innerText; }
    if (!label) label = el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '';
    if (!label && tag !== 'input' && tag !== 'textarea' && tag !== 'select') label = el.innerText || '';
    label = label.replace(/\\s+/g, ' ').trim().slice(0, 80);
    let extra = '';
    const secret = type === 'password' || el.hasAttribute('data-mc-secret');
    if (tag === 'input' || tag === 'textarea') {
      if (type === 'checkbox' || type === 'radio') extra = el.checked ? ' (checked)' : ' (not checked)';
      else extra = secret ? (el.value ? ' value=(hidden)' : ' (empty)') : el.value ? ' value="' + String(el.value).slice(0, 60) + '"' : ' (empty)';
    } else if (tag === 'select') extra = ' selected="' + (el.options[el.selectedIndex]?.text || '').slice(0, 60) + '"';
    if (el.disabled) extra += ' (disabled)';
    const kind = tag === 'a' ? 'link' : tag === 'input' ? 'input ' + (type || 'text') : el.getAttribute('role') || tag;
    items.push('[' + n + '] ' + kind + ' "' + label + '"' + extra);
  }
  const text = (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim();
  return { url: location.href, title: document.title, text: text.slice(0, 6000), cut: text.length > 6000, items };
})()`;

const target = (n) => `document.querySelector('[data-mc-n="${Number(n)}"]')`;

async function findByText(text) {
  const want = JSON.stringify(String(text).toLowerCase().slice(0, 100));
  const n = await evaluate(`(() => { const want = ${want}; ${READ.slice(READ.indexOf("const vis"), READ.indexOf("for (const e of"))} for (const el of document.querySelectorAll('[data-mc-n]')) { const t = ((el.getAttribute('aria-label') || '') + ' ' + (el.innerText || '') + ' ' + (el.getAttribute('placeholder') || '') + ' ' + (el.value && el.type !== 'password' ? el.value : '')).toLowerCase(); if (t.includes(want) && vis(el)) return el.getAttribute('data-mc-n'); } return null; })()`);
  return n ? Number(n) : null;
}

async function center(n) {
  const r = await evaluate(`(() => { const el = ${target(n)}; if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, label: (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || '').replace(/\\s+/g, ' ').trim().slice(0, 60) }; })()`);
  if (!r) throw new Error(`There is no item [${n}] on the page now. Use read again to get fresh numbers.`);
  return r;
}

async function mouseClick(x, y) {
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

const KEYS = {
  Enter: { code: "Enter", key: "Enter", vk: 13, text: "\r" },
  Tab: { code: "Tab", key: "Tab", vk: 9 },
  Escape: { code: "Escape", key: "Escape", vk: 27 },
  Backspace: { code: "Backspace", key: "Backspace", vk: 8 },
  ArrowDown: { code: "ArrowDown", key: "ArrowDown", vk: 40 },
  ArrowUp: { code: "ArrowUp", key: "ArrowUp", vk: 38 },
  ArrowLeft: { code: "ArrowLeft", key: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", key: "ArrowRight", vk: 39 },
  PageDown: { code: "PageDown", key: "PageDown", vk: 34 },
  PageUp: { code: "PageUp", key: "PageUp", vk: 33 },
  Space: { code: "Space", key: " ", vk: 32, text: " " },
};
async function key(name) {
  const k = KEYS[name];
  if (!k) throw new Error(`Press one of: ${Object.keys(KEYS).join(", ")}.`);
  await cdp("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk });
}

async function focusAndClear(sel) {
  const ok = await evaluate(`(() => { const el = ${sel}; if (!el) return false; el.scrollIntoView({ block: 'center' }); el.focus(); if (typeof el.select === 'function') el.select(); else if (el.isContentEditable) document.execCommand('selectAll'); return true; })()`);
  if (!ok) throw new Error("That box isn't on the page now. Use read again.");
}

// ─── saved sign-in ───

function decrypt(blob) {
  const ps = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Console]::Out.Write([Convert]::ToBase64String($p))";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { input: blob, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  if (r.status !== 0 || !r.stdout) throw new Error("The saved sign-in couldn't be unlocked on this machine (it was saved under another Windows account, or on another PC). Save it again on this machine.");
  return Buffer.from(r.stdout.trim(), "base64").toString("utf8");
}

const FIELDS = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none'; };
  for (const e of document.querySelectorAll('[data-mc-user]')) e.removeAttribute('data-mc-user');
  const pw = [...document.querySelectorAll('input[type=password]')].find(vis) || [...document.querySelectorAll('input[data-mc-secret]')].find(vis) || [...document.querySelectorAll('input')].find((e) => vis(e) && (/password/i.test(e.getAttribute('autocomplete') || '') || /pass(word|wd)?\\b|^pw$/i.test((e.name || '') + ' ' + (e.id || '')))) || null;
  if (pw) pw.setAttribute('data-mc-secret', '1');
  const scope = (pw && pw.form) || document;
  const texts = [...scope.querySelectorAll('input')].filter((e) => vis(e) && !e.hasAttribute('data-mc-secret') && ['text', 'email', 'tel', ''].includes((e.getAttribute('type') || '').toLowerCase()));
  let user = texts.find((e) => /username|email/i.test(e.getAttribute('autocomplete') || '')) || texts.find((e) => (e.getAttribute('type') || '') === 'email');
  if (!user && pw) { const before = texts.filter((e) => e.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING); user = before[before.length - 1]; }
  if (!user && !pw) user = texts.find((e) => /user|email|login/i.test((e.name || '') + ' ' + (e.id || '') + ' ' + (e.placeholder || '')));
  if (user) user.setAttribute('data-mc-user', '1');
  return { pw: !!pw, user: !!user, origin: location.origin };
})()`;

async function login(args) {
  if (!LOGIN_ID || !LOGINS) throw new Error("No sign-in is saved for this app. Mark tests that need one as needs-you.");
  if (args?.id && args.id !== LOGIN_ID) throw new Error("That isn't the sign-in this test may use.");
  let entry;
  try {
    entry = (JSON.parse(fs.readFileSync(LOGINS, "utf8")).logins ?? []).find((l) => l.id === LOGIN_ID);
  } catch {
    entry = null;
  }
  if (!entry) throw new Error("The saved sign-in for this app was removed. Mark tests that need it as needs-you.");
  let f = await evaluate(FIELDS);
  if (f.origin !== entry.origin) throw new Error(`This page is on ${f.origin}; the saved sign-in is only ever filled in on ${entry.origin}. Open that site's sign-in page first.`);
  if (!f.pw && !f.user) throw new Error("There is no sign-in form on this page. Open the sign-in page first.");
  if (!f.pw && f.user) {
    // two-step sign-in: the name first, then the password on the next screen
    await focusAndClear("document.querySelector('[data-mc-user]')");
    await cdp("Input.insertText", { text: entry.username });
    await key("Enter");
    await settle();
    f = await evaluate(FIELDS);
    if (f.origin !== entry.origin) throw new Error("The sign-in moved to another site, so the password was not filled in. Mark the test needs-you and say which site it went to.");
    if (!f.pw) throw new Error("After the account name, no password box appeared. Read the page to see why.");
  }
  let secret = decrypt(entry.secret);
  try {
    if (f.user) {
      await focusAndClear("document.querySelector('[data-mc-user]')");
      await cdp("Input.insertText", { text: entry.username });
    }
    await evaluate(MASK);
    await focusAndClear("document.querySelector('[data-mc-secret]')");
    await cdp("Input.insertText", { text: secret });
  } finally {
    secret = "";
  }
  await evaluate(MASK);
  await key("Enter");
  await settle();
  return `Filled in the saved test account for ${entry.label} and pressed Enter. Now at ${await where()}. Use read or screenshot to see whether the sign-in worked.`;
}

// ─── tools ───

const TOOLS = [
  { name: "open", description: "Open an address (http or https) in the tester's browser and wait for it to load.", inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
  { name: "read", description: "Read the page: its address, title, visible text, and a numbered list of the things you can click or type into. Use the numbers with click and type; read again after the page changes.", inputSchema: { type: "object", properties: {} } },
  { name: "click", description: "Click an item by its number from read, or by words it shows. If the page asks something in a box of the browser's own (“Are you sure?”), it is answered Cancel, or OK with ok: true.", inputSchema: { type: "object", properties: { n: { type: "number" }, text: { type: "string" }, ok: { type: "boolean" } } } },
  { name: "type", description: "Type into a box by its number from read (what was in it is replaced). enter: true presses Enter afterwards.", inputSchema: { type: "object", properties: { n: { type: "number" }, text: { type: "string" }, enter: { type: "boolean" } }, required: ["n", "text"] } },
  { name: "press", description: `Press a key: ${Object.keys(KEYS).join(", ")}.`, inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] } },
  { name: "scroll", description: "Scroll the page down or up by most of a screen.", inputSchema: { type: "object", properties: { direction: { type: "string", enum: ["down", "up"] } } } },
  { name: "back", description: "Go back to the previous page. In a tab that was opened by a click, before anything else was opened in it: close it.", inputSchema: { type: "object", properties: {} } },
  { name: "wait", description: "Wait a few seconds (at most 10) for something on the page to finish.", inputSchema: { type: "object", properties: { seconds: { type: "number" } } } },
  { name: "screenshot", description: "See the page as a picture (saved as evidence for the owner). Give it a short name saying what it shows.", inputSchema: { type: "object", properties: { name: { type: "string" } } } },
  { name: "login", description: "On the app's sign-in page: fill in the saved test account and press Enter. You never see the password. Works only on that app's own site.", inputSchema: { type: "object", properties: {} } },
];

let shotN = 0;

async function run(name, a) {
  if (!TOOLS.some((t) => t.name === name)) throw new Error(`No tool called ${name}.`);
  await start();
  if (name === "open") {
    const raw = String(a?.url ?? "").trim();
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new Error("Give a full address starting with https:// or http://.");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http and https addresses can be opened.");
    const loaded = new Promise((res) => {
      const l = (m) => {
        if (m.method === "Page.loadEventFired" && m.sessionId === browser?.page) {
          browser?.listeners.delete(l);
          res(true);
        }
      };
      browser.listeners.add(l);
      setTimeout(() => {
        browser?.listeners.delete(l);
        res(false);
      }, 25_000);
    });
    const r = await cdp("Page.navigate", { url: u.toString() });
    if (r.errorText) throw new Error(`The page didn't open: ${r.errorText}`);
    const ok = await loaded;
    await settle(3000);
    const t = await evaluate("document.title").catch(() => "");
    return `${ok ? "Opened" : "Opened (still loading after 25 seconds)"} ${await where()}${t ? ` — "${clip(t, 100)}"` : ""}. Use read to see it.`;
  }
  if (name === "read") {
    await evaluate(MASK);
    const r = await evaluate(READ);
    return [`Address: ${r.url}`, `Title: ${r.title}`, "", "Text on the page:", r.text || "(none)", r.cut ? "(the text was cut at 6,000 characters by the tester's browser)" : "", "", "Things you can use:", ...(r.items.length ? r.items : ["(none)"])].join("\n");
  }
  if (name === "click") {
    let n = typeof a?.n === "number" ? a.n : null;
    if (n === null && a?.text) {
      await evaluate(READ);
      n = await findByText(a.text);
      if (n === null) throw new Error(`Nothing on the page shows "${clip(a.text, 60)}".`);
    }
    if (n === null) throw new Error("Say which item: its number from read, or its words.");
    const c = await center(n);
    const before = browser.tabs.map((t) => t.session);
    okToBox = a?.ok === true;
    await mouseClick(c.x, c.y).finally(() => settle());
    okToBox = false;
    const tab = await follow(before);
    return `Clicked [${n}]${c.label ? ` "${c.label}"` : ""}. Now at ${await where()}.${tab}`;
  }
  if (name === "type") {
    const n = Number(a?.n);
    const secretBox = await evaluate(`(() => { const el = ${target(n)}; return !!el && el.hasAttribute('data-mc-secret'); })()`);
    if (secretBox) throw new Error("That box holds the saved password. Leave it to the login tool.");
    await focusAndClear(target(n));
    await cdp("Input.insertText", { text: String(a?.text ?? "").slice(0, 4000) });
    const before = browser.tabs.map((t) => t.session);
    if (a?.enter) {
      await key("Enter");
      await settle();
    }
    const tab = await follow(before);
    return `Typed into [${n}]${a?.enter ? " and pressed Enter" : ""}. Now at ${await where()}.${tab}`;
  }
  if (name === "press") {
    const before = browser.tabs.map((t) => t.session);
    await key(String(a?.key ?? ""));
    await settle(4000);
    const tab = await follow(before);
    return `Pressed ${a.key}. Now at ${await where()}.${tab}`;
  }
  if (name === "scroll") {
    await evaluate(`window.scrollBy(0, ${a?.direction === "up" ? -1 : 1} * Math.round(innerHeight * 0.8))`);
    await sleep(400);
    return `Scrolled ${a?.direction === "up" ? "up" : "down"}.`;
  }
  if (name === "back") {
    const tab = browser.tabs.find((t) => t.session === browser.page);
    if (browser.tabs.length > 1 && (await cdp("Page.getNavigationHistory")).currentIndex === 0) {
      await cdp("Target.closeTarget", { targetId: tab.id }, null);
      for (let i = 0; i < 20 && browser.page === tab.session; i++) await sleep(100);
      return `Closed that tab. Now at ${await where()}.`;
    }
    await evaluate("history.back()");
    await settle();
    return `Went back. Now at ${await where()}.`;
  }
  if (name === "wait") {
    const s = Math.max(0.5, Math.min(10, Number(a?.seconds) || 2));
    await sleep(s * 1000);
    return `Waited ${s} seconds.`;
  }
  if (name === "screenshot") {
    await evaluate(MASK);
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    let saved = "";
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      shotN += 1;
      const slug = String(a?.name ?? "page").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "page";
      const file = `${String(shotN).padStart(2, "0")}-${slug}.png`;
      fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.data, "base64"));
      saved = file;
    }
    return { image: r.data, text: `Screenshot of ${await where()}${saved ? `, saved as ${saved}` : ""}.` };
  }
  if (name === "login") {
    signingIn = true;
    try {
      const said = await login(a);
      if (LOOK_ONLY) await sleep(2500);
      return said;
    } finally {
      signingIn = false;
    }
  }
}

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const rl = createInterface({ input: process.stdin });
rl.on("line", async (raw) => {
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (m.id === undefined) return;
  try {
    if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "tester", version: "1.0.0" } } });
    if (m.method === "ping") return send({ jsonrpc: "2.0", id: m.id, result: {} });
    if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
    if (m.method === "tools/call") {
      try {
        const out = await run(m.params?.name, m.params?.arguments ?? {});
        const content = typeof out === "string" ? [{ type: "text", text: out + noted() }] : [{ type: "image", data: out.image, mimeType: "image/png" }, { type: "text", text: out.text + noted() }];
        return send({ jsonrpc: "2.0", id: m.id, result: { content } });
      } catch (e) {
        return send({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: clip(e?.message ?? e, 400) + noted() }] } });
      }
    }
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "method not found" } });
  } catch (e) {
    send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: clip(e?.message ?? e, 300) } });
  }
});
rl.on("close", () => {
  stop();
  process.exit(0);
});
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => {
  stop();
  process.exit(0);
});
process.on("exit", () => {
  if (browser) kill(browser.proc);
});
