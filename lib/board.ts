/**
 * The live board (/city, rule 49): everything the fleet is doing or waiting on, as ONE list, whatever page
 * it belongs to — Work tasks, LevelUp hand-offs, session jobs, runs, missions, approvals, AI permission
 * prompts, Talos / JARVIS confirm cards. Each item is in one of five states (waiting on you, pending,
 * running, done, failed), names the machine and engine it is on, and carries the buttons that settle it
 * (each a plain call to the API that page already uses, so the board adds no new powers).
 * Built from the fleet snapshot (lib/fleetSnapshot.ts) plus this machine's finished jobs and cards.
 */

import fs from "fs";
import { toolLabel } from "./sessionTools";
import os from "os";
import fsp from "fs/promises";
import path from "path";
import { sessionHref } from "./sessionAddress";
import { vaultAvailable, vaultInfo } from "./vault";
import { ownerWords } from "./frontDoorRules";
import { cleanGoing, shortGoing, type GoingTold } from "./keepGoingRules";
import { stuckForOwner } from "./hubFollowRules";
import { isSelfTestJob } from "./selfTestRules";
import { handedOver, settleHanded, type HandedJob } from "./liveReplyRules";
import { CODEX_CARD_RE } from "./codexSignInRules";
import { actionsFor, answerOptions, ASK_LABEL, checkFixPrompt, opening } from "./needsYouRules";
import type { SessionEvent } from "./sessionEvents";
import { holdsUp, unsnoozed } from "./snoozeRules";
import { isOn, openAsks, pilotItems, type AskPart, type PilotView } from "./autopilotViewRules";
import { deadlineOf, dueOn } from "./deadlineRules";
import { cutWords } from "./plainAlertRules";
import { againBody, askedAgain, askedSince, cardAsk, cardCanRetry, cardStands, cardView, pressUntil, changeItHref, nothingDone, type FullText } from "./cardRules";
import { missedCards } from "./missedRules";
import type { NetWaits } from "./netWaitsRules";
import { readStoredSync, replaceFile } from "./safeWrite";

type Any = any;

/** A Work task the owner no longer wants: Work's own "dismissed" (Work → show dismissed brings it back). */
const workDismiss = (id: string): BoardAction => ({ label: "Dismiss", method: "POST", path: "/api/work", body: { action: "update", id, status: "dismissed" } });

// ─── dismissed failures: a failed item the owner has seen leaves the board on every machine ───
const dismissedFile = () => path.join(vaultInfo().base, "Cluster", "board-dismissed.json");
const DISMISS_KEEP_MS = 14 * 24 * 3600e3;
export function readDismissed(): Record<string, number> {
  try {
    const j = readStoredSync(dismissedFile());
    return j && typeof j.ids === "object" && j.ids ? j.ids : {};
  } catch {
    return {};
  }
}
/** Take failed items, and sessions waiting on the owner, off the board (on every machine, through the vault). Nothing else is changed. */
export async function dismissItems(ids: string[]): Promise<number> {
  const clean = ids.filter((x) => typeof x === "string" && /^[\w:.@|-]{1,200}$/.test(x)).slice(0, 200);
  if (!clean.length) return 0;
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  const now = Date.now();
  const ids2 = Object.fromEntries(Object.entries(readDismissed()).filter(([, t]) => now - t < DISMISS_KEEP_MS));
  for (const id of clean) ids2[id] = now;
  const f = dismissedFile();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify({ v: 1, ids: ids2 })); // OneDrive may hold it for a moment (rule 24)
  return clean.length;
}

/** snoozed: put off by the owner until a time of their choosing (rule 275); for anybody else it waits as before */
export type BoardState = "waiting" | "snoozed" | "pending" | "running" | "done" | "failed";
export interface BoardAction { label: string; style?: "primary" | "danger"; method: "POST" | "PATCH"; path: string; body: Record<string, unknown>; /** what to say once it worked, instead of "<label>: done." */ said?: string; /** rule 350: seldom pressed, so the Inbox's card keeps it behind "more" */ rest?: true }
export interface BoardItem {
  id: string;
  kind: "work" | "levelup" | "job" | "run" | "mission" | "approval" | "permission" | "card" | "session" | "fleet" | "agent" | "report";
  kindLabel: string;
  title: string;
  detail?: string;
  state: BoardState;
  /** the machine it is on (label), when it is on one */
  machine?: string;
  engine?: string;
  area?: string | null;
  at?: number;
  href?: string;
  /** what the card's link says when it leads to the button that settles it (default "Open") */
  hrefLabel?: string;
  /** rule 356: a sign-in's state in a few words, for its row when several machines need the same one */
  signIn?: { soon?: true; says: string };
  /** rule 328: another place it leads to: "Make a rule" for an email */
  also?: { label: string; href: string };
  /** rule 247: words drafted to go out in the owner's name: the Inbox's card opens the whole draft (lib/draftRules.ts) */
  draft?: string;
  actions?: BoardAction[];
  /** the session it is about, when a reply to it would settle it (the Inbox's quick reply) */
  sessionKey?: string;
  /** it waits in the middle of its turn: only its own window can answer (no reply box; rule 68) */
  windowOnly?: boolean;
  /** …and no message can be sent there from here (rule 361) */
  onlyThere?: boolean;
  /** …although its turn is over: auto mode refused its last step and the window asks about it (rule 284) */
  stopped?: boolean;
  /** a session's question: when the owner last wrote to it (rule 251), and that it was told to keep going (rule 250) */
  wroteAt?: number;
  /** …and when they last wrote in its own window, unless their last words went through Daedalus (rule 259) */
  hereAt?: number;
  going?: GoingTold;
  /** a reply or new session: what was asked, and (when done) the start of the answer */
  asked?: string;
  answer?: string;
  /** rule 249: words to read whole before a button is pressed: a card's message, or what was asked and didn't finish */
  words?: FullText;
  /** one line for several machines (rule 241): their names */
  machines?: string[];
  /** rule 147: its own agent already notified the owner (the Inbox's push skips it) */
  told?: boolean;
  /** rule 275: until when it is put off, and what it was; and when it came back from a snooze, for a day */
  snooze?: { until: number; was: BoardState };
  back?: number;
  /** what it is about, when its id changes while it stays the same thing (a draft written again): a snooze goes along */
  about?: string;
  /** it can't be answered after this moment: no snooze lasts longer */
  stands?: number;
  /** rule 310: one card for several steps a session was refused, each with the id its buttons send */
  steps?: { id: string; what: string; full?: string; at?: number }[];
  /** …and the ids they would have as cards of their own: told before, the card is no news */
  same?: string[];
  /** what it warns of happens then: a snooze is over before it */
  ends?: number;
  /** `ends` is the first moment it may be, not the last (rule 346) */
  endsFirst?: boolean;
  /** rule 380: something stands still, or fails, until it is answered, or its time is within a day (`holdsUp`) */
  holds?: boolean;
  /** rule 301: on the page only, one at a time: this is one question of a card that holds several */
  part?: AskPart;
  /** rule 299: it has to be answered by then; `soon`: within a day; `remind`: the phone is told once more, once for each `at` */
  due?: number;
  soon?: boolean;
  remind?: { at: number; lead: string; text: string };
  /** rule 276: the Autopilot run it is about, with what it keeps for the owner */
  pilot?: PilotView;
}
export interface Board {
  at: number;
  items: BoardItem[];
  counts: Record<BoardState, number>;
  machines: { host: string; label: string; online: boolean; noSync?: boolean; master: boolean; cpu?: number; mem?: number; version?: string | null }[];
  /** the owner's own to-dos in Work (not on the board: they aren't the fleet's) */
  yours: number;
  notes: string[];
  /** GET /api/board only (rule 241): what stands behind the shorter Done list */
  folded?: { updates: number; lines: number; looks: number };
  /** GET /api/board only, the owner's (rule 382): what waits on them in the other networks they manage, in numbers */
  elsewhere?: NetWaits[];
}

