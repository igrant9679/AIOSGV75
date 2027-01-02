import { counted } from "./countWords";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import {
  addDid,
  cleanCaps,
  cleanKeep,
  decide,
  didLine,
  didParts,
  adviceLines,
  adviseForMe,
  askedForAdvice,
  harvestForMe,
  harvestTests,
  HERE_MS,
  mergeForMe,
  settleForMe,
  settledNumbers,
  mergeTests,
  nowText,
  ownerStops,
  readTurn,
  saysIt,
  withoutLists,
  inTheForm,
  type CheckFacts,
  type DidLine,
  type ForMe,
  type LastTurn,
  type PilotRest,
  type RunState,
  type TestItem,
  type TestStatus,
  type TurnFacts,
  type TurnRead,
  saysNothing,
  adviceIn,
  askedForOutcome,
  becameForMe,
  outcomeLines,
  sameNeed,
  sameWording,
  sortTests,
  STANDING_MAX,
  standingLines,
  standsAlone,
  triedLines,
  usedStanding,
  withStanding,
  type Standing,
} from "./autopilotRules";
import { ANSWERED_SHOWN, GONE_SAYS, type PilotView } from "./autopilotViewRules";
import { readOn, rests } from "./growingFile";
import { spanWords } from "./mailMatterRules";
import { laterSay } from "./midTurnRules";
import { cutWords } from "./plainAlertRules";
import { mustRead, readStored, replaceFile } from "./safeWrite";
import { inFolder } from "./testServerRules";
import { freshSoFar, SO_FAR_WANT, soFar, takeSoFar, writtenSince, type SoFar } from "./turnSoFarRules";
import { standsStill, type Still } from "./waitLineRules";

/**
 * Autopilot (rule 155): a coding session that carries on by itself until its goal is met. It runs on the machine
 * that has the project (the Workbench sends its requests there, like every /api/code op). Each turn is a reply
 * job of this machine's own (lib/sessionActions.ts) "sent when free", so it never talks over a session the owner
 * has open, and its checks run after each turn by themselves (rule 83). It stops when the session says the goal is
 * met, asks the owner for something, its checks fail three turns running, its plan hits its limit, or a cap is
 * reached, and says so on the Board, in the Inbox and on the phone. It works on its own branch and commits there;
 * it never pushes, deploys or merges (the owner does, from the Workbench). The things to test that each turn names
 * become the run's test list, for the owner or the tester.
 *
 * Rule 276: with `until` it goes on until the owner stops it. It can be put on any session (its page, or under a question
 * in the Inbox), stays on the branch the session is on, and with `until.live` the session may also put its steps live.
 * What the session needs from the owner is kept in `forMe` while it goes on; their answers go along with its next message.
 * Rule 278: `until.keep` percent of the plan is left to the owner: it rests when only that is left, until the plan starts
 * again or they say to use the rest. Rule 279: `did` has one line for each turn, in the session's own words. Rule 292: a turn
 * that is still running shows what it has done so far, and what it needs from the owner is kept as soon as it writes it.
 */

export interface AutopilotRun {
  id: string;
  folder: string;
  /** the session it drives (set after the first turn when it started a new one) */
  key?: string;
  tool: string;
  goal: string;
  done?: string;
  maxTurns: number;
  maxHours: number;
  /** let the session run commands by itself (Claude's auto mode, where this machine allows it) */
  permitAuto: boolean;
  branch?: string;
  startedAt: number;
  endedAt?: number;
  state: RunState;
  why?: string;
  turns: number;
  checkFails: number;
  errors: number;
  lastJobId?: string;
  log: { at: number; text: string }[];
  tests: TestItem[];
  /** rule 276: it goes on until the owner stops it; `live`: it may also put each step live; `keep`: the percent of the plan it leaves them */
  until?: { live: boolean; keep?: number };
  /** the owner said to use the rest of the plan too, till this moment */
  free?: number;
  /** the owner's words it starts with, until they are sent */
  say?: string;
  rest?: PilotRest;
  idle?: number;
  go?: boolean;
  forMe?: ForMe[];
  /** rule 325: answers of theirs that hold for every question like it */
  standing?: Standing[];
  /** the owner's answers, until they are passed on; `handed`: given to its panel for its next step, not read yet (rule 293) */
  answers?: GivenAnswer[];
  /** what it has read in the turn that is running now */
  told?: GivenAnswer[];
  /** what it said last, in a few words, and when */
  last?: { at: number; text: string };
  /** what each turn got done, oldest first (rule 279) */
  did?: DidLine[];
  /** what it wrote up to here in the middle of a turn has been looked through for the owner's questions (rule 292) */
  heardAt?: number;
}

interface GivenAnswer {
  q: string;
  a: string;
  say?: boolean;
  /** the question on the list it answers, and what they had answered before when the session has that already (rule 307) */
  item?: string;
  was?: string;
  /** rule 325: it holds for every question like it; `ended`: what they had said for all like it holds no more. `stood`: what held before, for when this is taken back */
  all?: true;
  ended?: true;
  stood?: Standing;
  handed?: { id: string; at: number };
  /** rule 332: not the owner's words, but something Daedalus saw on the machine */
  ours?: true;
}
/** what it was told already, for a question it writes down again before it has read that, or in the same turn after */
const toldOf = (r: AutopilotRun): GivenAnswer[] => [...(r.answers ?? []), ...(r.told ?? [])];

const FILE = path.join(process.cwd(), "data", "autopilot.json");
const KEEP = 30;
const LOG_KEEP = 60;

async function readRuns(): Promise<AutopilotRun[]> {
  try {
    const v = await readStored(FILE);
    return Array.isArray(v?.runs) ? v.runs : [];
  } catch {
    return [];
  }
}
/** Every run on this machine, newest first (the tester reads their test lists: rule 157). */
export const autopilotRuns = (): Promise<AutopilotRun[]> => readRuns();
// on globalThis: Stop comes in through a route and the steps are made by the scheduler, two instances of this module (rule 1)
const G = globalThis as unknown as { __mcAutopilot?: { chain: Promise<unknown>; files: Map<string, { sig: string; turn: TurnRead }>; ticking: number; planSeen?: Map<string, number> } };
const g = (G.__mcAutopilot ??= { chain: Promise.resolve(), files: new Map(), ticking: 0 });
const planSeen = ((g as { planSeen?: Map<string, number> }).planSeen ??= new Map());
const farSeen = ((g as { farSeen?: Map<string, { since: number; far: Far }> }).farSeen ??= new Map());
function mutate<T>(fn: (runs: AutopilotRun[]) => T | Promise<T>): Promise<T> {
  const run = g.chain.then(async () => {
    const runs = await readRuns();
    mustRead(FILE);
    const out = await fn(runs);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    // never one that is still going, however many came after it
    const keep = runs.filter((r, i) => i < KEEP || live(r));
    await replaceFile(FILE, JSON.stringify({ runs: keep }, null, 1));
    return out;
  });
  g.chain = run.catch(() => {});
  return run;
}

