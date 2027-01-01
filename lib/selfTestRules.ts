/**
 * The daily self-test (rule 167): the pure part. Once a day the master proves the four things Daedalus is for:
 * orchestration, shared memory, context, reporting. This file decides when a run is due and what each part's
 * evidence means; lib/selfTest.ts gathers the evidence. Client-safe: imports nothing.
 * Tests: scripts/test-self-test.mjs.
 */

// as in lib/hourWords.ts (this file imports nothing)
const hourText = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;

export type PartId = "orchestration" | "memory" | "context" | "reporting";

export const PARTS: { id: PartId; title: string; what: string }[] = [
  { id: "orchestration", title: "Orchestration", what: "A small answer-only task goes to every machine that is on, and each one answers." },
  { id: "memory", title: "Shared memory", what: "A note written on the master today can be read back on every other machine." },
  { id: "context", title: "Context", what: "An earlier session's notes are found on every machine, as a new session there would be told them." },
  { id: "reporting", title: "Reporting", what: "The fleet report has fresh figures from every machine that is on, and each keeps its session record." },
];

/** how long each part may take before a machine that hasn't answered counts as failed */
export const ORCH_MS = 12 * 60_000;
export const MEMORY_MS = 20 * 60_000;
export const CONTEXT_MS = 6 * 60_000;
/** a run nobody finished (the master changed, the server stopped) is closed after this */
export const RUN_MAX_MS = 45 * 60_000;
/** a machine's shared report older than this is not "fresh" */
export const REPORT_FRESH_MS = 45 * 60_000;
export const HISTORY_KEEP = 30;

export interface MachineLine {
  host: string;
  label: string;
  /** true passed, false failed, null not judged (and why) */
  ok: boolean | null;
  detail: string;
  secs?: number;
}

export interface PartResult {
  id: PartId;
  state: "running" | "ok" | "failed" | "skipped";
  detail: string;
  machines: MachineLine[];
  finishedAt?: number;
}

export interface SelfTestRun {
  id: string;
  startedAt: number;
  finishedAt?: number;
  /** the machine that ran it (the master then) */
  by: string;
  byLabel: string;
  asked: "daily" | "owner";
  /** the word each machine must answer with and that the marker note holds */
  nonce: string;
  /** the machines that were on when it started */
  expected: { host: string; label: string }[];
  /** orchestration: the fan-out's group id, and machines it could not be sent to */
  group?: string;
  notSent?: { host: string; why: string }[];
  /** context: the folder asked about and the session titles one of which must come back */
  probe?: { folder: string; titles: string[]; from: string };
  parts: PartResult[];
  /** when the owner was told it failed */
  toldAt?: number;
  /** rule 173: what self-healing tried before the owner was told (a daily run only) */
  healing?: { until: number; steps: HealStep[]; done?: boolean };
  /** every failure it had was fixed by self-healing, so nobody was told */
  healed?: boolean;
  /** rule 356: it failed only where Claude is signed out. Until then it waits for the "Sign in again" card of those machines… */
  waits?: number;
  /** …which says it already, so nobody is told a second time */
  quiet?: "signin";
}

/** One machine's failed part that self-healing tries to fix: restart its OneDrive, then look again. */
export interface HealStep {
  host: string;
  label: string;
  part: "memory" | "reporting";
  state: "waiting" | "tried" | "healed" | "not-healed";
  triedAt?: number;
  detail?: string;
  /** rule 235: the machine whose OneDrive is restarted for it, when that isn't `host` (the master's own had stopped) */
  fix?: string;
  fixLabel?: string;
}

export interface SelfTestSettings {
  on: boolean;
  /** local hour of the day it runs (0-23) */
  hour: number;
}

export interface SelfTestFile {
  settings: SelfTestSettings;
  current?: SelfTestRun;
  last?: SelfTestRun;
  history: { id: string; at: number; ok: boolean; failed: PartId[]; healed?: boolean }[];
  /** the owner pressed Run it now */
  asked?: { at: number; by: string };
}

export const DEFAULT_SETTINGS: SelfTestSettings = { on: true, hour: 6 };

export function cleanSettings(v: unknown): SelfTestSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const hour = Number(o.hour);
  return { on: o.on !== false, hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_SETTINGS.hour };
}