const DAY = 24 * 3600e3;
const engineName = (t?: string) => (t === "claude" ? "Claude Code" : t === "glm" ? "GLM (Claude Code)" : t === "pi" ? "Pi (Qwen 4)" : t === "codex" ? "Codex" : t === "hermes" ? "Hermes" : t === "acp" ? "ACP agent" : t === "local" ? "Local model" : t ? toolLabel(t) : undefined);
const machineOf = (who?: string) => (who && who.includes(" · ") ? who.split(" · ")[0] : undefined);
const engineOf = (who?: string) => (who && who.includes(" · ") ? who.split(" · ")[1] : undefined);

/**
 * What a finished session offers to do next (rule 68), never a wait. "Do it" (rule 262) sends the words on the card, which
 * is what the owner would have typed; not when the session has gone on since (`answers`, rule 242). A reply that names the
 * words itself ('Say "push the release now"') has those on its buttons, exactly; ones that are the owner's to type have none
 * and start the reply box (rule 263).
 */
export function offerItem(e: SessionEvent): BoardItem | null {
  if (!e.suggest) return null;
  const going = cleanGoing(e.going);
  const { text, prompt } = e.suggest;
  const say = Array.isArray(e.suggest.say) ? answerOptions(e.suggest.say) : null;
  const send = (label: string, words: string): BoardAction => ({ label, style: "primary", method: "POST", path: "/api/hub/sessions", said: `Sent "${words}". The session goes on with it.`, body: { action: "reply", key: e.key, prompt: words, answers: e.ts, access: "edit", fork: false, same: true, whenFree: true } });
  return {
    id: `next:${e.id}`,
    kind: "session",
    kindLabel: "Suggested next",
    title: e.title,
    detail: say ? text : prompt,
    state: "done",
    machine: e.hostLabel,
    engine: engineName(e.tool),
    at: e.ts,
    sessionKey: e.key,
    ...(going ? { going } : {}),
    href: sessionHref(e.key, prompt),
    actions: [
      ...(say ? say.map((w) => send(w, w)) : [send("Do it", prompt)]),
      { label: "Dismiss", method: "POST", path: "/api/board", body: { action: "dismiss", ids: [`next:${e.id}`] } },
    ],
  };
}

/** A session waiting on the owner, as its card (rule 68). Also made by itself for an alert's tap (rule 258, lib/asked.ts). */
export function sessionItem(n: SessionEvent): BoardItem {
  const checked = n.ask === "check";
  return {
    id: `needs:${n.id}`,
    kind: "session",
    kindLabel: checked && /^The tester found/.test(n.message ?? "") ? "The tester found a problem" : n.ask ? ASK_LABEL[n.ask] : "Session needs you",
    title: n.title,
    detail: n.message || undefined,
    state: "waiting",
    machine: n.hostLabel,
    engine: engineName(n.tool),
    at: n.ts,
    sessionKey: n.key,
    // a card from the middle of a turn doesn't say it: its next one is another step to allow, never the same again
    ...(typeof n.turnMs === "number" && (n.windowOnly !== true || n.stopped === true || n.onlyThere === true) ? { wroteAt: n.ts - n.turnMs } : {}),
    ...(cleanGoing(n.going) ? { going: cleanGoing(n.going) } : {}),
    ...(n.windowOnly === true ? { windowOnly: true } : {}),
    ...(n.stopped === true ? { stopped: true } : {}),
    ...(n.onlyThere === true ? { onlyThere: true } : {}),
    href: checked && n.cwd ? `/workbench?folder=${encodeURIComponent(n.cwd)}&host=${encodeURIComponent(n.host)}&session=${encodeURIComponent(n.key)}` : sessionHref(n.key),
    actions: [
      ...(checked ? [{ label: "Ask it to fix this", style: "primary" as const, method: "POST" as const, path: "/api/hub/sessions", body: { action: "reply", key: n.key, prompt: checkFixPrompt(n.message), access: "edit", fork: false, same: true, whenFree: true } }] : []),
      ...(n.ask && !checked && n.windowOnly !== true ? answerOptions(n.options) : []).map((o) => ({ label: o, style: "primary" as const, method: "POST" as const, path: "/api/hub/sessions", said: `Sent "${o}". The session carries on with your answer.`, body: { action: "reply", key: n.key, prompt: o, answers: n.ts, access: "edit", fork: false, same: true, whenFree: true } })),
      { label: "Dismiss", method: "POST", path: "/api/board", body: { action: "dismiss", ids: [`needs:${n.id}`] } },
    ],
  };
}

