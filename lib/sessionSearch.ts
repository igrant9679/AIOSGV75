import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readConfig } from "./cluster";
import { vaultInfo } from "./vault";
import { localSessionFiles, readDirect, sessionsSnapshot, textOf, type SessionTool } from "./sessions";
import { codexLines } from "./codexFile";
import type { DirectSession } from "./directRules";
import { readRemoteSessions } from "./sessionShare";
import { PeerUnavailable, peerFetch } from "./peer";
import { redactSecrets } from "./sessionDigest";
import { claudeTranscript, toolOfKey, toolShort } from "./sessionTools";
import { eachLine } from "./growingFile";
import { asMessage, type QueuedLine } from "./midTurnRules";

/**
 * Search the full threads of every session on every machine - messages,
 * replies, tool calls and their output:
 *   - this machine: its session files, newest first, within a time budget
 *   - LAN machines: they search their own files (/peer/search)
 *   - others: the conversation notes they share in the vault (messages only)
 */

export interface SearchHit {
  key: string;
  host: string;
  hostLabel: string;
  tool: SessionTool;
  title: string;
  project: string;
  updatedAt: number;
  /** where the hits came from */
  via: "local" | "lan" | "vault";
  snippets: { role: string; text: string }[];
}

const BUDGET_MS = 12_000;
const PER_SESSION = 3;

function snippet(text: string, ql: string): string | null {
  const i = text.toLowerCase().indexOf(ql);
  if (i < 0) return null;
  const a = Math.max(0, i - 90);
  const b = Math.min(text.length, i + ql.length + 140);
  return redactSecrets(`${a > 0 ? "…" : ""}${text.slice(a, b).replace(/\s+/g, " ").trim()}${b < text.length ? "…" : ""}`);
}

/** Texts worth searching in one transcript line, with a label for each (also what lib/transcriptIndex.ts indexes). */
export function textsOfLine(line: string, tool: SessionTool): { role: string; text: string }[] {
  return textsOf(line, tool);
}
function textsOf(line: string, tool: SessionTool): { role: string; text: string }[] {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line);
  } catch {
    return [];
  }
  const out: { role: string; text: string }[] = [];
  if (claudeTranscript(tool)) {
    const queued = o.type === "attachment" ? asMessage(o as QueuedLine) : null; // said to it while it worked (rule 293)
    if (queued) o = queued as unknown as Record<string, unknown>;
    const msg = o.message as { content?: unknown } | undefined;
    if (!msg || o.isMeta) return out;
    const c = msg.content;
    if (typeof c === "string") out.push({ role: o.type === "user" ? "You" : "Claude", text: c });
    else if (Array.isArray(c)) {
      for (const x of c as { type?: string; text?: string; name?: string; input?: unknown; content?: unknown }[]) {
        if (x?.type === "text" && x.text) out.push({ role: o.type === "user" ? "You" : "Claude", text: x.text });
        else if (x?.type === "tool_use") out.push({ role: `Tool ${x.name ?? ""}`.trim(), text: JSON.stringify(x.input ?? {}) });
        else if (x?.type === "tool_result") out.push({ role: "Tool result", text: typeof x.content === "string" ? x.content : textOf(x.content) });
      }
    }
  } else {
    const p = o.payload as Record<string, unknown> | undefined;
    if (o.type !== "response_item" || !p) return out;
    if (p.type === "message") out.push({ role: p.role === "user" ? "You" : "Codex", text: textOf(p.content) });
    else if (typeof p.arguments === "string" || typeof p.input === "string") out.push({ role: `Tool ${String(p.name ?? "")}`.trim(), text: String(p.arguments ?? p.input) });
    else if (p.output) out.push({ role: "Tool result", text: textOf(p.output) }); // words, or parts with pictures between them
  }
  return out;
}

/** The same of a conversation Gemini CLI or ZCode keeps (rule 361). */
export function textsOfDirect(s: DirectSession, who = "Reply"): { role: string; text: string }[] {
  return s.entries.flatMap((e) =>
    e.kind === "tool"
      ? [{ role: `Tool ${e.name ?? ""}`.trim(), text: typeof e.args === "string" ? e.args : JSON.stringify(e.args ?? {}) }, ...(e.output ? [{ role: "Tool result", text: e.output }] : [])]
      : [{ role: e.kind === "user" ? "You" : e.kind === "assistant" ? who : "Note", text: e.text ?? "" }],
  );
}

/**
 * Search this machine's full threads. With the word index (lib/transcriptIndex.ts) every session is considered at once:
 * only the sessions holding every query word are opened, for snippets; sessions not indexed yet are scanned newest
 * first as before, within the time budget. A query of several words matches them anywhere in the session; the
 * snippets favour lines with the whole phrase, then lines with any of the words.
 */
