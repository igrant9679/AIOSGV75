import os from "os";
import type { IndexRow } from "./sessionIndexRules";
import { dedupe, describeQuery, machineMatches, parseInventoryQuery, queryParams, rowMatches, summarize, type InvQuery, type InvRow } from "./inventoryRules";

/**
 * Every session (Claude Code, Codex, … on every machine) and every saved chat, filtered where the data is.
 * Each online machine is asked for its OWN full list over the LAN (GET /api/inventory?local=1 through the
 * peer read door); only when that fails is its shared copy in the vault used, which holds its newest 500
 * sessions, and the answer says so. Chats come from the vault (they span the fleet already). Rules and the
 * output shape: lib/inventoryRules.ts.
 */

type Source = "this machine" | "asked live" | "session record" | "shared copy";
export interface Coverage {
  machine: string;
  host: string;
  source: Source;
  online: boolean;
  sessions: number;
  matched: number;
  note?: string;
}

async function myLabel(): Promise<string> {
  const { readConfig } = await import("./cluster");
  return (await readConfig().catch(() => null))?.label || os.hostname();
}

/** A session record row (rule 66) as an inventory row, with its note. */
function indexRow(r: IndexRow, machine: string): InvRow {
  return { kind: "session", machine, tool: r.tool, project: r.project || "", title: r.title || r.firstPrompt || "", last: r.updatedAt || r.startedAt || 0, started: r.startedAt || 0, turns: r.userTurns || 0, key: r.key, ...(r.note ? { summary: r.note.summary, open: r.note.open } : {}), ...(r.goneAt ? { gone: true } : {}) };
}

/**
 * This machine's sessions as rows: the full list, not the shared copy's newest 500, with each session's note, plus
 * the sessions its record still has that are no longer on disk (rule 66).
 */
async function localRows(label: string): Promise<{ rows: InvRow[]; indexing: number; gone: number }> {
  const { sessionsSnapshot } = await import("./sessions");
  const snap = await sessionsSnapshot();
  const idx = await import("./sessionIndex").then((m) => m.readIndex(os.hostname())).catch(() => null);
  let indexing = 0;
  const rows: InvRow[] = snap.sessions.map((s) => {
    if ((s as { indexing?: boolean }).indexing) indexing++;
    const n = idx?.rows[s.key]?.note;
    return { kind: "session" as const, machine: label, tool: s.tool, project: s.project || "", title: s.title || s.firstPrompt || "", last: s.updatedAt || s.startedAt || 0, started: s.startedAt || 0, turns: s.userTurns || 0, key: s.key, ...(n ? { summary: n.summary, open: n.open } : {}) };
  });
  const have = new Set(rows.map((r) => r.key));
  let gone = 0;
  for (const r of Object.values(idx?.rows ?? {})) {
    if (have.has(r.key)) continue;
    rows.push(indexRow({ ...r, goneAt: r.goneAt ?? Date.now() }, label));
    gone++;
  }
  return { rows, indexing, gone };
}

/** GET /api/inventory?local=1: this machine's own session rows, filtered (asked by the machine gathering). */
export async function localInventory(sp: URLSearchParams) {
  const q = parseInventoryQuery(sp);
  const label = await myLabel();
  const { rows, indexing, gone } = await localRows(label);
  const matched = rows.filter((r) => rowMatches({ ...r, machine: label }, { ...q, kind: "sessions", machines: [] }));
  matched.sort((a, b) => b.last - a.last);
  return { host: os.hostname(), label, sessions: rows.length, indexing, gone, rows: matched.slice(0, Math.max(q.limit, 1)) };
}

