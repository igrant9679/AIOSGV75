import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { KEEP_CHECK_MS, KEEP_HOLD_MS, LLAMA_BASE_URL, LLAMA_PORT, cleanKeep, contextFor, cpuMoeFor, keepPlan, modelRef, parseVersion, presetIni, quantInfo, quantOf, readSseLine, routerArgs, servedId, sumFiles, testSummary, trimKeep, type KeepState } from "./llamaCppRules";

/**
 * Rule 179: llama.cpp on this machine. Installed by Windows' package manager (winget, ggml.llamacpp: the official
 * releases' Vulkan build, which runs on NVIDIA, AMD and Intel graphics and on the processor alone); its server runs
 * as a router on 127.0.0.1:9931 (started by lib/daemons.ts like Ollama, rule 89) only once a model has been added
 * here; the model is one of Unsloth's quantizations of Qwen 4 35B-A3B, downloaded by the router itself (POST
 * /models) into llama.cpp's own cache. A request names an action and a quantization from the list, nothing else.
 */

const DATA = () => path.join(process.cwd(), "data");
const SETTINGS = () => path.join(DATA(), "llamacpp.json");
const PRESET = () => path.join(DATA(), "llamacpp-models.ini");
const PULL = () => path.join(DATA(), "llamacpp-pull.json");
const KEEP = () => path.join(DATA(), "llamacpp-keep.json"); // rule 196
/** the router itself (its OpenAI-style API is LLAMA_BASE_URL) */
export const LLAMA_ROUTER = `http://127.0.0.1:${LLAMA_PORT}`;

export interface LlamaSettings {
  /** the router is started with Daedalus (Fleet -> Setup's on / off) */
  enabled: boolean;
  /** the model added here ("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL") */
  ref?: string;
  ctx?: number;
  at?: number;
}

export interface LlamaPull {
  ref: string;
  state: "running" | "done" | "failed";
  completed?: number;
  total?: number;
  error?: string;
  at: number;
}

const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T;
  } catch {
    return null;
  }
};

function writeJson(file: string, v: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

export function readLlamaSettings(): LlamaSettings {
  const s = readJson<LlamaSettings>(SETTINGS());
  return { enabled: s?.enabled === true, ...(quantOf(s?.ref) ? { ref: s!.ref, ctx: typeof s!.ctx === "number" ? s!.ctx : undefined, at: s!.at } : {}) };
}

export function readLlamaPull(): LlamaPull | null {
  const p = readJson<LlamaPull>(PULL());
  if (!p || !quantOf(p.ref)) return null;
  // a "running" download whose machine stopped reporting is a dead one
  if (p.state === "running" && Date.now() - p.at > 5 * 60_000) return { ...p, state: "failed", error: p.error ?? "stopped reporting (the server restarted?): add it again to carry on, the parts already downloaded are kept" };
  return p;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    let c;
    try {
      c = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      return resolve({ code: -1, out: (e as Error).message });
    }
    const t = setTimeout(() => c.kill(), timeoutMs);
    c.stdout?.on("data", (d) => (out += d));
    c.stderr?.on("data", (d) => (out += d));
    c.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? -1, out });
    });
    c.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, out: e.message });
    });
  });
}

/**
 * llama-server as a file that exists, or null. winget puts a link in %LOCALAPPDATA%\Microsoft\WinGet\Links, which a
 * server started before the install doesn't have on its PATH, so that folder (and winget's package folder) is
 * looked in too. A full path, always: the daemon launcher refuses a bare name (rule 89).
 */
export function llamaServerBin(): string | null {
  const local = process.env.LOCALAPPDATA;
  const tries: string[] = [];
  if (local) {
    tries.push(path.join(local, "Microsoft", "WinGet", "Links", "llama-server.exe"));
    try {
      const pk = path.join(local, "Microsoft", "WinGet", "Packages");
      for (const d of fs.readdirSync(pk)) if (/^ggml\.llamacpp_/i.test(d)) tries.push(path.join(pk, d, "llama-server.exe"));
    } catch {
      /* no winget packages folder */
    }
  }
  for (const p of (process.env.PATH ?? "").split(path.delimiter)) if (p) tries.push(path.join(p, process.platform === "win32" ? "llama-server.exe" : "llama-server"));
  return tries.find((f) => fs.existsSync(f)) ?? null;
}

