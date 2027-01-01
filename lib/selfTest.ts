import fsp from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { vaultInfo } from "./vault";
import { isPaused } from "./fleetPause";
import type { CtxRow } from "./sessionContextRules";
import { updateHoldsWork } from "./selfUpdate";
import {
  PARTS,
  REPORT_FRESH_MS,
  RUN_MAX_MS,
  SELFTEST_PREFIX,
  applyHeal,
  closeHealing,
  healSteps,
  healingOver,
  askedNow,
  cleanFile,
  cleanSettings,
  closeStale,
  dueDaily,
  failureNote,
  onlySignedOut,
  SIGNIN_WAIT_MS,
  tellOrWait,
  historyAdd,
  judgeContext,
  judgeMemory,
  judgeOrchestration,
  judgeReporting,
  pickProbeFolder,
  runDone,
  type ContextRead,
  type MemoryRead,
  type PartId,
  type PartResult,
  type ProbeRow,
  type ReportRead,
  type SelfTestFile,
  type SelfTestRun,
  type SelfTestSettings,
} from "./selfTestRules";
import { readStoredSync, replaceFile } from "./safeWrite";

/**
 * The daily self-test (rule 167): once a day the master proves the four things Daedalus is for, on every machine that
 * is on, and tells the owner only when one of them fails.
 *   orchestration  one small answer-only task per machine (an ordinary fan-out, isolated, Haiku), each must answer
 *   shared memory  a note written into the vault here is read back on every other machine (its own Daedalus reads it)
 *   context        every machine is asked what a new session in a known project folder would be told (rule 139)
 *   reporting      the fleet report has fresh figures from every machine, and each keeps its session record (rule 66)
 * The state is ONE vault file (Cluster/self-test.json) so every machine and the web front show the same page; only
 * the master's scheduler instance writes a run (rule 1). The rules are pure: lib/selfTestRules.ts.
 */
const file = () => path.join(vaultInfo().base, "Cluster", "self-test.json");
/** relative to "Agentic OS/": an ordinary note, so it travels and is read like the owner's own */
const MARKER_REL = "Self-test/Marker.md";

export function readSelfTest(): SelfTestFile {
  try {
    return cleanFile(readStoredSync(file()));
  } catch {
    return cleanFile({});
  }
}

/** OneDrive briefly refuses a rename onto a file it is syncing (rule 24). */
async function save(f: SelfTestFile): Promise<void> {
  const target = file();
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await replaceFile(target, JSON.stringify(f, null, 2));
}

/** The owner's Run it now, from any machine: the master's next tick takes it. */
export async function askSelfTest(by: string): Promise<SelfTestFile> {
  const f = readSelfTest();
  if (f.current) return f;
  const next = { ...f, asked: { at: Date.now(), by: by.replace(/[^\w .-]/g, "").slice(0, 60) || "the owner" } };
  await save(next);
  return next;
}

export async function saveSelfTestSettings(patch: unknown): Promise<SelfTestSettings> {
  const f = readSelfTest();
  const settings = cleanSettings({ ...f.settings, ...(patch && typeof patch === "object" ? patch : {}) });
  await save({ ...f, settings });
  return settings;
}

// what each machine answered so far, for the run under way (asked again from scratch after a restart: cheap reads)
const G = globalThis as { __mcSelfTest?: { run: string; memory: Record<string, MemoryRead>; context: Record<string, ContextRead>; busy: boolean } };
const mem = (G.__mcSelfTest ??= { run: "", memory: {}, context: {}, busy: false });

const asText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? ""));

async function tell(note: { title: string; body: string }): Promise<string[]> {
  const said: string[] = [];
  const push = await import("./push").then((m) => m.sendPush({ ...note, tag: "self-test", url: "/selftest" })).catch(() => null);
  if (push?.sent) said.push(`${push.sent} phone${push.sent === 1 ? "" : "s"}`);
  const tg = await import("./telegram").then((m) => m.sendTelegram(`${note.title}\n${note.body}`, { pushed: true })).catch(() => false);
  if (tg) said.push("Telegram");
  return said;
}

