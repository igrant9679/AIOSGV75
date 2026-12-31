import { spawn } from "child_process";
import fs from "fs";
import http from "http";
import path from "path";
import { replaceFileSync } from "./safeWrite";

/**
 * Fleet → Setup → Local AI: add a model to a machine's Ollama, and update Ollama when a model needs a newer one
 * (rule 93). Asked for 2026-12-06 to put Qwen 4 on Legion7 and Raider18, which took a terminal on each machine.
 * Both run as setup jobs on the machine itself (lib/sessionActions.ts), from this machine or another one that
 * allows changes; a request names a model or "ollama" and nothing else.
 *
 * Everything goes through Ollama's own API on localhost (rule 33: a tool's own interface) and Windows' package
 * manager for Ollama's own installer. Models come from Ollama's library by name only: no namespaced community
 * uploads, no addresses.
 */

const OLLAMA = "http://127.0.0.1:11434";
const PROGRESS = path.join(process.cwd(), "data", "model-pull.json");

/** an Ollama library model: "qwen4", "qwen4:35b-a3b", "gpt-oss:20b". No "/" (community uploads), no URLs. */
export const LIBRARY_MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,60}(:[a-z0-9][a-z0-9._-]{0,60})?$/i;

export interface PullProgress {
  model: string;
  state: "running" | "done" | "failed";
  /** bytes so far and in all, for the largest layer being fetched (Ollama reports per layer) */
  completed?: number;
  total?: number;
  status?: string;
  error?: string;
  at: number;
  startedAt: number;
}

export function readPullProgress(): PullProgress | null {
  try {
    const p = JSON.parse(fs.readFileSync(PROGRESS, "utf8")) as PullProgress;
    // a "running" left behind by a restart is not running: the pull ended with the server
    if (p.state === "running" && Date.now() - p.at > 5 * 60_000) return { ...p, state: "failed", error: "It stopped (Daedalus restarted). Add it again: Ollama carries on from what it already has." };
    return p;
  } catch {
    return null;
  }
}
function writeProgress(p: PullProgress): void {
  try {
    fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
    replaceFileSync(PROGRESS, JSON.stringify(p), 2);
  } catch {
    /* progress is a courtesy */
  }
}

export async function ollamaVersion(): Promise<string | null> {
  try {
    const r = await fetch(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(3_000) });
    return r.ok ? (((await r.json()) as { version?: string }).version ?? null) : null;
  } catch {
    return null;
  }
}

/** "model requires ollama version v0.40.21 or newer (current version is v0.40.19)" → "0.40.21" */
export function neededVersion(message: string): string | null {
  return /requires ollama version v?(\d+\.\d+\.\d+)/i.exec(message)?.[1] ?? null;
}

/** "Downloading qwen4: 15.2 of 37 GB (41%)" */
export function pullText(p: Pick<PullProgress, "model" | "completed" | "total" | "status">): string {
  if (p.total) return `Downloading ${p.model}: ${gb(p.completed ?? 0) || "0 GB"} of ${gb(p.total)} (${Math.floor(((p.completed ?? 0) / p.total) * 100)}%)`;
  return `${p.model}: ${p.status || "starting"}`;
}

const gb = (n?: number) => (n ? `${Math.round((n / 1e9) * 10) / 10} GB` : "");

/**
 * Download a model into this machine's Ollama, then add it to Daedalus as an agent (scripts/register-local-model.mjs
 * --add: never repoints another entry, never touches a keyed one). Ollama resumes a pull that was cut off.
 */
