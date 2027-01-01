// The pages are drawn once, when the version is built. Does each still hold on another day, in another time zone and at another hour?
// A word that differs from the drawn one ("Thu", "12/18") makes the browser throw the whole page away and draw it again: slower,
// and the look was lost with it (rule 337). Opens every page of a RUNNING, BUILT Daedalus with the browser's clock moved on and names
// the pages where that happens. It only opens pages and presses nothing. Needs Edge or Chrome.
//   node scripts/next-day.mjs [http://localhost:3000] [/schedule,/analytics]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [base = "http://localhost:3000", only] = process.argv.slice(2);
const SIDE_BY_SIDE = 4;
const LOAD_MS = 1800;
const DAYS = 33; // another day, weekday, month
const ZONE = "Asia/Tokyo"; // another hour, and often another day
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = path.join(import.meta.dirname, "..", "app");
const walk = (dir, at = "") =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() && !/^(api|\[)/.test(d.name) ? walk(path.join(dir, d.name), d.name.startsWith("(") ? at : `${at}/${d.name}`) : d.name === "page.tsx" ? [at || "/"] : [],
  );
const pages = only ? only.split(",") : walk(root).sort();

const browser = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => fs.existsSync(p));
if (!browser) throw new Error("No Edge or Chrome found here.");

/** runs in the page, before anything of it */
function later(days) {
  const Real = Date;
  const ahead = days * 86_400_000;
  window.Date = class extends Real {
    constructor(...a) {
      if (a.length) super(...a);
      else super(Real.now() + ahead);
    }
    static now() {
      return Real.now() + ahead;
    }
  };
  try {
    localStorage.setItem("mc-help-welcomed", "1");
  } catch {}
}

async function look(list) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "next-day-"));
  const child = spawn(browser, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${home}`, "--no-first-run", "--disable-extensions", "--disable-sync", "--disable-features=msImplicitSignin", "about:blank"], { stdio: "ignore" });
  const out = [];
  try {
    const at = path.join(home, "DevToolsActivePort");
    for (let i = 0; i < 60 && !fs.existsSync(at); i++) await sleep(250);
    const port = fs.readFileSync(at, "utf8").split("\n")[0].trim();
    const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    let errors = [];
    const waits = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.method === "Runtime.exceptionThrown") errors.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split("\n")[0].slice(0, 140));
      waits.get(m.id)?.(m.result ?? {});
    };
    const ask = (method, params = {}) => new Promise((r) => (waits.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
    await ask("Page.enable");
    await ask("Runtime.enable");
    await ask("Emulation.setTimezoneOverride", { timezoneId: ZONE });
    await ask("Page.addScriptToEvaluateOnNewDocument", { source: `(${later})(${DAYS})` });
    for (const page of list) {
      errors = [];
      await ask("Page.navigate", { url: base + page });
      await sleep(LOAD_MS);
      // a busy computer may still be loading it: no answer is not "its look is gone"
      let found;
      for (let i = 0; i < 20 && !found; i++) {
        if (i) await sleep(500);
        found = (await ask("Runtime.evaluate", { expression: "document.readyState === 'complete' ? document.documentElement.dataset.shell + '|' + document.documentElement.dataset.theme : ''", returnByValue: true })).result?.value;
      }
      const redrawn = errors.filter((x) => /#(?:418|423|425)\b|ydrat/.test(x));
      if (redrawn.length) out.push(`${page}: drawn again`);
      if (!found) out.push(`${page}: didn't load in time, so it wasn't looked at`);
      else if (/undefined/.test(found)) out.push(`${page}: its look is gone (${found})`);
      for (const x of errors.filter((e) => !redrawn.includes(e))) out.push(`${page}: ${x}`);
    }
    ws.close();
  } finally {
    child.kill();
    for (let i = 0; i < 10; i++) {
      try {
        fs.rmSync(home, { recursive: true, force: true });
        break;
      } catch {
        await sleep(300);
      }
    }
  }
  return out;
}

await fetch(base).catch(() => {
  throw new Error(`Nothing answers at ${base}.`);
});
const said = (await Promise.all(Array.from({ length: SIDE_BY_SIDE }, (_, k) => look(pages.filter((_, i) => i % SIDE_BY_SIDE === k))))).flat();
console.log(said.length ? said.sort().join("\n") : `All ${pages.length} pages hold ${DAYS} days later and in another time zone.`);
process.exitCode = said.length ? 1 : 0;