/** Every noted session the vault's records hold, as the probe picker and rule 139's own matcher need them. */
async function allRows() {
  const { readAllIndexes } = await import("./sessionIndex");
  const rows: (ProbeRow & CtxRow)[] = [];
  for (const idx of await readAllIndexes()) {
    for (const r of Object.values(idx.rows)) {
      if (r.goneAt && !r.note) continue;
      rows.push({ key: r.key, id: r.id, title: r.title, project: r.project, folder: r.folder, updatedAt: r.updatedAt, userTurns: r.userTurns, origin: r.origin, viaJob: r.viaJob, note: r.note, noteAt: r.note?.at, summary: r.note?.summary, machine: idx.label || idx.host });
    }
  }
  return rows;
}

async function start(f: SelfTestFile, asked: "daily" | "owner"): Promise<void> {
  const c = await import("./cluster");
  const st = await c.clusterStatus();
  const cfg = await c.readConfig().catch(() => null);
  const me = os.hostname();
  const myLabel = cfg?.label || me;
  const expected = st.nodes.filter((n) => n.online || n.host === me).map((n) => ({ host: n.host, label: String((n as { label?: string }).label || n.host) }));
  if (!expected.some((e) => e.host === me)) expected.unshift({ host: me, label: myLabel });
  const now = Date.now();
  const nonce = `ST-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const run: SelfTestRun = { id: `st-${now.toString(36)}`, startedAt: now, by: me, byLabel: myLabel, asked, nonce, expected, parts: [] };
  const parts = new Map<PartId, PartResult>();
  const running = (id: PartId): PartResult => ({ id, state: "running", detail: "Started.", machines: [] });

  // shared memory: today's note, written like any note in the vault
  try {
    const abs = path.join(vaultInfo().base, MARKER_REL);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, `# Daedalus self-test marker\n\nWritten by ${myLabel} on ${new Date(now).toISOString()}. Each day the self-test writes this note on the master and reads it back on every other machine, to prove that what one machine remembers reaches the others. Nothing else uses it.\n\nToday's word: ${nonce}\n`, "utf8");
    parts.set("memory", running("memory"));
  } catch (e) {
    parts.set("memory", judgeMemory(run, {}, { ok: false, error: (e as Error).message }, now));
  }

  // context: a project folder some machine noted a session in, and the titles one of which must come back
  try {
    const rows = await allRows();
    const picked = pickProbeFolder(rows, now);
    if (picked) {
      const { projectRows } = await import("./sessionContextRules");
      const mine = projectRows(rows, picked.folder).rows.filter((r) => r.note?.summary).slice(0, 5);
      if (mine.length) run.probe = { folder: picked.folder, titles: mine.map((r) => r.title), from: picked.from };
    }
  } catch {
    /* no probe: the part says there was nothing to look for */
  }
  parts.set("context", running("context"));

  // orchestration: one small task per machine, an ordinary fan-out (each machine's own settings and logs apply)
  try {
    const { startFanout } = await import("./fanout");
    const r = await startFanout({
      hosts: expected.map((e) => e.host),
      tool: "claude",
      access: "answer",
      model: "haiku",
      isolated: true,
      origin: "selftest",
      title: "Daily self-test",
      prompt: `${SELFTEST_PREFIX} Nothing needs doing: this only proves that a task reaches this computer and its answer comes back. Use no tools. Reply with exactly this line and nothing else:\nSELFTEST OK ${nonce}`,
    });
    run.group = r.group;
    if (r.skipped.length) run.notSent = r.skipped.map((s) => ({ host: s.host, why: s.why }));
    parts.set("orchestration", running("orchestration"));
  } catch (e) {
    parts.set("orchestration", { id: "orchestration", state: "failed", detail: `The task could not be sent: ${(e as Error).message}`, machines: [], finishedAt: now });
  }
  parts.set("reporting", running("reporting"));
  run.parts = PARTS.map((p) => parts.get(p.id)!);
  mem.run = run.id;
  mem.memory = {};
  mem.context = {};
  await save({ ...f, current: run, asked: undefined });
  console.log(`[mission-control] self-test ${run.id} started (${asked}), ${expected.length} machine${expected.length === 1 ? "" : "s"}`);
}

