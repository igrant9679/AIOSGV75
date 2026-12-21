/**
 * Rule 179: llama.cpp as a second local engine, serving Unsloth's quantizations of Qwen 4 35B-A3B. Pure: no files,
 * no processes, safe in the browser; tested by scripts/test-llamacpp.mjs.
 *
 * llama.cpp's server runs as a ROUTER (no model named at start): it loads a model when a request names it and, with
 * --sleep-idle-seconds, frees its memory after that long without work. Hermes, Pi and Daedalus all call the same
 * OpenAI-compatible address, so one copy of the model serves them all on a machine.
 */

export const LLAMA_PORT = 9931;
export const LLAMA_BASE_URL = `http://127.0.0.1:${LLAMA_PORT}/v1`;
/** the only repository a request may name: Unsloth's own GGUF builds of Qwen 4 35B-A3B */
export const QWEN4_REPO = "unsloth/Qwen4-35B-A3B-GGUF";
/** free the model after this long without a request (it loads again by itself on the next one) */
export const IDLE_UNLOAD_S = 15 * 60;

/** Unsloth's quantizations of Qwen 4 35B-A3B and their download sizes (unsloth.ai/docs/models/qwen4, 15 Dec 2026). */
export const QWEN4_QUANTS: { quant: string; gb: number }[] = [
  { quant: "UD-IQ1_S", gb: 21.3 },
  { quant: "UD-IQ1_M", gb: 22.3 },
  { quant: "UD-IQ2_XXS", gb: 23.4 },
  { quant: "UD-IQ2_XS", gb: 24.5 },
  { quant: "UD-IQ2_S", gb: 25.5 },
  { quant: "UD-IQ2_M", gb: 26.6 },
  { quant: "UD-Q2_K_XL", gb: 27.7 },
  { quant: "UD-IQ3_XXS", gb: 28.7 },
  { quant: "UD-IQ3_S", gb: 29.8 },
  { quant: "UD-Q3_K_XL", gb: 30.9 },
  { quant: "UD-IQ4_XS", gb: 32.0 },
  { quant: "UD-IQ4_NL", gb: 33.1 },
  { quant: "UD-Q4_K_S", gb: 34.2 },
  { quant: "UD-Q4_K_M", gb: 35.2 },
  { quant: "UD-Q4_K_XL", gb: 36.2 },
  { quant: "UD-Q5_K_S", gb: 41.3 },
  { quant: "UD-Q5_K_M", gb: 42.4 },
  { quant: "UD-Q5_K_XL", gb: 43.2 },
  { quant: "UD-Q6_K", gb: 50.9 },
  { quant: "UD-Q6_K_XL", gb: 52.2 },
  { quant: "UD-Q8_K_XL", gb: 62.3 },
];

export const quantInfo = (quant: unknown) => (typeof quant === "string" ? QWEN4_QUANTS.find((q) => q.quant === quant) : undefined);

/** The model's name for llama.cpp ("unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL"), or null for anything not on the list. */
export function modelRef(quant: unknown): string | null {
  return quantInfo(quant) ? `${QWEN4_REPO}:${quant}` : null;
}

/** The quantization a ref names, when it is one of ours. */
export function quantOf(ref: unknown): string | null {
  if (typeof ref !== "string" || !ref.startsWith(`${QWEN4_REPO}:`)) return null;
  const q = ref.slice(QWEN4_REPO.length + 1);
  if (quantInfo(q)) return q;
  // llama.cpp b13335 lists a preset for ":UD-Q4_K_XL" as ":Q4_K_XL" (same files): the name it serves
  return quantInfo(`UD-${q}`) ? `UD-${q}` : null;
}

/**
 * The name llama.cpp's router serves our model under: the ref itself, or the same with Unsloth's "UD-" dropped
 * from the tag, which is how b13335 lists a preset (16 Dec: added as ":UD-Q4_K_XL", served as ":Q4_K_XL", and
 * a request for the first answered "model not found"). Null when neither is listed.
 */
