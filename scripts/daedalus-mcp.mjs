#!/usr/bin/env node
// What Hermes starts for Daedalus's local door (rule 163). Added to Hermes with Hermes's own CLI:
//   hermes mcp add daedalus -- node <folder>/scripts/daedalus-mcp.mjs
// The tools themselves are scripts/daedalus-door.mjs, run here in a worker. Hermes keeps this program running for
// weeks, so after an update it used to keep offering the old tools until somebody restarted Hermes. Now (rule 234) it
// sees that its files changed, loads them in a new worker once Daedalus itself runs the new version, and tells Hermes
// its tools changed. Nothing is cut off: calls under way finish in the old worker.
//
// Keep this file small and still: a change to IT is the one thing that needs Hermes restarted (Daedalus does that by
// itself when nobody is using Hermes: lib/hermesGateway.ts).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOOR = path.join(HERE, "daedalus-door.mjs");
const RUNNING = path.join(HERE, "..", "data", "running-build.json");
const CHECK_MS = /^\d{2,6}$/.test(process.env.DAEDALUS_DOOR_CHECK_MS ?? "") ? Number(process.env.DAEDALUS_DOOR_CHECK_MS) : 30_000;
const SETTLED_MS = 15 * 60_000;

/** The door's file and every file of ours it loads: what they say now, and when the last of them changed. */
function look() {
  const seen = new Map();
  let newest = 0;
  const add = (file) => {
    if (seen.has(file)) return;
    const text = fs.readFileSync(file, "utf8");
    seen.set(file, text);
    newest = Math.max(newest, fs.statSync(file).mtimeMs);
    for (const m of text.matchAll(/^import\s[^;]*?from\s+"(\.[^"]+)"/gm)) add(path.resolve(path.dirname(file), m[1]));
  };
  add(DOOR);
  const mark = createHash("sha256").update([...seen.values()].join("\0")).digest("hex");
  return { mark, newest };
}

/** New files arrive minutes before the server that goes with them: they count once Daedalus was started after them. */
function served(newest) {
  try {
    const j = JSON.parse(fs.readFileSync(RUNNING, "utf8").replace(/^\uFEFF/, ""));
    if (typeof j.startedAt === "number") return j.startedAt > newest;
  } catch {
    /* not known */
  }
  return Date.now() - newest > SETTLED_MS;
}

let now; // the worker that answers
let greeted = false; // Hermes finished its handshake: it may be told things
let closing = false;
const write = (line) => process.stdout.write(`${line}\n`);
const workers = new Set();
/** Nothing is being answered any more and the client is gone: let go of the workers, and the program ends by itself. */
const endIfIdle = () => {
  if (closing && ![...workers].some((w) => w.waiting)) for (const w of workers) void w.worker.terminate();
};

function load(mark) {
  return new Promise((resolve, reject) => {
    // its own output is caught: only answers may reach stdout, or the client stops understanding us
    const worker = new Worker(DOOR, { stdout: true });
    worker.stdout.resume();
    const w = { worker, mark, tools: null, waiting: 0, old: false };
    workers.add(w);
    worker.on("message", (m) => {
      if (typeof m.tools === "string") {
        w.tools = m.tools;
        return resolve(w);
      }
      w.waiting--;
      if (m.out) write(m.out);
      if (!w.waiting && w.old) void worker.terminate();
      endIfIdle();
    });
    worker.on("error", (e) => {
      reject(e);
      if (w === now) process.stderr.write(`daedalus door: ${e?.message ?? e}\n`);
    });
    worker.on("exit", () => {
      workers.delete(w);
      reject(new Error("it stopped while starting"));
      if (w === now && !closing) process.exit(1); // Hermes starts it again
    });
  });
}

let checking = false;
let bad = ""; // files that wouldn't load: not tried again until they change
async function check() {
  if (checking || closing) return;
  checking = true;
  try {
    const { mark, newest } = look();
    if (mark === now.mark || mark === bad || !served(newest)) return;
    let next;
    try {
      next = await load(mark);
    } catch (e) {
      bad = mark;
      return void process.stderr.write(`daedalus door: the new tools didn't load, the old ones stay (${e?.message ?? e})\n`);
    }
    const last = now;
    now = next;
    last.old = true;
    if (!last.waiting) void last.worker.terminate();
    if (greeted && next.tools !== last.tools) write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
  } catch {
    /* a file is being replaced right now: looked at again shortly */
  } finally {
    checking = false;
  }
}

now = await load(look().mark);
setInterval(() => void check(), CHECK_MS).unref();
createInterface({ input: process.stdin })
  .on("line", (line) => {
    if (!line.trim()) return;
    if (line.includes('"notifications/initialized"')) greeted = true;
    now.waiting++;
    now.worker.postMessage(line);
  })
  .on("close", () => {
    // the client is gone: finish what was asked, then stop
    closing = true;
    endIfIdle();
  });
