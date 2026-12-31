import fs from "fs";
import path from "path";
import { idleModels, isWarm, llamaActive, llamaUnloadDue, parsePs, pickUnload, pickUnloadBeside, releasePlan, slotsBusy, WARM_BACKOFF_MS, warmPlan } from "./modelMemoryRules";
import { replaceFileSync } from "./safeWrite";

/**
 * Rule 96: the memory guard for local models, and the model a machine keeps loaded. `modelMemoryTick` runs every
 * minute on every machine (scheduler instance, right after the load sample), through Ollama's own API on localhost.
 */

const OLLAMA = "http://127.0.0.1:11434";
const STATE = () => path.join(process.cwd(), "data", "model-memory.json");

interface Unload {
  model: string;
  gb: number;
  pressure: number;
  at: number;
}
interface State {
  /** each loaded model's expiry at the last look */
  lastExpires: Record<string, number>;
  unloads: Unload[];
  /** the model this machine keeps loaded (Fleet → Setup → Local AI) */
  warm?: string | null;
  backoffUntil?: number;
  warmedAt?: number;
  /** rule 179: llama.cpp's model was loaded and idle at the last look */
  llamaIdle?: boolean;
  /** rule 195: the model this machine set to stay loaded for good; released by the tick once it isn't `warm` */
  pinned?: string | null;
}

function read(): State {
  try {
    const s = JSON.parse(fs.readFileSync(STATE(), "utf8")) as State;
    return { lastExpires: s.lastExpires ?? {}, unloads: Array.isArray(s.unloads) ? s.unloads : [], warm: s.warm ?? null, backoffUntil: s.backoffUntil ?? 0, warmedAt: s.warmedAt, llamaIdle: s.llamaIdle === true, pinned: typeof s.pinned === "string" ? s.pinned : null };
  } catch {
    return { lastExpires: {}, unloads: [], warm: null, backoffUntil: 0 };
  }
}
function write(s: State): void {
  fs.mkdirSync(path.dirname(STATE()), { recursive: true });
  replaceFileSync(STATE(), JSON.stringify({ ...s, unloads: s.unloads.slice(-20) }, null, 2));
}