async function advance(f: SelfTestFile): Promise<void> {
  const run = f.current!;
  const now = Date.now();
  const me = os.hostname();
  if (mem.run !== run.id) {
    mem.run = run.id;
    mem.memory = {};
    mem.context = {};
  }
  const part = (id: PartId) => run.parts.find((p) => p.id === id);
  const open = (id: PartId) => part(id)?.state === "running";
  const next = new Map<PartId, PartResult>(run.parts.map((p) => [p.id, p]));
  const { talosGet } = await import("./talos");
  const others = run.expected.filter((e) => e.host !== me);

  if (open("orchestration")) {
    const { listJobs } = await import("./sessionActions");
    const jobs = (await listJobs()).filter((j) => run.group && j.group === run.group).map((j) => ({ host: j.host ?? me, status: j.status, reply: j.reply, error: j.error, createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt }));
    next.set("orchestration", judgeOrchestration(run, jobs, now));
  }

  if (open("memory")) {
    await Promise.all(
      others
        .filter((e) => !mem.memory[e.host]?.found)
        .map(async (e) => {
          try {
            const r = await talosGet(`/api/vault/notes?path=${encodeURIComponent(MARKER_REL)}`, e.host, 4_000);
            mem.memory[e.host] = asText(r).includes(run.nonce) ? { found: true, at: Date.now() } : { found: false };
          } catch (err) {
            mem.memory[e.host] = { found: false, error: (err as Error).message };
          }
        }),
    );
    next.set("memory", judgeMemory(run, mem.memory, { ok: true }, Date.now()));
  }

  if (open("context")) {
    let off: string | undefined;
    if (run.probe) {
      const q = `/api/hub/session-context?cwd=${encodeURIComponent(run.probe.folder)}`;
      await Promise.all(
        run.expected
          .filter((e) => !mem.context[e.host]?.text)
          .map(async (e) => {
            try {
              const r = (e.host === me ? await (await import("./sessionContext")).sessionContext(run.probe!.folder) : await talosGet(q, e.host, 20_000)) as ContextRead & { text?: string | null };
              // a long answer arrives as { text: "<json, cut>" }: the titles are near its start either way
              mem.context[e.host] = typeof r === "object" && r ? { text: typeof r.text === "string" ? r.text : null, sessions: r.sessions, why: r.why } : { text: asText(r) };
            } catch (err) {
              mem.context[e.host] = { error: (err as Error).message };
            }
          }),
      );
      const mine = mem.context[me];
      if (mine && !mine.text && /switched off/i.test(String(mine.why ?? ""))) off = "Telling new sessions about past work is switched off (Fleet → Session notes), so there is nothing to test.";
    }
    next.set("context", judgeContext(run, mem.context, Date.now(), off));
  }

  if (open("reporting")) {
    try {
      const [{ mergeRemoteSessions }, { readIndex }] = await Promise.all([import("./sessionShare"), import("./sessionIndex")]);
      const { remote } = await mergeRemoteSessions([]);
      const reads: Record<string, ReportRead> = {};
      for (const e of run.expected) {
        const m = remote.find((x) => x.host === e.host);
        if (e.host !== me && !m) continue;
        const record = !!(await readIndex(e.host, false).catch(() => null));
        reads[e.host] = e.host === me ? { direct: true, record } : { publishedAt: m!.publishedAt, direct: m!.via === "lan", record };
      }
      next.set("reporting", judgeReporting(run, reads, Date.now()));
    } catch (e) {
      next.set("reporting", { id: "reporting", state: "failed", detail: `The fleet report could not be read: ${(e as Error).message}`, machines: [], finishedAt: Date.now() });
    }
  }

  const updated: SelfTestRun = { ...run, parts: PARTS.map((p) => next.get(p.id) ?? { id: p.id, state: "running", detail: "Started.", machines: [] }) };
  if (runDone(updated)) await finish(readSelfTest(), { ...updated, finishedAt: Date.now() });
  else await save({ ...readSelfTest(), current: updated });
}

