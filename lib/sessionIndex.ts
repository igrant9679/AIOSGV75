import { claudeName } from "./aiModels";
import { isAuthExpired } from "./signInRules";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { machineFolder } from "./machineBackupRules";
import {
  byMonth,
  cleanNotesSettings,
  commitsIn,
  mergeRows,
  monthOf,
  notePrompt,
  overlayBackupNotes,
  parseNoteReply,
  partName,
  plainNote,
  keepFile,
  pickForNotes,
  renderMonth,
  rowFrom,
  shortFile,
  transcriptText,
  underCap,
  type IndexMonth,
  type IndexRow,
  type NotesSettings,
  type SessionNote,
} from "./sessionIndexRules";
import type { SessionSummary } from "./sessions";
import type { WorkDays } from "./workHoursRules";
import { claudeTranscript } from "./sessionTools";
import { filesChanged } from "./directRules";
import { isSelfTestJob } from "./selfTestRules";
import { ownerWords } from "./frontDoorRules";
import { tidyRow } from "./folderRules";
import { repoOfFolder } from "./folderRepo";
import { eachLine } from "./growingFile";
import { readStored, readStoredSync, readSwitch, readToChange, replaceFile, replaceFileSync } from "./safeWrite";

/**
 * The fleet's session record and session notes (rule 66; pure parts in lib/sessionIndexRules.ts).
 *
 *   Agentic OS/Session Index/<host>/<YYYY-MM>.json     every session this machine has had, no cap (written by it)
 *   Agentic OS/Session Index/<host>/from-backup.json   notes another machine made from its backup while it was off
 *   Agentic OS/Session Notes/<label>/<YYYY-MM>.md      the same month as readable notes, which vault search indexes
 *
 * The record is updated with each sharing pass (lib/sessionShare.ts). Notes are written by the scheduler's instance
 * only (`notesTick`), one at a time, by Claude with every tool off (claudeNoTools), capped per day, held by the fleet
 * pause, a full memory and a usage limit. The master also notes, from the nightly machine backup, the sessions of a
 * machine that has been off for hours. Transcripts never leave the machine or its backup: only the notes do, with
 * likely secrets redacted and any note that still looks like it holds one withheld.
 */

const base = () => vaultInfo().base;
const hostDir = (host: string) => path.join(base(), "Session Index", host.replace(/[^A-Za-z0-9_-]+/g, "_"));
const notesDir = (label: string) => path.join(base(), "Session Notes", machineFolder(label));
const SETTINGS = () => path.join(base(), "Cluster", "session-notes.json");
const STATE = path.join(process.cwd(), "data", "session-notes-state.json");
const MONTH_RE = /^\d{4}-\d{2}\.json$/;

// ─── files ───

/** One write at a time in this process: the sharing pass (any instance) and the scheduler's notes (rule 1: one process). */
const lockG = globalThis as { __mcSessionIndexLock?: Promise<unknown> };
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = (lockG.__mcSessionIndexLock ?? Promise.resolve()).then(fn, fn);
  lockG.__mcSessionIndexLock = run.catch(() => {});
  return run;
}

/** The folders of a machine's record and notes are made with their first file. */
async function saveIn(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await replaceFile(file, text);
}

/** A month file, or null when missing; "bad" when it is there but can't be read (mid-sync, open elsewhere): never overwrite that. */
async function readMonth(file: string): Promise<IndexMonth | null | "bad"> {
  try {
    const m = (await readStored(file)) as IndexMonth;
    return m && typeof m.sessions === "object" ? m : "bad";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : "bad";
  }
}

async function monthFiles(host: string): Promise<string[]> {
  return (await fsp.readdir(hostDir(host)).catch(() => [] as string[])).filter((f) => MONTH_RE.test(f)).sort();
}

export interface MachineIndex {
  host: string;
  label: string;
  updatedAt: number;
  rows: Record<string, IndexRow>;
}

/** Null when there are none. Can't be read now: it throws, because whoever changes or removes the file must not take that for none. */
async function readBackupNotes(host: string): Promise<{ notes: Record<string, SessionNote>; label?: string } | null> {
  const j = (await readToChange(path.join(hostDir(host), "from-backup.json"))) as { notes?: Record<string, SessionNote>; label?: string } | undefined;
  return j ? { notes: j.notes ?? {}, label: j.label } : null;
}