let versionMemo: { at: number; v: string | null; bin: string | null } | null = null;
/** llama.cpp's build here ("b13335"), or null when it isn't installed. Asked at most every 10 minutes. */
export async function llamaVersion(force = false): Promise<string | null> {
  const bin = llamaServerBin();
  if (!force && versionMemo && versionMemo.bin === bin && Date.now() - versionMemo.at < 10 * 60_000) return versionMemo.v;
  const v = bin ? parseVersion((await run(bin, ["--version"], 30_000)).out) : null;
  versionMemo = { at: Date.now(), v, bin };
  return v;
}

/** The router's daemon entry for lib/daemons.ts: only once a model was added here and the router is switched on. */
export function routerDaemonArgs(): { bin: string; args: string[] } | null {
  const s = readLlamaSettings();
  const bin = llamaServerBin();
  if (!s.enabled || !s.ref || !bin) return null;
  return { bin, args: routerArgs(fs.existsSync(PRESET()) ? PRESET() : null) };
}

async function routerUp(): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${LLAMA_PORT}/health`, { signal: AbortSignal.timeout(2_000) });
    return r.status === 200 || r.status === 503;
  } catch {
    return false;
  }
}

/** The models the router lists, with their state (loaded, unloaded, sleeping…). Null when it doesn't answer. */
export async function routerModels(): Promise<{ id: string; status?: string }[] | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${LLAMA_PORT}/models`, { signal: AbortSignal.timeout(3_000) });
    if (!r.ok) return null;
    const b = (await r.json()) as { data?: { id?: string; status?: { value?: string } | string }[] };
    return (b.data ?? []).filter((m) => typeof m.id === "string").map((m) => ({ id: m.id!, status: typeof m.status === "string" ? m.status : m.status?.value }));
  } catch {
    return null;
  }
}

async function startRouter(): Promise<void> {
  const d = await import("./daemons");
  holdRouter(false);
  const r = await d.startDaemon("llama-router");
  if (!r.ok) throw new Error(`llama.cpp's server didn't start: ${r.error ?? "no answer on port " + LLAMA_PORT} (its log: data/llama-router.log)`);
}

/** Stop the router this app started (and the model it runs), found by its port and checked by its command line. */
export async function stopRouter(): Promise<boolean> {
  if (process.platform !== "win32" || !(await routerUp())) return false;
  holdRouter(true); // stopped on purpose: the keep-running look (rule 196) waits until it is started again
  const ps = `$c = Get-NetTCPConnection -LocalPort ${LLAMA_PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"; if ($p -and $p.CommandLine -match 'llama-server') { $p.ProcessId } }`;
  const pid = Number((await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], 20_000)).out.trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  await run("taskkill", ["/PID", String(pid), "/T", "/F"], 20_000);
  for (let i = 0; i < 20 && (await routerUp()); i++) await new Promise((r) => setTimeout(r, 500));
  return true;
}

/** Install llama.cpp, or update it, through winget (a per-user portable install: no administrator prompt). */
export async function installLlamaCpp(label: string): Promise<string> {
  if (process.platform !== "win32") throw new Error(`Install llama.cpp on ${label} with its own instructions (github.com/ggml-org/llama.cpp); this button is for Windows.`);
  const w = await run("winget", ["--version"], 30_000);
  if (w.code !== 0) throw new Error(`Windows' package manager (winget) isn't available on ${label}.`);
  const before = await llamaVersion(true);
  const wasUp = await routerUp();
  // the update replaces llama-server.exe, which a running router holds open
  if (before && wasUp) await stopRouter();
  const common = ["--id", "ggml.llamacpp", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"];
  const r = await run("winget", [before ? "upgrade" : "install", ...common], 15 * 60_000);
  const after = await llamaVersion(true);
  if (wasUp) await startRouter().catch(() => {});
  const said = r.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[-\\|/ ]+$/.test(l)).slice(-3).join(" · ");
  if (!after) throw new Error(`winget didn't install llama.cpp on ${label} (exit ${r.code}): ${said}`.slice(0, 600));
  if (before && before === after) return `llama.cpp on ${label} is already the newest build winget has (${after}).`;
  return before ? `Updated llama.cpp on ${label}: ${before} → ${after}.${wasUp ? " Its server was stopped for the update and started again." : ""}` : `Installed llama.cpp ${after} on ${label}. Next: add Qwen 4 there.`;
}

/**
 * Add Qwen 4 in the given quantization: switch the router on, have it download the model (its own downloader,
 * resumable: an interrupted download keeps its parts), then write the preset and restart it so the settings apply,
 * and add the model to Daedalus as an agent. Hours on a slow line: progress goes to data/llamacpp-pull.json and `say`.
 */