export function servedId(ref: string, ids: string[]): string | null {
  if (ids.includes(ref)) return ref;
  const q = quantOf(ref);
  if (!q) return null;
  const want = [`${QWEN4_REPO}:${q}`, `${QWEN4_REPO}:${q.replace(/^UD-/i, "")}`].map((x) => x.toLowerCase());
  return ids.find((id) => want.includes(id.toLowerCase())) ?? null;
}

/**
 * The size suggested for a machine with this much RAM: the model, its context and everything else the machine runs
 * have to fit. 60 GB and up (the 64 GB machines): UD-Q4_K_XL, Unsloth's own pick; 44 GB and up: UD-IQ3_XXS;
 * smaller: none (WIN-AI3 has 29 GB: even the smallest, 21 GB, would leave too little).
 */
export function suggestQuant(ramGb: number | undefined): string | null {
  if (!ramGb || ramGb < 44) return null;
  return ramGb >= 60 ? "UD-Q4_K_XL" : "UD-IQ3_XXS";
}

/** A quantization this machine can hold: the file at most ~64% of its RAM (the rest: context, Windows, the owner's work). */
export function fitsRam(quant: string, ramGb: number | undefined): boolean {
  const q = quantInfo(quant);
  return Boolean(q && ramGb && q.gb <= ramGb * 0.64);
}

/**
 * Context per machine: 64k tokens (65,536), because Hermes refuses any model under 64,000 (its MINIMUM_CONTEXT_LENGTH,
 * checked at agent start; found 16 Dec with the "qwen" Bot). 32k was chosen first on Area51 when 64k went over 90%
 * commit, but that was 64k WITH the vision part and llama.cpp's own fit; with the tuned preset only about a quarter of
 * this model's layers keep a KV cache, so 64k costs ~0.7 GB more (Raider18, 16 Dec: commit 49% → peak 82%, settled
 * 75% with 64k and n-cpu-moe 16).
 */
export function contextFor(_ramGb: number | undefined): number {
  return 65536;
}

/**
 * How many layers' experts stay on the processor (llama.cpp --n-cpu-moe), from the biggest NVIDIA card's memory.
 * Measured on Area51's 24 GB card with 63 GB of RAM (16 Dec): 10 put commit over 90% after one prompt, 14 sat at
 * 90%, 16 gave 685 prompt / 43 writing tokens a second at 87%, 18 gave 631 at 85%. Only a 24 GB card has a measured
 * value; any other is left to llama.cpp's own fitting (--fit, its default).
 */
export function cpuMoeFor(gpuGb: number | undefined): number | undefined {
  return gpuGb && gpuGb >= 22 ? 16 : undefined;
}

/**
 * The preset file (llama.cpp's --models-preset INI): one section named after the model, so it is that model's
 * default config. Keys are the server's own flags without dashes. Unsloth's settings for thinking mode (Qwen's
 * default): temperature 1.0, top-p 0.95, top-k 20, min-p 0, no presence penalty. One slot (-np 1): an agent works
 * one request at a time, and each extra slot is another copy of the context's memory.
 */
export function presetIni(ref: string, ctx: number, cpuMoe?: number): string {
  if (!quantOf(ref) || !Number.isInteger(ctx) || ctx < 4096 || ctx > 262144) throw new Error("bad preset");
  if (cpuMoe !== undefined && (!Number.isInteger(cpuMoe) || cpuMoe < 0 || cpuMoe > 99)) throw new Error("bad preset");
  return [
    "version = 1",
    "",
    "; written by Daedalus (rule 179); changed from Fleet -> Setup, not by hand",
    `[${ref}]`,
    `c = ${ctx}`,
    "np = 1",
    "jinja = true",
    // text only: the vision part takes graphics memory an agent doesn't use; flash attention keeps the context small
    "no-mmproj = true",
    "flash-attn = on",
    ...(cpuMoe !== undefined ? [`n-cpu-moe = ${cpuMoe}`] : []),
    "temp = 1.0",
    "top-p = 0.95",
    "top-k = 20",
    "min-p = 0.0",
    "presence-penalty = 0.0",
    `sleep-idle-seconds = ${IDLE_UNLOAD_S}`,
    "",
  ].join("\n");
}

