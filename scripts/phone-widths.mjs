// Rule 57: does every page hold a phone's width? Looks at each page of a RUNNING Daedalus in a browser without a window and names what
// runs past the screen's edge or is cut off there (a panel hides what sticks out of it, so the page itself measures fine), what you press or
// fill in that sticks out of its own card or lies half outside a row that cuts it (rule 342), what is squeezed
// to a few letters' width or stands beside a button in many short lines (rule 371), a field whose hint doesn't fit in it (rule 369), and a number with the wrong word ("1 runs", lib/countWords.ts).
//   node scripts/phone-widths.mjs [http://localhost:3000] [390x844,440x950,852x393] [/work,/runs]
// It only opens pages and presses nothing. Class names and sizes are printed, of a page's words only the "1 runs". Needs Edge or Chrome.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [base = "http://localhost:3000", sizes = "390x844,440x950,852x393", only] = process.argv.slice(2);
const SIDE_BY_SIDE = 4;
const LOAD_MS = 4500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = path.join(import.meta.dirname, "..", "app");
/** every folder with a page of its own, but for those that need something in their address */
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

/** runs in the page */
function measure() {
  const W = document.documentElement.clientWidth;
  /** what holds a thing that sticks out: "auto" / "scroll" can be scrolled to, "hidden" cuts it off, "" pushes the page wide */
  const heldBy = (e) => {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const how = getComputedStyle(p).overflowX;
      // …: a line that is shortened on purpose
      if (how !== "visible" && p.getBoundingClientRect().right <= W + 1) return getComputedStyle(p).textOverflow === "ellipsis" ? "auto" : how;
    }
    return "";
  };
  const found = [];
  for (const e of document.querySelectorAll("body *")) {
    const b = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    if (!b.width || !b.height || b.right <= W + 2 || b.left >= W || s.position === "fixed" || s.visibility === "hidden" || s.opacity === "0") continue;
    if (e.parentElement && found.some((f) => f.e.contains(e))) continue;
    const how = heldBy(e);
    // a drawing nobody reads, held by its frame: cut off on purpose (rule 329)
    if (how && how !== "auto" && e.closest('svg[aria-hidden="true"]')) continue;
    if (how !== "auto" && how !== "scroll") found.push({ e, text: `${how ? "cut off" : "too wide"}: ${e.tagName.toLowerCase()} ${Math.round(b.left)}–${Math.round(b.right)} "${String(e.className.baseVal ?? e.className).slice(0, 60)}"` });
  }
  const say = found.map((f) => f.text).slice(0, 5);
  const cls = (e) => `"${String(e.className.baseVal ?? e.className).slice(0, 60)}"`;
  for (const e of document.querySelectorAll("main :is(button, select, input, textarea)")) {
    const b = e.getBoundingClientRect();
    if (!b.width || !b.height || b.right <= 0 || b.left >= W || getComputedStyle(e).position === "absolute" || e.closest("details:not([open]) > :not(summary)")) continue;
    for (let p = e.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement) {
      const [s, r] = [getComputedStyle(p), p.getBoundingClientRect()];
      if (s.overflowX === "auto" || s.overflowX === "scroll") break;
      const card = parseFloat(s.borderRightWidth) >= 1 && parseFloat(s.borderTopRightRadius) >= 8;
      if ((card || s.overflowX !== "visible") && b.right > r.right + 1) {
        say.push(`sticks out of its card by ${Math.round(b.right - r.right)}: ${e.tagName.toLowerCase()} ${cls(e)} in ${cls(p)}`);
        break;
      }
    }
  }
  for (const e of document.querySelectorAll("main p, main span, main div, main li")) {
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    const [b, s] = [e.getBoundingClientRect(), getComputedStyle(e)];
    if (own.length < 40 || !b.width || s.whiteSpace === "nowrap" || s.position === "absolute" || e.closest("details:not([open]) > :not(summary)")) continue;
    if (b.width < 110 && b.height > 80) say.push(`squeezed: ${e.tagName.toLowerCase()} ${Math.round(b.width)} wide, ${Math.round(b.height)} high ${cls(e)}`);
  }
  // many short lines beside something, where the card has room for the words under it (rule 371)
  for (const e of document.querySelectorAll("main p, main span, main div, main li, main a")) {
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    const [b, s] = [e.getBoundingClientRect(), getComputedStyle(e)];
    if (own.length < 40 || !b.width || W > 700 || s.position === "absolute" || e.closest("details:not([open]) > :not(summary)")) continue;
    const lines = Math.round((b.height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)) / (parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.4));
    let card = e.parentElement;
    while (card && card.tagName !== "MAIN" && !(parseFloat(getComputedStyle(card).borderTopWidth) >= 1 && parseFloat(getComputedStyle(card).borderTopRightRadius) >= 8)) card = card.parentElement;
    const room = (card ?? document.body).getBoundingClientRect().width;
    if (lines > 4 && b.width < room * 0.55) say.push(`${lines} short lines, ${Math.round(b.width)} wide in a card of ${Math.round(room)}: ${cls(e)}`);
  }
  for (const e of document.querySelectorAll("main input:is([type=text], [type=password], [type=search], :not([type])), main textarea")) {
    const w = e.getBoundingClientRect().width;
    if (w && w < 110) say.push(`a field of only ${Math.round(w)}: ${cls(e)}`);
  }
  // a hint that is cut off in the middle says less than a shorter one (rule 369); in a textarea it wraps
  const pen = document.createElement("canvas").getContext("2d");
  for (const e of document.querySelectorAll("main input[placeholder]")) {
    const s = getComputedStyle(e);
    if (e.value || !e.placeholder || !e.getBoundingClientRect().width || e.closest("details:not([open]) > :not(summary)")) continue;
    pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const over = pen.measureText(e.placeholder).width - (e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight));
    if (over > 1) say.push(`its hint is cut off by ${Math.ceil(over)}: "${e.placeholder}"`);
  }
  const words = new Set();
  const texts = document.createTreeWalker(document.querySelector("main") ?? document.body, NodeFilter.SHOW_TEXT);
  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    const e = t.parentElement?.closest("p, li, button, a, h1, h2, h3, td, span, div");
    if (!e || /^(SCRIPT|STYLE|TEXTAREA|PRE|CODE)$/.test(t.parentElement.tagName)) continue;
    for (const m of e.textContent.matchAll(/(?<![\d.,:/-])\b1 (?:run|file|session|prompt|conversation|message|turn|commit|payment|repo|event|item|word|build|link|repl|request|task|machine|agent|page|day|hour|minute|step|fact)(?:s|ies)\b/g)) words.add(m[0]);
  }
  for (const w of words) say.push(`the wrong word for one: "${w}"`);
  return { wide: document.documentElement.scrollWidth, screen: W, found: say.slice(0, 8) };
}

async function look(list) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "phone-widths-"));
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
    const waits = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      waits.get(m.id)?.(m.result ?? {});
    };
    const ask = (method, params = {}) => new Promise((r) => (waits.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
    await ask("Page.enable");
    await ask("Page.addScriptToEvaluateOnNewDocument", { source: "try{localStorage.setItem('mc-help-welcomed','1')}catch{}" });
    for (const page of list) {
      await ask("Page.navigate", { url: base + page });
      await sleep(LOAD_MS);
      for (const size of sizes.split(",")) {
        const [width, height] = size.split("x").map(Number);
        await ask("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
        await sleep(500);
        const { result } = await ask("Runtime.evaluate", { expression: `(${measure})()`, returnByValue: true });
        const v = result?.value;
        if (!v) out.push(`${page} at ${size}: couldn't be measured`);
        else if (v.wide > v.screen || v.found.length) out.push([`${page} at ${size}: the page is ${v.wide} wide on ${v.screen}`, ...v.found].join("\n    "));
      }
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
console.log(said.length ? said.join("\n") : `All ${pages.length} pages hold ${sizes.replaceAll(",", ", ")}.`);
process.exitCode = said.length ? 1 : 0;
