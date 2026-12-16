#!/usr/bin/env node
/**
 * Add a local (Ollama) chat model to this machine's Mission Control, so a model
 * the installer just pulled shows up as an agent without a trip to Settings.
 *
 *   node scripts/register-local-model.mjs <model> [--add] [--prefer] [--dry-run] [--file <registry.json>]
 *
 *   --add     always a separate entry: never repoint the old llama3.2 one (used for a second model,
 *             e.g. inkling-2-mini next to the chat model)
 *   --base <url> --provider <name>   a local server other than Ollama (rule 179: llama.cpp's router,
 *             http://127.0.0.1:9931/v1); only a localhost http address is taken
 *   --prefer  also make it this machine's model for routine work: "local": "<model>" in
 *             data/worker-models.json (other settings there are kept; a file that won't parse is left alone)
 *
 * Called by install.ps1 and install.sh after the model is pulled. Written in
 * Node rather than in each shell on purpose: data/registry.json is the file that
 * holds API keys, and the only safe way to add one entry to it is to parse and
 * re-write it exactly the way the app does. One implementation, not two.
 *
 * What it does, in order:
 *   - an entry for this model on a local address already exists → nothing
 *   - a local entry still points at the old default (llama3.2)   → repoint it (not with --add)
 *   - otherwise                                                   → add one
 * It never touches a keyed entry, and if registry.json exists but cannot be
 * parsed it stops and changes nothing rather than replace a file full of keys.
 *
 * Prints one line the installer shows, and exits 0 unless it had to stop.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const addOnly = args.includes("--add");
const prefer = args.includes("--prefer");
const fileFlag = args.indexOf("--file");
const baseFlag = args.indexOf("--base");
const provFlag = args.indexOf("--provider");
const valueAt = new Set([fileFlag, baseFlag, provFlag].filter((i) => i >= 0).map((i) => i + 1));
const model = args.find((a, i) => !a.startsWith("--") && !valueAt.has(i)) ?? "";
const file = fileFlag >= 0 ? args[fileFlag + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "registry.json");

const BASE_URL = baseFlag >= 0 ? String(args[baseFlag + 1] ?? "") : "http://localhost:11434/v1";
const PROVIDER = provFlag >= 0 ? String(args[provFlag + 1] ?? "") : "ollama";
const OLD_DEFAULT = "llama3.2";
const isLocal = (url) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(String(url ?? ""));
const sameModel = (a, b) => String(a ?? "").replace(/:latest$/, "") === String(b ?? "").replace(/:latest$/, "");

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/v1$/.test(BASE_URL) || !/^[\w.-]{1,30}$/.test(PROVIDER)) {
  console.error("--base must be a local http address ending in /v1, --provider a plain name");
  process.exit(2);
}

if (!/^[\w.:/-]{1,100}$/.test(model)) {
  console.error("usage: register-local-model.mjs <model> [--dry-run]");
  process.exit(2);
}

// a search (embedding) model can't chat: never an agent (rule 133; the same test as lib/modelKind.ts)
if (/embed|bge-|(^|[/:-])e5-|gte-|minilm|mpnet|paraphrase|relace-search|^voyageai\//i.test(model)) {
  console.log(`left alone - ${model} is a search model, not a chat model`);
  process.exit(0);
}

let reg = { llms: [], commandAgents: [], workspaces: ["Default"] };
if (fs.existsSync(file)) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    // on stdout, like every other outcome: the installers show this line to the person installing
    console.log(`left alone - ${path.basename(file)} could not be read as JSON (${e.message})`);
    process.exit(3);
  }
  // keep everything that is there, including fields this script knows nothing about
  reg = { ...raw, llms: Array.isArray(raw?.llms) ? raw.llms : [], commandAgents: Array.isArray(raw?.commandAgents) ? raw.commandAgents : [], workspaces: Array.isArray(raw?.workspaces) ? raw.workspaces : ["Default"] };
}

const label = (baseFlag >= 0 ? `Local (${model.replace(/^.*\//, "").replace(/-GGUF:/i, " ")})` : `Local (${model.replace(/:latest$/, "").replace(/[:]/g, " ")})`).slice(0, 40);
let outcome;

if (reg.llms.some((l) => isLocal(l.baseUrl) && sameModel(l.model, model) && (baseFlag < 0 || l.baseUrl === BASE_URL))) {
  outcome = `already in Mission Control as a local model (${model})`;
} else {
  // --base: one server, one entry (llama.cpp's router serves the one model added there): update it, don't add a second
  const onBase = baseFlag >= 0 ? reg.llms.find((l) => l.baseUrl === BASE_URL && !l.apiKey) : undefined;
  const old = addOnly && !onBase ? undefined : onBase ?? reg.llms.find((l) => isLocal(l.baseUrl) && !l.apiKey && sameModel(l.model, OLD_DEFAULT));
  if (onBase) {
    const was = onBase.model;
    onBase.model = model;
    if (/^Local \(/.test(String(onBase.name ?? ""))) onBase.name = label;
    outcome = `${dry ? "would update" : "updated"} the local agent "${onBase.id}" from ${was} to ${model}`;
  } else if (old) {
    old.model = model;
    // only rename the name the app itself used to give it; a name someone chose stays
    if (/^llama$/i.test(String(old.name ?? ""))) old.name = label;
    outcome = `${dry ? "would update" : "updated"} the existing local agent "${old.id}" from ${OLD_DEFAULT} to ${model}`;
  } else {
    const taken = new Set([...reg.llms, ...reg.commandAgents].map((x) => x.id));
    let id = "local";
    for (let n = 2; taken.has(id); n++) id = `local-${n}`;
    reg.llms.push({ id, name: label, provider: PROVIDER, baseUrl: BASE_URL, model, apiKey: "", accent: "lime" });
    outcome = `${dry ? "would add it" : "added"} to Mission Control as "${label}"`;
  }
  if (!dry) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(reg, null, 2), "utf8");
    fs.renameSync(tmp, file);
  }
}

// --prefer: the model runs and other machines' "local" jobs use this one (lib/runs.ts, lib/sessionActions.ts)
if (prefer) {
  const wm = path.join(path.dirname(file), "worker-models.json");
  let cur = {};
  let readable = true;
  if (fs.existsSync(wm)) {
    try {
      cur = JSON.parse(fs.readFileSync(wm, "utf8").replace(/^\uFEFF/, "")) ?? {};
    } catch {
      readable = false;
    }
  }
  const name = model.replace(/:latest$/, "");
  if (!readable) outcome += `; ${path.basename(wm)} could not be read, so routine work was not pointed at ${name}`;
  else if (cur.local === name) outcome += `; already the model for routine work`;
  else {
    if (!dry) {
      const tmp = `${wm}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ ...cur, local: name }, null, 2), "utf8");
      fs.renameSync(tmp, wm);
    }
    outcome += `; ${dry ? "would make" : "made"} it the model for routine work`;
  }
}

console.log(outcome);