/** The router's command line: local address only, one model loaded at a time, the preset when there is one. */
export function routerArgs(presetPath: string | null): string[] {
  return [...(presetPath ? ["--models-preset", presetPath] : []), "--host", "127.0.0.1", "--port", String(LLAMA_PORT), "--models-max", "1", "--sleep-idle-seconds", String(IDLE_UNLOAD_S)];
}

/** llama.cpp's build from `llama-server --version` ("version: 13335 (a1b2c3d)") as "b13335". */
export function parseVersion(out: string): string | null {
  const t = String(out ?? "");
  // newer builds: "version: 1.1.1-dev (build 13335, commit c873d177e)"; older: "version: 13335 (fa8d2925)"
  const m = t.match(/\(build\s+(\d{3,6})\b/i) ?? t.match(/version:\s*(\d{3,6})\b/i);
  return m ? `b${m[1]}` : null;
}

/**
 * One line of the router's /models/sse stream, read into download progress. Several files can download at once:
 * `files` keeps the newest {done, total} per file, so the sums are the whole download.
 */
export function readSseLine(line: string, ref: string, files: Map<string, { done: number; total: number }>): "finished" | "failed" | "progress" | null {
  if (!line.startsWith("data:")) return null;
  let ev: { model?: string; event?: string; data?: Record<string, unknown> };
  try {
    ev = JSON.parse(line.slice(5).trim());
  } catch {
    return null;
  }
  if (!ev || ev.model !== ref) return null;
  if (ev.event === "download_finished") return "finished";
  if (ev.event === "download_failed") return "failed";
  if (ev.event === "download_progress" && ev.data && typeof ev.data === "object") {
    // b13335 sends {progress: {<url>: {done, total}}}; read a flat map too
    const inner = (ev.data as { progress?: unknown }).progress;
    const map = inner && typeof inner === "object" ? (inner as Record<string, unknown>) : ev.data;
    for (const [url, v] of Object.entries(map)) {
      const p = v as { done?: unknown; total?: unknown };
      if (typeof p?.done === "number" && typeof p?.total === "number") files.set(url, { done: p.done, total: p.total });
    }
    return "progress";
  }
  return null;
}

export function sumFiles(files: Map<string, { done: number; total: number }>): { completed: number; total: number } {
  let completed = 0;
  let total = 0;
  for (const f of files.values()) {
    completed += f.done;
    total += f.total;
  }
  return { completed, total };
}

/** What the test reply says: speed and whether the model made the tool call it was asked for. */
export function testSummary(r: { seconds: number; tokensPerSecond?: number; promptPerSecond?: number; toolCall: boolean; text: string }): string {
  const speed = r.tokensPerSecond ? `${r.tokensPerSecond.toFixed(1)} tokens a second` : "speed not reported";
  const read = r.promptPerSecond ? `, read the prompt at ${Math.round(r.promptPerSecond)} tokens a second` : "";
  const tool = r.toolCall ? "It made the tool call it was asked for, so Hermes and Pi can use it." : "It did NOT make the tool call it was asked for: agents (Hermes, Pi) may not work with it yet.";
  return `Answered in ${Math.round(r.seconds)} s (${speed}${read}). ${tool}${r.text ? ` It said: "${r.text.slice(0, 200)}"` : ""}`;
}

/**
 * Rule 196: llama.cpp's router stopped while it is switched on. Before, only the server's own start (ensureDaemons)
 * started it, so when it went away nothing brought it back: Legion7's stopped between 13:00 and 13:10 on 21 Dec, with
 * no shutdown line in its log and no crash in Windows' logs, and Health said "not answering" until it was started by
 * hand. The scheduler now looks every 2 minutes and starts it again once its port has been closed on two looks in a
 * row, while nothing on purpose has it stopped (a download, an install or a preset change: `hold`), at most KEEP_MAX
 * times an hour. A router that holds its port but doesn't answer is left alone (the watchdog's rule: never kill a hung one).
 */
export const KEEP_CHECK_MS = 2 * 60_000;
export const KEEP_CONFIRM_MS = 90_000;
export const KEEP_MAX = 3;
export const KEEP_WINDOW_MS = 60 * 60_000;
export const KEEP_HOLD_MS = 20 * 60_000;
export const KEEP_HISTORY_MS = 7 * 24 * 3600_000;

export interface KeepRestart {
  at: number;
  ok: boolean;
  error?: string;
  /** when its port was first seen closed */
  downSince?: number;
}
export interface KeepState {
  downSince?: number;
  /** a stop on purpose: don't start it before this */
  hold?: number;
  gaveUp?: number;
  restarts: KeepRestart[];
}

export function cleanKeep(v: unknown): KeepState {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : undefined);
  const restarts = Array.isArray(o.restarts)
    ? (o.restarts as Record<string, unknown>[])
        .filter((r) => r && typeof r === "object" && num(r.at))
        .map((r) => ({ at: num(r.at)!, ok: r.ok === true, ...(typeof r.error === "string" ? { error: r.error.slice(0, 300) } : {}), ...(num(r.downSince) ? { downSince: num(r.downSince) } : {}) }))
    : [];
  return { ...(num(o.downSince) ? { downSince: num(o.downSince) } : {}), ...(num(o.hold) ? { hold: num(o.hold) } : {}), ...(num(o.gaveUp) ? { gaveUp: num(o.gaveUp) } : {}), restarts };
}

