// How long the Hub's Hermes takes on questions whose answers are known, at one or more thinking efforts (rule 209), over
// the same line and with the same notes and tools as a Hub question. Run it on the machine that answers the Hub:
//   node scripts/time-hub.mjs --bot neon --efforts medium,high [--at-once 3] [--trace] questions.json
//   … --models gemini-4-neon,gemini-4-carbon --provider google-ai-ultra   other models of the same plan, side by side
//   … --without "Daedalus's look-up tools"   also ask without the prompt line that starts so: what is that line worth?
// --trace also prints when each part of an answer came, and the tokens Hermes counted: where the seconds go.
// questions.json: [["the question", "text the right answer has to match (a regular expression)"], …]. Reads only: each
// question tells Hermes to change nothing. It uses that Bot's plan allowance, one conversation a question and effort.
import fs from "node:fs";
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) { if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw e; }
}`), import.meta.url);
const lib = (f) => import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", f)).href);
const arg = (n, d) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);
const bot = arg("bot", "default");
const efforts = arg("efforts", "medium").split(",");
const models = arg("models", "").split(",");
const provider = arg("provider", undefined);
const without = arg("without", "");
const at = arg("daedalus", "http://127.0.0.1:3000");
const questions = JSON.parse(fs.readFileSync(process.argv.at(-1), "utf8"));
if (!process.env.HERMES_BIN) process.env.HERMES_BIN = path.join(process.env.LOCALAPPDATA ?? "", "hermes", "bin", "hermes.exe");

// --trace: watch the line itself, so nothing in the app has to be changed to be measured
const seen = new Map(); // session → [{ at, type, note }]
if (process.argv.includes("--trace")) {
  const Real = globalThis.WebSocket;
  globalThis.WebSocket = class extends Real {
    constructor(...a) {
      super(...a);
      const opened = new Map();
      this.sent = (raw) => {
        const f = JSON.parse(raw);
        if (f.method === "session.create") opened.set(f.id, Date.now());
        if (f.method === "prompt.submit") seen.get(f.params.session_id)?.push({ at: Date.now(), type: "sent", note: `${Math.round(f.params.text.length / 1000)}k characters` });
      };
      this.addEventListener("message", (m) => {
        const f = JSON.parse(String(m.data));
        if (opened.has(f.id) && f.result?.session_id) {
          const info = f.result.info ?? {};
          seen.set(f.result.session_id, [{ at: opened.get(f.id), type: "opening" }, { at: Date.now(), type: "open", note: `effort ${info.reasoning_effort ?? "?"}, sent to the model as ${info.reasoning_effort_wire ?? "?"}` }]);
        }
        const p = f.method === "event" ? f.params : null;
        const list = p && seen.get(p.session_id);
        if (!list) return;
        const last = list.at(-1);
        if (last.type === p.type && /delta|update|progress/.test(p.type)) return void (last.till = Date.now());
        const u = p.type === "message.complete" ? (p.payload?.usage ?? {}) : null;
        list.push({ at: Date.now(), type: p.type, note: u ? Object.entries(u).filter(([, v]) => typeof v === "number" && v).map(([k, v]) => `${k} ${v}`).join(", ") : p.type.startsWith("tool.") ? String(p.payload?.name ?? "") : "" });
      });
    }
    send(raw) {
      this.sent(raw);
      super.send(raw);
    }
  };
}

const { doorPrompt, withKnowledge } = await lib("frontDoorRules.ts");
const { onlyAsks } = await lib("passageRules.ts");
const { hermesToolsets } = await lib("sessionTools.ts");
const { askGateway, closeGateway, modelChoices } = await lib("hermesGateway.ts");
const FOLDERS = ["Project Pages", "Sessions", "Session Notes", "History", "Chats", "Tool Memory", "Memory.md", "Goals.md"]; // DOOR_FOLDERS (talos.ts)
const tools = hermesToolsets("answer", undefined, undefined, true).split(",");

/** What the Hub hands over with the question (recallPassages), from the running Daedalus's own search. */
async function notes(q) {
  const r = await (await fetch(`${at}/api/vault/search?k=20&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(60_000) })).json();
  let used = 0;
  return (r.results ?? [])
    .filter((p) => p.file.split(/[\\/]/).some((x) => FOLDERS.includes(x)) && !onlyAsks(p.text, q))
    .slice(0, 8)
    .map((p) => `[${p.file.replace(/\\/g, "/").replace(/\.md$/, "")}]\n${p.text.trim()}`)
    .filter((b) => (used += b.length) <= 6000)
    .join("\n\n");
}

const ways = models.flatMap((model) =>
  efforts.flatMap((effort) => {
    const name = [model, effort].filter(Boolean).join(" ");
    return [{ name, effort, model }, ...(without ? [{ name: `${name}, without the line`, effort, model, cut: true }] : [])];
  }),
);
const rows = [];
const ask = async ([q, want]) => {
  // the same question each way at the same time, so a slow minute at the provider counts for all of them
  const t = Date.now();
  const found = notes(q);
  const prompt = (cut) => found.then((n) => withKnowledge(doorPrompt(q, { first: true }).split("\n").filter((l) => !cut || !l.startsWith(without)).join("\n"), n));
  rows.push(
    ...(await Promise.all(
      ways.map(async ({ name, effort, model, cut }, i) => {
        let steps = [];
        const a = await askGateway({ jobId: `time-${i}-${t}`, bot, prompt: prompt(cut), toolsets: tools, ...(model ? { model, provider } : {}), effort: effort === "bot" ? undefined : effort, words: `Timing check: ${q}`, timeoutMs: 240_000, onProgress: (_t, s) => (steps = [...s]) }).catch((e) => ({ ok: false, text: "", error: e.message }));
        const row = { way: name, took: a.effort ?? "as set", secs: Math.round((Date.now() - t) / 100) / 10, steps: steps.length, right: a.ok && new RegExp(want, "i").test(a.text), q };
        console.log(`${name} (${row.took})\t${row.secs} s\t${row.steps} steps\t${row.right ? "right" : "WRONG"}\t${q.slice(0, 60)}`);
        const list = seen.get(a.sid);
        if (list) console.log(list.map((x) => `   ${((x.at - t) / 1000).toFixed(1)}${x.till ? `-${((x.till - t) / 1000).toFixed(1)}` : ""} ${x.type}${x.note ? ` (${x.note})` : ""}`).join("\n"));
        if (!row.right) console.log(`   ${(a.error || a.text).replace(/\s+/g, " ").slice(0, 300)}`);
        return row;
      }),
    )),
  );
};
// the line to Hermes is open already in the running app (hermesGatewayTick), so opening it isn't part of an answer's time
const t0 = Date.now();
await modelChoices(bot).catch(() => []);
console.log(`line to Hermes opened in ${((Date.now() - t0) / 1000).toFixed(1)} s (not counted below)`);
const n = Math.max(1, Number(arg("at-once", "3")) || 1);
for (let i = 0; i < questions.length; i += n) await Promise.all(questions.slice(i, i + n).map(ask));
for (const { name: e } of ways) {
  const r = rows.filter((x) => x.way === e);
  const s = r.map((x) => x.secs).sort((a, b) => a - b);
  console.log(`== ${e}: ${r.filter((x) => x.right).length}/${r.length} right, middle ${s[Math.floor(s.length / 2)]} s, all ${Math.round(s.reduce((a, b) => a + b, 0))} s, ${r.reduce((a, x) => a + x.steps, 0)} steps`);
}
await closeGateway();
process.exit(0);