const sameFolder = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const newId = () => `ap-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const live = (r: AutopilotRun) => r.state === "running" || r.state === "held";
const note = (r: AutopilotRun, text: string) => {
  r.log.push({ at: Date.now(), text: text.slice(0, 400) });
  r.log = r.log.slice(-LOG_KEEP);
};

export interface AutopilotView {
  run: AutopilotRun | null;
  /** earlier runs in this folder, newest first (no log) */
  earlier: Omit<AutopilotRun, "log">[];
  /** what the session is doing right now, in words */
  now?: string;
  /** what the turn that runs has done so far (rule 292) */
  sofar?: PilotView["sofar"];
  canAuto: boolean;
  /** what this version can do that an older one would quietly leave out */
  can?: string[];
}

/** The Workbench's view for a folder: its current (or last) run and the ones before. */
export async function autopilotView(folderIn: unknown): Promise<AutopilotView> {
  const { resolveFolder } = await import("./codeOps");
  const folder = await resolveFolder(folderIn);
  const runs = (await readRuns()).filter((r) => sameFolder(r.folder, folder));
  const run = runs[0] ?? null;
  const { now, since } = run && live(run) ? await doing(run, await (await import("./sessionActions")).listJobs()) : { now: undefined, since: undefined };
  const sofar = run && since ? shownFar(await farOf(run.key, since, 700)) : undefined;
  const { readLimits } = await import("./sessionLimits");
  return { run, earlier: runs.slice(1, 8).map(({ log: _log, ...r }) => r), now, ...(sofar ? { sofar } : {}), canAuto: readLimits().commands, can: PILOT_CAN };
}

/** What this version can do that an older one would quietly leave out: asked before a run is started on another machine. */
export const PILOT_CAN = ["until", "keep"];

/** What a live run is doing this moment, in words, and since when when a turn is at work. */
async function doing(run: AutopilotRun, jobs: Job[]): Promise<{ now?: string; since?: number }> {
  const j = run.lastJobId ? jobs.find((x) => x.id === run.lastJobId) : undefined;
  if (!j || run.rest) return {};
  if (j.status === "queued") return { now: j.waitReason ? `Waits for ${j.waitReason}` : "Waiting for the session to be free" };
  if (j.live && j.status === "done") {
    const [s] = await (await import("./board")).settledReplies([j]);
    return s.status === "running" ? { now: (s as { step?: string }).step ?? "Working in its open window", since: turnStart(j) } : {};
  }
  return j.status === "running" ? { now: `Turn ${run.turns} is running${j.progress?.steps?.length ? `: ${j.progress.steps.slice(-1)[0]}` : ""}`, since: turnStart(j) } : {};
}

type Job = import("./sessionActions").SessionJob;
/** Rule 305: its next message waits for a window that takes none, and has for a while. `lastAt`: when something last happened in the session. */
const stillOf = (r: AutopilotRun, jobs: Job[], label: string, lastAt: number | undefined): Still | undefined => {
  const here = jobs.filter((x) => !x.host || x.host === os.hostname());
  const j = r.state === "running" && !r.rest && r.lastJobId ? here.find((x) => x.id === r.lastJobId && x.status === "queued") : undefined;
  return j && standsStill(j, here, { label, lastAt, now: Date.now() });
};

/**
 * Rule 305: the owner closes that window, from any page. Judged again here, where it is open: only while the run still waits for it, and
 * nothing runs, is asked or was done in it in the last ten minutes. It ends that session's own process, as rule 118 does; the
 * conversation is kept on disk.
 */
async function shutFor(id: unknown): Promise<{ reply: string }> {
  const r = (await readRuns()).find((x) => x.id === id);
  if (!r || !live(r)) throw Object.assign(new Error("Autopilot has stopped there."), { status: 409 });
  const sid = r.key?.startsWith("claude:") ? r.key.slice("claude:".length) : "";
  const [{ listJobs, killTree, lineMoves }, { liveClaudeProcesses }, { isIdleStatus }] = await Promise.all([import("./sessionActions"), import("./sessions"), import("./claudeLoadRules")]);
  const p = (await liveClaudeProcesses()).get(sid);
  if (!p) return { reply: "That window is closed already. It goes on within a minute." };
  if (!stillOf(r, await listJobs(), "", p.updatedAt)?.shut || !isIdleStatus(p.status)) throw Object.assign(new Error("Something was just done in that window, so it stays open. Close it there, or try again in a few minutes."), { status: 409 });
  killTree(p.pid);
  await mutate((all) => {
    const x = all.find((y) => y.id === id);
    if (x) note(x, "You closed its window, so that it can go on.");
  });
  await lineMoves().catch(() => {});
  return { reply: "That window is closed. It goes on now." };
}

/** as a page shows it: without the whole texts, and not at all when there is nothing to tell yet */
const shownFar = (far: Far | null): PilotView["sofar"] => (far && (far.said || far.steps.length) ? { ...(far.said ? { said: far.said } : {}), steps: far.steps } : undefined);

/** When its turn began: a message to an open window is settled the moment the window takes it, any other when it ends. */
const turnStart = (j: import("./sessionActions").SessionJob): number => ((j.live ? j.finishedAt : j.startedAt) ?? j.createdAt) - SLACK_MS;

type Far = SoFar & { written: { at: number; text: string }[] };
/**
 * Rule 292: what the turn that began at `since` has done so far, from the session's own record, read on from where the last look
 * stopped. `waitMs`: a page doesn't wait longer than this for the first reading of a long record; the next look has it.
 */
async function farOf(key: string | undefined, since: number, waitMs?: number): Promise<Far | null> {
  if (!key || !/^(?:claude|glm):/.test(key)) return null;
  const file = await (await import("./sessions")).findSessionFile(key).catch(() => null);
  if (!file) return null;
  const had = farSeen.get(key);
  const known = had?.since === since ? had.far : null;
  if (known && rests(file)) return known;
  const read = readOn({ name: "turn-so-far", file, want: SO_FAR_WANT, fresh: freshSoFar, take: takeSoFar, done: (s): Far => ({ ...soFar(s, since, withoutLists), written: writtenSince(s, since) }) })
    .then((far) => {
      farSeen.delete(key);
      farSeen.set(key, { since, far });
      if (farSeen.size > 40) farSeen.delete(farSeen.keys().next().value!);
      return far;
    })
    .catch(() => known);
  return waitMs ? Promise.race([read, new Promise<Far | null>((r) => setTimeout(() => r(known), waitMs))]) : read;
}

/** Rule 276: this machine's runs that are going, and those that ended in the last day, for every machine's Inbox and Board. */
export async function pilotsHere(): Promise<PilotView[]> {
  const since = Date.now() - 86_400_000;
  const runs = (await readRuns()).filter((r) => live(r) || (r.endedAt ?? 0) > since).slice(0, 40);
  if (!runs.length) return [];
  const [{ listJobs }, { sessionsSnapshot }, { readConfig }] = await Promise.all([import("./sessionActions"), import("./sessions"), import("./cluster")]);
  const [jobs, snap, cfg] = await Promise.all([listJobs(), sessionsSnapshot().catch(() => null), readConfig().catch(() => null)]);
  const label = cfg?.label || os.hostname();
  return Promise.all(
    runs.map(async (r): Promise<PilotView> => {
      const { now, since } = live(r) ? await doing(r, jobs).catch(() => ({ now: undefined, since: undefined })) : { now: undefined, since: undefined };
      const sofar = since ? shownFar(await farOf(r.key, since, 700).catch(() => null)) : undefined;
      return {
        id: r.id,
        host: os.hostname(),
        label,
        key: r.key,
        tool: r.tool,
        folder: r.folder,
        title: (r.key && snap?.sessions.find((s) => s.key === r.key)?.title) || r.goal.replace(/\s+/g, " ").slice(0, 80) || path.basename(r.folder),
        goal: r.goal.slice(0, 400),
        ...(r.until ? { until: r.until } : {}),
        state: r.state,
        turns: r.turns,
        maxTurns: r.maxTurns,
        maxHours: r.maxHours,
        startedAt: r.startedAt,
        ...(r.endedAt ? { endedAt: r.endedAt } : {}),
        ...(r.why ? { why: r.why } : {}),
        ...(r.rest ? { rest: r.rest } : {}),
        ...((s) => (s ? { stuck: s } : {}))(stillOf(r, jobs, label, snap?.sessions.find((s) => s.key === r.key)?.updatedAt)),
        ...(now ? { now } : {}),
        ...(sofar ? { sofar } : {}),
        ...(r.last ? { last: r.last } : {}),
        did: r.did ?? [],
        forMe: (r.forMe ?? []).filter((x) => !x.done && !saysNothing(x.text)).map(({ id, text, at, say }) => ({ id, text, at, ...(say ? { say } : {}) })),
        answered: answeredOf(r),
        ...(r.until ? { standing: (r.standing ?? []).map(({ id, q, a, at, uses }) => ({ id, q, a, at, ...(uses?.length ? { uses: uses.map(({ at, text }) => ({ at, text })) } : {}) })) } : {}),
        testsOpen: r.tests.filter((t) => t.status === "open").length,
        ...(r.tests.length ? { tests: await testsSeen(r) } : {}),
        log: r.log.slice(-12),
      };
    }),
  );
}

/** Rule 308: how many things it built were tried, by whom next, and where. The list itself is asked for when somebody opens it. */
async function testsSeen(r: AutopilotRun): Promise<NonNullable<PilotView["tests"]>> {
  const n = (s: TestStatus) => r.tests.filter((t) => t.status === s).length;
  const how = live(r) ? await (await import("./tester")).tryingOf(r).catch(() => ({})) : {};
  return { open: n("open"), worked: n("passed"), failed: n("failed"), person: n("needs-you"), ...how };
}

/** Rule 307: what the owner answered or left there, newest first. Words said in the session itself are not among them: they are in it. */
const answeredOf = (r: AutopilotRun): NonNullable<PilotView["answered"]> =>
  (r.forMe ?? [])
    .flatMap(({ id, text, say, done }) => (done && (done.how === "left" || (done.how === "answered" && done.text)) ? [{ id, text, at: done.at, ...(say ? { say } : {}), how: done.how, ...(done.text ? { a: done.text } : {}), ...(done.got ? { got: true as const } : {}), ...(done.became ? { became: done.became } : {}) }] : []))
    .sort((a, b) => b.at - a.at)
    .slice(0, ANSWERED_SHOWN);
/** The tried things a message names: the session has been told. */
const toldOff = (tests: TestItem[], ids: string[] | undefined, at: number): TestItem[] => (ids?.length ? tests.map((t) => (ids.includes(t.id) ? { ...t, sentAt: at } : t)) : tests);
const sameAnswer = (x: GivenAnswer) => `${x.item ?? ""}\n${x.q}\n${x.a}\n${x.handed?.id ?? ""}`;
/** These answers have reached the session. */
const got = (r: AutopilotRun, list: GivenAnswer[], now: number): void => {
  const ids = new Set(list.map((x) => x.item));
  r.forMe = (r.forMe ?? []).map((x) => (x.done?.how === "answered" && ids.has(x.id) ? { ...x, done: { ...x.done, got: now } } : x));
};

/** Is Autopilot driving this session right now? Then a turn of its is Autopilot's to answer, not the owner's (lib/sessionEvents.ts). */
export async function piloted(key: string): Promise<boolean> {
  return (await readRuns()).some((r) => live(r) && r.key === key);
}

/** Is a run here at work, or resting for a time it knows (rule 276)? Then this machine isn't left to fall asleep. */
export async function pilotAtWork(): Promise<boolean> {
  return (await readRuns()).some((r) => live(r) && r.rest?.kind !== "you" && r.rest?.kind !== "sign-in");
}

export interface StartBody {
  folder?: unknown;
  key?: unknown;
  tool?: unknown;
  goal?: unknown;
  done?: unknown;
  maxTurns?: unknown;
  maxHours?: unknown;
  permitAuto?: unknown;
  branch?: unknown;
  /** rule 276: until the owner stops it, and whether it may put steps live */
  until?: unknown;
  live?: unknown;
  /** rule 278: the percent of the plan it leaves the owner */
  keep?: unknown;
  /** the owner's first words (the answer to what the session asked), and when that was asked (rule 242) */
  say?: unknown;
  answers?: unknown;
}

/** Start a run in a folder (one at a time per folder). */
export async function autopilotStart(b: StartBody): Promise<{ reply: string; run: AutopilotRun }> {
  const { resolveFolder, isRepo, codeStatus, codeBranch } = await import("./codeOps");
  const keep = cleanKeep(b.keep);
  const until = b.until === true ? { live: b.live === true, ...(keep ? { keep } : {}) } : undefined;
  const key = typeof b.key === "string" && /^[a-z]+:[\w-]{6,80}$/.test(b.key) ? b.key : undefined;
  const goal = typeof b.goal === "string" ? b.goal.trim().slice(0, 4000) : "";
  const say = until && typeof b.say === "string" ? b.say.trim().slice(0, 20_000) : "";
  let folder: string;
  if (until && key) {
    // on a session it goes where the session is, also when that is no project folder: it is the session that works
    const { sessionsSnapshot } = await import("./sessions");
    const s = (await sessionsSnapshot()).sessions.find((x) => x.key === key);
    if (!s) throw new Error("That session isn't on this machine.");
    folder = s.cwd || s.folder || "";
    if (!folder) throw new Error("That session has no folder, so it can't be continued from here.");
    const asked = Number(b.answers);
    if (Number.isFinite(asked) && asked > 0 && s.tool === "claude" && (await (await import("./sessionInbox")).sessionMovedOn(s.id, asked))) {
      const { TOO_LATE } = await import("./liveReplyRules");
      throw Object.assign(new Error(TOO_LATE), { status: 409 });
    }
  } else {
    folder = await resolveFolder(b.folder);
    if (goal.length < 8) throw new Error("Say what the session should get done (the goal) first.");
  }
  const runs = await readRuns();
  if (key && runs.some((r) => live(r) && r.key === key)) throw new Error("This session is on Autopilot already. Stop that first.");
  // two sessions the owner keeps in one folder may both go on; a run on its own branch shares its folder with nobody
  if (runs.some((r) => live(r) && sameFolder(r.folder, folder) && !(until && key && r.until && r.key && !r.branch))) throw new Error("Autopilot is already running in this project. Stop it first.");
  if (key && !until) {
    const { sessionsSnapshot } = await import("./sessions");
    const s = (await sessionsSnapshot()).sessions.find((x) => x.key === key);
    if (!s) throw new Error("That session isn't on this machine.");
    if (!s.cwd || !sameFolder(s.cwd, folder)) throw new Error("That session works in another folder.");
  }
  const caps = cleanCaps(typeof b.maxTurns === "number" ? b.maxTurns : Number(b.maxTurns) || undefined, typeof b.maxHours === "number" ? b.maxHours : Number(b.maxHours) || undefined);
  let branch: string | undefined;
  const said: string[] = [];
  if (b.branch !== false && (await isRepo(folder))) {
    const st = await codeStatus(folder);
    if (st.onBase || !st.branch || /^(main|master|trunk|develop)$/.test(st.branch)) {
      const words = goal.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5).join("-");
      const r = await codeBranch(folder, `autopilot/${words || Date.now().toString(36)}`);
      branch = r.branch;
      said.push(r.reply);
    } else branch = st.branch;
  }
  const run: AutopilotRun = {
    id: newId(),
    folder,
    key,
    tool: key ? key.split(":")[0] : typeof b.tool === "string" && /^[a-z]{2,12}$/.test(b.tool) ? b.tool : "claude",
    goal,
    done: typeof b.done === "string" && b.done.trim() ? b.done.trim().slice(0, 2000) : undefined,
    ...caps,
    permitAuto: b.permitAuto === true,
    branch,
    startedAt: Date.now(),
    state: "running",
    turns: 0,
    checkFails: 0,
    errors: 0,
    log: [],
    tests: [],
    ...(until ? { until, idle: 0, forMe: [] } : {}),
    ...(say ? { say } : {}),
  };
  if (until && run.permitAuto) run.permitAuto = (await import("./sessionLimits")).readLimits().commands; // where commands aren't allowed it goes on with file edits
  note(run, until ? `Started${branch ? ` on the branch ${branch}` : ""}: until you stop it, ${until.live ? "live too" : "on its PC"}${until.keep ? `, leaving you ${until.keep}% of the plan` : ""}.` : `Started${branch ? ` on the branch ${branch}` : ""}: at most ${run.maxTurns} turns or ${run.maxHours} hours.`);
  await mutate((all) => void all.unshift(run));
  void autopilotTick().catch(() => {});
  if (until) return { reply: [...said, `On Autopilot until you stop it. ${until.live ? "It puts each step live once every check has passed." : "Nothing goes live."}${until.keep ? ` It leaves you ${until.keep}% of your plan.` : ""} What it needs from you is kept in your Inbox while it goes on.${run.permitAuto || b.permitAuto !== true ? "" : " This machine doesn't let sessions run commands by themselves, so it only edits files (Fleet → Sharing → Coding sessions)."}`].join(" "), run };
  return { reply: [...said, `Autopilot started. It carries on by itself until the goal is met, it needs you, or it reaches ${run.maxTurns} turns / ${run.maxHours} hours.`].join(" "), run };
}

/** Stop a run (the one named, or the folder's): the turn already running finishes (or is stopped too with `now`). */
export async function autopilotStop(folderIn: unknown, opts: { now?: boolean; id?: unknown } = {}): Promise<{ reply: string }> {
  const id = typeof opts.id === "string" && opts.id ? opts.id : null;
  const folder = id ? "" : await (await import("./codeOps")).resolveFolder(folderIn);
  const r = await mutate((all) => {
    const x = all.find((y) => live(y) && (id ? y.id === id : sameFolder(y.folder, folder)));
    if (!x) return null;
    x.state = "stopped";
    x.why = "You stopped it.";
    x.endedAt = Date.now();
    note(x, "Stopped by you.");
    return { ...x };
  });
  if (!r) return { reply: "Autopilot isn't running here." };
  const { listJobs, startJob, withdrawJob } = await import("./sessionActions");
  const job = r.lastJobId ? (await listJobs()).find((j) => j.id === r.lastJobId) : undefined;
  // a message that still waits for the session must not start it again after the stop
  if (job && (job.status === "queued" || job.status === "sent")) await withdrawJob(job.id, "Autopilot was stopped before this was sent.").catch(() => {});
  else if (opts.now && job?.status === "running") await startJob({ mode: "stop", jobId: job.id }).catch(() => {});
  const kept = (r.forMe ?? []).filter((x) => !x.done);
  const left = kept.length ? ` It had kept ${kept.length === 1 ? "this" : `${kept.length} things`} for you: ${kept.slice(0, 3).map((x) => cutWords(x.text, 160)).join(" · ")}${kept.length > 3 ? " …" : ""}` : "";
  return { reply: `${opts.now && !job?.live ? "Autopilot stopped, and its turn too." : "Autopilot stopped. A turn already running finishes; nothing new is sent."}${left}` };
}

/** Rule 276: the owner says go on (it rests, or it asked), with a word on what to do if they like, answers something kept for them, or leaves it. */
export async function autopilotTell(b: { id?: unknown; what?: unknown; item?: unknown; text?: unknown; asked?: unknown; live?: unknown; all?: unknown }): Promise<{ reply: string }> {
  if (b.what === "shut") return shutFor(b.id);
  if (b.what === "app") {
    const run = (await readRuns()).find((x) => x.id === b.id);
    if (!run) throw Object.assign(new Error("That Autopilot run isn't on this machine any more."), { status: 404 });
    return { reply: await (await import("./tester")).tryAt(run, b.text, b.live !== false) };
  }
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 4000) : "";
  const at = (await readRuns()).find((x) => x.id === b.id);
  // rule 293: a session that can read while it works has this at its next step
  const soon = Boolean(at?.key?.startsWith("claude:")) && (await (await import("./sessionInbox")).takesNow(at!.key!.slice("claude:".length)));
  // rule 373: …any other when its turn is over: how long it has been at it, and whether its window only has to be opened anew
  // (only words: an answer is kept also when that can't be read right now)
  const held = soon || !at ? { worked: "", old: false } : await waitsFor(at).catch(() => ({ worked: "", old: false }));
  const reply = await mutate((all) => {
    const r = all.find((x) => x.id === b.id);
    if (!r || !live(r)) throw Object.assign(new Error(GONE_SAYS.stopped), { status: 409 });
    if (b.what === "go") {
      r.go = true;
      // rule 278: "use the rest" counts until that limit starts again; then it leaves them their part as before
      const spares = r.rest?.kind === "plan";
      if (spares) r.free = r.rest!.until ?? Date.now() + 3_600_000;
      if (!text) return spares ? `It goes on now and uses the rest of your plan. When the plan resets, it leaves you ${r.until?.keep ?? 0}% as before.` : "It goes on now.";
      r.answers = [...(r.answers ?? []), { q: "", a: text, say: true }].slice(-FOR_ME_KEEP);
      note(r, `You wrote: ${cutWords(text, 120)}`);
      return r.rest ? "Sent. It goes on with that." : soon ? "Sent. It reads this at its next step." : laterSay("this", held.worked, held.old);
    }
    if (b.what === "rest") {
      if (r.rest?.kind !== "plan") throw Object.assign(new Error("It isn't resting any more."), { status: 409 });
      r.rest.fine = true;
      return "It rests. You find it under On Autopilot meanwhile.";
    }
    if (b.what === "ask-again") {
      const s = (r.standing ?? []).find((x) => x.id === b.item);
      if (!s) return "That isn't one of your standing answers any more.";
      r.standing = r.standing!.filter((x) => x !== s);
      // not told yet that it holds for all: then there is nothing to take back but that
      const fresh = (r.answers ?? []).find((x) => x.item === s.id && x.all && !x.handed);
      if (fresh) delete fresh.all;
      else r.answers = [...(r.answers ?? []), { q: "", a: `Ask me again before each step like this one: “${s.q}” What I said about it (“${cutWords(s.a, 200)}”) holds no more for others like it.`, say: true }].slice(-FOR_ME_KEEP);
      note(r, `You ended a standing answer: ${s.a.slice(0, 80)}`);
      return fresh ? "It asks you about each of those again." : `It asks you about each of those again. ${r.rest?.kind === "plan" ? "It is told when it goes on." : r.rest ? "It is told now." : soon ? "It reads that at its next step." : "It is told with its next message, when this turn is over."}`;
    }
    const item = (r.forMe ?? []).find((x) => x.id === b.item);
    if (!item) throw Object.assign(new Error(GONE_SAYS.off), { status: 409 });
    if (b.what === "leave") {
      // from a page that didn't know of the answer yet: that stands
      if (item.done?.how === "answered") return "You answered that already. It is under Your answers.";
      item.done ??= { at: Date.now(), how: "left" };
      return "Taken off the list. It isn't told anything.";
    }
    // rule 307: still here, so it can be taken back or changed without the session ever hearing it
    const waits = (r.answers ?? []).find((x) => x.item === item.id && !x.handed);
    if (b.what === "back") {
      if (!item.done || item.done.how === "settled") return "It is on the list.";
      if (item.done.how === "answered" && !waits) throw Object.assign(new Error("It has that answer already. You can still give it another one, under Your answers."), { status: 409 });
      r.answers = (r.answers ?? []).filter((x) => x !== waits);
      if (waits?.all || waits?.stood) r.standing = [...(r.standing ?? []).filter((s) => s.id !== item.id), ...(waits.stood ? [waits.stood] : [])];
      if (waits?.was) {
        item.done = { ...item.done, at: Date.now(), text: waits.was, got: item.done.at };
        return `Taken back. Your first answer stands: “${waits.was.slice(0, 80).replace(/[.\s]+$/, "")}”.`;
      }
      delete item.done;
      note(r, waits ? "You took an answer back." : "You put a question back on the list.");
      return "Taken back. The question is on the list again.";
    }
    if (b.what !== "answer" || !text) throw new Error("Write an answer first.");
    // from a page that showed it before: settled since, or in other words by now (an older page doesn't say what it showed)
    if (item.done?.how === "settled") throw Object.assign(new Error(GONE_SAYS.settled), { status: 409 });
    if (typeof b.asked === "string" && b.asked.trim() && !sameWording(item.text, b.asked)) throw Object.assign(new Error("It asks this in other words now, so nothing was sent. Read it again, then answer."), { status: 409 });
    // answered on another page in the meantime: the same words don't go twice, other words do
    const forAll = b.all === true;
    const stood = waits ? waits.stood : (r.standing ?? []).find((s) => s.id === item.id);
    const holds = (r.standing ?? []).find((s) => s.id === item.id);
    if (item.done?.how === "answered" && item.done.text === text && (!forAll || holds?.a === text)) return "It already has that answer.";
    const q = adviceIn(item.text).text;
    if (forAll && !holds && (r.standing ?? []).filter((s) => !sameNeed(s.q, q)).length >= STANDING_MAX) throw Object.assign(new Error(`It has ${STANDING_MAX} standing answers from you already. End one of those first, or answer only this one.`), { status: 409 });
    const before = waits ? waits.was : item.done?.how === "answered" ? item.done.text : undefined;
    // rule 325: the same words, now for all like it, are no change of mind
    const was = forAll && before === text ? undefined : before;
    item.done = { at: Date.now(), how: "answered", text };
    const say = item.say?.includes(text) === true && standsAlone(text) && !forAll;
    r.standing = forAll ? withStanding(r.standing, { id: item.id, n: item.n ?? 0, q: q.slice(0, 600), a: text.slice(0, 600), at: Date.now(), ...(holds?.uses ? { uses: holds.uses } : {}) }) : (r.standing ?? []).filter((s) => s.id !== item.id);
    if (was !== undefined && was === text) {
      // back to what it has
      r.answers = r.answers!.filter((x) => x !== waits);
      item.done.got = Date.now();
      if (stood) r.standing = [...r.standing, stood];
      return "It already has that answer.";
    }
    r.answers = [...(r.answers ?? []).filter((x) => x !== waits), { q, a: text, item: item.id, ...(say ? { say: true } : {}), ...(was !== undefined ? { was } : {}), ...(forAll ? { all: true as const } : stood ? { ended: true as const } : {}), ...(stood ? { stood } : {}) }].slice(-FOR_ME_KEEP);
    note(r, `${was !== undefined || waits ? "You changed your answer" : "You answered"}: ${cutWords(text, 120)}${forAll ? " (and for every question like it)" : ""}`);
    return r.rest?.kind === "plan" ? "Kept. It gets your answer when it goes on." : r.rest ? "Sent. It goes on with your answer." : soon ? "Sent. It reads your answer at its next step." : laterSay("your answer", held.worked, held.old);
  });
  void autopilotTick().catch(() => {});
  return { reply };
}
/** What the owner's words wait for in a session that can't read while it works. */
async function waitsFor(run: AutopilotRun): Promise<{ worked: string; old: boolean }> {
  const job = run.lastJobId ? (await (await import("./sessionActions")).listJobs()).find((j) => j.id === run.lastJobId) : undefined;
  const at = job && !run.rest && (await lastTurn(job, run.key)).status === "running" ? turnStart(job) + SLACK_MS : 0;
  const old = run.key?.startsWith("claude:") ? await (await import("./sessionInbox")).oldWindow(run.key.slice("claude:".length)) : false;
  return { worked: at && Date.now() - at >= 5 * 60_000 ? spanWords(Date.now() - at) : "", old };
}
/** as many as there can be questions, and more: an answer must never be pushed out by the ones after it */
const FOR_ME_KEEP = 60;
/** Rule 325: what no longer fits the owner's list is said in the run's own story. */
const fellOff = (r: AutopilotRun) => (x: ForMe): void => note(r, `Your list was full, so its oldest question fell off: ${cutWords(adviceIn(x.text).text, 200)}`);

/**
 * Rule 293: what the owner told this session since its turn began, for its panel to put in at its next step. Handed over once; until
 * the panel says it was read it stays on the run, so a turn that ends first gets it with the next message as before.
 */
export async function answersNow(sessionId: string): Promise<{ id: string; text: string; now: true }[]> {
  const due = (r: AutopilotRun) => live(r) && r.key === `claude:${sessionId}` && !r.rest && (r.answers ?? []).some((x) => !x.handed);
  const run = (await readRuns()).find(due);
  const job = run?.lastJobId ? (await (await import("./sessionActions")).listJobs()).find((j) => j.id === run.lastJobId) : undefined;
  if (!run || !job || (await lastTurn(job, run.key)).status !== "running") return [];
  return mutate((all) => {
    const r = all.find((x) => x.id === run.id);
    if (!r || !due(r) || r.lastJobId !== job.id) return [];
    const now = Date.now();
    const id = `ap-${r.id}-${now.toString(36)}`.replace(/[^\w-]/g, "").slice(0, 63);
    const list = r.answers!.filter((x) => !x.handed);
    for (const x of list) x.handed = { id, at: now };
    const said = nowText(list, r.forMe, r.standing);
    r.forMe = askedForOutcome(r.forMe ?? []);
    return [{ id, text: said, now: true as const }];
  });
}
/** Its panel says the session has read them. */
export async function answersRead(sessionId: string, id: string): Promise<void> {
  const has = (r: AutopilotRun) => r.key === `claude:${sessionId}` && (r.answers ?? []).some((x) => x.handed?.id === id);
  if (!(await readRuns()).some(has)) return; // the turn ended first: it had them with the next message
  await mutate((all) => {
    for (const r of all.filter(has)) {
      const read = r.answers!.filter((x) => x.handed?.id === id);
      r.answers = r.answers!.filter((x) => x.handed?.id !== id);
      r.told = [...(r.told ?? []), ...read].slice(-FOR_ME_KEEP);
      got(r, read, Date.now());
      const yours = read.filter((x) => !x.ours);
      if (yours.length) note(r, yours.length > 1 ? "It has read your answers while it works." : yours[0].q ? "It has read your answer while it works." : "It has read what you wrote while it works.");
      if (yours.length < read.length) note(r, "It has read about the memory.");
    }
  });
}
/** its turn ended with an answer on its way in: a moment for the panel to say it was read, or it would hear it twice */
const HANDED_MS = 45_000;

/**
 * Rule 332: something Daedalus saw on this machine, for the session it is about: read at its next step, or with its next message.
 * `id`: the session itself; else the one that works in that folder. False when none is at work on Autopilot: then nobody was told.
 */
export async function tellPilot(o: { id?: string; folder: string; text: string; note: string }): Promise<boolean> {
  // a run in the home folder is in every project's path: it says nothing about whose server this is
  const wide = (r: AutopilotRun) => inFolder(os.homedir(), r.folder);
  const fits = (r: AutopilotRun) => r.state === "running" && !r.rest && Boolean(r.until) && (o.id ? r.key === `claude:${o.id}` : !wide(r) && inFolder(o.folder, r.folder));
  if (!(await readRuns()).some(fits)) return false;
  return mutate((all) => {
    const r = all.find(fits);
    if (!r) return false;
    r.answers = [...(r.answers ?? []), { q: "", a: o.text, say: true, ours: true as const }].slice(-FOR_ME_KEEP);
    note(r, o.note);
    return true;
  });
}

/** Rule 308: a line in a run's own story, from the tester. */
export async function autopilotNote(id: string, text: string): Promise<void> {
  await mutate((all) => {
    const r = all.find((x) => x.id === id);
    if (r) note(r, text);
  });
}

/** Rule 308: everything on a run's list of things to try, the newest turn's first. */
export async function autopilotTests(id: unknown): Promise<{ tests: AutopilotRun["tests"] }> {
  const r = (await readRuns()).find((x) => x.id === id);
  if (!r) throw Object.assign(new Error("That Autopilot run isn't on this machine any more."), { status: 404 });
  return { tests: r.tests.map((t, i) => ({ t, i })).sort((a, b) => b.t.turn - a.t.turn || a.i - b.i).map(({ t }) => t) };
}

/** Mark an item on a run's test list (owner or tester), or add one by hand. */
export async function autopilotTest(folderIn: unknown, b: { run?: unknown; id?: unknown; status?: unknown; note?: unknown; text?: unknown; by?: unknown }): Promise<{ reply: string }> {
  const folder = typeof b.run === "string" ? "" : await (await import("./codeOps")).resolveFolder(folderIn);
  const status = ["open", "passed", "failed", "needs-you"].includes(String(b.status)) ? (b.status as TestStatus) : undefined;
  const text = typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const reply = await mutate((all) => {
    const run = all.find((y) => (typeof b.run === "string" ? y.id === b.run : sameFolder(y.folder, folder)));
    if (!run) throw new Error("There is no Autopilot run in this project.");
    if (!b.id && text) {
      run.tests = mergeTests(run.tests, [text], run.turns, Date.now(), () => `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`);
      return "Added to the test list.";
    }
    const t = run.tests.find((x) => x.id === b.id);
    if (!t || !status) throw new Error("That test isn't on the list.");
    t.status = status;
    t.sentAt = undefined;
    if (status === "open") t.since = Date.now();
    t.note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, 1000) : t.note;
    t.by = typeof b.by === "string" ? b.by.slice(0, 30) : "owner";
    return status === "failed" ? "Marked failed. If Autopilot is running, its next turn is told to fix it." : "Saved.";
  });
  return { reply };
}

// ─── the tick ───



/** Every 20 seconds on every machine: move each of this machine's live runs on by one step. */
export async function autopilotTick(): Promise<void> {
  // on globalThis: Start and Go on tick from a route, the scheduler from its own instance; two at once would send twice
  if (Date.now() - g.ticking < 5 * 60_000) return;
  g.ticking = Date.now();
  try {
    const runs = (await readRuns()).filter(live);
    for (const r of runs) await step(r.id).catch((e: Error) => console.error(`[mission-control] autopilot: ${e.message}`));
  } finally {
    g.ticking = 0;
  }
}

async function checkFacts(folder: string, since: number): Promise<CheckFacts> {
  const [{ listJobs }, { readChecks }, { readLimits }, { checkFailureText }] = await Promise.all([import("./sessionActions"), import("./projectChecks"), import("./sessionLimits"), import("./needsYouRules")]);
  const expected = Boolean(readLimits().autoChecks) && (await readChecks(folder).catch(() => [])).length > 0;
  const after = (await listJobs()).filter((j) => j.mode === "check" && j.cwd && sameFolder(j.cwd, folder) && j.createdAt >= since - 2_000);
  // the newest run of each check
  const latest = new Map<string, (typeof after)[number]>();
  for (const j of after) if (!latest.has(j.check ?? "") || (latest.get(j.check ?? "")?.createdAt ?? 0) < j.createdAt) latest.set(j.check ?? "", j);
  const list = [...latest.values()];
  return {
    expected,
    running: list.some((j) => j.status === "queued" || j.status === "running" || j.status === "sent"),
    failed: list.filter((j) => (j.status === "done" && j.exitCode !== 0) || j.status === "error").map((j) => ({ name: j.check ?? "check", message: checkFailureText(j.check ?? "check", j.error, String(j.reply ?? "").slice(-4000)) })),
  };
}

/** The clocks of the hand-over and the session's own record can differ by a little. */
const SLACK_MS = 3_000;
/** a window that took a message and has shown nothing for this long isn't working on it */
const SILENT_MS = 10 * 60_000;

/**
 * What happened in a Claude session since `since`, from the end of its own file: what it said, and whether the owner wrote
 * there or broke it off. Read again only when the file has changed.
 */
async function turnSince(key: string, since: number): Promise<TurnRead | null> {
  if (!/^(?:claude|glm):/.test(key)) return null;
  const file = await (await import("./sessions")).findSessionFile(key).catch(() => null);
  if (!file) return null;
  const fh = await fsp.open(file, "r").catch(() => null);
  if (!fh) return null;
  try {
    const st = await fh.stat();
    const sig = `${st.size}:${st.mtimeMs}`;
    const had = g.files.get(`${key}|${since}`);
    if (had?.sig === sig) return had.turn;
    let turn: TurnRead | null = null;
    // one picture is a line of megabytes: further back until something from before `since` is seen
    for (const take of [512 * 1024, 4 * 1024 * 1024, 32 * 1024 * 1024]) {
      const len = Math.min(st.size, take);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, st.size - len);
      turn = readTurn(buf.toString("utf8").split("\n"), since);
      if (turn.whole || len === st.size) break;
    }
    if (g.files.size > 40) g.files.clear();
    if (turn) g.files.set(`${key}|${since}`, { sig, turn });
    return turn;
  } finally {
    await fh.close();
  }
}

/**
 * The last turn as it really stands. A message to a session that is open in its own window is settled the moment the window
 * takes it ("Sent into the open session…"): until 30 Dec 2026 that counted as the turn's end, so the next message followed
 * twenty seconds later, and the next, while the session was still at work on the first.
 */
async function lastTurn(job: import("./sessionActions").SessionJob, key: string | undefined): Promise<LastTurn> {
  const { handedOver } = await import("./liveReplyRules");
  if (!handedOver(job)) return { status: job.status as LastTurn["status"], reply: job.reply, error: job.error, finishedAt: job.finishedAt };
  const sent = job.finishedAt ?? job.createdAt;
  const [s] = await (await import("./board")).settledReplies([job]);
  if (s.status === "running") return { status: "running" };
  const turn = key ? await turnSince(key, sent - SLACK_MS) : null;
  if (turn?.error) return { status: "error", error: turn.error, finishedAt: turn.at };
  if (turn?.ended && turn.said) return { status: "done", reply: turn.said, finishedAt: turn.saidAt };
  if (Date.now() - Math.max(sent, turn?.at ?? 0) < SILENT_MS) return { status: "running" };
  return turn?.said ? { status: "done", reply: turn.said, finishedAt: turn.saidAt } : { status: "error", error: "Its open window took the message and nothing came of it.", finishedAt: Date.now() };
}

/** What the owner did in the session themselves since the last message from here (what came before it was looked at then). */
async function ownersHand(run: AutopilotRun, jobs: import("./sessionActions").SessionJob[], job?: import("./sessionActions").SessionJob): Promise<{ owner?: TurnFacts["owner"]; busy: boolean; turn: TurnRead | null }> {
  const turn = run.key ? await turnSince(run.key, Math.max(run.startedAt, (job?.createdAt ?? 0) - 60_000)).catch(() => null) : null;
  if (!turn) return { busy: false, turn };
  const now = Date.now();
  // broken off and left like that; when they write something next, that is what they want
  if (turn.interruptedAt && now - turn.interruptedAt > 60_000) return { owner: { stop: "You broke its turn off in its own window." }, busy: false, turn };
  const mine = turn.owner.at(-1);
  if (!mine) return { busy: Boolean(turn.interruptedAt), turn };
  if (ownerStops(mine.text)) return { owner: { stop: `You told it to stop ("${mine.text.slice(0, 60)}").` }, busy: false, turn };
  // written from the Inbox or the phone: nobody sits at its window
  const sent = mine.via || jobs.some((j) => j.mode === "reply" && j.key === run.key && j.origin !== "autopilot" && Math.abs((j.finishedAt ?? j.createdAt) - mine.ts) < 3 * 60_000 && typedStart(j.prompt) === typedStart(mine.text));
  const answered = turn.ended && (turn.saidAt ?? 0) > mine.ts;
  return { owner: { wroteAt: mine.ts, here: !sent }, busy: !answered && now - turn.at < SILENT_MS, turn };
}
const typedStart = (s: string | undefined) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

/** Did the last turn do anything? From its own record, else from what its hook reported. */
async function workedSince(key: string | undefined, since: number): Promise<boolean | undefined> {
  if (!key) return undefined;
  const turn = await turnSince(key, since).catch(() => null);
  if (turn && turn.whole) return turn.tools > 0;
  const e = (await (await import("./sessionEvents")).eventsOfSession(key)).events.filter((x) => x.ts >= since && x.toolCalls !== undefined).sort((a, b) => b.ts - a.ts)[0];
  return e ? (e.toolCalls ?? 0) > 0 : undefined;
}

async function step(id: string): Promise<void> {
  const runs = await readRuns();
  const run = runs.find((r) => r.id === id);
  if (!run || !live(run)) return;
  const [{ listJobs, startJob }, { isPaused }, needs] = await Promise.all([import("./sessionActions"), import("./fleetPause"), import("./needsYouRules")]);
  const jobs = await listJobs();
  const job = run.lastJobId ? jobs.find((j) => j.id === run.lastJobId) : undefined;
  if (run.lastJobId && !job && !run.until) {
    await finish(run.id, "stopped", "Its last turn disappeared from this machine's list.");
    return;
  }
  const last: LastTurn | null = job ? await lastTurn(job, run.key) : run.lastJobId ? { status: "error", error: "Its last turn is no longer in this machine's list.", finishedAt: Date.now() } : null;
  const atWork = last?.status === "queued" || last?.status === "sent" || last?.status === "running";
  const hand: Awaited<ReturnType<typeof ownersHand>> = atWork ? { busy: false, turn: null } : await ownersHand(run, jobs, job);
  // a turn in the session's own window is followed by no checks of Daedalus's: the session runs its own
  const checks = job && job.status === "done" && !job.live ? await checkFacts(run.folder, job.finishedAt ?? Date.now()) : { expected: false, running: false, failed: [] };
  // what the tester (or the owner) found not working and the session hasn't been told. No check of the project's: those may be fine
  checks.tried = run.tests.filter((t) => t.status === "failed" && !t.sentAt);
  if (run.until) return stepUntil(run, job, last, checks, hand, { startJob, paused: isPaused(), needs });
  const asked = last?.status === "done" ? needs.asksOwner(last.reply) : null;
  // 'Say "push the release now"' is the owner's to say: it gets an ordinary nudge instead (rules 155, 263)
  const offered = last?.status === "done" ? needs.suggestsNext(last.reply) : null;
  const suggest = offered && !needs.ownersWord(offered) ? offered : null;
  const at = Date.now();
  const d = hand.busy || (hand.owner?.here && at - (hand.owner.wroteAt ?? 0) < HERE_MS) ? ({ action: "wait", why: "You are in the session yourself." } as const) : decide(run, last, checks, at, { paused: isPaused(), asked: asked ? asked.text : null, suggest, owner: hand.owner });
  if (d.action === "rest") return; // only a run that goes on until it is stopped rests

  const made = job?.status === "done" && !atWork ? didParts((await farOf(run.key ?? job.resultKey, turnStart(job)))?.steps) : {};
  // what the last turn said: the session it landed in, and new things to test
  const harvest = (r: AutopilotRun) => {
    if (!job || job.status !== "done") return;
    if (job.resultKey && job.resultKey !== r.key) r.key = job.resultKey;
    const found = harvestTests(job.reply);
    if (found.length) r.tests = mergeTests(r.tests, found, r.turns, Date.now(), (i) => `t-${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 4)}`);
    const did = didLine(withoutLists(last?.reply));
    if (did) r.did = addDid(r.did ?? [], { turn: r.turns, at: last?.finishedAt ?? Date.now(), text: did, ...made });
  };

  if (d.action === "wait") {
    await mutate((all) => {
      const r = all.find((x) => x.id === id);
      if (!r || !live(r)) return;
      const held = d.why === "The fleet is paused.";
      if (held !== (r.state === "held")) {
        r.state = held ? "held" : "running";
        note(r, held ? "Held: the fleet is paused." : "Carrying on: the fleet is no longer paused.");
      }
    });
    return;
  }
  if (d.action === "stop") {
    await mutate((all) => {
      const r = all.find((x) => x.id === id);
      if (r) harvest(r);
    });
    await finish(id, d.state, d.why, asked?.reason);
    return;
  }

  // nudge
  const fresh = (await readRuns()).find((x) => x.id === id);
  if (!fresh || !live(fresh)) return;
  harvest(fresh);
  const key = fresh.key;
  let started;
  try {
    started = await startJob(
      key
        ? { mode: "reply", key, prompt: d.prompt, access: "edit", fork: false, same: true, whenFree: true, origin: "autopilot", ...(fresh.permitAuto ? { permit: "auto" as const } : {}) }
        : { mode: "new", folder: fresh.folder, tool: fresh.tool as never, prompt: d.prompt, access: "edit", origin: "autopilot", ...(fresh.permitAuto ? { permit: "auto" as const } : {}) },
    );
  } catch (e) {
    await mutate((all) => {
      const r = all.find((x) => x.id === id);
      if (r) Object.assign(r, { tests: fresh.tests, key: fresh.key, did: fresh.did });
    });
    await finish(id, "stopped", `Couldn't send the next turn: ${(e as Error).message}`);
    return;
  }
  await mutate((all) => {
    const r = all.find((x) => x.id === id);
    if (!r || !live(r)) return;
    r.key = fresh.key;
    r.did = fresh.did;
    r.tests = toldOff(fresh.tests, d.told, Date.now());
    r.lastJobId = started.id;
    r.turns += 1;
    r.checkFails = d.checkFails;
    r.errors = d.errors;
    note(r, `Turn ${r.turns}: ${d.why}.`);
  });
}

