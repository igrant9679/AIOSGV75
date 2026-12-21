/**
 * Local models and memory (rule 96). Pure: scripts/test-model-memory.mjs.
 *
 * 2026-12-06: Qwen 4 (about 37 GB) loaded on Raider18 took the Windows commit charge to 98%, the number that
 * crashed Raider18 on 2026-11-25. A model left loaded by Ollama holds that memory until its keep-alive runs out.
 * The guard unloads the biggest IDLE model when memory is nearly full; a machine can also keep one chosen model
 * loaded (it starts in seconds instead of a minute or more), and the guard still wins when memory runs short.
 */

/** commit (or RAM) % at which an idle model is unloaded */
export const GUARD_AT = 92;
/** a kept model is loaded again only below this */
export const WARM_BELOW = 80;
/** after the guard unloads the kept model, it isn't loaded again for this long */
export const WARM_BACKOFF_MS = 2 * 60 * 60_000;
/** models this small are never worth unloading (the search model) */
const SMALL_BYTES = 1.5e9;

export interface LoadedModel {
  name: string;
  /** bytes in memory */
  size: number;
  /** Ollama's expires_at, as ms (it moves forward every time the model is used) */
  expiresAt: number;
}

/** From Ollama's /api/ps answer: what is loaded, sizes and expiry. Anything malformed is dropped. */
export function parsePs(raw: unknown): LoadedModel[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { models?: unknown }).models) ? (raw as { models: unknown[] }).models : [];
  return list
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && typeof (m as { name?: unknown }).name === "string")
    .map((m) => ({ name: String(m.name), size: typeof m.size === "number" ? m.size : 0, expiresAt: typeof m.expires_at === "string" ? Date.parse(m.expires_at) || 0 : 0 }));
}

/**
 * Idle = its expiry hasn't moved since the last look (a minute ago): nobody asked it anything in between. A model
 * seen for the first time isn't idle yet.
 */
export function idleModels(loaded: LoadedModel[], lastExpires: Record<string, number>): LoadedModel[] {
  return loaded.filter((m) => lastExpires[m.name] !== undefined && lastExpires[m.name] === m.expiresAt);
}

/** The model to unload now, if memory is nearly full: the biggest idle one that is worth it. */
export function pickUnload(pressure: number | undefined, idle: LoadedModel[]): LoadedModel | null {
  if (pressure === undefined || pressure < GUARD_AT) return null;
  return [...idle].filter((m) => m.size >= SMALL_BYTES).sort((a, b) => b.size - a.size)[0] ?? null;
}

const same = (a: string, b: string) => {
  const n = (x: string) => (x.includes(":") ? x : `${x}:latest`).toLowerCase();
  return n(a) === n(b);
};

/**
 * What to do about the model this machine keeps loaded: "load" it (not loaded, memory has room, not backing off),
 * "refresh" it (loaded but due to expire within the hour, e.g. someone else's request set a short keep-alive), or nothing.
 */
export function warmPlan(i: { warm: string | null; loaded: LoadedModel[]; pressure: number | undefined; backoffUntil: number; now: number; busy: boolean; llamaActive?: boolean }): "load" | "refresh" | "none" {
  // rule 179: nothing is loaded or kept loaded beside llama.cpp's Qwen 4; it expires the usual way instead
  if (!i.warm || i.busy || i.llamaActive || i.now < i.backoffUntil) return "none";
  const m = i.loaded.find((x) => same(x.name, i.warm!));
  if (m) return m.expiresAt && m.expiresAt - i.now < 60 * 60_000 ? "refresh" : "none";
  if (i.pressure === undefined || i.pressure >= WARM_BELOW) return "none";
  return "load";
}

export const isWarm = (name: string, warm: string | null) => !!warm && same(name, warm);

/**
 * Rule 195: a model this machine PINNED (keep-alive "forever", what keeping it loaded sends) that it no longer keeps
 * loaded is released, by the tick, until Ollama takes it. Switching "Keep it loaded" off used to send the release once,
 * with 30 seconds to answer: right after a restart the model was still loading (37 GB takes over a minute), the
 * release timed out unseen, and qwen4 stayed in Legion7's memory for good (2026-12-21). "release" = send the usual
 * 5-minute keep-alive; "forget" = it isn't loaded any more, nothing to do; "none" = still wanted, or one under way.
 */
export function releasePlan(i: { pinned: string | null; warm: string | null; loaded: LoadedModel[]; busy: boolean }): "release" | "forget" | "none" {
  if (!i.pinned || isWarm(i.pinned, i.warm) || i.busy) return "none";
  return i.loaded.some((m) => same(m.name, i.pinned!)) ? "release" : "forget";
}

/** One line for Health and Fleet → Setup about an unload. */
export function unloadText(u: { model: string; gb: number; pressure: number; at: number }, now: number): string {
  const mins = Math.max(1, Math.round((now - u.at) / 60_000));
  const ago = mins < 90 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  return `Unloaded ${u.model} (${u.gb} GB, idle) ${ago} when memory reached ${u.pressure}%.`;
}

/** From llama.cpp's GET /slots answer: true when any slot is working, undefined when the answer isn't a slot list. */
export function slotsBusy(raw: unknown): boolean | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  if (!raw.every((s) => s && typeof s === "object" && typeof (s as { is_processing?: unknown }).is_processing === "boolean")) return undefined;
  return raw.some((s) => (s as { is_processing: boolean }).is_processing);
}

/**
 * Rule 179's router (llama.cpp): unload its model when memory is nearly full and it was idle at this look AND the
 * one before (a minute apart), so a model between two turns of someone's session isn't taken from under them on one
 * unlucky sample. Loading, unknown or busy is never idle: a model that can't be read is left alone.
 */
export function llamaUnloadDue(i: { pressure: number | undefined; status: string | undefined; busy: boolean | undefined; idleBefore: boolean }): boolean {
  if (i.pressure === undefined || i.pressure < GUARD_AT) return false;
  return i.status === "loaded" && i.busy === false && i.idleBefore;
}

/** An Ollama model this big can't sit beside llama.cpp's Qwen 4 (29-36 GB) on any machine here. */
export const BESIDE_BYTES = 8e9;

/**
 * Rules 96 + 179: while llama.cpp's model is loading or loaded, the biggest IDLE Ollama model of BESIDE_BYTES or more is
 * unloaded whatever memory says, because the next minute's reading comes too late: Legion7 keeps Ollama's own qwen4
 * (36 GB) loaded, and the Hermes Bot "qwen" loads the llama.cpp copy beside it on demand (16 Dec). A busy model is
 * left alone.
 */
export function pickUnloadBeside(llamaActive: boolean, idle: LoadedModel[]): LoadedModel | null {
  if (!llamaActive) return null;
  return [...idle].filter((m) => m.size >= BESIDE_BYTES).sort((a, b) => b.size - a.size)[0] ?? null;
}

export const llamaActive = (status: string | undefined) => status === "loaded" || status === "loading";