const HOST_RE = /^[\w.-]{1,64}$/;
const txt = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").slice(0, max);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function cleanLine(v: unknown): MachineLine | null {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.host !== "string" || !HOST_RE.test(o.host)) return null;
  return { host: o.host, label: txt(o.label || o.host, 80), ok: o.ok === true ? true : o.ok === false ? false : null, detail: txt(o.detail, 400), ...(num(o.secs) !== undefined ? { secs: num(o.secs) } : {}) };
}

function cleanPart(v: unknown): PartResult | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const def = PARTS.find((p) => p.id === o.id);
  if (!def) return null;
  const state = ["running", "ok", "failed", "skipped"].includes(String(o.state)) ? (o.state as PartResult["state"]) : "running";
  const machines = (Array.isArray(o.machines) ? o.machines : []).map(cleanLine).filter((m): m is MachineLine => !!m).slice(0, 64);
  return { id: def.id, state, detail: txt(o.detail, 600), machines, ...(num(o.finishedAt) !== undefined ? { finishedAt: num(o.finishedAt) } : {}) };
}

function cleanRun(v: unknown): SelfTestRun | undefined {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.id !== "string" || !/^st-[\w-]{4,40}$/.test(o.id) || num(o.startedAt) === undefined) return undefined;
  const parts = (Array.isArray(o.parts) ? o.parts : []).map(cleanPart).filter((p): p is PartResult => !!p);
  const expected = (Array.isArray(o.expected) ? o.expected : [])
    .map((e) => (e && typeof e === "object" && HOST_RE.test(String((e as { host?: unknown }).host ?? "")) ? { host: String((e as { host: string }).host), label: txt((e as { label?: unknown }).label || (e as { host: string }).host, 80) } : null))
    .filter((e): e is { host: string; label: string } => !!e)
    .slice(0, 64);
  const probe = o.probe && typeof o.probe === "object" ? (o.probe as Record<string, unknown>) : null;
  const notSent = (Array.isArray(o.notSent) ? o.notSent : [])
    .map((e) => (e && typeof e === "object" && HOST_RE.test(String((e as { host?: unknown }).host ?? "")) ? { host: String((e as { host: string }).host), why: txt((e as { why?: unknown }).why, 300) } : null))
    .filter((e): e is { host: string; why: string } => !!e);
  return {
    id: o.id,
    startedAt: num(o.startedAt)!,
    ...(num(o.finishedAt) !== undefined ? { finishedAt: num(o.finishedAt) } : {}),
    by: HOST_RE.test(String(o.by ?? "")) ? String(o.by) : "unknown",
    byLabel: txt(o.byLabel || o.by, 80),
    asked: o.asked === "owner" ? "owner" : "daily",
    nonce: /^[A-Z0-9-]{6,24}$/.test(String(o.nonce ?? "")) ? String(o.nonce) : "UNKNOWN",
    expected,
    ...(typeof o.group === "string" && /^[\w-]{1,40}$/.test(o.group) ? { group: o.group } : {}),
    ...(notSent.length ? { notSent } : {}),
    ...(probe && typeof probe.folder === "string" ? { probe: { folder: txt(probe.folder, 300), titles: (Array.isArray(probe.titles) ? probe.titles : []).map((t) => txt(t, 120)).slice(0, 8), from: txt(probe.from, 80) } } : {}),
    parts,
    ...(num(o.toldAt) !== undefined ? { toldAt: num(o.toldAt) } : {}),
    ...(cleanHealing(o.healing) ? { healing: cleanHealing(o.healing) } : {}),
    ...(o.healed === true ? { healed: true } : {}),
    ...(num(o.waits) !== undefined ? { waits: num(o.waits) } : {}),
    ...(o.quiet === "signin" ? { quiet: "signin" as const } : {}),
  };
}