export async function addQwen(quant: string, label: string, ramGb: number | undefined, say?: (text: string) => void): Promise<string> {
  const ref = modelRef(quant);
  if (!ref) throw new Error("That isn't one of Unsloth's quantizations of Qwen 4 35B-A3B.");
  if (!llamaServerBin()) throw new Error(`llama.cpp isn't installed on ${label}: install it first (Fleet → Setup → Local AI).`);
  const pull = readLlamaPull();
  if (pull?.state === "running") throw new Error(`${label} is already downloading ${pull.ref}.`);
  const ctx = contextFor(ramGb);
  const prev = readLlamaSettings();
  // a model that was there before: its preset goes, so the router lists the new one plainly while it downloads
  if (prev.ref !== ref) fs.rmSync(PRESET(), { force: true });
  writeJson(SETTINGS(), { enabled: true, ref, ctx, at: Date.now() } satisfies LlamaSettings);
  if (!(await routerUp())) await startRouter();

  const progress: LlamaPull = { ref, state: "running", at: Date.now() };
  writeJson(PULL(), progress);
  const files = new Map<string, { done: number; total: number }>();
  let lastSay = 0;
  // already in llama.cpp's cache (added before, or downloaded by hand): nothing to download
  const cached = (await routerModels())?.find((m) => m.id === ref && !/download|incomplete/i.test(m.status ?? ""));
  const done = cached ? "cached" : await new Promise<"finished" | "failed">((resolve, reject) => {
    const ac = new AbortController();
    const limit = setTimeout(() => ac.abort(), 8 * 60 * 60_000);
    // listen first, then ask: the stream sends the last event to a new client, and nothing may be missed
    fetch(`http://127.0.0.1:${LLAMA_PORT}/models/sse`, { signal: ac.signal })
      .then(async (res) => {
        if (!res.ok || !res.body) throw new Error(`the router's progress stream answered ${res.status}`);
        const ask = await fetch(`http://127.0.0.1:${LLAMA_PORT}/models`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: ref, sidecars: [] }) });
        const askBody = (await ask.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
        if (!ask.ok || askBody.success === false) throw new Error(`llama.cpp refused the download: ${askBody.error?.message ?? ask.status}`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let idle = Date.now();
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) throw new Error("the router's progress stream closed");
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            const ev = readSseLine(line, ref, files);
            if (ev === "finished" || ev === "failed") {
              ac.abort();
              return resolve(ev);
            }
            if (ev === "progress") {
              idle = Date.now();
              const s = sumFiles(files);
              writeJson(PULL(), { ...progress, ...s, at: Date.now() });
              if (say && s.total && Date.now() - lastSay > 60_000) {
                lastSay = Date.now();
                say(`Downloading ${ref} on ${label}: ${Math.floor((s.completed / s.total) * 100)}% of ${Math.round(s.total / 1e9)} GB.`);
              }
            }
          }
          // nothing heard for half an hour: the download is stuck (its parts are kept for the next try)
          if (Date.now() - idle > 30 * 60_000) throw new Error("no progress for 30 minutes");
        }
      })
      .catch((e) => (ac.signal.aborted ? undefined : reject(e)))
      .finally(() => clearTimeout(limit));
  }).catch((e: Error) => {
    writeJson(PULL(), { ...progress, ...sumFiles(files), state: "failed", error: e.message, at: Date.now() } satisfies LlamaPull);
    throw e;
  });
  if (done === "failed") {
    writeJson(PULL(), { ...progress, ...sumFiles(files), state: "failed", error: "llama.cpp said the download failed (see data/llama-router.log)", at: Date.now() } satisfies LlamaPull);
    throw new Error(`The download of ${ref} on ${label} failed. Add it again to carry on: the parts already downloaded are kept.`);
  }
  writeJson(PULL(), { ...progress, ...sumFiles(files), state: "done", at: Date.now() } satisfies LlamaPull);

  // the preset gives the model its context, sampling and idle unload; the router reads it at start
  fs.writeFileSync(PRESET(), await wantedPreset(ref, ramGb), "utf8");
  await stopRouter();
  await startRouter();
  // register the name the router serves it under (it may drop "UD-" from the tag); it lists presets within seconds
  let served: string | null = null;
  for (let i = 0; i < 30 && !served; i++) {
    served = servedId(ref, ((await routerModels()) ?? []).map((m) => m.id));
    if (!served) await new Promise((r) => setTimeout(r, 1000));
  }
  const reg = await registerModel(served ?? ref);
  return `Added ${ref} (${quantInfo(quant)!.gb} GB) on ${label}, served by llama.cpp at ${LLAMA_BASE_URL} with a ${ctx / 1024}k context. It loads when something asks for it and unloads after 15 minutes idle. ${reg} Test it from its chip to see its speed and whether it makes tool calls.`;
}