function chatRows(exchanges: { kind: string; agent: string; date: string; time: string; host: string; title: string; turns: number }[], labelOf: (h: string) => string): InvRow[] {
  // a day's chats with one agent on one machine is one conversation (as Library groups them)
  const map = new Map<string, InvRow>();
  for (const e of exchanges) {
    const at = Date.parse(`${e.date}T${e.time || "00:00:00"}`);
    const key = `${e.date}|${e.agent}|${e.host}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { kind: "chat", machine: e.host ? labelOf(e.host) : "unknown", tool: e.agent || "chat", project: e.kind === "history" ? "Imported chats" : "Chats", title: e.title || "", last: at || 0, started: at || 0, turns: e.turns || 0 });
    } else {
      prev.turns += e.turns || 0;
      if (at > prev.last) prev.last = at;
      if (at && (!prev.started || at < prev.started)) {
        prev.started = at;
        prev.title = e.title || prev.title;
      }
    }
  }
  return [...map.values()];
}

/** GET /api/inventory: the whole fleet. */
export async function fleetInventory(sp: URLSearchParams) {
  const q: InvQuery = parseInventoryQuery(sp);
  const me = os.hostname();
  const label = await myLabel();
  const { clusterStatus } = await import("./cluster");
  const st = await clusterStatus().catch(() => null);
  const nodes = (st?.nodes ?? []) as { host: string; label?: string; online?: boolean; self?: boolean }[];
  const labels = new Map<string, string>(nodes.map((n) => [n.host.toLowerCase(), n.label || n.host]));
  labels.set(me.toLowerCase(), label);
  const labelOf = (h: string) => labels.get(h.toLowerCase()) ?? h;

  const coverage: Coverage[] = [];
  const all: InvRow[] = [];
  /** machines on a version without the session record: named, so the answer can offer to update them */
  const needsUpdate: string[] = [];
  const wantSessions = q.kind !== "chats";

  if (wantSessions) {
    // this machine
    if (machineMatches(q.machines, label, me)) {
      const { rows, indexing, gone } = await localRows(label);
      const m = rows.filter((r) => rowMatches(r, q, me));
      all.push(...m);
      coverage.push({ machine: label, host: me, source: "this machine", online: true, sessions: rows.length, matched: m.length, note: [indexing ? `${indexing} still being read (titles may be missing)` : "", gone ? `${gone} no longer on its disk, known from its session record` : ""].filter(Boolean).join("; ") || undefined });
    }
    // every other machine: live first, the shared copy if it can't be asked
    const { peerFetch } = await import("./peer");
    const { readRemoteSessions } = await import("./sessionShare");
    const shared = await readRemoteSessions().catch(() => []);
    const others = nodes.filter((n) => !n.self && n.host.toLowerCase() !== me.toLowerCase() && machineMatches(q.machines, n.label || n.host, n.host));
    // machines that only have a shared copy (not in the cluster list) still count
    for (const f of shared) if (!others.some((n) => n.host.toLowerCase() === f.host.toLowerCase()) && machineMatches(q.machines, f.label || f.host, f.host)) others.push({ host: f.host, label: f.label, online: false });
    const params = queryParams(q);
    const { readIndex } = await import("./sessionIndex");
    const ago = (t: number) => {
      const h = Math.round((Date.now() - t) / 3_600_000);
      return h < 1 ? "within the hour" : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
    };
    const results = await Promise.all(
      others.map(async (n) => {
        const name = n.label || n.host;
        const f = shared.find((x) => x.host.toLowerCase() === n.host.toLowerCase());
        // a machine on a version without the session record (rule 66) can't give its full history: say so by name
        const old = f && !f.sessionIndex ? `on an older version${f.build?.short ? ` (${f.build.short})` : ""}: update it (Fleet → Versions) so its full session list and notes are kept` : "";
        if (old) needsUpdate.push(name === n.host ? name : `${name} (computer name ${n.host})`);
        if (n.online !== false) {
          try {
            const r = (await peerFetch(n.host, `/peer/talos-get?path=${encodeURIComponent(`/api/inventory?local=1&${params}`)}`, { timeoutMs: 30_000, force: true })) as { sessions?: number; rows?: InvRow[]; indexing?: number; gone?: number };
            if (Array.isArray(r?.rows)) {
              const rows = r.rows.map((x) => ({ ...x, kind: "session" as const, machine: name }));
              const note = [r.indexing ? `${r.indexing} still being read` : "", r.gone ? `${r.gone} no longer on its disk, known from its session record` : "", old].filter(Boolean).join("; ");
              return { rows, cov: { machine: name, host: n.host, source: "asked live" as Source, online: true, sessions: Number(r.sessions) || rows.length, matched: rows.length, note: note || undefined } };
            }
          } catch {
            /* off the LAN, the link blocked, or it said no: its session record next, then its shared copy */
          }
        }
        // its complete session record in the vault (every session it has had, with notes), written by it
        const idx = await readIndex(n.host).catch(() => null);
        if (idx) {
          const list = Object.values(idx.rows);
          const rows = list.map((r) => indexRow(r, name)).filter((r) => rowMatches(r, q, n.host));
          return { rows, cov: { machine: name, host: n.host, source: "session record" as Source, online: n.online !== false, sessions: list.length, matched: rows.length, note: `${n.online === false ? "off" : "couldn't be asked live"}: from its complete session record in the vault, updated ${ago(idx.updatedAt)}` } };
        }
        const list = f?.sessions ?? [];
        const rows = list
          .map((s) => ({ kind: "session" as const, machine: name, tool: s.tool, project: s.project || "", title: s.title || s.firstPrompt || "", last: s.updatedAt || s.startedAt || 0, started: s.startedAt || 0, turns: s.userTurns || 0, key: s.key }))
          .filter((r) => rowMatches(r, q, n.host));
        const capped = list.length >= 500;
        return {
          rows,
          cov: {
            machine: name,
            host: n.host,
            source: "shared copy" as Source,
            online: n.online !== false,
            sessions: list.length,
            matched: rows.length,
            note: [!f ? "no list from it (off, or not sharing sessions)" : capped ? "its shared copy holds only its newest 500 sessions, so older ones are missing" : n.online === false ? "off: its last shared list" : "couldn't be asked live: its shared list", old].filter(Boolean).join("; "),
          },
        };
      }),
    );
    for (const r of results) {
      all.push(...r.rows);
      coverage.push(r.cov);
    }
  }

  let chats = 0;
  if (q.kind !== "sessions") {
    const { listExchanges } = await import("./conversations");
    const rows = chatRows(await listExchanges().catch(() => []), labelOf);
    chats = rows.length;
    all.push(...rows.filter((r) => rowMatches(r, q)));
  }

  const rows = dedupe(all);
  // a session copied or moved between machines is listed once, under the copy used last: say so per machine
  for (const c of coverage) {
    const kept = rows.filter((r) => r.kind === "session" && r.machine === c.machine).length;
    if (kept < c.matched) {
      const n = c.matched - kept;
      c.note = [c.note, `${n} of its ${c.matched} match${c.matched === 1 ? "" : "es"} ${n === 1 ? "is a copy" : "are copies"} of sessions listed under another machine (counted once)`].filter(Boolean).join("; ");
      c.matched = kept;
    }
  }
  return {
    asOf: new Date().toISOString(),
    asked: describeQuery(q),
    coverage,
    chatsChecked: q.kind !== "sessions" ? `${chats} saved chat conversations (a day's chats with one agent on one machine; Mission Control chats and imported ones), from the shared vault` : undefined,
    // every machine's own full list was read, live or from its session record (a shared copy may be old, and holds only the newest 500)
    complete: coverage.every((c) => c.source !== "shared copy"),
    ...(needsUpdate.length ? { needsUpdate, needsUpdateHow: "POST /api/hub/updates {action:\"update\", host:<computer name>} for each (a confirm card), or Fleet → Versions → Update" } : {}),
    ...summarize(rows, q),
  };
}