/** a reading of the plan this old is taken anew before the next message */
const PLAN_FRESH_MS = 30 * 60_000;
/** while it rests to spare the plan: how often the other machines' readings are looked at (a plan can start again early) */
const PLAN_LOOK_MS = 5 * 60_000;

/** Rule 278: has the plan passed what is this run's to use? null: there is room; undefined: this tool doesn't say. */
async function spentOf(run: AutopilotRun, keep: number, now: number, freshMs?: number): Promise<TurnFacts["spent"]> {
  const [{ planOf }, { pastShare, windowWords }] = await Promise.all([import("./planUse"), import("./planUseRules")]);
  const windows = await planOf((run.key ?? `${run.tool}:`).split(":")[0], freshMs);
  if (!windows.length) return undefined;
  const w = pastShare(windows, keep, now);
  return w ? { used: w.used, words: windowWords(w.label), resetsAt: w.resetsAt } : null;
}

/**
 * Rule 292: a turn can run for hours. What the session writes under FOR ME: between two steps is on the owner's list at once, not
 * when the turn ends; an answer given meanwhile goes with the next message, like any other.
 */
async function keepSoFar(run: AutopilotRun, job: import("./sessionActions").SessionJob, needs: typeof import("./needsYouRules")): Promise<void> {
  const fresh = ((await farOf(run.key, turnStart(job)))?.written ?? []).filter((x) => x.at > (run.heardAt ?? 0));
  const kept = fresh.flatMap((x) => harvestForMe(x.text)).map((text) => withWords(text, needs));
  const over = fresh.flatMap((x) => settledNumbers(x.text));
  const advice = fresh.flatMap((x) => adviceLines(x.text));
  const came = fresh.flatMap((x) => outcomeLines(x.text));
  const written = fresh.map((x) => x.text).join("\n");
  const [stands, looked] = [standingLines(written), triedLines(written)];
  if (!kept.length && !over.length && !advice.length && !came.length && !stands.length && !looked.tried.length && !looked.over.length && !looked.person.length) return;
  const now = Date.now();
  await mutate((all) => {
    const r = all.find((x) => x.id === run.id);
    if (!r || !live(r) || r.lastJobId !== job.id || (r.heardAt ?? 0) >= fresh.at(-1)!.at) return;
    r.forMe = mergeForMe(becameForMe(adviseForMe(settleForMe(r.forMe ?? [], over, now), advice), came), kept, r.turns, now, (i) => `f-${now.toString(36)}${i}`, toldOf(r), fellOff(r));
    r.standing = usedStanding(r.standing, stands, r.turns, now);
    r.tests = sortTests(r.tests, looked, now);
    r.heardAt = fresh.at(-1)!.at;
  });
}
/** a kept line that names the words it waits for gets them as buttons, like any other question (rule 263) */
const withWords = (text: string, needs: typeof import("./needsYouRules")): { text: string; say?: string[] } => {
  const say = needs.namedWords(text, true)?.say;
  return say?.length ? { text, say } : { text };
};