/** rule 173: how long self-healing may work on a failed daily run before the owner is told */
const HEAL_MS = 40 * 60_000;
/** after a OneDrive restart, the first look again */
const HEAL_FIRST_LOOK_MS = 3 * 60_000;

/** the machines that have a "Sign in again" card because their Claude is signed out now */
const cardedHosts = async (): Promise<string[]> =>
  import("./signIns").then((m) => m.signInsHere()).then((r) => r.machines.filter((m) => m.problem !== "soon").map((m) => m.host), () => []);

/** Rule 356: the run as it is kept when its one reason has a card of its own, or may get one; null: it is told like any other. */
async function heldBack(run: SelfTestRun): Promise<SelfTestRun | null> {
  const now = Date.now(), waits = now + SIGNIN_WAIT_MS;
  const how = tellOrWait({ ...run, waits }, onlySignedOut(run) ? await cardedHosts() : [], now);
  if (how === "tell") return null;
  console.log(`[mission-control] self-test ${run.id} FAILED only where Claude is signed out (${(onlySignedOut(run) ?? []).map((m) => m.label).join(", ")}): ${how === "quiet" ? "their Sign in again card says so, so nobody was messaged" : "waiting for their Sign in again card"}`);
  return { ...run, ...(how === "quiet" ? { quiet: "signin" as const } : { waits }) };
}

/** Rule 356: a run that waits for the card, looked at again every two minutes. */
async function waitTick(f: SelfTestFile): Promise<void> {
  const now = Date.now();
  if (now - heal.last < 2 * 60_000) return;
  heal.last = now;
  const run = f.last!, how = tellOrWait(run, await cardedHosts(), now);
  if (how === "wait") return;
  const note = how === "tell" ? failureNote(run) : null;
  const said = note ? await tell(note) : [];
  const { waits: _, ...rest } = run;
  const done: SelfTestRun = { ...rest, ...(how === "quiet" ? { quiet: "signin" as const } : { toldAt: now }) };
  console.log(`[mission-control] self-test ${run.id}: ${how === "quiet" ? "the Sign in again card says why it failed, so nobody was messaged" : `no Sign in again card came; told ${said.join(", ") || "nobody"}`}`);
  const cur = readSelfTest();
  await save({ ...cur, last: done, history: historyAdd(cur.history, done) });
}