function cleanHealing(v: unknown): SelfTestRun["healing"] | undefined {
  const o = (v ?? {}) as Record<string, unknown>;
  if (num(o.until) === undefined || !Array.isArray(o.steps)) return undefined;
  const steps = o.steps
    .map((x): HealStep | null => {
      const s = (x ?? {}) as Record<string, unknown>;
      if (!HOST_RE.test(String(s.host ?? "")) || (s.part !== "memory" && s.part !== "reporting")) return null;
      const state = ["waiting", "tried", "healed", "not-healed"].includes(String(s.state)) ? (s.state as HealStep["state"]) : "waiting";
      return { host: String(s.host), label: txt(s.label || s.host, 80), part: s.part, state, ...(num(s.triedAt) !== undefined ? { triedAt: num(s.triedAt) } : {}), ...(s.detail ? { detail: txt(s.detail, 300) } : {}), ...(HOST_RE.test(String(s.fix ?? "")) ? { fix: String(s.fix), fixLabel: txt(s.fixLabel || s.fix, 80) } : {}) };
    })
    .filter((x): x is HealStep => !!x)
    .slice(0, 32);
  return { until: num(o.until)!, steps, ...(o.done === true ? { done: true } : {}) };
}

/** The vault file is written by one machine and read by all: nothing in it is trusted as it arrives. */
export function cleanFile(v: unknown): SelfTestFile {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const history = (Array.isArray(o.history) ? o.history : [])
    .map((h) => {
      const x = (h ?? {}) as Record<string, unknown>;
      if (typeof x.id !== "string" || num(x.at) === undefined) return null;
      return { id: txt(x.id, 44), at: num(x.at)!, ok: x.ok === true, failed: (Array.isArray(x.failed) ? x.failed : []).filter((f): f is PartId => PARTS.some((p) => p.id === f)), ...(x.healed === true ? { healed: true } : {}) };
    })
    .filter((h): h is SelfTestFile["history"][number] => !!h)
    .slice(-HISTORY_KEEP);
  const a = o.asked && typeof o.asked === "object" ? (o.asked as Record<string, unknown>) : null;
  return {
    settings: cleanSettings(o.settings),
    ...(cleanRun(o.current) ? { current: cleanRun(o.current) } : {}),
    ...(cleanRun(o.last) ? { last: cleanRun(o.last) } : {}),
    history,
    ...(a && num(a.at) !== undefined ? { asked: { at: num(a.at)!, by: txt(a.by, 80) } } : {}),
  };
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * Is the day's run due? After the set hour and within six hours of it (a master that was off all morning doesn't run
 * it at dinner time), and only when no run started today. `lastStartedAt` is the newest run's start, finished or not.
 */
export function dueDaily(now: Date, s: SelfTestSettings, lastStartedAt: number | undefined): boolean {
  if (!s.on) return false;
  const h = now.getHours();
  if (h < s.hour || h >= s.hour + 6) return false;
  return !(lastStartedAt && sameDay(new Date(lastStartedAt), now));
}

/** The owner's Run it now counts for 30 minutes (a master that was off when it was pressed doesn't run it hours later). */
export function askedNow(asked: SelfTestFile["asked"], now: number, lastStartedAt: number | undefined): boolean {
  return !!asked && now - asked.at < 30 * 60_000 && !(lastStartedAt && lastStartedAt >= asked.at);
}

const settle = (id: PartId, machines: MachineLine[], now: number, waiting: boolean, okText: string): PartResult => {
  const failed = machines.filter((m) => m.ok === false);
  const passed = machines.filter((m) => m.ok === true);
  if (waiting) return { id, state: "running", detail: `${passed.length} of ${machines.length} so far.`, machines };
  if (failed.length) return { id, state: "failed", detail: `${failed.length} of ${machines.length} failed: ${failed.map((m) => m.label).join(", ")}.`, machines, finishedAt: now };
  if (!passed.length) return { id, state: "skipped", detail: "No machine could be judged this time.", machines, finishedAt: now };
  const unjudged = machines.length - passed.length;
  return { id, state: "ok", detail: `${okText}${unjudged ? ` (${unjudged} not judged this time.)` : ""}`, machines, finishedAt: now };
};

export interface OrchJob {
  host: string;
  status: string;
  reply?: string;
  error?: string;
  createdAt?: number;
  /** when the machine that ran it began, by ITS clock (finishedAt is its clock too) */
  startedAt?: number;
  finishedAt?: number;
}

/** a machine that is on but can't take work right now is not a failure of orchestration */
const BUSY_RE = /memory|busy|paused|limit|another task/i;