/** Ask Ollama to load a model (keepAlive -1: until told otherwise) or unload it (0). No prompt: nothing is generated. */
async function keepAlive(model: string, value: number, timeoutMs: number): Promise<void> {
  const r = await fetch(`${OLLAMA}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, keep_alive: value }), signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`Ollama: HTTP ${r.status}`);
  await r.text();
}

let warming = false;
let releasing = false;
/** Loading a big model takes a minute or more, and a release sent meanwhile waits behind it: give both that long. */
const LOAD_WAIT_MS = 15 * 60_000;

/**
 * Rule 179: the same guard for llama.cpp's router (Qwen 4, 29-36 GB). Its model has no expiry to watch, so idle is
 * "no slot working" at two looks in a row. Every GET names the model with autoload=false: in router mode a GET such
 * as /slots LOADS the model it names by default (found 16 Dec: one look took Raider18's Qwen from unloaded to loaded).
 * The router's own 15-minute idle unload stays; this only acts sooner when memory is nearly full.
 */
/** Returns the router model's state (loaded, loading, unloaded…), undefined when there is none here. */
async function llamaMemoryTick(pressure: number | undefined): Promise<string | undefined> {
  const l = await import("./llamaCpp");
  const s = l.readLlamaSettings();
  if (!s.ref) return undefined;
  const models = await l.routerModels();
  if (!models) return undefined;
  const { servedId, quantInfo, quantOf } = await import("./llamaCppRules");
  const id = servedId(s.ref, models.map((m) => m.id));
  const status = id ? models.find((m) => m.id === id)?.status : undefined;
  let busy: boolean | undefined;
  if (id && status === "loaded") {
    busy = await fetch(`${l.LLAMA_ROUTER}/slots?model=${encodeURIComponent(id)}&autoload=false`, { signal: AbortSignal.timeout(3_000) })
      .then((r) => (r.ok ? r.json() : null))
      .then(slotsBusy)
      .catch(() => undefined);
  }
  const st = read();
  const due = llamaUnloadDue({ pressure, status, busy, idleBefore: st.llamaIdle === true });
  st.llamaIdle = status === "loaded" && busy === false && !due;
  if (due && id) {
    const ok = await fetch(`${l.LLAMA_ROUTER}/models/unload`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: id }), signal: AbortSignal.timeout(30_000) })
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) {
      const q = quantOf(s.ref);
      st.unloads.push({ model: `${id} (llama.cpp)`, gb: (q && quantInfo(q)?.gb) || 0, pressure: pressure!, at: Date.now() });
      console.log(`[mission-control] memory ${pressure}%: unloaded ${id} from llama.cpp (idle)`);
    }
  }
  write(st);
  return due && id ? "unloaded" : status;
}

export async function modelMemoryTick(pressure: number | undefined): Promise<void> {
  const llamaStatus = await llamaMemoryTick(pressure).catch((e: Error) => {
    console.error(`[mission-control] llama.cpp memory: ${e.message}`);
    return undefined;
  });
  const beside = llamaActive(llamaStatus);
  let raw: unknown;
  try {
    const r = await fetch(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(3_000) });
    if (!r.ok) return;
    raw = await r.json();
  } catch {
    return; // Ollama isn't running here: nothing loaded, nothing to keep
  }
  const loaded = parsePs(raw);
  const s = read();
  const idle = idleModels(loaded, s.lastExpires);
  const now = Date.now();
  const victim = pickUnload(pressure, idle) ?? pickUnloadBeside(beside, idle);
  if (victim) {
    await keepAlive(victim.name, 0, 30_000).catch(() => {});
    const gb = Math.round((victim.size / 1e9) * 10) / 10;
    s.unloads.push({ model: victim.name, gb, pressure: pressure ?? 0, at: now });
    if (isWarm(victim.name, s.warm ?? null)) s.backoffUntil = now + WARM_BACKOFF_MS;
    console.log(`[mission-control] memory ${pressure}%: unloaded ${victim.name} (${gb} GB, idle)${beside ? " beside llama.cpp's Qwen 4" : ""}`);
  }
  s.lastExpires = Object.fromEntries(loaded.filter((m) => m !== victim).map((m) => [m.name, m.expiresAt]));
  const plan = victim ? "none" : warmPlan({ warm: s.warm ?? null, loaded, pressure, backoffUntil: s.backoffUntil ?? 0, now, busy: warming, llamaActive: beside });
  // rule 195: a model pinned here that is no longer the one kept loaded goes back to Ollama's usual 5 minutes
  const release = releasePlan({ pinned: s.pinned ?? null, warm: s.warm ?? null, loaded, busy: releasing || warming });
  if (release === "forget") s.pinned = null;
  write(s);
  if (release === "release" && s.pinned) {
    releasing = true;
    const model = s.pinned;
    void keepAlive(model, 300, LOAD_WAIT_MS)
      .then(() => {
        const t = read();
        if (t.pinned === model && !isWarm(model, t.warm ?? null)) t.pinned = null;
        write(t);
        console.log(`[mission-control] released ${model}: it unloads 5 minutes after its last use`);
      })
      .catch((e: Error) => console.error(`[mission-control] releasing ${model}: ${e.message}`))
      .finally(() => (releasing = false));
  }
  if (plan !== "none" && s.warm) {
    // loading a big model takes a minute or more: in the background, one at a time
    warming = true;
    const model = s.warm;
    void keepAlive(model, -1, LOAD_WAIT_MS)
      .then(() => {
        const t = read();
        t.warmedAt = Date.now();
        write(t);
        if (plan === "load") console.log(`[mission-control] loaded ${model} to keep it ready`);
      })
      .catch((e: Error) => console.error(`[mission-control] keeping ${model} loaded: ${e.message}`))
      .finally(() => (warming = false));
  }
}

/**
 * Setup action "model-warm" (rule 96): keep `model` loaded on this machine, or stop ("off"). Stopping lets the
 * model expire the usual way (5 minutes after its last use) rather than unloading it mid-answer.
 */
export async function setWarmModel(target: string, label: string): Promise<string> {
  const s = read();
  if (target === "off") {
    const was = s.warm;
    s.warm = null;
    s.backoffUntil = 0;
    // rule 195: tried now; if Ollama is still loading it (just after a restart) the tick keeps trying until it takes
    if (was) s.pinned = was;
    write(s);
    if (was) {
      const ok = await keepAlive(was, 300, 30_000).then(() => true, () => false); // back to Ollama's usual 5 minutes
      if (ok) {
        const t = read();
        if (t.pinned === was && !t.warm) t.pinned = null;
        write(t);
      }
    }
    return was ? `${label} no longer keeps ${was} loaded; it unloads 5 minutes after its last use.` : `${label} wasn't keeping a model loaded.`;
  }
  const tags = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(10_000) })
    .then((r) => r.json() as Promise<{ models?: { name?: string }[] }>)
    .catch(() => null);
  if (!tags) throw new Error(`Ollama isn't running on ${label}.`);
  const want = (target.includes(":") ? target : `${target}:latest`).toLowerCase();
  if (!(tags.models ?? []).some((m) => (m.name ?? "").toLowerCase() === want)) throw new Error(`${target} isn't in ${label}'s Ollama. Add it first.`);
  const prev = s.warm;
  s.warm = target;
  s.backoffUntil = 0;
  // rule 195: the previous model is released by the tick if this try doesn't get through
  if (prev && prev.toLowerCase() !== target.toLowerCase()) s.pinned = prev;
  write(s);
  if (prev && prev.toLowerCase() !== target.toLowerCase()) await keepAlive(prev, 300, 30_000).catch(() => {});
  return `${label} now keeps ${target} loaded, so it answers without the wait for loading. It loads within a minute or two while memory is below 80%, and if memory gets nearly full while it is idle it is unloaded and tried again 2 hours later.`;
}

/** For Health, Fleet → Setup and the heartbeat. */
export function modelMemorySummary(): { warm: string | null; unloads: Unload[]; backoffUntil: number } {
  const s = read();
  return { warm: s.warm ?? null, unloads: s.unloads.filter((u) => Date.now() - u.at < 24 * 3600_000), backoffUntil: s.backoffUntil ?? 0 };
}