async function finish(f: SelfTestFile, run: SelfTestRun): Promise<void> {
  const note = failureNote(run);
  // rule 173: a daily run that failed because OneDrive was late on a machine first tries to fix that, and tells the
  // owner only what is still broken afterwards (healTick below)
  if (note && run.asked === "daily") {
    const { masterBehind, readHealSettings } = await import("./selfHeal");
    const steps = healSteps(run, await masterBehind().catch(() => false));
    const { healAllowed } = await import("./selfHealRules");
    if (steps.length && healAllowed(readHealSettings(), "onedrive")) {
      const healing = { until: Date.now() + HEAL_MS, steps };
      const held = { ...run, healing };
      await save({ ...f, current: undefined, last: held, history: historyAdd(f.history, held) });
      console.log(`[mission-control] self-test ${run.id} FAILED (${run.parts.filter((p) => p.state === "failed").map((p) => p.id).join(", ")}); self-healing tries ${steps.length} fix${steps.length === 1 ? "" : "es"} before anyone is told`);
      return;
    }
  }
  // rule 356: a machine that is signed out has a card of its own, which is the one message about it
  const held = note ? await heldBack(run) : null;
  if (held) return save({ ...f, current: undefined, last: held, history: historyAdd(f.history, held) });
  let done = run;
  if (note && run.asked === "owner") {
    // the owner pressed Run it now and is looking at the page: no message on top of that
    console.log(`[mission-control] self-test ${run.id} FAILED (${run.parts.filter((p) => p.state === "failed").map((p) => p.id).join(", ")}); asked by the owner, so nobody was messaged`);
  } else if (note) {
    const said = await tell(note);
    done = { ...run, toldAt: Date.now() };
    console.log(`[mission-control] self-test ${run.id} FAILED (${run.parts.filter((p) => p.state === "failed").map((p) => p.id).join(", ")}): told ${said.join(", ") || "nobody (no phone or Telegram set up)"}`);
  } else console.log(`[mission-control] self-test ${run.id} passed`);
  await save({ ...f, current: undefined, last: done, history: historyAdd(f.history, done) });
}

const heal = (G as { __mcSelfTestHeal?: { last: number } }).__mcSelfTestHeal ?? ((G as { __mcSelfTestHeal?: { last: number } }).__mcSelfTestHeal = { last: 0 });

/**
 * Rule 173: carry a failed daily run's self-healing on. Each waiting step gets its machine's OneDrive restarted (or the
 * master's own, once for all of them, when that is the one that stopped: rule 235); each
 * restarted one is looked at again (the marker note for shared memory, fresh figures for reporting) every two minutes
 * from three minutes after; when all are judged or the time is up, the owner is told what is still failing (with what
 * was tried), or nothing when all of it was fixed.
 */
async function healTick(f: SelfTestFile): Promise<void> {
  const now = Date.now();
  if (now - heal.last < 2 * 60_000) return;
  heal.last = now;
  let run = f.last!;
  const { selfTestOneDrive, logHeal } = await import("./selfHeal");
  const { talosGet } = await import("./talos");
  const restarted = new Map<string, { ok: boolean; detail: string }>();
  for (const s of run.healing!.steps) {
    if (s.state === "waiting") {
      const fix = s.fix ?? s.host;
      const r = restarted.get(fix) ?? (await selfTestOneDrive(fix, s.fixLabel ?? s.label));
      restarted.set(fix, r);
      run = { ...run, healing: { ...run.healing!, steps: run.healing!.steps.map((x) => (x === s ? { ...x, state: "tried" as const, triedAt: Date.now(), detail: r.ok ? "OneDrive restarted." : r.detail } : x)) } };
      continue;
    }
    if (s.state !== "tried" || now - (s.triedAt ?? now) < HEAL_FIRST_LOOK_MS) continue;
    try {
      if (s.part === "memory") {
        const r = await talosGet(`/api/vault/notes?path=${encodeURIComponent(MARKER_REL)}`, s.host, 6_000);
        if (asText(r).includes(run.nonce)) run = applyHeal(run, s.host, "memory", true, "Read it back after self-healing restarted its OneDrive.", Date.now());
      } else {
        const { mergeRemoteSessions } = await import("./sessionShare");
        const { remote } = await mergeRemoteSessions([]);
        const m = remote.find((x) => x.host === s.host);
        if (m && (m.via === "lan" || now - m.publishedAt < REPORT_FRESH_MS)) run = applyHeal(run, s.host, "reporting", true, "Fresh figures after self-healing restarted its OneDrive.", Date.now());
      }
    } catch {
      /* looked at again next time */
    }
  }
  if (!healingOver(run, Date.now())) {
    await save({ ...readSelfTest(), last: run });
    return;
  }
  run = closeHealing(run);
  // steps that share one restart (the master's) are one line: it helped only when all of them passed
  const shared = run.healing!.steps.filter((s) => s.fix);
  const lines = [...run.healing!.steps.filter((s) => !s.fix), ...(shared.length ? [{ ...(shared.find((s) => s.state !== "healed") ?? shared[0]), host: shared[0].fix!, label: shared[0].fixLabel ?? shared[0].fix! }] : [])];
  for (const s of lines) await logHeal({ host: s.host, label: s.label, problem: "onedrive", action: `Looked again (self-test, ${s.part === "memory" ? "shared memory" : "reporting"})`, outcome: s.state === "healed" ? "healed" : "not-healed", detail: s.state === "healed" ? "It passed after the OneDrive restart." : s.detail || "Still failing." }).catch(() => {});
  const note = failureNote(run);
  // what is left may be a sign-in alone, which has its card (rule 356)
  const held = note ? await heldBack(run) : null;
  if (held) run = held;
  else if (note) {
    const said = await tell(note);
    run = { ...run, toldAt: Date.now() };
    console.log(`[mission-control] self-test ${run.id}: self-healing didn't fix everything; told ${said.join(", ") || "nobody"}`);
  } else console.log(`[mission-control] self-test ${run.id}: self-healing fixed every failure; nobody was told`);
  const cur = readSelfTest();
  await save({ ...cur, last: run, history: historyAdd(cur.history, run) });
}