/**
 * Orchestration: every expected machine got the task and answered with the day's word. A machine the task could not
 * be sent to fails with the reason, unless the reason is that it is busy or short of memory just now (not judged).
 */
export function judgeOrchestration(run: Pick<SelfTestRun, "expected" | "nonce" | "startedAt" | "notSent">, jobs: OrchJob[], now: number): PartResult {
  const over = now - run.startedAt > ORCH_MS;
  let waiting = false;
  const machines = run.expected.map((m): MachineLine => {
    const j = jobs.find((x) => x.host === m.host);
    if (!j) {
      const why = run.notSent?.find((x) => x.host === m.host)?.why;
      if (why) return { ...m, ok: BUSY_RE.test(why) ? null : false, detail: `Not sent: ${why}` };
      return { ...m, ok: false, detail: "The task was never sent to it." };
    }
    // createdAt is the master's clock and finishedAt the machine's: Raider18, a few seconds behind, "answered in -2 s"
    // on the first live run (2026-12-14). Never below the machine's own start-to-finish time, never below a second.
    const own = j.finishedAt && j.startedAt && j.finishedAt >= j.startedAt ? (j.finishedAt - j.startedAt) / 1000 : 0;
    const secs = j.finishedAt && j.createdAt ? Math.max(1, Math.round(Math.max((j.finishedAt - j.createdAt) / 1000, own))) : undefined;
    if (j.status === "done") {
      const ok = String(j.reply ?? "").includes(run.nonce);
      return { ...m, ok, detail: ok ? `Answered${secs !== undefined ? ` in ${secs} s` : ""}.` : `Answered, but not with the day's word: "${txt(j.reply, 120)}"`, secs };
    }
    if (j.status === "error" || j.status === "expired") return { ...m, ok: false, detail: `Failed: ${txt(j.error || "no answer came back", 240)}`, secs };
    if (over) return { ...m, ok: false, detail: `No answer in ${Math.round(ORCH_MS / 60_000)} minutes (it was ${j.status}).` };
    waiting = true;
    return { ...m, ok: null, detail: `Waiting (${j.status}).` };
  });
  const answered = machines.filter((m) => m.ok).length;
  return settle("orchestration", machines, now, waiting, answered === 1 ? "The one machine that is on answered." : `All ${answered} answered.`);
}

export interface MemoryRead {
  /** the marker note as that machine read it holds today's word */
  found: boolean;
  /** why it could not be read */
  error?: string;
  /** when it was first read back */
  at?: number;
}

/** Shared memory: the note the master wrote is read back on every other machine (carried there by the vault's sync). */
export function judgeMemory(run: Pick<SelfTestRun, "expected" | "startedAt" | "by">, reads: Record<string, MemoryRead>, wrote: { ok: boolean; error?: string }, now: number): PartResult {
  if (!wrote.ok) return { id: "memory", state: "failed", detail: `The note could not be written: ${txt(wrote.error, 200)}`, machines: [], finishedAt: now };
  const over = now - run.startedAt > MEMORY_MS;
  let waiting = false;
  const machines = run.expected.map((m): MachineLine => {
    if (m.host === run.by) return { ...m, ok: true, detail: "Wrote the note." };
    const r = reads[m.host];
    if (r?.found) return { ...m, ok: true, detail: `Read it back${r.at ? ` after ${Math.max(1, Math.round((r.at - run.startedAt) / 60_000))} min` : ""}.`, secs: r.at ? Math.round((r.at - run.startedAt) / 1000) : undefined };
    if (over) return { ...m, ok: false, detail: r?.error ? `Could not be asked: ${txt(r.error, 200)}` : `Today's note had not arrived there after ${Math.round(MEMORY_MS / 60_000)} minutes (its OneDrive may have stopped).` };
    waiting = true;
    return { ...m, ok: null, detail: r?.error ? `Not yet (${txt(r.error, 120)}).` : "Not there yet." };
  });
  if (machines.length === 1) return { id: "memory", state: "skipped", detail: "Only one machine is on, so there is nowhere else to read it back.", machines, finishedAt: now };
  return settle("memory", machines, now, waiting, "Read back on every other machine.");
}