/** The biggest NVIDIA card's memory in GB, from this machine's own load reading (an hour old at most). */
async function gpuGb(): Promise<number | undefined> {
  const { readLoad } = await import("./machineLoad");
  const g = readLoad(60 * 60_000)?.gpus ?? [];
  return g.length ? Math.max(...g.map((x) => x.memTotalMb)) / 1024 : undefined;
}

/** The preset this machine should have for a model: context, and how much of it stays on the processor. */
async function wantedPreset(ref: string, ramGb: number | undefined): Promise<string> {
  return presetIni(ref, contextFor(ramGb), cpuMoeFor(await gpuGb()));
}

/**
 * Settings tuned after a machine was set up (16 Dec: text only, flash attention, 64k, experts placed by the card)
 * reach it by itself: when its preset differs, it is rewritten and the router restarted, but only while the model
 * is unloaded, so nothing in use is cut off. Once per wanted file per process.
 */
const presetTried = new Set<string>();
async function ensurePreset(ref: string, status: string | undefined): Promise<void> {
  if (status !== "unloaded" || !fs.existsSync(PRESET())) return;
  const want = await wantedPreset(ref, undefined);
  if (presetTried.has(want)) return;
  let have = "";
  try {
    have = fs.readFileSync(PRESET(), "utf8");
  } catch {
    return;
  }
  if (have === want) return;
  presetTried.add(want);
  fs.writeFileSync(PRESET(), want, "utf8");
  writeJson(SETTINGS(), { ...readLlamaSettings(), ctx: contextFor(undefined) });
  await stopRouter();
  await startRouter();
}

/**
 * A machine set up before 16 Dec registered the name it asked for (":UD-Q4_K_XL"), which the router doesn't
 * serve. Put the served name in the registry (the script updates the entry on the router's address); once per
 * name per process, so a script that fails doesn't run every minute.
 */
const regFixTried = new Set<string>();
async function ensureRegistered(served: string): Promise<void> {
  if (regFixTried.has(served)) return;
  const reg = readJson<{ llms?: { baseUrl?: string; model?: string }[] }>(path.join(DATA(), "registry.json"));
  if (!reg || !Array.isArray(reg.llms)) return;
  if (reg.llms.some((l) => l.baseUrl === LLAMA_BASE_URL && l.model === served)) return;
  regFixTried.add(served);
  await registerModel(served);
}

/** Add the model to this machine's Daedalus as an agent (the installers' script: it parses and rewrites the registry whole). */
function registerModel(ref: string): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const c = spawn(process.execPath, [path.join(process.cwd(), "scripts", "register-local-model.mjs"), ref, "--add", "--base", LLAMA_BASE_URL, "--provider", "llama.cpp"], { windowsHide: true });
    c.stdout.on("data", (d) => (out += d));
    c.on("error", () => resolve("It could not be added as an agent here (add it in Settings)."));
    c.on("close", () => resolve(out.trim() ? `Daedalus: ${out.trim()}.` : ""));
  });
}

/** Switch the router on (start it) or off (stop it, and don't start it with Daedalus). The model stays downloaded. */
export async function setRouter(on: boolean, label: string): Promise<string> {
  const s = readLlamaSettings();
  if (on && !s.ref) throw new Error(`No model has been added to llama.cpp on ${label} yet.`);
  writeJson(SETTINGS(), { ...s, enabled: on });
  if (!on) {
    const stopped = await stopRouter();
    return stopped ? `Stopped llama.cpp's server on ${label}. It stays off until you switch it on again; the model stays downloaded.` : `llama.cpp's server on ${label} is off.`;
  }
  if (!(await routerUp())) await startRouter();
  return `llama.cpp's server is on at ${LLAMA_BASE_URL} on ${label}. ${s.ref} loads when something asks for it.`;
}

/**
 * Ask the model one short question with one tool on offer, the way an agent would: how long it took (loading
 * included), its speed from llama.cpp's own timings, and whether it called the tool. That last one decides whether
 * Hermes and Pi can use it.
 */
