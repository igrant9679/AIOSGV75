import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { renameOver } from "./safeWrite";

/**
 * Search by meaning (rule 67). The vault search (lib/vaultSearch.ts) matches WORDS: "the trial limit discussion" never
 * found a session that said "cap on free members". This keeps a vector index of the same passages the word index
 * holds (session notes, web chats, session conversations, memory, …), made by a LOCAL embedding model through Ollama
 * (nomic-embed-text on Legion7, Raider18 and Area51: keyless, nothing leaves the machine), and searchVault blends the
 * two by rank. A machine without the model asks one that has it (GET /peer/semantic, over the LAN or the web front),
 * and plain word search is what remains when none answers.
 *
 *   data/semantic/meta.json     model, dimensions, and each passage's hash, note path and text
 *   data/semantic/vectors.bin   Float32 vectors, in the same order
 *
 * Built in the background by the scheduler's instance (`semanticTick`, a few hundred passages a minute, not when memory
 * is tight); searched from any instance (the vectors are held process-wide, rule 1).
 */

const DIR = path.join(process.cwd(), "data", "semantic");
const META = path.join(DIR, "meta.json");
const VEC = path.join(DIR, "vectors.bin");
const MAX_ENTRIES = 16_000; // the word index's own cap (lib/vaultSearch.ts)
const PER_TICK = 384;
const BATCH = 32;

interface Entry {
  h: string;
  file: string;
  text: string;
}
interface Meta {
  v: 1;
  model: string;
  dim: number;
  entries: Entry[];
  updatedAt: number;
  /** passages the word index holds that have no vector yet */
  pending: number;
}
interface Loaded {
  meta: Meta;
  vecs: Float32Array;
  norms: Float32Array;
  mtime: number;
}

const G = globalThis as { __mcSem?: Loaded | null; __mcSemBusy?: boolean; __mcSemTickAt?: number; __mcEmbedder?: { at: number; e: Embedder | null }; __mcSemLastWrite?: number };

// ─── the model ───

interface Embedder {
  base: string;
  model: string;
}

/**
 * Which embedding model to use: EMBED_BASE_URL/EMBED_MODEL from .env.local when it points at this machine (or has a
 * key), else Ollama's own on this machine when it has one (a name with "embed"; nomic-embed-text first). Checked every
 * 10 minutes. Never a paid endpoint chosen by itself.
 */
export async function embedder(): Promise<Embedder | null> {
  const c = G.__mcEmbedder;
  if (c && Date.now() - c.at < 10 * 60_000) return c.e;
  let e: Embedder | null = null;
  const base = process.env.EMBED_BASE_URL?.replace(/\/+$/, "");
  const model = process.env.EMBED_MODEL;
  if (base && model && (process.env.EMBED_API_KEY || /^http:\/\/(localhost|127\.0\.0\.1)/i.test(base))) e = { base, model };
  else {
    try {
      const r = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(2_000) });
      const names = ((await r.json()) as { models?: { name: string }[] }).models?.map((m) => m.name) ?? [];
      const pick = names.find((n) => /^nomic-embed-text/i.test(n)) ?? names.find((n) => /embed/i.test(n));
      if (pick) e = { base: "http://127.0.0.1:11434/v1", model: pick };
    } catch {
      /* no Ollama here */
    }
  }
  G.__mcEmbedder = { at: Date.now(), e };
  return e;
}

/** nomic-embed-text expects a task prefix: "search_document: " for passages, "search_query: " for the question. */
const prefix = (model: string, kind: "doc" | "query") => (/nomic/i.test(model) ? (kind === "doc" ? "search_document: " : "search_query: ") : "");