export async function addModel(model: string, label: string, onProgress?: (text: string) => void): Promise<string> {
  if (!LIBRARY_MODEL_RE.test(model)) throw new Error("That isn't a model name from Ollama's library (for example qwen4 or gpt-oss:20b).");
  const before = await ollamaVersion();
  if (!before) {
    const d = await import("./daemons");
    const s = await d.startDaemon("ollama").catch((e: Error) => ({ ok: false, error: e.message }));
    if (!s.ok) throw new Error(`Ollama isn't running on ${label} and didn't start: ${s.error ?? "no answer"}. Install it from ollama.com first.`);
  }
  const startedAt = Date.now();
  const prog: PullProgress = { model, state: "running", at: startedAt, startedAt };
  writeProgress(prog);
  let lastWrite = 0;
  let lastSaid = 0;
  try {
    let ok = false;
    // node:http, not fetch: after the download Ollama checks the whole file and sends NOTHING while it does, and
    // fetch's body timeout (5 minutes) cut Legion7's 36 GB pull off at 99% with "terminated" (2026-12-06)
    const cut = await pullStream(model, (j) => {
        if (j.error) {
          const need = neededVersion(j.error);
          if (need) throw new Error(`${model} needs Ollama ${need} or newer, and ${label} has ${before ?? "an older one"}. Press "Update Ollama" for ${label} first, then add it again.`);
          if (/file does not exist|not found|manifest unknown/i.test(j.error)) throw new Error(`Ollama's library has no model called ${model}. Check the name on ollama.com/library.`);
          throw new Error(`Ollama: ${j.error.slice(0, 300)}`);
        }
        if (j.status === "success") ok = true;
        // keep the biggest layer's numbers: the model file itself, not the small parts around it
        if (j.total && (!prog.total || j.total >= prog.total)) Object.assign(prog, { total: j.total, completed: j.completed ?? 0 });
        prog.status = String(j.status ?? "").slice(0, 80);
        prog.at = Date.now();
        if (Date.now() - lastWrite > 3_000) {
          writeProgress(prog);
          lastWrite = Date.now();
        }
        if (onProgress && Date.now() - lastSaid > 10_000) {
          lastSaid = Date.now();
          onProgress(pullText(prog));
        }
    });
    // a cut connection after the download may still have finished on Ollama's side: its own list decides
    if (!ok && (await hasModel(model))) ok = true;
    if (!ok && cut) throw new Error(`The connection to Ollama was cut (${cut}). Add it again: Ollama carries on from what it already has.`);
    if (!ok) throw new Error("The download stopped before Ollama said it was complete. Add it again: Ollama carries on from what it already has.");
  } catch (e) {
    writeProgress({ ...prog, state: "failed", error: (e as Error).message.slice(0, 300), at: Date.now() });
    throw e;
  }
  writeProgress({ ...prog, state: "done", at: Date.now() });
  // an agent for it, the way the installer adds the local model; not for a search (embedding) model, which can't chat (rule 133)
  const { isEmbeddingModel } = await import("./modelKind");
  const reg = isEmbeddingModel(model) ? "it is a search model, so it isn't added as an agent: vault search finds it by itself" : await new Promise<string>((resolve) => {
    const c = spawn(process.execPath, [path.join(process.cwd(), "scripts", "register-local-model.mjs"), model, "--add"], { windowsHide: true });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", () => resolve(out.trim()));
    c.on("error", () => resolve(""));
  });
  void import("./machineSetup").then((m) => m.publishSetup(true)).catch(() => {});
  const mins = Math.max(1, Math.round((Date.now() - startedAt) / 60_000));
  return `Added ${model} to Ollama on ${label}${prog.total ? ` (${gb(prog.total)}, ${mins} min)` : ""}.${reg ? ` ${reg.charAt(0).toUpperCase()}${reg.slice(1)}.` : ""} ${await fitNote(prog.total ?? 0, label)}`.trim();
}

type PullLine = { status?: string; error?: string; completed?: number; total?: number };

/**
 * POST /api/pull, one parsed line at a time, with no time limit on silence. Resolves with null when Ollama ended
 * the answer, or the reason the connection broke; rejects with what `onLine` threw (Ollama's own errors).
 */