export interface ContextRead {
  text?: string | null;
  sessions?: number;
  why?: string;
  error?: string;
}

/** the first words of a title as buildContext prints it (one line), enough to recognise it */
export const titleKey = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 40);

/**
 * Context: asked what a new session in the probe's folder would be told, each machine answers with text that names
 * one of the sessions the master knows were noted there.
 */
export function judgeContext(run: Pick<SelfTestRun, "expected" | "startedAt" | "probe">, reads: Record<string, ContextRead>, now: number, off?: string): PartResult {
  if (off) return { id: "context", state: "skipped", detail: off, machines: [], finishedAt: now };
  if (!run.probe) return { id: "context", state: "skipped", detail: "No session with notes in a project folder yet, so there is nothing to look for.", machines: [], finishedAt: now };
  const keys = run.probe.titles.map(titleKey).filter((k) => k.length >= 6);
  const over = now - run.startedAt > CONTEXT_MS;
  let waiting = false;
  const machines = run.expected.map((m): MachineLine => {
    const r = reads[m.host];
    const text = String(r?.text ?? "");
    if (text && keys.some((k) => text.includes(k))) return { ...m, ok: true, detail: `Found it: ${r?.sessions ?? "?"} earlier session${r?.sessions === 1 ? "" : "s"} offered.` };
    if (over) {
      if (r?.error) return { ...m, ok: false, detail: `Could not be asked: ${txt(r.error, 200)}` };
      if (r?.why) return { ...m, ok: false, detail: `Nothing offered: ${txt(r.why, 200)}` };
      return { ...m, ok: false, detail: text ? "It offered earlier work, but not the session looked for." : "It offered nothing for that folder." };
    }
    waiting = true;
    return { ...m, ok: null, detail: "Not yet." };
  });
  return settle("context", machines, now, waiting, `Every machine found the earlier work in ${run.probe.folder.split(/[\\/]/).pop()}.`);
}

export interface ReportRead {
  /** its shared report (summary) was published at, or "lan" when it answered directly just now */
  publishedAt?: number;
  direct?: boolean;
  /** it keeps a session record in the vault */
  record?: boolean;
}

/** Reporting: the fleet report has a fresh summary from every machine that is on, and each keeps its session record. */
export function judgeReporting(run: Pick<SelfTestRun, "expected" | "by">, reads: Record<string, ReportRead>, now: number): PartResult {
  const machines = run.expected.map((m): MachineLine => {
    const r = reads[m.host];
    if (!r) return { ...m, ok: false, detail: "It is on, but the fleet report has nothing from it." };
    const age = r.publishedAt ? now - r.publishedAt : undefined;
    const fresh = m.host === run.by || r.direct === true || (age !== undefined && age < REPORT_FRESH_MS);
    if (!fresh) return { ...m, ok: false, detail: age === undefined ? "Its figures in the fleet report have no time on them." : `Its figures in the fleet report are ${Math.round(age / 60_000)} minutes old.` };
    if (!r.record) return { ...m, ok: false, detail: "Fresh figures, but it keeps no session record in the vault." };
    return { ...m, ok: true, detail: "Fresh figures and a session record." };
  });
  return settle("reporting", machines, now, false, machines.length === 1 ? "The one machine that is on is in the report." : `All ${machines.length} machines are in the report.`);
}

export const runDone = (run: SelfTestRun): boolean => run.parts.length === PARTS.length && run.parts.every((p) => p.state !== "running");
export const failedParts = (run: SelfTestRun): PartId[] => run.parts.filter((p) => p.state === "failed").map((p) => p.id);

/** A run nobody finished: every part still running is closed as failed, saying so. */
export function closeStale(run: SelfTestRun, now: number, why: string): SelfTestRun {
  const have = new Map(run.parts.map((p) => [p.id, p]));
  const parts = PARTS.map((d): PartResult => {
    const p = have.get(d.id);
    return p && p.state !== "running" ? p : { id: d.id, state: "failed", detail: why, machines: p?.machines ?? [], finishedAt: now };
  });
  return { ...run, parts, finishedAt: now };
}

