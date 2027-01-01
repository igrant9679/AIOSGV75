// Nothing that is kept goes at one press (rule 360): whatever deletes, removes, clears or retires something asks first, either through
// components/ui/RemoveButton.tsx (the first press says "Delete?", the second does it), with confirm(), or as the second step of a question.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

/** Places that take something away at one press, on purpose, and why. "file: name of the function, or words of the press" */
const KNOWN = {
  "components/HermesLabSection.tsx: stop": "stops a goal that is running; its record stays",
  "components/AppearanceCustom.tsx: stop": "stops handing a look to other machines; every machine keeps the one it has",
  "components/InboxSection.tsx: off": "this device's own switch for its notifications; the same switch puts them back",
  "components/workbench/WorkbenchSection.tsx: askRemove": "pressed from the question “Remove this project?”, and the project can be put back",
};

const TAKES = /\bmethod: "DELETE"|, "DELETE"\)|\baction: "[\w-]*(?:remove|delete|forget|discard|retire|purge|disconnect|clear|unsubscribe|revoke)[\w-]*"|\bclearChat\(/g;
/** it asked already: confirm(), or the press closes the question it stands in */
const ASKED = /\bconfirm\(|\bset(?:\w*Ask\w*|Confirm\w*|Pending|Sure)\((?:null|false)\)/;

function files(dir, out = []) {
  for (const n of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = `${dir}/${n.name}`;
    if (n.isDirectory()) files(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

/** from an opening bracket to the one that closes it; what stands in quotes isn't looked at twice, which is good enough for our own code */
function block(s, open) {
  const pair = { "{": "}", "(": ")" }[s[open]];
  let deep = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === s[open]) deep++;
    else if (s[i] === pair && --deep === 0) return s.slice(open, i + 1);
  }
  return s.slice(open);
}

const handlers = (s, name) => [...s.matchAll(new RegExp(`\\b${name}=\\{`, "g"))].map((m) => ({ at: m.index, text: block(s, m.index + name.length + 1) }));
const inside = (list, at) => list.find((h) => at > h.at && at < h.at + h.text.length + 12);
const line = (s, at) => s.slice(0, at).split("\n").length;

/** the named functions of a file with their bodies: `const remove = async (id) => …` and `function remove(…) {…}` */
function functions(s) {
  const out = [];
  for (const m of s.matchAll(/^ *(?:export )?const (\w+) = (?:useCallback\()?(?:async )?(?:\([^\n]*?\)|\w+)(?:: [^\n=]+)? => ?/gm)) {
    const from = m.index + m[0].length;
    out.push({ name: m[1], at: m.index, text: s[from] === "{" ? block(s, from) : s.slice(from, s.indexOf(";\n", from) + 1 || undefined), end: 0 });
  }
  for (const m of s.matchAll(/^ *(?:export (?:default )?)?(?:async )?function (\w+)\(/gm)) {
    const args = block(s, m.index + m[0].length - 1);
    const from = s.indexOf("{", m.index + m[0].length - 1 + args.length);
    out.push({ name: m[1], at: m.index, text: block(s, from) });
  }
  return out.map((f) => ({ ...f, end: s.indexOf(f.text, f.at) + f.text.length }));
}

/** what takes something away at one press in a file: [where, which name KNOWN would have for it] */
export function onePress(file, src) {
  const s = src.replace(/\r\n/g, "\n");
  const clicks = handlers(s, "onClick");
  const asks = handlers(s, "onRemove");
  const fns = functions(s);
  const found = [];
  const seen = new Set();
  for (const m of s.matchAll(TAKES)) {
    if (inside(asks, m.index)) continue;
    const press = inside(clicks, m.index);
    if (press) {
      if (!ASKED.test(press.text)) found.push([`${file}:${line(s, m.index)}`, m[0]]);
      continue;
    }
    // in a function: the innermost one around it that has a name, then whoever presses that
    const fn = fns.filter((f) => m.index > f.at && m.index < f.end).sort((a, b) => b.at - a.at)[0];
    if (!fn || seen.has(fn.name) || ASKED.test(fn.text)) continue;
    seen.add(fn.name);
    const call = new RegExp(`\\b${fn.name}\\(|^\\{${fn.name}\\}$`);
    for (const c of clicks) if (call.test(c.text) && !ASKED.test(c.text)) found.push([`${file}:${line(s, c.at)}`, fn.name]);
  }
  return found;
}

test("whatever takes something away asks first", () => {
  process.chdir(root);
  const used = new Set();
  const bad = [];
  for (const f of [...files("components"), ...files("app")]) {
    for (const [where, name] of onePress(f, fs.readFileSync(f, "utf8"))) {
      const known = `${f}: ${name}`;
      if (KNOWN[known]) used.add(known);
      else bad.push(`${where} (${name})`);
    }
  }
  assert.deepEqual(bad, [], `these take something away at one press: use components/ui/RemoveButton.tsx\n${bad.join("\n")}`);
  assert.deepEqual(Object.keys(KNOWN).filter((k) => !used.has(k)), [], "KNOWN names a place that isn't there any more");
});

test("the bin is drawn by the button that asks, and nowhere else as a button", () => {
  process.chdir(root);
  const bins = files("components").filter((f) => /<IconTrash\b/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(bins, ["components/ui/RemoveButton.tsx"]);
});

test("the button asks: one press never does it, and neither does a double tap", () => {
  process.chdir(root);
  const s = fs.readFileSync("components/ui/RemoveButton.tsx", "utf8");
  const press = s.slice(s.indexOf("const press ="), s.indexOf("return (\n") < 0 ? s.indexOf("return (\r\n") : s.indexOf("return (\n"));
  const asks = press.indexOf("if (!sure)");
  const soon = press.indexOf("TOO_SOON");
  const does = press.indexOf("onRemove()");
  assert.ok(asks > 0 && soon > asks && does > soon, press);
  assert.match(s, /const TOO_SOON = [3-9]\d\d;/);
});

test("the check itself finds what it is there for", () => {
  const one = (src) => onePress("x.tsx", src).map(([, n]) => n);
  assert.deepEqual(one(`<button onClick={() => fetch("/api/x?id=1", { method: "DELETE" })}>`), [`method: "DELETE"`]);
  assert.deepEqual(one(`const del = async (id: string) => {\n  await fetch(u, { method: "DELETE" });\n};\n<b onClick={() => del(x.id)}/>`), ["del"]);
  assert.deepEqual(one(`const del = (id: string) => post({ action: "remove", id });\n<b onClick={() => void del(x.id)}/>`), ["del"]);
  assert.deepEqual(one(`function gone() {\n  post({ action: "app-remove" });\n}\n<b onClick={gone}/>`), ["gone"]);
  // asked: by the button, by a question box, as the second step
  assert.deepEqual(one(`const del = async (id: string) => {\n  await fetch(u, { method: "DELETE" });\n};\n<RemoveButton what="x" onRemove={() => del(x.id)}/>`), []);
  assert.deepEqual(one(`<button onClick={() => { if (confirm("Sure?")) post({ action: "remove", id }); }}>`), []);
  assert.deepEqual(one(`<button onClick={() => { setAsk(null); post({ action: "delete", id }); }}>`), []);
  // and what gives rather than takes is left alone
  assert.deepEqual(one(`<button onClick={() => post({ action: "add", id })}>`), []);
});