export function trimKeep(restarts: KeepRestart[], now: number): KeepRestart[] {
  return restarts.filter((r) => now - r.at < KEEP_HISTORY_MS).slice(-50);
}

/** What to do about a router whose port isn't open (`up` false) on this look. */
export function keepPlan(o: { enabled: boolean; hasModel: boolean; installed: boolean; up: boolean; pulling: boolean; state: KeepState; now: number }): "none" | "wait" | "start" | "gave-up" {
  if (!o.enabled || !o.hasModel || !o.installed || o.up) return "none";
  if (o.pulling) return "wait"; // the download starts it itself when it is done
  if (o.state.hold && o.now < o.state.hold) return "wait";
  if (!o.state.downSince || o.now - o.state.downSince < KEEP_CONFIRM_MS) return "wait"; // seen closed once: look again
  const recent = o.state.restarts.filter((r) => o.now - r.at < KEEP_WINDOW_MS);
  return recent.length >= KEEP_MAX ? "gave-up" : "start";
}

/** Health's words for the llama.cpp line, from what the safeguard did; null when it did nothing lately. */
export function keepNote(s: KeepState, now: number, up: boolean): string | null {
  const day = s.restarts.filter((r) => now - r.at < 24 * 3600_000);
  const at = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (!up && s.gaveUp && now - s.gaveUp < 24 * 3600_000)
    return `It stopped ${day.length} times within an hour and was started again each time, so Daedalus stopped starting it (since ${at(s.gaveUp)}). Its log, data/llama-router.log, may say why; switching it off and on in Fleet → Setup → Local AI starts it again.`;
  if (!day.length) return null;
  const last = day[day.length - 1];
  const failed = day.filter((r) => !r.ok).length;
  const times = day.length === 1 ? "once in the last day" : `${day.length} times in the last day`;
  return `It stopped by itself ${times} and Daedalus started it again (last at ${at(last.at)})${failed ? `; ${failed} of those starts failed${last.error ? `: ${last.error}` : ""}` : ""}.`;
}