const testId = (i: number) => `t-${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 4)}`;

/** Rule 276: one step of a run that goes on until the owner stops it. */
async function stepUntil(
  run: AutopilotRun,
  job: import("./sessionActions").SessionJob | undefined,
  last: LastTurn | null,
  checks: CheckFacts,
  hand: Awaited<ReturnType<typeof ownersHand>>,
  o: { startJob: typeof import("./sessionActions").startJob; paused: boolean; needs: typeof import("./needsYouRules") },
): Promise<void> {
  const { needs } = o;
  const isLive = run.until!.live;
  const over = last?.status === "done";
  // after a rest, what the session said since (to the owner) counts, not the turn before it
  const since = run.rest && (hand.turn?.saidAt ?? 0) > run.rest.at ? hand.turn!.said : undefined;
  const reply = since ?? (over ? last.reply : undefined);
  const plain = withoutLists(reply);
  const kept = harvestForMe(reply).map((text) => withWords(text, needs));
  let asked: string | null = null;
  let own = false;
  let suggest: { prompt: string } | null = null;
  if (reply && !hand.busy) {
    // the Claude app's question card ends a turn too, and its words are in the tool, not in the reply (rule 68)
    const tool = hand.turn?.lastTool && hand.turn.ended ? needs.askFromTool(hand.turn.lastTool.name, hand.turn.lastTool.input) : null;
    const ask = tool && !needs.answeredByResult(tool.tool) ? tool : kept.length ? null : needs.asksOwner(plain, true, inTheForm(reply));
    if (ask) {
      asked = ask.text;
      own = (ask.reason === "question" || ask.reason === "approve") && !needs.cantUndo(ask.text) && (isLive || !needs.onlyOwners(ask.text));
      if (!own) kept.push({ text: ask.text, ...("say" in ask && ask.say?.length ? { say: ask.say } : {}) });
    } else {
      const offered = needs.suggestsNext(plain);
      if (offered && (!needs.ownersWord(offered) || (isLive && !needs.cantUndo(`${offered.text} ${offered.prompt}`)))) suggest = offered.prompt ? offered : null;
      // 'say "push the release now"' waits for the owner, who gets it as a button; the work goes on
      else if (offered?.say?.length) kept.push({ text: offered.text, say: offered.say });
    }
  }
  const signedOut = /^claude:/.test(run.key ?? `${run.tool}:`) ? await import("./standIn").then((m) => m.claudeOut()).catch(() => null) : null;
  const facts: TurnFacts = {
    paused: o.paused,
    owner: hand.owner,
    busy: hand.busy,
    signedOut: signedOut ? "This machine's Claude sign-in ran out. It goes on by itself once you have signed in again." : null,
    asked,
    own,
    suggest,
    worked: over && job ? await workedSince(run.key, (job.startedAt ?? job.createdAt) - SLACK_MS).catch(() => undefined) : undefined,
    resetsAt: last?.status === "error" ? (await import("./accountUsage")).parseClaudeLimit(last.error ?? "", last.finishedAt ?? Date.now()).resetsAt : undefined,
    answers: run.answers,
    late: await (await import("./sessionInbox")).answersLate(run.key ?? `${run.tool}:`, job ? turnStart(job) : 0).catch(() => false),
  };
  const now = Date.now();
  /** what is kept for the owner after this turn; the next message shows it to the session (rule 282) */
  const keptNow = (r: AutopilotRun, lost?: (x: ForMe) => void) => mergeForMe(becameForMe(adviseForMe(settleForMe((r.forMe ?? []).map(heard), settledNumbers(reply), now), adviceLines(reply)), outcomeLines(reply)), kept, r.turns, now, (i) => `f-${now.toString(36)}${i}`, toldOf(r), lost);
  // the words it waited for were said in the session itself; any other question stays until it is answered, left or settled
  const heard = (x: ForMe): ForMe => (!x.done && x.say?.some((w) => hand.turn?.owner.some((m) => saysIt(m.text, w))) ? { ...x, done: { at: now, how: "answered" } } : x);
  const shown = reply ? { ...run, forMe: keptNow(run), tests: sortTests(run.tests, triedLines(reply), now) } : run;
  let d = decide(shown, last, checks, now, facts);
  // how much of the plan is used matters only when a message would go now, or when it rests for that
  const keep = run.until!.keep ?? 0;
  const looks = d.action === "wait" && run.rest?.kind === "plan" && now - (planSeen.get(run.id) ?? 0) >= PLAN_LOOK_MS;
  if (keep > 0 && !run.go && now >= (run.free ?? 0) && (d.action === "nudge" || looks)) {
    planSeen.set(run.id, now);
    facts.spent = await spentOf(run, keep, now, d.action === "nudge" ? PLAN_FRESH_MS : undefined).catch(() => undefined);
    if (facts.spent !== undefined) d = decide(shown, last, checks, now, facts);
  }
  // rule 326: where the tester goes through what was built, it is asked for things for a tester
  const app = d.action === "nudge" ? (await (await import("./tester")).tryingOf(run).catch(() => null))?.app : undefined;
  if (app && !app.after) d = decide({ ...shown, tester: true }, last, checks, now, facts);

  if (d.action === "wait") {
    if (job && last?.status === "running") await keepSoFar(run, job, needs).catch((e: Error) => console.error(`[mission-control] autopilot, a turn's questions: ${e.message}`));
    const held = o.paused || Boolean(run.rest);
    if (held !== (run.state === "held"))
      await mutate((all) => {
        const r = all.find((x) => x.id === run.id);
        if (!r || !live(r)) return;
        r.state = held ? "held" : "running";
        if (o.paused || !r.rest) note(r, held ? "Held: the fleet is paused." : "Carrying on: the fleet is no longer paused.");
      });
    return;
  }

  /** the session the last message landed in: the same one, or the one a new run started */
  const landed = job?.status === "done" && /^[a-z]+:[\w-]{6,80}$/.test(job.resultKey ?? "") ? job.resultKey : undefined;
  const made = over && job && since === undefined ? didParts((await farOf(landed ?? run.key, turnStart(job)))?.steps) : {};
  /** what the turn that just ended left behind */
  const harvest = (r: AutopilotRun) => {
    if (landed) r.key = landed;
    r.forMe = (r.forMe ?? []).map(heard);
    if (!reply) return;
    const gone = triedLines(reply);
    const had = r.tests.length;
    r.tests = sortTests(r.tests, gone, now);
    if (r.tests.length < had) note(r, `It says ${counted(had - r.tests.length, "thing")} to try ${had - r.tests.length === 1 ? "is" : "are"} out of date.`);
    r.tests = mergeTests(r.tests, harvestTests(reply), r.turns, now, testId);
    r.standing = usedStanding(r.standing, standingLines(reply), r.turns, now);
    const over = settledNumbers(reply).filter((n) => r.forMe?.some((x) => x.n === n && !x.done));
    if (over.length) note(r, `It says this is settled: ${r.forMe!.filter((x) => x.n && over.includes(x.n)).map((x) => x.text.slice(0, 80)).join(" · ")}`);
    r.forMe = keptNow(r, fellOff(r));
    const text = needs.opening(plain, 300);
    if (text) r.last = { at: last?.finishedAt ?? now, text };
    const did = since === undefined && facts.worked !== false ? didLine(plain) : undefined;
    if (did) r.did = addDid(r.did ?? [], { turn: r.turns, at: last?.finishedAt ?? now, text: did, ...made });
  };

  if (d.action === "stop") {
    await mutate((all) => {
      const r = all.find((x) => x.id === run.id);
      if (r) harvest(r);
    });
    await finish(run.id, d.state, d.why);
    return;
  }
  if (d.action === "rest") {
    await mutate((all) => {
      const r = all.find((x) => x.id === run.id);
      if (!r || !live(r)) return;
      harvest(r);
      Object.assign(r, { state: "held", rest: d.rest, checkFails: d.checkFails, errors: d.errors, idle: d.idle, go: undefined });
      note(r, d.rest.kind === "you" ? `Waits for you: ${d.rest.why}` : `Rests: ${d.rest.why}`);
    });
    return;
  }

  if (over && (run.answers ?? []).some((x) => x.handed) && now - (last.finishedAt ?? 0) < HANDED_MS) return;

  // the next message. Written down first: a stop that comes meanwhile takes it back
  const key = landed ?? run.key;
  const jobId = (await import("./sessionActions")).newJobId();
  const mine = await mutate((all) => {
    const r = all.find((x) => x.id === run.id);
    if (!r || !live(r) || r.lastJobId !== run.lastJobId) return false;
    // one of the answers in this message was taken back, changed or read meanwhile: the next look writes it anew
    const stands = new Set((r.answers ?? []).map(sameAnswer));
    if ((facts.answers ?? []).some((x) => !stands.has(sameAnswer(x)))) return false;
    // likewise something it is told doesn't work, and somebody has just said it does
    if (d.told?.some((id) => r.tests.find((t) => t.id === id)?.status !== "failed")) return false;
    harvest(r);
    r.tests = toldOff(r.tests, d.told, now);
    if (d.looked) r.tests = r.tests.map((t) => ((l) => (l ? { ...t, no: l.no } : t))(d.looked!.find((l) => l.id === t.id)));
    // an answer given while this was being worked out goes with the next one
    const passed = new Set((facts.answers ?? []).map((x) => `${x.q}\n${x.a}`));
    r.answers = (r.answers ?? []).filter((x) => !passed.has(`${x.q}\n${x.a}`));
    got(r, facts.answers ?? [], now);
    Object.assign(r, { state: "running", rest: undefined, go: undefined, say: undefined, told: undefined, key, lastJobId: jobId, turns: r.turns + 1, checkFails: d.checkFails, errors: d.errors, idle: d.idle ?? 0, forMe: askedForAdvice(r.forMe ?? []) });
    note(r, `Turn ${r.turns}: ${d.why}.`);
    return true;
  });
  if (!mine) return;
  try {
    await o.startJob({
      id: jobId,
      ...(key ? { mode: "reply" as const, key, fork: false, same: true, whenFree: true } : { mode: "new" as const, folder: run.folder, tool: run.tool as never }),
      prompt: d.prompt,
      access: "edit",
      origin: "autopilot",
      noFallback: true, // at a plan limit it rests until the reset; another tool wouldn't know what was agreed on
      ...(run.permitAuto ? { permit: "auto" as const } : {}),
    });
  } catch (e) {
    const why = (e as Error).message;
    await mutate((all) => {
      const r = all.find((x) => x.id === run.id);
      if (!r || !live(r)) return;
      r.lastJobId = job?.id;
      r.turns -= 1;
      r.errors = run.errors + 1;
      const you = r.errors >= 5;
      r.state = "held";
      r.rest = { kind: you ? "you" : "trouble", at: Date.now(), why: `The next message couldn't be sent: ${why.slice(0, 200)}`, ...(you ? {} : { until: Date.now() + 5 * 60_000 }) };
      r.answers = [...(run.answers ?? []), ...(r.answers ?? [])];
      const back = new Set((run.answers ?? []).map((x) => x.item));
      for (const x of r.forMe ?? []) if (x.done && back.has(x.id)) delete x.done.got;
      if (!r.lastJobId && run.say) r.say = run.say;
      note(r, `Rests: ${r.rest.why}`);
    });
  }
}