export async function searchLocal(q: string, limit = 30): Promise<SearchHit[]> {
  const ql = q.trim().toLowerCase();
  if (ql.length < 2) return [];
  const started = Date.now();
  const [files, snap, cfg] = await Promise.all([localSessionFiles(), sessionsSnapshot(), readConfig().catch(() => null)]);
  const meta = new Map(snap.sessions.map((s) => [s.key, s]));
  const label = cfg?.label || os.hostname();
  const hits: SearchHit[] = [];
  const tx = await import("./transcriptIndex");
  // longest first: a snippet should show the distinctive word ("pagespeed"), not the common one ("api")
  const words = tx.queryWords(q).sort((a, b) => b.length - a.length);
  const cand = words.length ? tx.candidates(words) : null;
  // indexed sessions that can't match are skipped without opening them
  const order: typeof files = [];
  // ZCode's are in a database: no file to index, and few enough to read (rule 361)
  const inDb = snap.sessions.filter((s) => s.tool === "zcode").map((s) => ({ file: "", key: s.key, tool: s.tool, updatedAt: s.updatedAt }));
  for (const f of [...inDb, ...files]) {
    if (!f.file) {
      order.push(f);
      continue;
    }
    if (!cand) {
      order.push(f);
      continue;
    }
    const st = await fsp.stat(f.file).catch(() => null);
    if (cand.has(f.key) || !st || !tx.covers(f.key, st.mtimeMs, st.size)) order.push(f);
  }
  for (const f of order) {
    if (hits.length >= limit || Date.now() - started > BUDGET_MS) break;
    const s = meta.get(f.key);
    const snippets: { role: string; text: string }[] = [];
    const consider = (line: string) => {
      const low = line.toLowerCase();
      const phrase = low.includes(ql);
      const word = phrase ? ql : words.find((w) => low.includes(w));
      if (!word) return;
      for (const t of textsOf(line, f.tool)) {
        const sn = snippet(t.text, word);
        if (sn) snippets.push({ role: t.role, text: sn });
        if (snippets.length >= PER_SESSION) return;
      }
    };
    const inDirect = (d: DirectSession) => {
      for (const t of textsOfDirect(d, toolShort(f.tool))) {
        const low = t.text.toLowerCase();
        const word = low.includes(ql) ? ql : words.find((w) => low.includes(w));
        const sn = word ? snippet(t.text, word) : null;
        if (sn) snippets.push({ role: t.role, text: sn });
        if (snippets.length >= PER_SESSION) return;
      }
    };
    try {
      if (f.tool === "zcode") {
        const d = await readDirect(f.key);
        if (d) inDirect(d);
      } else if (claudeTranscript(f.tool)) {
        await eachLine(f.file, (line) => {
          consider(line);
          return snippets.length < PER_SESSION;
        });
      } else if (f.tool === "gemini") {
        const d = await readDirect(f.key);
        if (d) inDirect(d);
      } else {
        await codexLines(f.file, (line) => {
          consider(line);
          return snippets.length < PER_SESSION;
        });
      }
    } catch {
      continue;
    }
    // the title itself counts too
    if (!snippets.length && s?.title.toLowerCase().includes(ql)) snippets.push({ role: "Title", text: s.title });
    if (snippets.length) {
      hits.push({
        key: f.key,
        host: os.hostname(),
        hostLabel: label,
        tool: f.tool,
        title: s?.title ?? f.key,
        project: s?.project ?? "",
        updatedAt: f.updatedAt,
        via: "local",
        snippets,
      });
    }
  }
  return hits;
}

/** Conversation notes another machine shared (messages only), for machines not reachable over the LAN. */
async function searchDigests(machineLabel: string, host: string, ql: string, limit: number): Promise<SearchHit[]> {
  const dir = path.join(vaultInfo().base, "Sessions", machineLabel.replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim());
  const names = (await fsp.readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".md")).sort().reverse();
  const hits: SearchHit[] = [];
  for (const n of names) {
    if (hits.length >= limit) break;
    const text = await fsp.readFile(path.join(dir, n), "utf8").catch(() => "");
    if (!text.toLowerCase().includes(ql)) continue;
    const key = text.match(/^session:\s*(\S+)/m)?.[1] ?? "";
    const title = text.match(/^# (.+)$/m)?.[1] ?? n;
    const project = (text.match(/^project:\s*"?([^"\n]+)"?/m)?.[1] ?? "").trim();
    const updated = Date.parse(text.match(/^updated:\s*(\S+)/m)?.[1] ?? "") || 0;
    const sn = snippet(text.replace(/^---[\s\S]*?\n---\n/, ""), ql);
    if (!key || !sn) continue;
    hits.push({ key, host, hostLabel: machineLabel, tool: toolOfKey(key) ?? "claude", title, project, updatedAt: updated, via: "vault", snippets: [{ role: "Conversation", text: sn }] });
  }
  return hits;
}

export async function searchFleet(q: string): Promise<{ hits: SearchHit[]; notes: string[] }> {
  const ql = q.trim().toLowerCase();
  if (ql.length < 2) return { hits: [], notes: [] };
  const remote = await readRemoteSessions().catch(() => []);
  const notes: string[] = [];
  const jobs = remote.map(async (f) => {
    const label = f.label || f.host;
    try {
      const r = await peerFetch<{ results: SearchHit[] }>(f.host, `/peer/search?q=${encodeURIComponent(q)}`, { timeoutMs: 12_000 });
      return r.results.map((h) => ({ ...h, via: "lan" as const, host: f.host, hostLabel: label }));
    } catch (e) {
      if (!(e instanceof PeerUnavailable)) notes.push(`${label}: ${(e as Error).message} - searched its shared conversations instead.`);
      return searchDigests(label, f.host, ql, 15);
    }
  });
  const [mine, ...others] = await Promise.all([searchLocal(q, 30), ...jobs]);
  const hits = [...mine, ...others.flat()].sort((a, b) => b.updatedAt - a.updatedAt);
  return { hits, notes };
}