/** What the owner is told when a run fails: which of the four, and the first reason for each. */
export function failureNote(run: SelfTestRun): { title: string; body: string } | null {
  const bad = run.parts.filter((p) => p.state === "failed");
  if (!bad.length) return null;
  const name = (id: PartId) => PARTS.find((p) => p.id === id)?.title ?? id;
  const lines = bad.map((p) => {
    const first = p.machines.find((m) => m.ok === false);
    return `${name(p.id)}: ${first ? `${first.label}: ${first.detail}` : p.detail}${p.machines.filter((m) => m.ok === false).length > 1 ? ` (+${p.machines.filter((m) => m.ok === false).length - 1} more)` : ""}`;
  });
  const tried = (run.healing?.steps ?? []).filter((s) => s.state === "not-healed");
  if (tried.length) lines.push(`Self-healing restarted OneDrive on ${[...new Set(tried.map((s) => s.fixLabel ?? s.label))].join(", ")}; it didn't help.`);
  return { title: `Daedalus self-test: ${bad.length} of ${PARTS.length} failed`, body: lines.join("\n").slice(0, 900) };
}

export function historyAdd(history: SelfTestFile["history"], run: SelfTestRun): SelfTestFile["history"] {
  const failed = failedParts(run);
  return [...history.filter((h) => h.id !== run.id), { id: run.id, at: run.startedAt, ok: !failed.length, failed, ...(run.healed ? { healed: true } : {}) }].slice(-HISTORY_KEEP);
}

/** A machine's Claude isn't signed in: by far the most common reason, and the one that needs the owner. */
const SIGNED_OUT = /failed to authenticate|oauth session expired|not logged in|\/login/i;

/** how long a run waits for the "Sign in again" card: each machine's Health looks at its sign-in every so often */
export const SIGNIN_WAIT_MS = 60 * 60_000;
/** The machines a run failed on, when every one of its failures is a Claude that is signed out; null when something else failed too. */
export function onlySignedOut(run: Pick<SelfTestRun, "parts">): { host: string; label: string }[] | null {
  const bad = run.parts.filter((p) => p.state === "failed");
  const lines = bad.flatMap((p) => p.machines.filter((m) => m.ok === false));
  if (!bad.length || bad.some((p) => !p.machines.some((m) => m.ok === false)) || lines.some((m) => !SIGNED_OUT.test(m.detail ?? ""))) return null;
  return [...new Map(lines.map((m) => [m.host, { host: m.host, label: m.label }])).values()];
}
/**
 * Rule 356: one reason, one message. A daily run that failed only where Claude is signed out says nothing once those
 * machines have their "Sign in again" card (`carded`), and waits an hour for it. No card by then: it is told after all.
 */
export function tellOrWait(run: SelfTestRun, carded: string[], now: number): "tell" | "quiet" | "wait" {
  const out = run.asked === "daily" ? onlySignedOut(run) : null;
  if (!out) return "tell";
  const have = new Set(carded.map((h) => h.toLowerCase()));
  if (out.every((m) => have.has(m.host.toLowerCase()))) return "quiet";
  return now < (run.waits ?? now + 1) ? "wait" : "tell";
}

/** Rule 353: which machines failed, and what to do about it. "1 of 4 failed: Orchestration" stood on all six machines and sent the owner looking for the one it was. */
function whoFailed(run: SelfTestRun): { text: string; fix?: string } {
  const bad = run.parts.filter((p) => p.state === "failed").map((p) => ({ title: PARTS.find((x) => x.id === p.id)?.title ?? p.id, lines: p.machines.filter((m) => m.ok === false) }));
  const names = (l: { label: string }[]) => (l.length > 3 ? `${l.slice(0, 2).map((m) => m.label).join(", ")} and ${l.length - 2} more` : l.map((m) => m.label).join(" and "));
  const text = bad.map((p) => `${p.title}${p.lines.length ? ` (${names(p.lines)})` : ""}`).join(", ");
  const all = bad.flatMap((p) => p.lines);
  const out = [...new Map(all.filter((m) => SIGNED_OUT.test(m.detail ?? "")).map((m) => [m.host, m])).values()];
  if (!all.length || all.some((m) => !out.some((o) => o.host === m.host))) return { text: `${text}.` };
  return { text: `${text}. Claude isn't signed in there.`, fix: `Settings → Models & settings → Claude & Codex: Sign in again, for ${names(out)}.` };
}