async function finish(id: string, state: Exclude<RunState, "running" | "held">, why: string, ask?: import("./needsYouRules").AskReason): Promise<void> {
  const r = await mutate((all) => {
    const x = all.find((y) => y.id === id);
    if (!x || !live(x)) return null;
    x.state = state;
    x.why = why;
    x.endedAt = Date.now();
    note(x, state === "done" ? `Done: ${why}` : state === "needs-you" ? `Needs you: ${why}` : `Stopped: ${why}`);
    return { ...x };
  });
  // stopped by the owner's own hand: they know
  if (!r?.key || (r.until && state === "stopped")) return;
  const open = r.tests.filter((t) => t.status === "open").length;
  const tests = open ? ` ${open} thing${open === 1 ? "" : "s"} to test on its list (Workbench → Autopilot).` : "";
  const msg = state === "done" ? `Autopilot finished after ${counted(r.turns, "turn")}: ${why}${tests}` : state === "needs-you" ? `Autopilot needs you (turn ${r.turns}): ${why}${tests}` : `Autopilot stopped after ${counted(r.turns, "turn")}: ${why}${tests}`;
  await (await import("./sessionEvents")).recordSessionNote({ key: r.key, cwd: r.folder, message: msg, needsYou: state !== "done", ask: ask ?? "action" });
}

/** Board count: live runs on this machine and open tests (rule 155). */
export async function autopilotSummary(): Promise<{ running: number; open: number; runs: { folder: string; state: RunState; turns: number; open: number; key?: string }[] }> {
  const runs = (await readRuns()).filter((r) => live(r) || (r.endedAt && Date.now() - r.endedAt < 7 * 86_400_000));
  return {
    running: runs.filter(live).length,
    open: runs.reduce((n, r) => n + r.tests.filter((t) => t.status === "open").length, 0),
    runs: runs.map((r) => ({ folder: r.folder, state: r.state, turns: r.turns, open: r.tests.filter((t) => t.status === "open").length, key: r.key })),
  };
}
