// Nothing that is kept goes at one press (rule 360): whatever deletes, removes, clears or retires something asks first, either through
// components/ui/RemoveButton.tsx (the first press says "Delete?", the second does it), with confirm(), or as the second step of a question.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");

/** Places that take something away at one press, on purpose, and why. "file: name of the function, or words of the press" */
const KNOWN = {
  "components/hub/AgentsFallbackPanel.tsx: a list saved without one": "an order of agents: it stands under “add:” at once, where one press puts it back",
  'components/hub/NewProject.tsx: "purge"': "the second step: pressed from the question “Delete … for good?”",
  'components/hub/RunsSection.tsx: "reject"': "the answer to the question it stands in; the plan stays to be read",
  'components/hub/TeamPanel.tsx: action: "reset"': "the teammate's next message starts a new session; the old one stays on the Projects page",
  "components/HermesLabSection.tsx: stop": "stops a goal that is running; its record stays",
  "components/AppearanceCustom.tsx: stop": "stops handing a look to other machines; every machine keeps the one it has",
  "components/InboxSection.tsx: off": "this device's own switch for its notifications; the same switch puts them back",
  "components/workbench/WorkbenchSection.tsx: askRemove": "pressed from the question “Remove this project?”, and the project can be put back",
};

const VERBS = "remove|delete|forget|discard|retire|purge|disconnect|clear|unsubscribe|revoke|reject|reset";
const TAKES = new RegExp(`\\bmethod: "DELETE"|\\btakeAway\\(|[(,] ?"(?:DELETE|${VERBS})"\\)|\\baction: "[\\w-]*(?:${VERBS})[\\w-]*"|\\bclearChat\\(`, "g");
/** a list saved without one of its own: `save(list.filter((x) => x.id !== id))` */
const LEAVES_OUT = /\b(?:save|put|persist|patch|write)\w*\((?:[^()]|\([^()]*\))*?\.filter\(\(?(\w+)\)? => \1(?:\.\w+)? !== /g;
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
/** the element a prop stands on: the nearest "<Name" before it */
const element = (s, at) => [...s.slice(Math.max(0, at - 2000), at).matchAll(/<([A-Za-z][\w.]*)(?=[\s>])/g)].at(-1)?.[1] ?? "";
/** a prop a component of ours is handed, pressed there without a question: `<Row onDelete={…}/>` where Row has `onClick={onDelete}` */
const PROP = /\bon(?:Delete|Remove|Clear|Discard|Reject|Reset|Forget|Retire|Drop\w*)=\{/g;
let drawn = null;
function pressedThere(name, prop) {
  drawn ??= files("components").map((f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
  const home = drawn.filter((s) => new RegExp(`function ${name}\\b|const ${name} = `).test(s));
  return home.some((s) => handlers(s, "onClick").some((h) => new RegExp(`\\b${prop}\\b`).test(h.text) && !ASKED.test(h.text)));
}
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
  const asks = handlers(s, "onRemove").filter((h) => element(s, h.at) === "RemoveButton");
  const clicks = handlers(s, "onClick");
  for (const m of s.matchAll(PROP)) {
    const prop = m[0].slice(0, -2), on = element(s, m.index);
    if (/^[A-Z]/.test(on) && on !== "RemoveButton" && pressedThere(on, prop)) clicks.push({ at: m.index, text: block(s, m.index + m[0].length - 1) });
  }
  const fns = functions(s);
  const found = [];
  const seen = new Set();
  // who takes something away: directly, or by calling one of the same file that does
  const around = (at) => fns.filter((f) => at > f.at && at < f.end).sort((a, b) => b.at - a.at)[0];
  const marks = [...s.matchAll(TAKES), ...s.matchAll(LEAVES_OUT)].map((m) => ({ index: m.index, 0: m[1] && /filter/.test(m[0]) ? "a list saved without one" : m[0].replace(/^[(,] ?|\)$/g, "") }));
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (inside(asks, m.index) || inside(clicks, m.index)) continue;
    const fn = around(m.index);
    if (!fn || ASKED.test(fn.text) || /^[A-Z]/.test(fn.name) || marks.some((x) => x.of === fn.name)) continue;
    for (const c of s.matchAll(new RegExp(`\\b${fn.name}\\(`, "g"))) if (around(c.index) && around(c.index).name !== fn.name) marks.push({ index: c.index, 0: fn.name, of: fn.name });
  }
  for (const m of marks) {
    if (inside(asks, m.index)) continue;
    const press = inside(clicks, m.index);
    if (press) {
      if (!ASKED.test(press.text)) found.push([`${file}:${line(s, m.index)}`, m[0]]);
      continue;
    }
    // in a function: the innermost one around it that has a name, then whoever presses that
    const fn = around(m.index);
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

test("what couldn't be taken away is said: every DELETE of a page goes through takeAway, or reads the answer itself", () => {
  process.chdir(root);
  const bare = files("components").filter((f) => /^ *(?:await )?fetch\([^\n]*method: "DELETE" \}\)(?:;|\.then\(\w+\))/m.test(fs.readFileSync(f, "utf8")) || /=> fetch\([^\n]*method: "DELETE" \}\)\.then\(\w+\)/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(bare, ["components/HermesLabSection.tsx"], "it stops a goal; the list shows whether it stopped");
  const s = fs.readFileSync("components/ui/RemoveButton.tsx", "utf8");
  assert.match(s, /e\.repeat && e\.preventDefault\(\)/, "Enter held down is one press");
  assert.match(s, /didn't work: /);
});

test("the check itself finds what it is there for", () => {
  const one = (src) => onePress("x.tsx", src).map(([, n]) => n);
  assert.deepEqual(one(`<button onClick={() => fetch("/api/x?id=1", { method: "DELETE" })}>`), [`method: "DELETE"`]);
  assert.deepEqual(one(`const del = async (id: string) => {\n  await fetch(u, { method: "DELETE" });\n};\n<b onClick={() => del(x.id)}/>`), ["del"]);
  assert.deepEqual(one(`const del = (id: string) => post({ action: "remove", id });\n<b onClick={() => void del(x.id)}/>`), ["del"]);
  assert.deepEqual(one(`function gone() {\n  post({ action: "app-remove" });\n}\n<b onClick={gone}/>`), ["gone"]);
  // in two steps, and a list saved without one of its own
  assert.deepEqual(one(`const call = (id: string) => post({ action: "remove", id });\nconst gone = (id: string) => {\n  void call(id);\n};\n<b onClick={() => gone(x.id)}/>`), ["gone"]);
  assert.deepEqual(one(`const drop = (id: string) => saveList(list.filter((x) => x.id !== id));\n<b onClick={() => drop(x.id)}/>`), ["drop"]);
  assert.deepEqual(one(`<b onClick={() => act(x.id, "reject")}/>`), [`"reject"`]);
  // only the button that asks is believed: another one's onRemove is pressed wherever that one draws it
  assert.deepEqual(one(`<RemoveButton what="x" onRemove={() => takeAway(u)}/>`), []);
  // asked: by the button, by a question box, as the second step
  assert.deepEqual(one(`const del = async (id: string) => {\n  await fetch(u, { method: "DELETE" });\n};\n<RemoveButton what="x" onRemove={() => del(x.id)}/>`), []);
  assert.deepEqual(one(`<button onClick={() => { if (confirm("Sure?")) post({ action: "remove", id }); }}>`), []);
  assert.deepEqual(one(`<button onClick={() => { setAsk(null); post({ action: "delete", id }); }}>`), []);
  // and what gives rather than takes is left alone
  assert.deepEqual(one(`<button onClick={() => post({ action: "add", id })}>`), []);
});