export async function buildBoard(): Promise<Board> {
  // Rule 265: whatever asks another machine or reads a lot starts here, side by side; below, each is awaited where its items
  // belong, inside the same try as before. One after another, a build took the sum of everybody's slowest answer (23 s once).
  const early = <T,>(f: () => Promise<T>): Promise<T> => {
    const p = f();
    p.catch(() => {}); // said where it is awaited
    return p;
  };
  const snapP = early(async () => (await import("./fleetSnapshot")).buildSnapshot({ quick: true }));
  const quietP = early(async () => (await import("./quietWatch")).quietNow());
  const machinesP = early(async () => (await import("./sessionShare")).mergeRemoteSessions([]));
  const signInsP = early(async () => (await import("./signIns")).signInsHere());
  const eventsP = early(async () => (await import("./fleetLive")).fleetEvents());
  const reportsP = early(async () => (await import("./projectReports")).allRecentReports(80));
  const jobsP = early(async () => settledReplies<Any>(await (await import("./sessionActions")).listJobs()));
  const stuckP = early(async () => (await import("./stuckRequests")).stuckFleet());
  const cardsP = early(async () => (await import("./talos")).recentCards(60));
  const agentsP = early(async () => (await import("./agentWaiting")).agentWaitingItems());
  const pilotsP = early(async () => (await import("./autopilotFleet")).pilotsFleet());
  // rule 275: what is snoozed stays on the list however old it gets
  const { readSnoozes, snoozedBoard, snoozeHolds } = await import("./snooze");
  const snoozes = readSnoozes();

  const snap: Any = await snapP;
  const items: BoardItem[] = [];
  const notes: string[] = [];
  let yours = 0;

  for (const w of snap.work ?? []) {
    yours += w.byWho?.you ?? 0;
    for (const t of w.levelupWaitingApproval ?? [])
      items.push({ id: `work:${t.id}`, kind: "levelup", kindLabel: "LevelUp hand-off", title: t.title, detail: `Plan: ${t.who}. Approve to start it.`, state: "waiting", holds: true, machine: machineOf(t.who), engine: engineOf(t.who), area: t.area, href: "/work", actions: [{ label: "Approve", style: "primary", method: "POST", path: "/api/work", body: { action: "approve", id: t.id } }] });
    for (const t of w.review ?? [])
      items.push({ id: `work:${t.id}`, kind: t.source === "levelup" ? "levelup" : "work", kindLabel: t.source === "levelup" ? "LevelUp hand-off" : "Work task", title: t.title, detail: `${t.who} finished: review the result${t.source === "levelup" ? " (accept or send back in LevelUp, or here)" : ""}.`, state: "waiting", machine: machineOf(t.who), engine: engineOf(t.who), area: t.area, href: "/work", actions: [{ label: "Accept", style: "primary", method: "POST", path: "/api/work", body: { action: "update", id: t.id, status: "done" } }, workDismiss(t.id)] });
    for (const t of w.doing ?? []) items.push({ id: `work:${t.id}`, kind: t.source === "levelup" ? "levelup" : "work", kindLabel: t.source === "levelup" ? "LevelUp hand-off" : "Work task", title: t.title, detail: t.repo && t.repo !== "levelup" ? t.repo : undefined, state: "running", machine: machineOf(t.who), engine: engineOf(t.who), area: t.area, href: "/work" });
    for (const t of w.fleetReady ?? []) items.push({ id: `work:${t.id}`, kind: "work", kindLabel: "Work task", title: t.title, detail: `${t.repo} · assigned, not started`, state: "pending", machine: machineOf(t.who), engine: engineOf(t.who), area: t.area, href: "/work", actions: [{ label: "Start", style: "primary", method: "POST", path: "/api/work", body: { action: "start", id: t.id } }, workDismiss(t.id)] });
  }

  // rule 95: nothing is master, so schedules, notifications and Telegram are stopped
  const gap = await import("./masterWatch").then((m) => m.currentGap()).catch(() => null);
  if (gap) {
    const { gapText } = await import("./masterWatchRules");
    const t = gapText(gap);
    items.push({ id: `fleet:no-master:${gap.since}`, kind: "fleet", kindLabel: "Fleet", title: t.title, detail: t.body, state: "waiting", href: "/fleet", at: gap.since || undefined });
  }

  // rule 167: the day's self-test failed (the owner was told once; it stays here until the next run passes or it is dismissed)
  try {
    const { readSelfTest } = await import("./selfTest");
    const { failureNote } = await import("./selfTestRules");
    const last = readSelfTest().last;
    const note = last ? failureNote(last) : null;
    // rule 356: a run that failed only where Claude is signed out is that machine's "Sign in again" card, not a second one
    if (last && note && !last.quiet && !last.waits) items.push({ id: `fleet:selftest:${last.id}`, kind: "fleet", kindLabel: "Self-test", title: note.title, detail: note.body.replace(/\n/g, " · "), state: "failed", href: "/selftest", at: last.finishedAt ?? last.startedAt });
  } catch {
    /* no vault: nothing to say */
  }

  // rule 100: a watched machine went quiet and hasn't come back
  for (const q of await quietP.catch(() => []))
    items.push({ id: `fleet:quiet:${q.host}:${q.since}`, kind: "fleet", kindLabel: "Fleet", title: q.text.title, detail: q.text.body, state: "waiting", machine: q.label, href: "/fleet", at: q.since });

  // rule 72: a Hermes Bot's Google AI Ultra sign-in ends soon or has run out, on any machine (7 days, never renewed by
  // itself). The card leads to the button that renews it (rule 222); an older version there has none: the command.
  try {
    const now = Date.now();
    const [{ hermesBots }, { signInText, signInSays, usesUltra, botEnds }, { readConfig }, { SIGNIN_CONTROLS }] = await Promise.all([import("./hermesBots"), import("./hermesSignInRules"), import("./cluster"), import("./controlRules")]);
    const mine = (await readConfig().catch(() => null))?.label || os.hostname();
    const { remote } = await machinesP;
    const places: { host: string; label: string; button: boolean; bots: { name: string; provider?: string; model?: string; signIn?: Parameters<typeof signInText>[2] }[] }[] = [
      { host: os.hostname(), label: mine, button: true, bots: hermesBots() },
      ...remote.filter((m) => !m.stale).map((m) => ({ host: m.host, label: m.label, button: (m.controls ?? 0) >= SIGNIN_CONTROLS, bots: m.hermesBots ?? [] })),
    ];
    for (const p of places)
      for (const b of p.bots) {
        if (b.name === "default" || !usesUltra(b)) continue;
        const t = signInText(b.name, p.label, b.signIn, now, p.button ? "button" : "command");
        if (t) items.push({ id: `fleet:ultra:${p.host}:${b.name}:${b.signIn?.state}:${b.signIn?.since ?? 0}`, kind: "fleet", kindLabel: "Sign in again", title: t.title, detail: t.body, signIn: signInSays(b.name, b.signIn, now), state: "waiting", machine: p.label, ...(p.button ? { href: `/settings?signin=${encodeURIComponent(`${p.host}/${b.name}`)}`, hrefLabel: "Sign in again" } : { href: "/work" }), at: b.signIn?.since ?? b.signIn?.at, ...botEnds(b.signIn, now) });
      }
  } catch (e) {
    notes.push(`hermes sign-in: ${(e as Error).message}`);
  }

  // rule 200: a machine whose Claude Code sign-in ran out or ends in days, here and on the networks this one manages (the
  // owner's Inbox, and so the phone). The card leads to the button that signs it in from any browser (rule 256): on this
  // network's Settings, or through the web front on the other network's. An older version there has none: the command.
  try {
    const now = Date.now();
    const [{ signInsElsewhere }, { cardText, cardSays, cardId, cardEnds }, { claudeLink }] = await Promise.all([import("./signIns"), import("./signInRules"), import("./claudeSignInRules")]);
    const front = (await import("./webFront").then((m) => m.readFront()).catch(() => null))?.url;
    for (const m of (await signInsP).machines) {
      const t = cardText(m, null, now);
      items.push({ id: cardId(m, null), kind: "fleet", kindLabel: "Sign in again", title: t.title, detail: t.body, signIn: cardSays(m, now), state: "waiting", machine: m.label, ...(m.button ? { href: claudeLink(m.host), hrefLabel: "Sign in again" } : { href: "/command" }), at: m.since ?? m.checkedAt, ...cardEnds(m) });
    }
    for (const n of signInsElsewhere())
      for (const m of n.machines) {
        // the button is on THEIR Settings, which this browser reaches through the web front only
        const there = m.button && front ? claudeLink(m.host, { front, env: n.id }) : null;
        const t = cardText(there ? m : { ...m, button: undefined }, n.name, now);
        items.push({ id: cardId(m, n.id), kind: "fleet", kindLabel: "Sign in again", title: t.title, detail: t.body, signIn: cardSays(m, now), state: "waiting", machine: `${m.label} (${n.name})`, ...(there ? { href: there, hrefLabel: "Sign in again" } : { href: "/environments" }), at: m.since ?? m.checkedAt, ...cardEnds(m) });
      }
  } catch (e) {
    notes.push(`claude sign-in: ${(e as Error).message}`);
  }

  // rule 267: a machine whose Codex worked and doesn't now. Other tools take its work, so it rings no phone (`told`), and it
  // can be put away: not every machine needs Codex.
  try {
    const now = Date.now();
    const [{ signInsElsewhere }, { codexCard, codexSays, codexLink }] = await Promise.all([import("./signIns"), import("./codexSignInRules")]);
    const front = (await import("./webFront").then((m) => m.readFront()).catch(() => null))?.url;
    const add = (m: Parameters<typeof codexCard>[0], net: { id: string; name: string } | null, href: string | null) => {
      const c = codexCard(href ? m : { ...m, button: undefined }, net, now);
      items.push({ id: c.id, kind: "fleet", kindLabel: "Sign in again", title: c.title, detail: c.body, signIn: codexSays(m, now), state: "waiting", told: true, machine: net ? `${m.label} (${net.name})` : m.label, ...(href ? { href, hrefLabel: "Sign in again" } : { href: net ? "/environments" : "/command" }), at: m.since ?? m.at, actions: [{ label: "Not needed there", method: "POST", path: "/api/board", body: { action: "dismiss", ids: [c.id] } }] });
    };
    for (const m of (await signInsP).codex) add(m, null, m.button ? codexLink(m.host) : null);
    for (const n of signInsElsewhere()) for (const m of n.codex) add(m, n, m.button && front ? codexLink(m.host, { front, env: n.id }) : null);
  } catch (e) {
    notes.push(`codex sign-in: ${(e as Error).message}`);
  }

  // rule 118: a machine strained by Claude sessions, with idle ones the owner can close in one tap
  try {
    const now = Date.now();
    const [{ clusterStatus }, { overloadItem, cleanIdle }, { MEM_WARN }] = await Promise.all([import("./cluster"), import("./claudeLoadRules"), import("./runPlacement")]);
    for (const n of (await clusterStatus()).nodes) {
      const l = n.load;
      if (!n.online || !l || !l.at || now - l.at > 5 * 60_000) continue;
      const claude = (l.top ?? []).find((x) => /^claude(\.exe)?$/i.test(x?.name ?? ""));
      const idle = cleanIdle(l.idleClaude) ?? [];
      if (!claude || !idle.length) continue;
      const label = n.label || n.host;
      const o = overloadItem({ label, processes: claude.count, gb: claude.gb, memTotalGb: l.memTotalGb, cpu: l.cpu, pressure: typeof l.commitUsed === "number" ? l.commitUsed : l.memUsed, memWarn: MEM_WARN, idle, now });
      if (o) items.push({ id: `fleet:claude-load:${n.host}${l.slowBy?.since ? `:${l.slowBy.since}` : ""}`, about: `fleet:claude-load:${n.host}`, kind: "fleet", kindLabel: "Too many sessions", title: o.title, detail: o.detail, state: "waiting", machine: label, href: "/command", at: idle[0]?.since, actions: [{ label: o.button, style: "primary", method: "POST", path: "/api/hub/sessions", body: { action: "close-idle", host: n.host, ids: o.ids } }] });
    }
  } catch (e) {
    notes.push(`claude load: ${(e as Error).message}`);
  }

  // rule 332: a machine short of memory, and projects' test servers that hold much of it
  try {
    const now = Date.now();
    const [{ clusterStatus }, { memoryCard, cleanServers }] = await Promise.all([import("./cluster"), import("./testServerRules")]);
    for (const n of (await clusterStatus()).nodes) {
      const l = n.load;
      if (!n.online || !l?.at || !l.shortSince || now - l.at > 5 * 60_000) continue;
      const label = n.label || n.host;
      const c = memoryCard({ label, pressure: typeof l.commitUsed === "number" ? l.commitUsed : l.memUsed, limitGb: l.commitLimitGb ?? l.memTotalGb, since: l.shortSince, servers: cleanServers(l.servers), now });
      if (c) items.push({ id: `fleet:memory:${n.host}:${l.shortSince}${c.quiet ? "" : ":full"}`, kind: "fleet", kindLabel: "Short of memory", title: c.title, detail: c.detail, state: "waiting", ...(c.quiet ? { told: true } : {}), machine: label, href: "/fleet", at: l.shortSince, actions: c.stop.map((s) => ({ label: c.stop.length > 1 ? `Stop “${s.project}”` : "Stop that test server", ...(s === c.stop[0] ? { style: "primary" as const } : {}), method: "POST" as const, path: "/api/hub/sessions", body: { action: "stop-server", host: n.host, server: { pid: s.pid, born: s.born } } })) });
    }
  } catch (e) {
    notes.push(`memory: ${(e as Error).message}`);
  }

  for (const a of snap.approvals ?? [])
    items.push({ id: `approval:${a.id}`, kind: "approval", kindLabel: "Mission approval", title: a.what || "A mission wants to start", detail: `Asked by ${a.source}, ${a.ageMinutes} min ago`, state: "waiting", href: "/overview", actions: [{ label: "Approve", style: "primary", method: "PATCH", path: "/api/approvals", body: { id: a.id, approve: true } }, { label: "Reject", style: "danger", method: "PATCH", path: "/api/approvals", body: { id: a.id, approve: false } }] });
  for (const p of snap.permissionPrompts ?? [])
    items.push({ id: `perm:${p.host}:${p.id}`, kind: "permission", kindLabel: "AI asks permission", title: p.what || "Permission request", detail: [p.project ? `In ${p.project}` : "", p.session ? `asked by “${p.session}”` : ""].filter(Boolean).join(", ").replace(/^a/, "A") || undefined, ...(p.full ? { words: { label: "All of it", text: p.full, quiet: true } } : {}), state: "waiting", machine: p.machine, at: p.at, ...(p.ends ? { stands: p.ends } : {}), href: p.key ? sessionHref(p.key) : undefined, engine: engineName(p.tool), actions: [{ label: "Allow", style: "primary", method: "POST", path: "/api/hub/permissions", body: { action: "decide", host: p.host, id: p.id, behavior: "allow" } }, ...(p.always ? [{ label: "Always allow", method: "POST" as const, path: "/api/hub/permissions", body: { action: "decide", host: p.host, id: p.id, behavior: "allow", always: true } }] : []), { label: "Deny", style: "danger", method: "POST", path: "/api/hub/permissions", body: { action: "decide", host: p.host, id: p.id, behavior: "deny" } }] });
  // a step one of the app's own runs asked for and nobody answered in time (it was refused): still approvable (rule 86), all of one
  // session's on one card (rule 310)
  for (const m of missedCards(snap.missedPermissions ?? [], Date.now()))
    items.push({ id: m.id, kind: "permission", kindLabel: "Missed approval", title: m.title, detail: m.detail, ...(m.full ? { words: { label: "All of it", text: m.full, quiet: true } } : {}), state: "waiting", machine: m.machine, at: m.at, stands: m.stands, about: m.about, steps: m.steps, same: m.same, sessionKey: m.key, href: m.key ? sessionHref(m.key) : undefined, actions: [{ label: m.approve, style: "primary", method: "POST", path: "/api/hub/permissions", body: { action: "revive", ...m.target } }, { label: m.dismiss, method: "POST", path: "/api/hub/permissions", body: { action: "forget", ...m.target } }] });

  // sessions waiting on the owner: a reply that ended by asking them to sign in / approve / answer / do something
  // (rule 68), or a Claude notification that isn't a permission prompt (those are listed above)
  try {
    // a permission notice is skipped only when its Allow/Deny prompt is listed above: the Claude app's own cards
    // ("Claude needs your permission to use Propose Branch") never reach the permission hook, and were lost (2026-12-02)
    const permHosts = new Set((snap.permissionPrompts ?? []).map((p: { host?: string }) => String(p.host ?? "").toLowerCase()));
    const ev = await eventsP;
    // a wait the owner has just answered from here leaves at once (a mid-turn card can't be answered by a reply)
    const { answeredSince, wroteHere } = await import("./inboxRules");
    const sent: Any[] = await (await import("./sessionActions")).listJobs().catch(() => []);
    // put on Autopilot since: the question it was started under has its answer, wherever that session runs (rule 276)
    const piloted = new Map((await pilotsP.catch(() => [])).filter((p) => isOn(p) && p.key).map((p) => [p.key!, p.startedAt]));
    const taken = (e: { key: string; ts: number }) => (piloted.get(e.key) ?? 0) >= e.ts;
    // a finished session's offered next step (never a wait): quiet, with the finished work; opens with it in the reply box
    for (const e of ev.suggestions ?? []) {
      const o = answeredSince(sent, e.key, e.ts) || taken(e) ? null : offerItem(e);
      if (o) items.push(o);
    }
    for (const n of ev.needs) {
      if (n.windowOnly !== true && (answeredSince(sent, n.key, n.ts) || taken(n))) continue;
      if (n.reason !== "waiting" || (!n.ask && /permission/i.test(n.message) && permHosts.has(n.host.toLowerCase()))) continue;
      const hereAt = wroteHere(n, sent);
      items.push({ ...sessionItem(n), ...(hereAt !== undefined ? { hereAt } : {}) });
    }
  } catch (e) {
    notes.push(`sessions waiting: ${(e as Error).message}`);
  }

  for (const r of snap.runs ?? []) {
    const state: BoardState = r.status === "awaiting_approval" ? "waiting" : r.status === "done" ? "done" : r.status === "failed" || r.status === "stopped" ? "failed" : r.status === "paused" ? "pending" : "running";
    items.push({ id: `run:${r.id}`, kind: "run", kindLabel: "Project run", title: r.title, detail: `${r.done} of ${r.tasks} steps done · ${r.status.replace("_", " ")}`, state, machine: r.machine, at: r.at, href: "/runs", actions: r.status === "awaiting_approval" ? [{ label: "Approve the plan", style: "primary", method: "POST", path: "/api/runs", body: { action: "approve", id: r.id } }, { label: "Reject", style: "danger", method: "POST", path: "/api/runs", body: { action: "reject", id: r.id } }] : undefined });
  }
  // rule 183: project reports written in the last day and a half (the Work home writes the scheduled ones)
  try {
    const { reportBoardItems } = await import("./projectReportRules");
    items.push(...reportBoardItems(await reportsP, Date.now(), undefined, (id) => snoozeHolds(id, snoozes)));
  } catch {}

  for (const m of snap.missions ?? []) items.push({ id: `mission:${m.id}`, kind: "mission", kindLabel: "Mission", title: m.title, detail: m.strategy, state: m.status === "running" ? "running" : m.status === "error" || m.status === "failed" ? "failed" : "done", at: m.at, href: "/missions" });

  // session jobs: this machine's list (what it started and what it was asked to run)
  try {
    const jobs: Any[] = await jobsP;
    const workJobIds = new Set<string>();
    // a failure a later job put right (the update that did reach the machine, the check that passes again) is not
    // something that "didn't finish" any more; nor is a check in a project folder this machine no longer has
    const { supersededFailures } = await import("./inboxRules");
    // an update whose answer was lost is settled by the machine having built newer code since (its shared build time)
    const builtAt: Record<string, number> = {};
    if (jobs.some((j) => j.mode === "update" && (j.status === "error" || j.status === "expired") && Date.now() - (j.finishedAt ?? j.createdAt ?? 0) < DAY)) {
      const { readRemoteSessions } = await import("./sessionShare");
      for (const r of await readRemoteSessions().catch(() => [])) {
        const at = (r as { build?: { builtAt?: number } }).build?.builtAt;
        if (r.host && typeof at === "number" && at > 0) builtAt[String(r.host).toLowerCase()] = at;
      }
    }
    const owed = new Set<string>();
    if (jobs.some((j) => j.mode === "update" && (j.status === "error" || j.status === "expired"))) {
      const { listUpdateWaits } = await import("./updateWaits");
      for (const w of await listUpdateWaits().catch(() => [])) if (w.host) owed.add(String(w.host).toLowerCase());
    }
    const settled = supersededFailures(jobs, builtAt, owed);
    const again = askedAgain(jobs); // rule 249: the same words, sent once more since
    // Stop on an update works only where the machine can stop its own update (update contract 2, lib/selfUpdate.ts):
    // on an older one the stop would hit the launcher and mark the job stopped while the script carried on
    const stopsUpdates = new Set<string>([os.hostname()]);
    if (jobs.some((j) => j.mode === "update" && j.status === "running" && j.host !== os.hostname())) {
      const { readRemoteSessions } = await import("./sessionShare");
      for (const r of await readRemoteSessions().catch(() => [])) if (r.host && ((r as { selfUpdate?: number }).selfUpdate ?? 0) >= 2) stopsUpdates.add(String(r.host));
    }
    const folderGone = (j: Any) => j.mode === "check" && j.host === os.hostname() && typeof j.cwd === "string" && j.cwd.length > 3 && !fs.existsSync(j.cwd);
    for (const j of jobs) {
      if (["stop", "thread", "import", "export", "permission"].includes(j.mode)) continue;
      if (j.origin === "autopilot") continue; // a run is one line, with what it is doing (rule 276), not a line for every turn
      if (isSelfTestJob(j)) continue; // rule 167: the daily self-test's own small tasks; a failed test is one item of its own
      const age = snoozeHolds(`job:${j.id}`, snoozes) ? 0 : Date.now() - (j.finishedAt ?? j.createdAt ?? 0);
      const state: BoardState | null = ["queued", "sent", "waiting"].includes(j.status) ? "pending" : j.status === "running" ? "running" : j.status === "done" ? (age < DAY ? "done" : null) : j.status === "error" || j.status === "expired" ? (age < DAY && !/^(stopped|cancelled)\b/i.test(String(j.error ?? "")) ? "failed" : null) : null;
      if (!state || workJobIds.has(j.id)) continue;
      if (j.movedTo || j.againAs) continue; // moved to another machine (rule 115) or sent again (rule 249): that one is the request now
      if (state === "failed" && again.has(j.id)) continue;
      // rule 256: how a sign-in ended was said where it was pressed, and the "Sign in again" card stands while it is needed
      if (state === "failed" && (j.setupAction === "claude-signin" || j.setupAction === "codex-signin")) continue;
      if (state === "failed" && (settled.has(j.id) || folderGone(j))) continue;
      // a check that failed after a session's own turn is listed once, as that session waiting on you (rule 83)
      if (j.mode === "check" && state === "failed" && j.follows && items.some((i) => i.kind === "session" && i.sessionKey === j.follows && i.state === "waiting")) continue;
      // rule 116: a request nothing is going to start is listed from every machine's answer below (rule 117)
      if (stuckForOwner(j, Date.now())) continue;
      const title = String(j.dispatch ? `${j.dispatch}: ` : "") + cutWords(String(j.title ?? (j.prompt ? ownerWords(j.prompt) : j.mode)).replace(/\s+/g, " "), 140) + (j.mode === "check" && j.project ? ` · ${j.project}` : "");
      const asked = ["reply", "new", "local"].includes(j.mode) && j.prompt ? ownerWords(String(j.prompt)).trim() : "";
      const change = state === "failed" && againBody(j) ? changeItHref(j) : null;
      items.push({ id: `job:${j.id}`, kind: "job", kindLabel: j.mode === "update" ? "Update" : j.mode === "new" ? "New session" : j.mode === "reply" ? "Reply" : j.mode === "local" ? "Local model task" : j.mode === "check" ? "Check" : j.mode === "setup" ? "Setup change" : "Job", title, detail: state === "failed" ? `${cutWords(String(j.error ?? ""), 300)}${asked && nothingDone(j) ? " Nothing was changed." : ""}` : j.waitReason || (state === "done" ? opening(String(j.reply ?? ""), 200) : j.step), state, machine: j.hostLabel, engine: ["update", "setup", "check"].includes(j.mode) ? undefined : j.agentLabel ?? engineName(j.tool), at: j.finishedAt ?? j.createdAt, asked: (j.mode === "reply" || j.mode === "new") && j.prompt ? cutWords(shortGoing(ownerWords(j.prompt)).replace(/\s+/g, " "), 300) : undefined, answer: state === "done" && j.reply ? opening(String(j.reply), 700) : undefined, ...(state === "failed" && asked ? { words: { label: "What you asked", text: asked, quiet: true } } : {}), ...(change ? { hrefLabel: "Change it first" } : {}), href: j.mode === "check" && j.cwd ? `/workbench?folder=${encodeURIComponent(j.cwd)}&host=${encodeURIComponent(j.host)}` : change ? change : j.resultKey ? sessionHref(j.resultKey) : "/projects", actions: (state === "running" || state === "pending") && !j.handed && !(j.mode === "update" && state === "running" && !stopsUpdates.has(j.host)) ? [{ label: j.mode === "update" && state === "running" ? "Stop update" : "Stop", style: "danger", method: "POST", path: "/api/hub/sessions", body: { action: "stop", jobId: j.id } }] : state === "failed" && againBody(j) ? [{ label: "Try again", style: "primary", method: "POST", path: "/api/hub/sessions", body: { action: "again", id: j.id }, said: "Sent again." }] : undefined });
    }
  } catch (e) {
    notes.push(`jobs: ${(e as Error).message}`);
  }
  // rules 116-117: a request nothing is going to start, from EVERY machine (each answers for its own), so the master's
  // Board (and the phone it tells) sees one sent from any machine; the buttons act on the machine that sent it
  try {
    for (const r of await stuckP) {
      const elsewhere = r.from !== os.hostname();
      items.push({ id: `stuck:${r.id}`, kind: "job", kindLabel: "Not started", title: r.title, detail: `${r.why}${r.mode === "reply" ? " A reply has to run where its session is: stop it, or wait." : " Send it to another machine, or stop it."}${elsewhere ? ` (Sent from ${r.fromLabel}.)` : ""}`, state: "waiting", machine: r.hostLabel, engine: r.agentLabel ?? engineName(r.tool), at: r.createdAt, asked: r.prompt, href: elsewhere ? "/flow" : `/flow?track=${encodeURIComponent(`job:${r.id}`)}`, actions: [...(r.mode === "new" ? [{ label: "Send to another machine", style: "primary" as const, method: "POST" as const, path: "/api/hub/sessions", body: { action: "relocate", jobId: r.id, host: r.from } }] : []), { label: "Stop", style: "danger", method: "POST", path: "/api/hub/sessions", body: { action: "relocate", jobId: r.id, host: r.from, stop: true } }] });
    }
  } catch (e) {
    notes.push(`stuck requests: ${(e as Error).message}`);
  }
  try {
    const now = Date.now();
    const sent: Any[] = await (await import("./sessionActions")).listJobs().catch(() => []);
    for (const c of await cardsP) {
      const stands = cardStands(c, now);
      const retry = cardCanRetry(c, now);
      if (stands === "over" && !retry) continue;
      const ask = cardAsk(c);
      // rule 249: the owner sent the same words another way since: doing this one too would do it twice
      if (ask && stands !== "open" && askedSince(ask, c.createdAt, sent)) continue;
      const v = cardView(c, now);
      const press = (label: string, reply: "yes" | "no", said: string, style?: BoardAction["style"]): BoardAction => ({ label, style, method: "POST", path: "/api/talos", body: { op: "confirm", id: c.id, reply, ...(reply === "yes" && stands !== "open" ? { late: true } : {}) }, said });
      const did = ask ? "Sent." : "Done.";
      const actions = retry ? [press("Try again", "yes", did, "primary")] : stands === "open" ? [press("Yes, run it", "yes", did, "primary"), press("Cancel", "no", "Cancelled.", "danger")] : [press("Do it now", "yes", did, "primary"), press("Dismiss", "no", "Dismissed. Nothing was done.")];
      items.push({ id: `card:${c.id}`, kind: "card", kindLabel: v.kindLabel, title: v.title, detail: v.detail || undefined, words: v.words, state: retry ? "failed" : "waiting", machine: v.machine, at: c.createdAt, stands: retry ? (c.decidedAt ?? c.createdAt) + DAY : pressUntil(c), actions });
    }
  } catch {
    /* none */
  }
  // rule 276: sessions on Autopilot, on every machine: what is on, with Stop, and what one keeps for the owner
  try {
    items.push(...pilotItems(await pilotsP, Date.now()));
  } catch (e) {
    notes.push(`autopilot: ${(e as Error).message}`);
  }
  // rule 147: what the owner's agents (email, watcher, meetings, spend, site health, client pulse) wait on them for
  try {
    const a = await agentsP;
    items.push(...a.items);
    if (a.note) notes.push(a.note);
  } catch {}
  if (snap.notReachedOverLan?.length) notes.push(`Couldn't reach: ${snap.notReachedOverLan.join(", ")}`);

  // one entry per id (a Work task's job also shows as a job: keep the Work entry)
  const seen = new Set<string>();
  const dismissed = readDismissed();
  const unique = items
    .filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)))
    .filter((i) => !((i.state === "failed" || i.kind === "session" || i.kind === "agent" || CODEX_CARD_RE.test(i.id)) && dismissed[i.id]))
    .map((i) => (i.state === "failed" ? { ...i, actions: [...(i.actions ?? []), { label: "Dismiss", method: "POST" as const, path: "/api/board", body: { action: "dismiss", ids: [i.id] } }] } : i));
  const now = Date.now();
  return snoozedBoard({
    at: now,
    items: unique.map((i) => withNeed(withDue(i, now), now)),
    counts: { waiting: 0, snoozed: 0, pending: 0, running: 0, done: 0, failed: 0 }, // counted there
    machines: (snap.machines ?? []).map((m: Any) => ({ host: m.host, label: m.label, online: m.online, noSync: m.oneDriveNotSyncing === true || undefined, master: m.master, cpu: m.load?.cpu, mem: m.load?.commitUsed ?? m.load?.memUsed, version: m.version })),
    yours,
    notes,
  });
}