function pullStream(model: string, onLine: (j: PullLine) => void): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const u = new URL(`${OLLAMA}/api/pull`);
    const req = http.request(
      { host: u.hostname, port: Number(u.port), path: u.pathname, method: "POST", headers: { "content-type": "application/json" } },
      (res) => {
        if ((res.statusCode ?? 0) >= 400) {
          res.resume();
          return reject(new Error(`Ollama refused: HTTP ${res.statusCode}`));
        }
        res.setEncoding("utf8");
        let buf = "";
        let failed = false;
        res.on("data", (chunk: string) => {
          if (failed) return;
          buf += chunk;
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            let j: PullLine;
            try {
              j = JSON.parse(line);
            } catch {
              continue;
            }
            try {
              onLine(j);
            } catch (e) {
              failed = true;
              req.destroy();
              return reject(e);
            }
          }
        });
        res.on("end", () => resolve(null));
        res.on("aborted", () => resolve("aborted"));
        res.on("error", (e) => resolve(e.message));
      },
    );
    req.setTimeout(0);
    req.on("error", (e) => resolve(e.message));
    req.end(JSON.stringify({ model, stream: true }));
  });
}

/** whether Ollama lists the model now (a bare name means its :latest) */
async function hasModel(model: string): Promise<boolean> {
  try {
    const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(10_000) });
    const names = (((await r.json()) as { models?: { name?: string }[] }).models ?? []).map((m) => m.name ?? "");
    const want = model.includes(":") ? model : `${model}:latest`;
    return names.some((n) => n.toLowerCase() === want.toLowerCase());
  } catch {
    return false;
  }
}