/** A machine's whole record (every month), with notes made from its backup added where it has none. */
export async function readIndex(host: string, withBackup = true): Promise<MachineIndex | null> {
  const files = await monthFiles(host);
  if (!files.length) return null;
  let rows: Record<string, IndexRow> = {};
  let label = host;
  let updatedAt = 0;
  for (const f of files) {
    const m = await readMonth(path.join(hostDir(host), f));
    if (!m || m === "bad") continue;
    // a record written by an older version, or by a machine that is off, can hold a command for a folder (rule 232)
    for (const [k, r] of Object.entries(m.sessions)) rows[k] = tidyRow(r);
    if (m.updatedAt > updatedAt) [updatedAt, label] = [m.updatedAt, m.label || label];
  }
  if (withBackup) {
    const b = await readBackupNotes(host).catch(() => null);
    if (b) rows = overlayBackupNotes(rows, b.notes);
  }
  return { host, label, updatedAt, rows };
}

/** Every machine that keeps a record, as this machine sees the vault. */
export async function readAllIndexes(): Promise<MachineIndex[]> {
  const dirs = await fsp.readdir(path.join(base(), "Session Index"), { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  const out: MachineIndex[] = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const files = (await fsp.readdir(path.join(base(), "Session Index", d.name)).catch(() => [] as string[])).filter((f) => MONTH_RE.test(f));
    if (!files.length) continue;
    // the folder is the host made file-safe; the host itself is inside each month
    const first = await readMonth(path.join(base(), "Session Index", d.name, files[files.length - 1]));
    const host = first && first !== "bad" ? first.host : d.name;
    const idx = await readIndex(host);
    if (idx) out.push(idx);
  }
  return out;
}

async function productLabel(): Promise<string> {
  return (await import("./netSettings").then((m) => m.productName()).catch(() => "Mission Control")) || "Mission Control";
}

/** Write one month (JSON and its Markdown note) when it changed. */
async function writeMonth(host: string, label: string, month: string, sessions: Record<string, IndexRow>, prev: IndexMonth | null, force = false): Promise<boolean> {
  const same = prev && JSON.stringify(prev.sessions) === JSON.stringify(sessions) && prev.label === label;
  if (same && !force) return false;
  const doc: IndexMonth = { v: 1, host, label, month, updatedAt: Date.now(), sessions };
  await saveIn(path.join(hostDir(host), `${month}.json`), JSON.stringify(doc));
  await writeParts(notesDir(label), month, renderMonth(label, month, Object.values(sessions), await productLabel())).catch(() => {});
  return true;
}

/** Write a note's parts ("<name>.md", "<name> part 2.md", …) and remove parts left from a longer earlier version. */
async function writeParts(dir: string, name: string, parts: string[]): Promise<void> {
  for (let i = 0; i < parts.length; i++) await saveIn(path.join(dir, partName(name, i)), parts[i]);
  const extra = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} part (\\d+)\\.md$`);
  for (const f of await fsp.readdir(dir).catch(() => [] as string[])) {
    const m = extra.exec(f);
    if (m && Number(m[1]) > parts.length) await fsp.unlink(path.join(dir, f)).catch(() => {});
  }
}

// ─── the record (each sharing pass) ───

/**
 * Bring this machine's record up to date with its sessions now. `complete` = the session list was read in full (only
 * then is a missing session marked gone). Notes made from its backup while it was off are adopted, then that file is
 * removed. Returns how many months were rewritten.
 */
export function publishIndex(local: SessionSummary[], label: string, complete: boolean): Promise<number> {
  return locked(async () => {
    const host = os.hostname();
    const now = Date.now();
    const files = await monthFiles(host);
    const prevMonths: Record<string, IndexMonth | null> = {};
    let prev: Record<string, IndexRow> = {};
    for (const f of files) {
      const m = await readMonth(path.join(hostDir(host), f));
      if (m === "bad") return 0; // a file mid-sync: try again next pass rather than lose its notes
      prevMonths[f.slice(0, 7)] = m;
      if (m) Object.assign(prev, m.sessions);
    }
    const backup = await readBackupNotes(host);
    if (backup) prev = overlayBackupNotes(prev, backup.notes);
    // sessions a Mission Control job ran in (Hub Agent mode, Work, LevelUp, fleet agents, replies) are the owner's work
    const viaJob = new Map<string, string>();
    try {
      const { listJobs } = await import("./sessionActions");
      for (const j of await listJobs()) {
        if (j.mode !== "new" && j.mode !== "reply") continue;
        if (isSelfTestJob(j)) continue; // the daily self-test's own run (rule 167): Daedalus's, not the owner's work
        const title = (j.outputsTitle || j.title || j.prompt.split("\n")[0] || "a job").replace(/\s+/g, " ").slice(0, 80);
        for (const k of [j.resultKey, j.liveKey, j.mode === "reply" ? j.key : undefined]) if (k && !viaJob.has(k)) viaJob.set(k, title);
      }
    } catch {
      /* no job list: the marks already in the record stay */
    }
    const hours = await import("./sessions").then((m) => m.workDaysByKey()).catch(() => new Map<string, WorkDays>());
    const current = local.filter((s) => s.host === host && !s.indexing).map((s) => {
      const r = rowFrom({ ...s, repo: repoOfFolder(s.folder), days: hours.get(s.key) });
      const t = viaJob.get(s.key);
      return t ? { ...r, viaJob: t } : r;
    });
    const next = mergeRows(prev, current, complete, now);
    for (const [k, r] of Object.entries(next)) next[k] = tidyRow(r);
    let written = 0;
    let missed = 0;
    for (const [month, sessions] of Object.entries(byMonth(next))) {
      if (await writeMonth(host, label, month, sessions, prevMonths[month] ?? null).catch(() => (missed++, false))) written++;
    }
    if (backup && !missed) {
      await fsp.unlink(path.join(hostDir(host), "from-backup.json")).catch(() => {});
      if (backup.label) await writeParts(notesDir(backup.label), "From backup", []).catch(() => {});
      if (backup.label) await fsp.unlink(path.join(notesDir(backup.label), "From backup.md")).catch(() => {});
    }
    return written;
  });
}

/** Put a note (or a failed attempt) on one of this machine's sessions. */
function setNote(key: string, startedAt: number, label: string, note: SessionNote | null, error?: string): Promise<void> {
  return locked(async () => {
    const host = os.hostname();
    const month = monthOf(startedAt);
    const file = path.join(hostDir(host), `${month}.json`);
    const m = await readMonth(file);
    if (!m || m === "bad" || !m.sessions[key]) return;
    const row = { ...m.sessions[key] };
    if (note) {
      row.note = note;
      delete row.noteError;
    } else row.noteError = { at: Date.now(), error: (error ?? "failed").slice(0, 200) };
    await writeMonth(host, label, month, { ...m.sessions, [key]: row }, m, true);
  });
}

// ─── settings and state ───

export function readNotesSettings(): NotesSettings {
  try {
    return cleanNotesSettings(readStoredSync(SETTINGS()));
  } catch {
    return cleanNotesSettings({});
  }
}

/** The same for whoever puts something in or takes it out by it: null = it can't be read right now, which is not "switched off". Nor is a vault that isn't there. */
export async function readNotesSwitch(): Promise<NotesSettings | null> {
  if (!(await fsp.stat(path.dirname(SETTINGS())).catch(() => null))) return null;
  try {
    return cleanNotesSettings(await readSwitch(SETTINGS()));
  } catch {
    return null;
  }
}

export async function saveNotesSettings(patch: Partial<NotesSettings>): Promise<NotesSettings> {
  const next = cleanNotesSettings({ ...readNotesSettings(), ...patch });
  await saveIn(SETTINGS(), JSON.stringify(next, null, 2));
  return next;
}

interface NotesState {
  day?: string;
  count?: number;
  lastAt?: number;
  lastTitle?: string;
  lastError?: string;
  /** a usage limit or a missing sign-in: nothing is tried before this */
  pausedUntil?: number;
  pausedWhy?: string;
  /** notes written from other machines' backups */
  backupCount?: number;
}

function readState(): NotesState {
  try {
    return readStoredSync(STATE) as NotesState;
  } catch {
    return {};
  }
}
function writeState(s: NotesState): void {
  try {
    fs.mkdirSync(path.dirname(STATE), { recursive: true });
    replaceFileSync(STATE, JSON.stringify(s));
  } catch {
    /* best effort */
  }
}
const localDayNow = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// ─── writing a note ───

/** Files a Claude Code session wrote and commits it made, read from its transcript line by line (they can be large). */
async function scanTranscript(file: string, folder?: string): Promise<{ files: string[]; commits: string[] }> {
  const files: string[] = [];
  const commits: string[] = [];
  try {
    const take = (line: string) => {
      if (line.includes('"tool_use"') && /"(Write|Edit|MultiEdit|NotebookEdit)"/.test(line)) {
        try {
          for (const b of JSON.parse(line)?.message?.content ?? []) {
            const fp = b?.type === "tool_use" && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name) ? (b.input?.file_path ?? b.input?.notebook_path) : undefined;
            if (typeof fp === "string" && keepFile(fp)) {
              const s = shortFile(fp, folder);
              if (!files.includes(s) && files.length < 40) files.push(s);
            }
          }
        } catch {
          /* partial line */
        }
      } else if (commits.length < 10 && line.includes('"tool_result"') && /\[[\w./-]{1,60}(?: \(root-commit\))? [0-9a-f]{7,12}\]/.test(line)) {
        for (const c of commitsIn(line)) if (!commits.some((x) => x.split(" ")[1] === c.split(" ")[1])) commits.push(c);
      }
    };
    await eachLine(file, take, { want: ['"tool_use"', '"tool_result"'] });
  } catch {
    /* unreadable: no files or commits */
  }
  return { files, commits: commits.slice(0, 10) };
}

/** The same of a session of Codex, Gemini CLI or ZCode (rule 361): the files it changed. Commits aren't read there. */
async function scanDirect(key: string, tool: string, folder?: string): Promise<{ files: string[]; commits: string[] }> {
  const files: string[] = [];
  const add = (name: string, input: unknown) => {
    for (const f of filesChanged(name, input)) {
      const s = shortFile(f, folder);
      if (keepFile(f) && files.length < 40 && !files.includes(s)) files.push(s);
    }
  };
  try {
    const { findSessionFile, readDirect } = await import("./sessions");
    if (tool === "codex") {
      const file = await findSessionFile(key);
      const { codexLines } = await import("./codexFile");
      if (file)
        await codexLines(
          file,
          (line) => {
            try {
              const p = (JSON.parse(line) as { payload?: { name?: string; input?: unknown; arguments?: unknown } }).payload;
              if (p?.name) add(p.name, p.input ?? p.arguments);
            } catch {
              /* its last line is still being written */
            }
          },
          ["*** Update File: ", "*** Add File: "],
        );
    } else if (tool === "gemini" || tool === "zcode") {
      for (const e of (await readDirect(key))?.entries ?? []) if (e.kind === "tool" && !e.failed) add(e.name ?? "", e.args);
    }
  } catch {
    /* unreadable: no files */
  }
  return { files, commits: [] };
}

/** Where a session came from in Mission Control: the jobs on this machine that ran in it. */
async function linksFor(key: string): Promise<string[]> {
  try {
    const { listJobs } = await import("./sessionActions");
    const jobs = (await listJobs()).filter((j) => j.resultKey === key || j.liveKey === key || (j.mode === "reply" && j.key === key));
    return jobs.slice(0, 3).map((j) => {
      const what = (j.outputsTitle || j.title || ownerWords(j.prompt).split("\n")[0] || "a job").replace(/\s+/g, " ").slice(0, 80);
      const from = j.requestedByLabel ? ` (asked from ${j.requestedByLabel})` : "";
      const out = j.outputs && /[\\/]/.test(j.outputs) ? `; outputs in ${path.basename(j.outputs)}` : "";
      return `Mission Control job "${what}"${from}${out}`;
    });
  } catch {
    return [];
  }
}

const day = (t: number) => (t > 0 ? new Date(t).toISOString().slice(0, 16).replace("T", " ") : "?");

/**
 * Ask Claude (no tools) for a session's note. `turns` are the conversation without tool traffic; the rest is what the
 * transcript showed. Returns the note, or why not.
 */
async function writeNote(row: IndexRow, machine: string, turns: { role: "user" | "assistant"; text: string }[], extra: { files: string[]; commits: string[]; links: string[] }, settings: NotesSettings, source: SessionNote["source"], by?: string): Promise<{ note?: SessionNote; plain?: boolean; error?: string; limited?: boolean; signedOut?: boolean }> {
  const { redactSecrets } = await import("./sessionDigest");
  const { secretIn } = await import("./vaultBackupRules");
  const clean = (t: string) => redactSecrets(t);
  if (!turns.some((t) => t.role === "user")) return { error: "no prompts in the session" };
  // one prompt and a short reply: recorded as it is, no model (saves the allowance for real sessions)
  const plain = plainNote(turns, clean);
  if (plain) return { note: { at: Date.now(), forUpdatedAt: row.updatedAt, turns: row.userTurns, ...plain, files: extra.files.map(clean), commits: extra.commits.map(clean), links: extra.links, model: "none (short session, recorded as it is)", source, ...(by ? { by } : {}) }, plain: true };
  const transcript = transcriptText(turns.map((t) => ({ role: t.role, text: clean(t.text) })));
  const prompt = notePrompt({ title: row.title, project: row.project, folder: row.folder, machine, tool: row.tool, started: day(row.startedAt), last: day(row.updatedAt), prompts: row.userTurns, files: extra.files, commits: extra.commits }, transcript);
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const res = await claudeNoTools(prompt, settings.model);
  if (res.error || !res.text) {
    const err = res.error || "no reply";
    const { isLimitError } = await import("./fallbackPlan");
    return { error: err, limited: isLimitError(err), signedOut: isAuthExpired(err) };
  }
  const words = parseNoteReply(extractJson(res.text), clean);
  if (!words) return { error: "the reply wasn't a usable note" };
  const note: SessionNote = { at: Date.now(), forUpdatedAt: row.updatedAt, turns: row.userTurns, ...words, files: extra.files.map(clean), commits: extra.commits.map(clean), links: extra.links, model: claudeName(settings.model), source, ...(by ? { by } : {}) };
  if (secretIn(JSON.stringify(note))) return { error: "the note looked like it held a key or password, so it was not kept" };
  return { note };
}

// ─── the tick (scheduler instance only) ───

const tickG = globalThis as { __mcNotesTickAt?: number; __mcNotesBusy?: boolean };
const TICK_MS = 2 * 60_000;
const OFF_FOR_MS = 6 * 60 * 60_000;
const NO_SIGNIN = "Claude isn't signed in here";
const SIGNIN_LOOK_MS = 10 * 60_000;

/** One note at most per call, every two minutes: this machine's own sessions first, then (the master) an off machine's from its backup. */
export async function notesTick(): Promise<void> {
  if (tickG.__mcNotesBusy || Date.now() - (tickG.__mcNotesTickAt ?? 0) < TICK_MS) return;
  if (await (await import("./lightMode")).backgroundWaits()) return; // rules 130, 188: the record is still written by sharing; only notes wait
  tickG.__mcNotesTickAt = Date.now();
  tickG.__mcNotesBusy = true;
  try {
    await notesPass();
  } finally {
    tickG.__mcNotesBusy = false;
  }
}

async function notesPass(): Promise<void> {
  const settings = readNotesSettings();
  if (!settings.enabled || settings.perDay <= 0) return;
  const { vaultAvailable } = await import("./vault");
  if (!(await vaultAvailable())) return;
  const { isPaused } = await import("./fleetPause");
  if (isPaused()) return;
  const state = readState();
  const now = Date.now();
  // rule 261: a pause for the sign-in is over as soon as Claude can write again, here or through another machine
  if ((state.pausedUntil ?? 0) > now && state.pausedWhy !== NO_SIGNIN) return;
  const today = localDayNow();
  if (!underCap(state, today, settings.perDay)) return;
  const { readLoad, memPressure, MEM_WARN } = await import("./machineLoad");
  if ((memPressure(readLoad()) ?? 0) >= MEM_WARN) return;

  if (await import("./standIn").then((m) => m.claudeOut())) {
    if ((state.pausedUntil ?? 0) < now + TICK_MS) writeState({ ...readState(), pausedUntil: now + SIGNIN_LOOK_MS, pausedWhy: NO_SIGNIN });
    return;
  }
  if (state.pausedWhy === NO_SIGNIN) writeState({ ...readState(), pausedUntil: undefined, pausedWhy: undefined });

  const { readConfig } = await import("./cluster");
  const label = (await readConfig().catch(() => null))?.label || os.hostname();
  const { launchSurface } = await import("./launchSurface");
  const background = (o?: string) => launchSurface(o) === "background";
  const mine = await readIndex(os.hostname(), false);
  const queue = mine ? pickForNotes(Object.values(mine.rows), now, settings.idleMinutes, background, 10) : [];

  const count = (s: NotesState) => ({ ...s, day: today, count: (s.day === today ? s.count ?? 0 : 0) + 1 });
  const fail = (r: { error?: string; limited?: boolean; signedOut?: boolean }) => {
    const s = readState();
    writeState({ ...s, lastError: r.error, ...(r.limited ? { pausedUntil: Date.now() + 60 * 60_000, pausedWhy: "Claude's usage limit" } : r.signedOut ? { pausedUntil: Date.now() + SIGNIN_LOOK_MS, pausedWhy: NO_SIGNIN } : {}) });
  };

  // short sessions are recorded without a model and don't count; the first one that needs the model ends the pass
  for (const next of queue) {
    const { turnsOf } = await import("./sessionDigest");
    const turns = await turnsOf({ key: next.key, id: next.id, tool: next.tool as SessionSummary["tool"] }).catch(() => null);
    if (!turns) {
      await setNote(next.key, next.startedAt, label, null, "its conversation couldn't be read");
      continue;
    }
    let extra = { files: [] as string[], commits: [] as string[] };
    if (claudeTranscript(next.tool)) {
      const { findSessionFile } = await import("./sessions");
      const f = await findSessionFile(next.key).catch(() => undefined);
      if (f) extra = await scanTranscript(f, next.folder);
    } else extra = await scanDirect(next.key, next.tool, next.folder);
    const r = await writeNote(next, label, turns, { ...extra, links: await linksFor(next.key) }, settings, "machine");
    if (r.note) {
      await setNote(next.key, next.startedAt, label, r.note);
      if (r.plain) continue;
      writeState({ ...count(readState()), lastAt: Date.now(), lastTitle: next.title.slice(0, 120), lastError: undefined });
    } else {
      // a limit or sign-out is the machine's problem, not the session's: don't mark the session
      if (!r.limited && !r.signedOut) await setNote(next.key, next.startedAt, label, null, r.error);
      fail(r);
    }
    return;
  }
  if (queue.length) return;
  await backupPass(settings, label, today, background);
}

/** The master notes, from the nightly machine backup, the sessions of a machine that has been off for hours (Claude Code sessions). */
async function backupPass(settings: NotesSettings, label: string, today: string, background: (o?: string) => boolean): Promise<void> {
  const { isMasterNow, clusterStatus } = await import("./cluster");
  if (!(await isMasterNow().catch(() => false))) return;
  const st = await clusterStatus().catch(() => null);
  const now = Date.now();
  const off = (st?.nodes ?? []).filter((n) => !n.self && !n.online && now - n.ts > OFF_FOR_MS);
  if (!off.length) return;
  const { backupTranscriptFile } = await import("./machineBackup");
  const { readTurns } = await import("./sessionDigest");
  for (const n of off) {
    const idx = await readIndex(n.host);
    if (!idx) continue;
    const candidates = pickForNotes(Object.values(idx.rows).filter((r) => claudeTranscript(r.tool)), now, settings.idleMinutes, background, 25);
    for (const row of candidates) {
      const file = backupTranscriptFile(idx.label, row.id);
      if (!file) continue;
      const turns = await readTurns(file, "claude").catch(() => null);
      if (!turns?.length) continue;
      const extra = await scanTranscript(file, row.folder);
      const r = await writeNote(row, idx.label, turns, { ...extra, links: [] }, settings, "backup", label);
      if (!r.note) {
        if (r.limited || r.signedOut) {
          const s = readState();
          writeState({ ...s, lastError: r.error, pausedUntil: Date.now() + (r.limited ? 60 * 60_000 : SIGNIN_LOOK_MS), pausedWhy: r.limited ? "Claude's usage limit" : NO_SIGNIN });
        }
        return;
      }
      await locked(async () => {
        const fileB = path.join(hostDir(n.host), "from-backup.json");
        const prev = (await readBackupNotes(n.host))?.notes ?? {};
        const notes = { ...prev, [row.key]: r.note! };
        await saveIn(fileB, JSON.stringify({ v: 1, host: n.host, label: idx.label, by: label, updatedAt: Date.now(), notes }));
        const rows = Object.values(overlayBackupNotes(idx.rows, notes)).filter((x) => notes[x.key]);
        await writeParts(notesDir(idx.label), "From backup", renderMonth(idx.label, "noted from its backup while it was off", rows, await productLabel())).catch(() => {});
      });
      const s = readState();
      writeState({ ...s, day: today, count: (s.day === today ? s.count ?? 0 : 0) + 1, backupCount: (s.backupCount ?? 0) + 1, lastAt: Date.now(), lastTitle: `${row.title.slice(0, 100)} (${idx.label}, from its backup)`, lastError: undefined });
      return; // one per tick
    }
  }
}

// ─── status and search ───

export async function notesStatus() {
  const settings = readNotesSettings();
  const state = readState();
  const today = localDayNow();
  const { launchSurface } = await import("./launchSurface");
  const background = (o?: string) => launchSurface(o) === "background";
  const all = await readAllIndexes().catch(() => [] as MachineIndex[]);
  const now = Date.now();
  const machines = all.map((m) => {
    const rows = Object.values(m.rows);
    return {
      host: m.host,
      label: m.label,
      updatedAt: m.updatedAt,
      sessions: rows.length,
      gone: rows.filter((r) => r.goneAt).length,
      noted: rows.filter((r) => r.note).length,
      waiting: rows.filter((r) => !r.goneAt && pickForNotes([r], now, settings.idleMinutes, background, 1).length).length,
      open: rows.filter((r) => r.note?.open.length).length,
    };
  });
  return {
    settings,
    here: {
      host: os.hostname(),
      today: state.day === today ? state.count ?? 0 : 0,
      lastAt: state.lastAt,
      lastTitle: state.lastTitle,
      lastError: state.lastError,
      pausedUntil: (state.pausedUntil ?? 0) > now ? state.pausedUntil : undefined,
      pausedWhy: (state.pausedUntil ?? 0) > now ? state.pausedWhy : undefined,
      fromBackups: state.backupCount ?? 0,
    },
    machines,
  };
}

export interface NoteHit {
  machine: string;
  host: string;
  key: string;
  tool: string;
  title: string;
  project: string;
  folder?: string;
  started: string;
  last: string;
  prompts: number;
  gone?: boolean;
  summary?: string;
  done?: string[];
  open?: string[];
  outcome?: string;
  files?: string[];
  commits?: string[];
  links?: string[];
  noted: "machine" | "backup" | "not yet";
}

/** Sessions across every machine's record whose title, project, prompt or note has every word of `q`; newest first. */
export async function searchNotes(o: { q?: string; machine?: string; open?: boolean; days?: number; limit?: number }): Promise<{ matched: number; hits: NoteHit[]; machines: { label: string; updatedAt: number; sessions: number }[] }> {
  const { rowText, wordsMatch } = await import("./sessionIndexRules");
  const all = await readAllIndexes();
  const since = o.days ? Date.now() - o.days * 86_400_000 : 0;
  const m = (o.machine ?? "").toLowerCase();
  const hits: (NoteHit & { at: number })[] = [];
  for (const idx of all) {
    if (m && !idx.label.toLowerCase().includes(m) && !idx.host.toLowerCase().includes(m)) continue;
    for (const r of Object.values(idx.rows)) {
      if (since && r.updatedAt < since) continue;
      if (o.open && !r.note?.open.length) continue;
      if (o.q && !wordsMatch(rowText(r), o.q)) continue;
      const n = r.note;
      hits.push({
        at: r.updatedAt,
        machine: idx.label,
        host: idx.host,
        key: r.key,
        tool: r.tool,
        title: r.title,
        project: r.project,
        folder: r.folder,
        started: day(r.startedAt),
        last: day(r.updatedAt),
        prompts: r.userTurns,
        ...(r.goneAt ? { gone: true } : {}),
        ...(n ? { summary: n.summary, done: n.done, open: n.open, outcome: n.outcome, files: n.files.slice(0, 12), commits: n.commits, links: n.links } : {}),
        noted: n ? n.source : "not yet",
      });
    }
  }
  hits.sort((a, b) => b.at - a.at);
  const limit = Math.max(1, Math.min(200, o.limit ?? 30));
  return { matched: hits.length, hits: hits.slice(0, limit).map(({ at: _at, ...h }) => h), machines: all.map((x) => ({ label: x.label, updatedAt: x.updatedAt, sessions: Object.keys(x.rows).length })) };
}