/** Rule 299: a session's question, or what an Autopilot run keeps, that has to be answered by a certain time. */
function withDue(i: BoardItem, now: number): BoardItem {
  if (i.state !== "waiting") return i;
  const asks = i.pilot ? openAsks(i.pilot) : i.kind === "session" && i.detail && i.at ? [{ text: i.detail, at: i.at, due: deadlineOf(i.detail, i.at) }] : [];
  const d = dueOn(asks, now, !i.pilot);
  return d.due ? { ...i, ...d, ends: Math.min(i.ends ?? d.due, d.due) } : i;
}

/** Rule 380: said here once, for every list of what waits. */
const withNeed = (i: BoardItem, now: number): BoardItem => (i.state !== "waiting" ? i : { ...i, holds: holdsUp(i, now) || undefined });

/** Rule 241: a reply that went into a session's open window, with what the session answered (or that it is still at it). */
export async function settledReplies<J extends HandedJob>(jobs: J[]): Promise<J[]> {
  const now = Date.now();
  const recent = jobs.filter((j) => handedOver(j) && now - (j.finishedAt ?? j.createdAt ?? 0) < DAY);
  if (!recent.length) return jobs;
  const from = Math.min(...recent.map((j) => j.finishedAt ?? j.createdAt ?? now)) - 60_000;
  const [events, open] = await Promise.all([
    import("./sessionEvents").then((m) => m.eventsBetween(from, now + 60_000)).catch(() => []),
    import("./fleetLive").then((m) => m.fleetLive()).then((x) => x.live).catch(() => []),
  ]);
  return jobs.map((j) => (recent.includes(j) ? settleHanded(j, events, open, now) : j));
}