/** Will it run well here? Said in a sentence; never a refusal (the owner may want it anyway). */
async function fitNote(bytes: number, label: string): Promise<string> {
  if (!bytes) return "";
  try {
    const { readLoad } = await import("./machineLoad");
    const load = readLoad();
    const vram = (load?.gpus ?? []).reduce((n: number, g: { memTotalMb?: number }) => n + (g.memTotalMb ?? 0), 0) / 1024;
    const ram = load?.memTotalGb ?? 0;
    const size = bytes / 1e9;
    if (vram && size <= vram * 0.9) return `It fits in ${label}'s graphics card, so it runs at full speed.`;
    if (ram && size > ram * 0.8 + vram) return `It is bigger than ${label}'s memory (${Math.round(ram)} GB), so it will be very slow or fail to load.`;
    return `It is bigger than ${label}'s graphics card (${Math.round(vram)} GB), so part of it runs on the processor: it works, more slowly.`;
  } catch {
    return "";
  }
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

const psList = async (name: string): Promise<number[]> => {
  const r = await run("tasklist", ["/FI", `IMAGENAME eq ${name}`, "/FO", "CSV", "/NH"], 15_000);
  return [...r.out.matchAll(/^"[^"]+","(\d+)"/gm)].map((m) => Number(m[1]));
};

/**
 * Update Ollama with its own installer through Windows' package manager (winget, Ollama.Ollama). Ollama is installed
 * for the user, so nothing asks for an administrator. Daedalus runs Ollama itself (lib/daemons.ts, a console with no
 * window: rule 89); it is stopped for the update and started again the same way. Ollama's tray app is only left
 * running if it was running before.
 */
/**
 * Ollama's version once it has changed from `before`. An old server still answering gets half a minute; one that
 * doesn't answer yet gets three (the first start after an update took over a minute on Legion7, 2026-12-06, and the
 * report fell back to the old number while 0.40.21 was installed and working).
 */
async function settledVersion(before: string | null): Promise<string | null> {
  let v: string | null = null;
  let old = 0;
  for (let i = 0; i < 60 && old < 10; i++) {
    v = await ollamaVersion();
    if (v && v !== before) return v;
    if (v) old++;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return v;
}

/** the version of the ollama.exe on disk ("client version is 0.40.21" when no server answers) */
async function fileVersion(): Promise<string | null> {
  const own = path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe");
  const r = await run(fs.existsSync(own) ? own : "ollama", ["--version"], 20_000);
  return [...r.out.matchAll(/(\d+\.\d+\.\d+)/g)].pop()?.[1] ?? null;
}

/** winget's ways of saying there is nothing to update */
export const NO_UPGRADE_RE = /no (available |applicable )?upgrade|no newer|already installed/i;

/** the full paths of the ollama.exe processes running now */
async function ollamaPaths(): Promise<string[]> {
  const r = await run("powershell", ["-NoProfile", "-Command", "Get-Process ollama -ErrorAction SilentlyContinue | ForEach-Object { $_.Path } | Sort-Object -Unique"], 20_000);
  return r.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /\.exe$/i.test(l));
}

export async function updateOllama(label: string): Promise<string> {
  if (process.platform !== "win32") throw new Error("Updating Ollama from here is for Windows machines; on this one use its own installer.");
  const before = await ollamaVersion();
  const w = await run("winget", ["--version"], 30_000);
  if (w.code !== 0) throw new Error(`Windows' package manager (winget) isn't available on ${label}. Update Ollama from ollama.com there.`);
  const trayBefore = (await psList("ollama app.exe")).length > 0;
  const pulling = readPullProgress();
  if (pulling?.state === "running") throw new Error(`${label} is still downloading ${pulling.model}. Wait for it to finish, then update.`);
  // stop Ollama (the server and its helpers) so the installer can replace the files
  for (const pid of await psList("ollama.exe")) await run("taskkill", ["/PID", String(pid), "/T", "/F"], 20_000);
  const up = await run("winget", ["upgrade", "--id", "Ollama.Ollama", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"], 15 * 60_000);
  const text = up.out.replace(/\r/g, "\n").replace(/[▀-▟─-╿]+/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^[-\\|/]$/.test(l));
  // the installer may start Ollama's tray app, which starts a server of its own: put things back as they were
  if (!trayBefore) for (const pid of await psList("ollama app.exe")) await run("taskkill", ["/PID", String(pid), "/T", "/F"], 20_000);
  if (!trayBefore) for (const pid of await psList("ollama.exe")) await run("taskkill", ["/PID", String(pid), "/T", "/F"], 20_000);
  const d = await import("./daemons");
  let started = await d.startDaemon("ollama").catch((e: Error) => ({ ok: false, error: e.message }));
  // the installer can still be finishing, or an old server still shutting down: the first answer may be the old
  // version (seen on Raider18, 2026-12-06: the report said 0.40.19 while 0.40.21 was installed)
  let after = await settledVersion(before);
  if (after && after === before && up.code === 0 && !NO_UPGRADE_RE.test(up.out)) {
    for (const pid of await psList("ollama.exe")) await run("taskkill", ["/PID", String(pid), "/T", "/F"], 20_000);
    started = await d.startDaemon("ollama").catch((e: Error) => ({ ok: false, error: e.message }));
    after = await settledVersion(before);
  }
  void import("./machineSetup").then((m) => m.publishSetup(true)).catch(() => {});
  const back = started.ok || after ? "" : ` Ollama hasn't started again yet: ${started.error ?? "no answer"}.`;
  if (after && before && after !== before) return `Updated Ollama on ${label}: ${before} → ${after}. Its models are kept.${back}`;
  if (!after) {
    // nothing answers yet: the file on disk says whether the update happened
    const file = await fileVersion();
    if (file && file !== before) return `Updated Ollama on ${label}: ${before ?? "?"} → ${file}. It is still starting; its models are kept.`;
  }
  const said = text.slice(-4).join(" · ").slice(0, 400);
  if (NO_UPGRADE_RE.test(up.out)) return `Ollama on ${label} is already the newest version winget has (${after ?? before}). winget said: ${said}${back}`;
  if (up.code !== 0) throw new Error(`winget couldn't update Ollama on ${label} (exit ${up.code}): ${said}${back}`);
  // winget finished but the Ollama that answers is the old one: say what winget said and which ollama.exe runs, so the
  // cause can be seen from here (a second copy elsewhere on PATH, an install winget doesn't manage…)
  const exes = await ollamaPaths();
  return `Ollama on ${label} still answers as ${after ?? before ?? "unknown"} after winget finished. winget said: ${said || "(nothing)"}. Running: ${exes.join(", ") || "no ollama.exe"}.${back}`;
}

// ─── Test this model (rule 93): one short question on the machine itself, timed ───
export const TEST_PROMPT = "In two sentences: what is a lighthouse for, and why do ships still need one?";

/** What the owner reads after a test (pure). Ollama's durations are nanoseconds. */
export function testText(i: { model: string; label: string; totalMs: number; loadNs?: number; evalCount?: number; evalNs?: number; answer: string; unloaded: boolean; wasLoaded: boolean }): string {
  const s = (ms: number) => (ms >= 10_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 100) / 10} s`);
  const tps = i.evalCount && i.evalNs ? Math.round((i.evalCount / (i.evalNs / 1e9)) * 10) / 10 : 0;
  const load = i.wasLoaded ? "it was already loaded" : i.loadNs ? `loading it took ${s(i.loadNs / 1e6)}` : "";
  const speed = tps ? `${tps} tokens a second${tps < 5 ? ", slow: most of it runs on the processor" : tps >= 25 ? ", fast" : ""}` : "";
  const answer = i.answer.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/\s+/g, " ").trim();
  const said = answer ? `It said: "${answer.length > 280 ? `${answer.slice(0, 277)}…` : answer}"` : "It gave an empty answer.";
  return `${i.model} on ${i.label} answered in ${s(i.totalMs)}${[load, speed].filter(Boolean).length ? ` (${[load, speed].filter(Boolean).join("; ")})` : ""}. ${said}${i.unloaded ? " It was unloaded again to free the memory." : ""}`;
}

/** Ask the model one short question through Ollama's API here; no time limit (a big model can take minutes to load). */
export async function testModel(model: string, label: string): Promise<string> {
  if (!LIBRARY_MODEL_RE.test(model)) throw new Error("That isn't a model name from Ollama's library.");
  if (!(await hasModel(model))) throw new Error(`${model} isn't in ${label}'s Ollama. Add it first.`);
  const loadedNow = async () => {
    try {
      const r = await fetch(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(10_000) });
      return (((await r.json()) as { models?: { name?: string }[] }).models ?? []).map((m) => (m.name ?? "").toLowerCase());
    } catch {
      return [] as string[];
    }
  };
  const want = (model.includes(":") ? model : `${model}:latest`).toLowerCase();
  const wasLoaded = (await loadedNow()).includes(want);
  const started = Date.now();
  // a model nobody had loaded is unloaded straight after (keep_alive 0): a 36 GB model left in memory starves the machine
  const body = JSON.stringify({ model, prompt: TEST_PROMPT, stream: false, options: { num_predict: 400 }, ...(wasLoaded ? {} : { keep_alive: 0 }) });
  const j = await new Promise<{ response?: string; load_duration?: number; eval_count?: number; eval_duration?: number; error?: string }>((resolve, reject) => {
    const u = new URL(`${OLLAMA}/api/generate`);
    const req = http.request({ host: u.hostname, port: Number(u.port), path: u.pathname, method: "POST", headers: { "content-type": "application/json" } }, (res) => {
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (c: string) => (buf += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(buf));
        } catch {
          reject(new Error(`Ollama answered HTTP ${res.statusCode}: ${buf.slice(0, 200)}`));
        }
      });
      res.on("error", reject);
    });
    req.setTimeout(0);
    req.on("error", (e) => reject(new Error(`Ollama didn't answer: ${e.message}`)));
    req.end(body);
  });
  if (j.error) throw new Error(`${model} on ${label}: ${j.error}`);
  return testText({ model, label, totalMs: Date.now() - started, loadNs: j.load_duration, evalCount: j.eval_count, evalNs: j.eval_duration, answer: j.response ?? "", unloaded: !wasLoaded, wasLoaded });
}