/** One line for Health and the Fleet page. */
export function summaryLine(f: SelfTestFile, now: number): { level: "ok" | "info" | "warn"; text: string; fix?: string } {
  if (!f.settings.on) return { level: "info", text: "Switched off." };
  const r = f.last;
  if (!r) return { level: "info", text: f.current ? "The first run is under way." : `Not run yet. It runs each day after ${hourText(f.settings.hour)} on the master.` };
  const failed = failedParts(r);
  const when = new Date(r.startedAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
  const old = now - r.startedAt > 36 * 3600e3;
  if (failed.length && r.healing && !r.healing.done) return { level: "info", text: `${failed.length} of ${PARTS.length} failed on ${when}; self-healing is trying to fix it before telling you.` };
  if (failed.length && r.waits) return { level: "info", text: `${PARTS.length - failed.length} of ${PARTS.length} passed on ${when}. ${whoFailed(r).text} You are told when no “Sign in again” card says so within the hour.` };
  if (failed.length && r.quiet) return { level: "info", text: `${PARTS.length - failed.length} of ${PARTS.length} passed on ${when}. ${whoFailed(r).text} The “Sign in again” card in your Inbox was the message about it.` };
  if (failed.length) {
    const who = whoFailed(r);
    return { level: "warn", text: `${failed.length} of ${PARTS.length} failed on ${when}: ${who.text}`, ...(who.fix ? { fix: who.fix } : {}) };
  }
  if (r.healed && !old) return { level: "ok", text: `All passed on ${when} after self-healing fixed ${(r.healing?.steps ?? []).filter((s) => s.state === "healed").length || "a"} problem(s).` };
  if (old) return { level: "warn", text: `It last ran ${Math.round((now - r.startedAt) / 3600e3)} hours ago (${when}) and passed; it should run every day.` };
  const skipped = r.parts.filter((p) => p.state === "skipped").length;
  return { level: "ok", text: `All ${PARTS.length - skipped} passed on ${when}${skipped ? ` (${skipped} not judged)` : ""}.` };
}

/** How the orchestration task's prompt starts: what marks a job or session as the self-test's own on any machine. */
export const SELFTEST_PREFIX = "Daedalus daily self-test.";

/** The self-test's own small jobs are upkeep: kept off the Board, out of Flow's default view and out of session notes. */
export const isSelfTestJob = (j: { origin?: string; prompt?: string } | null | undefined): boolean => !!j && (j.origin === "selftest" || String(j.prompt ?? "").startsWith(SELFTEST_PREFIX));

export interface ProbeRow {
  id: string;
  title: string;
  project: string;
  folder?: string;
  updatedAt: number;
  origin?: string;
  viaJob?: string;
  /** when its note was written, and the note's summary */
  noteAt?: number;
  summary?: string;
  machine: string;
}

/** a folder that can travel in a query and stands for one project: plain characters, deeper than a home folder */
export function probeFolderOk(folder: string | undefined): folder is string {
  if (!folder || folder.length > 200) return false;
  if (!/^[A-Za-z]:\\[\w .\\-]+$/.test(folder) && !/^\/[\w .\/-]+$/.test(folder)) return false;
  if (folder.includes("..")) return false;
  const parts = folder.split(/[\\/]/).filter(Boolean);
  const last = (parts[parts.length - 1] ?? "").toLowerCase();
  if (["documents", "desktop", "downloads", "onedrive", "temp", "tmp"].includes(last)) return false;
  // C:\Users\<name>\<project…> and /home/<name>/<project…> (or /Users/<name>/…): something below the home folder
  const drive = /^[A-Za-z]:$/.test(parts[0] ?? "");
  const rest = drive ? parts.slice(1) : parts;
  if (/^(users|home)$/i.test(rest[0] ?? "")) return rest.length >= 3;
  // anywhere else (D:\Work\site): at least one folder below the drive or the root
  return rest.length >= (drive ? 1 : 2);
}

/**
 * The folder the context part asks about: where the most recent session with notes was, among sessions that are the
 * owner's own (rule 139 leaves background runs out), noted at least two hours ago (so the note has had time to reach
 * every machine) and active in the last 90 days.
 */
export function pickProbeFolder(rows: ProbeRow[], now: number): { folder: string; from: string } | null {
  const ok = rows.filter((r) => r.summary && r.noteAt && now - r.noteAt > 2 * 3600e3 && now - r.updatedAt < 90 * 24 * 3600e3 && (r.origin !== "background" || !!r.viaJob) && probeFolderOk(r.folder));
  const best = ok.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return best ? { folder: best.folder!, from: best.machine } : null;
}

// ─── rule 173: self-healing a failed daily run before the owner is told ───

/** a failure OneDrive explains: the note or the figures didn't arrive (a machine that couldn't be asked is another matter) */
const ONEDRIVE_RE = /OneDrive|had not arrived|not fresh|old|stale/i;

/**
 * The machines self-healing can try to fix in a finished daily run: a shared-memory or reporting failure that reads like
 * a late OneDrive. Nothing for a run the owner asked for (they are looking at it) or one already told.
 * Whose OneDrive (rule 235): the master writes the note the others read, so when it reached NONE of two or more machines
 * (or the master is known to be behind) the master's own is restarted, not theirs. On 21 Dec 2026 five machines had
 * theirs restarted for Legion7's.
 */
export function healSteps(run: SelfTestRun, masterStalled = false): HealStep[] {
  if (run.asked !== "daily" || run.toldAt || run.healing) return [];
  const steps: HealStep[] = [];
  const read = (run.parts.find((p) => p.id === "memory" && p.state === "failed")?.machines ?? []).filter((m) => m.host !== run.by && !/could not be asked/i.test(m.detail));
  const mine = masterStalled || (read.length >= 2 && read.every((m) => m.ok === false && ONEDRIVE_RE.test(m.detail)));
  const fix = mine && HOST_RE.test(run.by) ? { fix: run.by, fixLabel: run.byLabel || run.by } : {};
  for (const p of run.parts) {
    if ((p.id !== "memory" && p.id !== "reporting") || p.state !== "failed") continue;
    for (const m of p.machines) {
      if (m.ok !== false || m.host === run.by || /could not be asked/i.test(m.detail) || !ONEDRIVE_RE.test(m.detail)) continue;
      steps.push({ host: m.host, label: m.label, part: p.id, state: "waiting", ...fix });
    }
  }
  return steps;
}

/** Record that a step's machine passed (or not) on the second look, and settle its part again. */
export function applyHeal(run: SelfTestRun, host: string, part: "memory" | "reporting", passed: boolean, detail: string, now: number): SelfTestRun {
  const steps = (run.healing?.steps ?? []).map((s) => (s.host === host && s.part === part ? { ...s, state: passed ? ("healed" as const) : ("not-healed" as const), detail: txt(detail, 300) } : s));
  const parts = run.parts.map((p) => {
    if (p.id !== part || !passed) return p;
    const machines = p.machines.map((m) => (m.host === host ? { ...m, ok: true, detail: txt(detail, 400) } : m));
    const failed = machines.filter((m) => m.ok === false);
    return failed.length ? { ...p, machines, detail: `${failed.length} of ${machines.length} failed: ${failed.map((m) => m.label).join(", ")}.` } : { ...p, machines, state: "ok" as const, detail: "Passed after self-healing restarted OneDrive where it was behind." };
  });
  return { ...run, parts, ...(run.healing ? { healing: { ...run.healing, steps } } : {}) };
}

/** Self-healing is finished with a run when every step was judged, or its time ran out. */
export const healingOver = (run: SelfTestRun, now: number): boolean => !!run.healing && (now >= run.healing.until || run.healing.steps.every((s) => s.state === "healed" || s.state === "not-healed"));

/** Close the healing: steps still open count as not healed. */
export function closeHealing(run: SelfTestRun): SelfTestRun {
  if (!run.healing) return run;
  const steps = run.healing.steps.map((s) => (s.state === "healed" || s.state === "not-healed" ? s : { ...s, state: "not-healed" as const, detail: s.detail || "Still behind when the time to heal ran out." }));
  const next = { ...run, healing: { ...run.healing, steps, done: true } };
  return failedParts(next).length ? next : { ...next, healed: true };
}