/** Rule 147: the agents' items are the owner's (mail subjects, client drafts): a member or viewer gets the board without them. */
export function boardFor(b: Board, role: string): Board {
  if (role === "owner") return b;
  // agents are the owner's (rule 147); so are the networks the owner manages (rule 200: their machines' sign-ins)
  // the owner's snooze is the owner's: whoever else can answer it still sees it waiting (rule 275)
  const items = b.items.filter((i) => i.kind !== "agent" && !/^fleet:(?:signin|codex)-net:/.test(i.id)).map((i) => unsnoozed<BoardState, BoardItem>(i));
  const counts: Record<BoardState, number> = { waiting: 0, snoozed: 0, pending: 0, running: 0, done: 0, failed: 0 };
  for (const i of items) counts[i.state]++;
  // what was asked in full, and sending it again, are the owner's (rule 249); a step to say yes to is read whole by whoever may (rule 310)
  const mine = (i: BoardItem): BoardItem => (i.kind === "permission" ? { ...i, actions: i.actions?.filter((a) => a.body.always !== true) } : i.kind === "session" ? { ...i, actions: actionsFor(i.actions, role, i.id.startsWith("next:") ? i.detail : undefined) } : i);
  return { ...b, items: items.map((i) => (i.words && i.kind !== "permission" ? { ...i, words: undefined, actions: i.actions?.filter((a) => a.body.action !== "again") } : mine(i))), counts };
}