export async function testQwen(label: string): Promise<string> {
  const s = readLlamaSettings();
  if (!s.ref) throw new Error(`No model has been added to llama.cpp on ${label} yet.`);
  if (!(await routerUp())) {
    if (!s.enabled) throw new Error(`llama.cpp's server is switched off on ${label}.`);
    await startRouter();
  }
  const model = servedId(s.ref, ((await routerModels()) ?? []).map((m) => m.id)) ?? s.ref;
  const t0 = Date.now();
  const r = await fetch(`${LLAMA_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(25 * 60_000),
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      messages: [{ role: "user", content: "What is the weather in Paris right now? Use the tool." }],
      tools: [{ type: "function", function: { name: "get_weather", description: "Current weather for a city", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }],
    }),
  });
  const b = (await r.json().catch(() => ({}))) as { choices?: { message?: { content?: string; tool_calls?: unknown[] } }[]; timings?: { predicted_per_second?: number; prompt_per_second?: number }; error?: { message?: string } };
  if (!r.ok) throw new Error(`llama.cpp answered ${r.status}: ${b.error?.message ?? "no reason given"}`.slice(0, 400));
  const msg = b.choices?.[0]?.message;
  return `${s.ref} on ${label}: ${testSummary({ seconds: (Date.now() - t0) / 1000, tokensPerSecond: b.timings?.predicted_per_second, promptPerSecond: b.timings?.prompt_per_second, toolCall: Array.isArray(msg?.tool_calls) && msg!.tool_calls!.length > 0, text: (msg?.content ?? "").trim() })}`;
}

/** For Fleet -> Setup: what llama.cpp has here. Nothing when it isn't installed and nothing was ever added. */
export async function llamaState(): Promise<{ version?: string; enabled: boolean; ref?: string; running: boolean; status?: string; pull?: LlamaPull } | undefined> {
  const version = await llamaVersion();
  const s = readLlamaSettings();
  const p = readLlamaPull();
  const pull = p && (p.state === "running" || Date.now() - p.at < 24 * 3600_000) ? p : undefined;
  if (!version && !s.ref && !pull) return undefined;
  const models = await routerModels();
  const served = s.ref && models ? servedId(s.ref, models.map((m) => m.id)) : null;
  const status = served ? models?.find((m) => m.id === served)?.status : undefined;
  if (served && s.enabled && !pull?.state?.startsWith("run")) {
    await ensureRegistered(served).catch(() => {});
    await ensurePreset(s.ref!, status).catch(() => {});
  }
  return { ...(version ? { version } : {}), enabled: s.enabled, ...(s.ref ? { ref: s.ref } : {}), running: models !== null, ...(status ? { status } : {}), ...(pull ? { pull } : {}) };
}

/** Rule 179: the Hermes Bot that runs on this machine's Qwen 4 (a Hermes profile named "qwen"). */
export const QWEN_BOT = "qwen";

/**
 * Setup action "llamacpp-hermes": a Hermes Bot "qwen" on this machine whose model is the llama.cpp router's Qwen 4,
 * made and set by Hermes's own CLI (rule 33): `hermes profile create qwen --no-alias`, then `hermes -p qwen config set`
 * model.provider custom, model.base_url (the router, 127.0.0.1 only), model.default (the router's served name) and
 * model.context_length (the preset's, contextFor: Hermes would otherwise guess 128k and overfill it; and it refuses
 * anything under 64,000, which is why the preset is 64k). Hermes's own managed
 * llama.cpp ("llamacpp" provider) is not used: it starts a server of its own beside this one. A "qwen" Bot that
 * already runs on something else is left alone. No key: the router is keyless.
 */
export async function hermesQwenBot(label: string): Promise<string> {
  const s = readLlamaSettings();
  if (!s.ref) throw new Error(`No Qwen 4 has been added to llama.cpp on ${label} yet.`);
  const hb = process.env.HERMES_BIN || "hermes";
  if (hb === "off") throw new Error(`Hermes is switched off on ${label} (HERMES_BIN=off).`);
  const { findHermesBot, forgetBots } = await import("./hermesBots");
  const { hermesInstalled } = await import("./hermesSessions");
  if (!hermesInstalled()) throw new Error(`Hermes isn't installed on ${label}.`);
  const served = servedId(s.ref, ((await routerModels()) ?? []).map((m) => m.id)) ?? s.ref;
  const clean = (out: string) => out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-4).join(" · ").slice(0, 500);
  const had = findHermesBot(QWEN_BOT);
  if (had && had.provider !== "custom" && had.model && !/qwen4/i.test(had.model)) {
    throw new Error(`${label} already has a Hermes Bot named "${QWEN_BOT}" running ${had.model}; it was left as it is.`);
  }
  if (!had) {
    const made = await run(hb, ["profile", "create", QWEN_BOT, "--no-alias"], 5 * 60_000);
    forgetBots();
    if (!findHermesBot(QWEN_BOT)) throw new Error(`hermes profile create didn't finish: ${clean(made.out)}`);
  }
  const sets: [string, string][] = [
    ["model.provider", "custom"],
    ["model.base_url", LLAMA_BASE_URL],
    ["model.default", served],
    ["model.context_length", String(contextFor(undefined))],
  ];
  for (const [k, v] of sets) {
    const r = await run(hb, ["-p", QWEN_BOT, "config", "set", k, v], 2 * 60_000);
    if (r.code !== 0) throw new Error(`hermes -p ${QWEN_BOT} config set ${k} didn't work: ${clean(r.out)}`);
  }
  forgetBots();
  const now = findHermesBot(QWEN_BOT);
  void import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
  if (now?.model !== served) throw new Error(`Hermes didn't take the model (it says ${now?.model ?? "nothing"}).`);
  return `${had ? "Set" : "Made"} the Hermes Bot "${QWEN_BOT}" on ${label}: it runs ${served} through llama.cpp on this machine, with no account or key. Pick "Hermes · ${QWEN_BOT}" wherever a tool is chosen.`;
}