/** The scheduler's instance, every 30 seconds; only the master does anything. */
export async function selfTestTick(): Promise<void> {
  if (mem.busy) return;
  mem.busy = true;
  try {
    const c = await import("./cluster");
    if (!(await c.isMasterNow().catch(() => false))) return;
    let f = readSelfTest();
    const now = Date.now();
    // rule 173: a failed daily run being healed: the machine that ran it carries on; anyone closes one left too long
    if (f.last?.healing && !f.last.healing.done && !f.last.toldAt) {
      if (f.last.by === os.hostname() || now > f.last.healing.until + 10 * 60_000) return healTick(f);
    }
    if (f.last?.waits && !f.current) {
      await waitTick(f);
      f = readSelfTest();
    }
    if (f.current) {
      // the machine that started it finishes it; one nobody finished is closed, never left "running"
      if (now - f.current.startedAt > RUN_MAX_MS) return finish(f, closeStale(f.current, now, `It was not finished: ${f.current.byLabel} stopped running it (a restart, or it is no longer the master).`));
      if (f.current.by !== os.hostname()) return;
      return advance(f);
    }
    const lastStart = f.last?.startedAt;
    const asked = askedNow(f.asked, now, lastStart);
    if (!asked && !dueDaily(new Date(now), f.settings, lastStart)) return;
    // a server that has just started (after an update or a restart) is still warming up: the daily run waits five minutes
    if (!asked && process.uptime() < 300) return;
    // background work: held by the fleet pause (rule 32) and while this machine's update builds (rule 166)
    if (isPaused() || updateHoldsWork()) return;
    await start(f, asked ? "owner" : "daily");
  } finally {
    mem.busy = false;
  }
}

/** What the page shows: the file, and which machine runs the test. */
export async function selfTestView(): Promise<SelfTestFile & { master: string | null; masterLabel: string | null; isMaster: boolean; paused: boolean }> {
  const f = readSelfTest();
  const c = await import("./cluster");
  const st = await c.clusterStatus().catch(() => null);
  const isMaster = await c.isMasterNow().catch(() => false);
  // a machine in no group is its own master (isMasterNow says so): the status then names nobody
  const master = (st as { master?: string | null } | null)?.master ?? (isMaster ? os.hostname() : null);
  const cfg = master === os.hostname() ? await c.readConfig().catch(() => null) : null;
  const label = master ? String((st?.nodes.find((n) => n.host === master) as { label?: string } | undefined)?.label || cfg?.label || master) : null;
  return { ...f, master, masterLabel: label, isMaster, paused: isPaused() };
}