async function embed(e: Embedder, texts: string[], kind: "doc" | "query", timeoutMs = kind === "query" ? 8_000 : 120_000): Promise<number[][]> {
  const res = await fetch(`${e.base}/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(process.env.EMBED_API_KEY && !/127\.0\.0\.1:11434/.test(e.base) ? { Authorization: `Bearer ${process.env.EMBED_API_KEY}` } : {}) },
    body: JSON.stringify({ model: e.model, input: texts.map((t) => prefix(e.model, kind) + t.slice(0, 2_000)) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`embeddings HTTP ${res.status}`);
  const j = (await res.json()) as { data?: { index?: number; embedding?: number[] }[] };
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    const v = j.data?.find((d) => d.index === i)?.embedding ?? j.data?.[i]?.embedding;
    if (!Array.isArray(v)) throw new Error("embeddings: a vector is missing");
    out.push(v);
  }
  return out;
}

// ─── the index on disk ───

const hashOf = (file: string, text: string) => crypto.createHash("sha1").update(`${file}\n${text}`).digest("hex").slice(0, 20);

function norms(vecs: Float32Array, dim: number): Float32Array {
  const n = new Float32Array(vecs.length / dim || 0);
  for (let i = 0; i < n.length; i++) {
    let s = 0;
    for (let d = 0; d < dim; d++) s += vecs[i * dim + d] ** 2;
    n[i] = Math.sqrt(s) || 1;
  }
  return n;
}

/** The index, loaded once per process and again when the scheduler's instance has written a newer one. */
function load(): Loaded | null {
  try {
    const mtime = fs.statSync(VEC).mtimeMs;
    if (G.__mcSem && G.__mcSem.mtime === mtime) return G.__mcSem;
    const meta = JSON.parse(fs.readFileSync(META, "utf8")) as Meta;
    const buf = fs.readFileSync(VEC);
    const vecs = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
    if (!meta.dim || vecs.length !== meta.entries.length * meta.dim) return (G.__mcSem = null);
    G.__mcSem = { meta, vecs: new Float32Array(vecs), norms: norms(vecs, meta.dim), mtime };
    return G.__mcSem;
  } catch {
    return G.__mcSem ?? null;
  }
}

async function save(meta: Meta, vecs: Float32Array): Promise<void> {
  await fsp.mkdir(DIR, { recursive: true });
  const tmpV = `${VEC}.${process.pid}.tmp`, tmpM = `${META}.${process.pid}.tmp`;
  await fsp.writeFile(tmpV, Buffer.from(vecs.buffer, vecs.byteOffset, vecs.byteLength));
  await fsp.writeFile(tmpM, JSON.stringify(meta), "utf8");
  await renameOver(tmpM, META);
  await renameOver(tmpV, VEC);
  G.__mcSemLastWrite = Date.now();
  G.__mcSem = { meta, vecs, norms: norms(vecs, meta.dim), mtime: fs.statSync(VEC).mtimeMs };
}

// ─── building (scheduler instance) ───

/** Bring the index in line with the word index: drop passages that left it, embed up to PER_TICK new ones. Every minute. */
export async function semanticTick(): Promise<void> {
  if (G.__mcSemBusy || Date.now() - (G.__mcSemTickAt ?? 0) < 55_000) return;
  if ((await import("./lightMode")).lightMode()) return; // rule 130: no building here; searches ask a machine that has an index
  if (await (await import("./lightMode")).backgroundWaits()) return; // rule 188 (gentle): build at night or while the processor is quiet; searches still answer
  G.__mcSemTickAt = Date.now();
  G.__mcSemBusy = true;
  try {
    const e = await embedder();
    if (!e) return;
    const { readLoad, memPressure, MEM_WARN } = await import("./machineLoad");
    if ((memPressure(readLoad()) ?? 0) >= MEM_WARN) return;
    const { indexPassages } = await import("./vaultSearch");
    const passages = (await indexPassages()).slice(0, MAX_ENTRIES);
    if (!passages.length) return;
    const cur = load();
    const sameModel = cur && cur.meta.model === e.model;
    const have = new Map<string, number>();
    if (sameModel) cur!.meta.entries.forEach((x, i) => have.set(x.h, i));
    const wanted = passages.map((p) => ({ h: hashOf(p.file, p.text), file: p.file, text: p.text }));
    const missing = wanted.filter((w) => !have.has(w.h));
    // embed a slice of what's missing, newest notes first as the word index lists them
    const started = Date.now();
    const fresh = new Map<string, number[]>();
    for (let i = 0; i < Math.min(missing.length, PER_TICK) && Date.now() - started < 45_000; i += BATCH) {
      const batch = missing.slice(i, Math.min(i + BATCH, PER_TICK));
      const vecs = await embed(e, batch.map((b) => b.text), "doc");
      batch.forEach((b, j) => fresh.set(b.h, vecs[j]));
    }
    const dim = (sameModel ? cur!.meta.dim : 0) || (fresh.size ? [...fresh.values()][0].length : 0);
    if (!dim) return;
    const keep = wanted.filter((w) => have.has(w.h) || fresh.has(w.h));
    const removed = sameModel ? cur!.meta.entries.length - keep.filter((w) => have.has(w.h)).length : 0;
    const pending = wanted.length - keep.length;
    // write when something changed; during a big first build at most every 5 minutes (each write is a full rewrite),
    // holding the new vectors in memory meanwhile (searches use them at once)
    if (fresh.size === 0 && removed === 0) return;
    const due = !cur || pending === 0 || removed > 0 || Date.now() - (G.__mcSemLastWrite ?? 0) > 5 * 60_000;
    await stash(e.model, dim, keep, have, fresh, cur, pending, due);
  } catch (err) {
    console.error(`[mission-control] meaning search index: ${(err as Error).message}`);
  } finally {
    G.__mcSemBusy = false;
  }
}

/** Assemble the new index (kept vectors + new ones) and hold it; write it to disk when `write`. */
async function stash(model: string, dim: number, keep: Entry[], have: Map<string, number>, fresh: Map<string, number[]>, cur: Loaded | null, pending: number, write: boolean): Promise<void> {
  const vecs = new Float32Array(keep.length * dim);
  keep.forEach((w, i) => {
    const f = fresh.get(w.h);
    if (f) vecs.set(f.slice(0, dim), i * dim);
    else if (cur) vecs.set(cur.vecs.subarray(have.get(w.h)! * dim, have.get(w.h)! * dim + dim), i * dim);
  });
  const meta: Meta = { v: 1, model, dim, entries: keep, updatedAt: Date.now(), pending };
  if (write) await save(meta, vecs);
  else G.__mcSem = { meta, vecs, norms: norms(vecs, dim), mtime: cur?.mtime ?? 0 };
}

// ─── searching (any instance) ───

export interface SemanticHit {
  file: string;
  text: string;
  score: number;
}

/** The passages closest in meaning to the query, on this machine's index. Empty when there is none (yet). */
export async function localSemanticHits(query: string, k = 40): Promise<SemanticHit[]> {
  // rule 130: a machine in light mode neither loads its index nor its embedding model; it asks another machine
  if ((await import("./lightMode")).lightMode()) return [];
  const idx = G.__mcSem ?? load();
  if (!idx || !idx.meta.entries.length) return [];
  const e = await embedder();
  if (!e || e.model !== idx.meta.model) return [];
  const [q] = await embed(e, [query], "query");
  const dim = idx.meta.dim;
  let qn = 0;
  for (let d = 0; d < dim; d++) qn += q[d] ** 2;
  qn = Math.sqrt(qn) || 1;
  const n = idx.meta.entries.length;
  const scores = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let dot = 0;
    const o = i * dim;
    for (let d = 0; d < dim; d++) dot += idx.vecs[o + d] * q[d];
    scores[i] = dot / (idx.norms[i] * qn);
  }
  const order = [...scores.keys()].sort((a, b) => scores[b] - scores[a]).slice(0, k);
  return order.map((i) => ({ file: idx.meta.entries[i].file, text: idx.meta.entries[i].text, score: scores[i] }));
}

/**
 * Meaning search here, or on a machine that has it (the one with the most passages indexed, as its shared summary
 * says), with a short wait; [] when none answers, and word search carries on alone.
 */
export async function semanticHits(query: string, k = 40): Promise<SemanticHit[]> {
  const local = await localSemanticHits(query, k).catch(() => [] as SemanticHit[]);
  if (local.length) return local;
  try {
    const { readRemoteSessions } = await import("./sessionShare");
    const { peerFetch } = await import("./peer");
    const best = (await readRemoteSessions())
      .filter((f) => (f.semantic ?? 0) > 0)
      .sort((a, b) => (b.semantic ?? 0) - (a.semantic ?? 0))
      .slice(0, 2);
    for (const f of best) {
      try {
        const r = await peerFetch<{ hits?: SemanticHit[] }>(f.host, `/peer/semantic?q=${encodeURIComponent(query.slice(0, 300))}&k=${k}`, { timeoutMs: 4_000 });
        if (Array.isArray(r.hits) && r.hits.length) return r.hits.filter((h) => typeof h.file === "string" && typeof h.text === "string").slice(0, k);
      } catch {
        /* the next one */
      }
    }
  } catch {
    /* no fleet */
  }
  return [];
}

/** How far this machine's index has got (Fleet → Session notes; the shared summary's `semantic` count). */
export function semanticStatus(): { model?: string; passages: number; pending: number; updatedAt?: number } {
  const idx = G.__mcSem ?? load();
  return idx ? { model: idx.meta.model, passages: idx.meta.entries.length, pending: idx.meta.pending, updatedAt: idx.meta.updatedAt } : { passages: 0, pending: 0 };
}