/** Rule 196: what the keep-running look knows (data/llamacpp-keep.json). */
export function readKeep(): KeepState {
  return cleanKeep(readJson<unknown>(KEEP()));
}

/** A stop on purpose holds the keep-running look for KEEP_HOLD_MS; a start ends the hold. */
function holdRouter(on: boolean): void {
  try {
    const s = readKeep();
    if (on) writeJson(KEEP(), { ...s, hold: Date.now() + KEEP_HOLD_MS, downSince: undefined });
    else if (s.hold || s.downSince || s.gaveUp) writeJson(KEEP(), { ...s, hold: undefined, downSince: undefined, gaveUp: undefined });
  } catch {
    /* the look is a safety net: never let it break a start or a stop */
  }
}

/**
 * Rule 196: the scheduler's look (every 2 minutes, its instance only: rule 1). llama.cpp's router is switched on
 * here but nothing listens on its port: start it again (llamaCppRules `keepPlan` decides; a hung router that holds
 * its port is never touched). Each start is kept for Health and said in the server log.
 */
let keepLast = 0;
export async function llamaKeepTick(): Promise<void> {
  if (Date.now() - keepLast < KEEP_CHECK_MS - 5_000) return;
  keepLast = Date.now();
  const s = readLlamaSettings();
  const st = readKeep();
  const d = await import("./daemons");
  const up = await d.checkPort(LLAMA_PORT, 2_000);
  const now = Date.now();
  if (up || !s.enabled || !s.ref) {
    if (st.downSince || st.gaveUp) writeJson(KEEP(), { ...st, downSince: undefined, gaveUp: undefined });
    return;
  }
  const plan = keepPlan({ enabled: s.enabled, hasModel: !!s.ref, installed: !!llamaServerBin(), up, pulling: readLlamaPull()?.state === "running", state: st, now });
  if (plan === "none") return;
  if (plan === "wait") {
    if (!st.downSince && !(st.hold && now < st.hold)) writeJson(KEEP(), { ...st, downSince: now });
    return;
  }
  const say = async (text: string) => {
    try {
      (await import("./serverLog")).serverEvent(text);
    } catch {
      /* the log is a nicety */
    }
  };
  if (plan === "gave-up") {
    if (!st.gaveUp) {
      writeJson(KEEP(), { ...st, gaveUp: now });
      await say("llama.cpp's server keeps stopping (3 times within an hour): no longer starting it by itself; see data/llama-router.log");
    }
    return;
  }
  let ok = true;
  let error: string | undefined;
  try {
    await startRouter();
  } catch (e) {
    ok = false;
    error = (e as Error).message.slice(0, 300);
  }
  const after = readKeep(); // startRouter cleared the hold and the down mark
  writeJson(KEEP(), { ...after, downSince: undefined, restarts: trimKeep([...st.restarts, { at: now, ok, ...(error ? { error } : {}), downSince: st.downSince }], now) });
  const mins = Math.max(1, Math.round((now - (st.downSince ?? now)) / 60_000));
  await say(ok ? `llama.cpp's server had stopped (its port was closed for ${mins} min or more): started it again` : `llama.cpp's server had stopped and didn't start again: ${error}`);
}
