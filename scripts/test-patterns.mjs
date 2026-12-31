// node scripts/test-patterns.mjs
//
// Is there a pattern in the code that some text keeps busy for ever? "^(?:[ -~]|\p{L})*$" reads a letter in two ways, so a
// text of n letters with one odd sign at its end has 2^n ways to fail, and while one is tried the whole server stands still.
// (31 Dec 2026: one such pattern before it was released, three that were live for a day, in what a session at work says.)
// Every pattern that repeats a group is tried with texts made from it: the group gone through 32 times the same way, and an
// ending it can't take. One that is still at it after three seconds never ends. A pattern that is only slow over a very long
// text is not found here: that is a matter of how long its texts can be.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

const STUCK_MS = 3000;
const TIMES = 32;
const ENDS = ["", "\u0001", "✗", " \u0001", "\n\u0001"];

if (!isMainThread) {
  parentPort.on("message", ({ source, flags, texts }) => {
    const re = new RegExp(source, flags.replace(/[gy]/g, ""));
    for (const text of texts) {
      parentPort.postMessage({ trying: text });
      re.test(text);
    }
    parentPort.postMessage({ done: true });
  });
} else {
  const { default: ts } = await import("typescript");
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

  // ---- a small reader of patterns: enough to make texts from one
  const read = (s) => {
    let i = 0;
    const either = () => {
      const ways = [row()];
      while (s[i] === "|") {
        i++;
        ways.push(row());
      }
      return { is: "either", ways };
    };
    const row = () => {
      const parts = [];
      while (i < s.length && s[i] !== "|" && s[i] !== ")") {
        const one = piece();
        const q = /^(?:[*+?]|\{(\d+)(?:(,)(\d*))?\})\??/.exec(s.slice(i));
        if (!q) {
          parts.push(one);
          continue;
        }
        i += q[0].length;
        const sign = q[0][0];
        const min = sign === "+" ? 1 : sign === "{" ? Number(q[1]) : 0;
        parts.push({ is: "again", of: one, min, max: sign === "?" ? 1 : sign !== "{" ? Infinity : !q[2] ? min : q[3] ? Number(q[3]) : Infinity });
      }
      return { is: "row", parts };
    };
    const NOTHING = () => ({ is: "row", parts: [] });
    const piece = () => {
      const c = s[i];
      if (c === "(") {
        const kind = /^\((?:\?(?:[:=!]|<[=!]|<[^>]+>))?/.exec(s.slice(i))[0];
        i += kind.length;
        const inner = either();
        i++;
        return /[=!]$/.test(kind) ? NOTHING() : inner; // what only looks ahead or back takes no text
      }
      if (c === "[") {
        let j = s[i + 1] === "^" ? i + 2 : i + 1;
        while (s[j] !== "]") j += s[j] === "\\" ? 2 : 1;
        const set = s.slice(i, j + 1);
        i = j + 1;
        return { is: "sign", set };
      }
      if (c === "\\") {
        const set = /^\\(?:u\{[^}]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[pP]\{[^}]+\}|k<[^>]+>|[\s\S])/.exec(s.slice(i))[0];
        i += set.length;
        return /^\\[bBk1-9]/.test(set) ? NOTHING() : { is: "sign", set };
      }
      i++;
      return c === "^" || c === "$" ? NOTHING() : { is: "sign", set: c === "." ? "." : `[${c === "]" ? "\\]" : c}]` };
    };
    return either();
  };

  const SIGNS = [..."abcxyzABZ019 \t\n.,;:!?-_/\\'\"`()[]{}<>|&*+=@#$%^~éλ✗…–“”•·"];
  const known = new Map();
  /** the signs a set takes */
  const signsOf = (set, flags) => {
    const key = `${flags} ${set}`;
    if (!known.has(key)) {
      const re = new RegExp(`^(?:${set})$`, flags.replace(/[gmy]/g, ""));
      const some = SIGNS.filter((c) => re.test(c));
      for (let c = 0; c < 0x3000 && !some.length; c++) if (re.test(String.fromCharCode(c))) some.push(String.fromCharCode(c));
      known.set(key, some);
    }
    return known.get(key);
  };
  // the same texts each time: a test that fails now and then helps nobody
  let seed = 7;
  const pick = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n;
  const inside = (n) => (n.is === "again" ? [n.of] : n.is === "either" ? n.ways : n.is === "row" ? n.parts : []);
  const holds = (n, x) => n === x || inside(n).some((k) => holds(k, x));
  const repeated = (n) => [...(n.is === "again" && n.max > 8 && n.of.is !== "sign" ? [n] : []), ...inside(n).flatMap(repeated)];
  /** a text the pattern takes, with one of its groups gone through many times the same way */
  const textOf = (n, flags, group) => {
    if (n.is === "sign") {
      const some = signsOf(n.set, flags);
      return some.length ? some[pick(some.length)] : "";
    }
    if (n.is === "either") return textOf((group && n.ways.find((w) => holds(w, group))) || n.ways[pick(n.ways.length)], flags, group);
    if (n.is === "row") return n.parts.map((p) => textOf(p, flags, group)).join("");
    if (n === group) return textOf(n.of, flags, null).repeat(TIMES);
    const times = group && holds(n.of, group) ? 1 : Math.min(n.max, n.min + pick(2));
    return Array.from({ length: times }, () => textOf(n.of, flags, group)).join("");
  };
  const textsOf = (source, flags) => {
    const tree = read(source);
    const texts = new Set();
    for (const group of repeated(tree))
      for (let k = 0; k < 60; k++) {
        const t = textOf(tree, flags, group).slice(0, 6000);
        if (t.length >= TIMES) for (const end of ENDS) texts.add(t + end).add(t.slice(0, -1) + end);
      }
    return [...texts];
  };

  /** the text it never comes to an end with, or null */
  const stuckOn = async (job) => {
    const w = new Worker(new URL(import.meta.url));
    let text = "";
    let timer;
    try {
      return await new Promise((found, failed) => {
        const wait = () => {
          clearTimeout(timer);
          timer = setTimeout(() => found(text), STUCK_MS);
        };
        w.on("message", (m) => {
          if (m.done) return found(null);
          text = m.trying;
          wait();
        });
        w.on("error", failed);
        w.postMessage(job);
      });
    } finally {
      clearTimeout(timer);
      await w.terminate();
    }
  };

  // the test itself: it finds the kinds it was written for, and leaves their repaired forms alone
  for (const [re, bad] of [
    [/^(?:[\t\n\x20-\x7e]|\p{L}|\p{N})*$/u, true],
    [/git(?:\s+--?[\w-]+)*\s+commit/, true],
    [/^(?:\w+=(?:"[^"]*"|\S*)\s+)*$/, true],
    [/git(?:\s+-[\w-]+)*\s+commit/, false],
    [/^(?:\w+=(?:"[^"]*"|[^\s"])*\s+)*$/, false],
  ]) assert.equal((await stuckOn({ source: re.source, flags: re.flags, texts: textsOf(re.source, re.flags) })) !== null, bad, String(re));

  // ---- every pattern of the app
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (/\.(?:tsx?|mjs|js)$/.test(e.name)) files.push(at);
    }
  };
  for (const d of ["lib", "app", "components", "front", "scripts", "claude-mods"]) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
  const patterns = new Map();
  for (const file of files) {
    if (path.basename(file) === "test-patterns.mjs") continue; // its own bad examples
    const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const go = (n) => {
      if (n.kind === ts.SyntaxKind.RegularExpressionLiteral && !patterns.has(n.text)) {
        const end = n.text.lastIndexOf("/");
        patterns.set(n.text, { source: n.text.slice(1, end), flags: n.text.slice(end + 1), where: `${path.relative(root, file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}` });
      }
      ts.forEachChild(n, go);
    };
    go(sf);
  }
  assert.ok(patterns.size > 1000, `only ${patterns.size} patterns found`);
  // those put together from pieces (new RegExp(...)) exist only when the file is read: the files of rules that import nothing are
  const Own = globalThis.RegExp;
  let reading = "";
  globalThis.RegExp = new Proxy(Own, {
    construct(of, given) {
      const re = Reflect.construct(of, given);
      if (reading && !patterns.has(String(re))) patterns.set(String(re), { source: re.source, flags: re.flags, where: `${reading} (put together from pieces)` });
      return re;
    },
  });
  const literals = patterns.size;
  for (const file of files.filter((f) => /[\\/]lib[\\/]\w+\.ts$/.test(f))) {
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes("new RegExp(") || /^import (?!type\b)/m.test(text) || /^export .* from "/m.test(text)) continue;
    reading = path.relative(root, file);
    await import(pathToFileURL(file).href);
  }
  reading = "";
  globalThis.RegExp = Own;
  assert.ok(patterns.size > literals, "none put together from pieces");
  const jobs = [...patterns.values()].map((p) => ({ ...p, texts: textsOf(p.source, p.flags) })).filter((p) => p.texts.length);
  const stuck = [];
  const all = jobs.length;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const text = await stuckOn(job);
        if (text !== null) stuck.push(`${job.where}  /${job.source}/${job.flags}\n    never ends with ${JSON.stringify(text).slice(0, 200)}`);
      }
    }),
  );
  assert.equal(stuck.length, 0, `patterns that never end:\n${stuck.join("\n")}`);
  console.log(`patterns: ok (${patterns.size} read, ${patterns.size - literals} of them put together from pieces; ${all} that repeat a group tried)`);
}
