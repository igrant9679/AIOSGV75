/**
 * Autopilot runs as the Inbox, the Board and a session's page show them (rule 276): on whichever machine they are, with
 * Stop in reach. Pure, no imports: scripts/test-autopilot-until.mjs. lib/autopilot.ts makes the views, lib/autopilotFleet.ts
 * asks every machine for them.
 */

export interface PilotView {
  id: string;
  host: string;
  label: string;
  key?: string;
  tool: string;
  folder: string;
  title: string;
  goal: string;
  /** `keep`: the percent of the plan it leaves the owner (rule 278) */
  until?: { live: boolean; keep?: number };
  state: "running" | "held" | "done" | "stopped" | "needs-you";
  turns: number;
  maxTurns: number;
  maxHours: number;
  startedAt: number;
  endedAt?: number;
  why?: string;
  rest?: { kind: string; why: string; at: number; until?: number; fine?: boolean };
  /** what it is doing this moment */
  now?: string;
  last?: { at: number; text: string };
  /** what its turns got done, oldest first (rule 279), each with what it committed (rule 292) */
  did: { turn: number; at: number; text: string; steps?: string[] }[];
  /** rule 292: the turn that is running: what it last wrote, and what it has committed so far, oldest first */
  sofar?: { said?: { at: number; text: string }; steps: { at: number; text: string }[] };
  /** kept for the owner */
  forMe: { id: string; text: string; at: number; say?: string[] }[];
  testsOpen: number;
  log: { at: number; text: string }[];
}

export const isOn = (p: Pick<PilotView, "state">): boolean => p.state === "running" || p.state === "held";
/** it can't go on before the owner does something */
export const isBlocked = (p: PilotView): boolean => isOn(p) && p.rest?.kind === "you";
const HOUR = 3_600_000;
/** It rests to leave the owner their part of the plan, for longer than a night: they may rather have it go on (rule 278). */
export const isSparing = (p: PilotView): boolean => isOn(p) && p.rest?.kind === "plan" && !p.rest.fine && (p.rest.until ?? 0) - p.rest.at > 12 * HOUR;

/** another sentence may follow it */
const full = (s: string): string => (/[.!?…]["”)]?$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const span = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 90 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
};
const clock = (t: number, now: number): string => {
  const d = new Date(t);
  const at = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date(now).toDateString()) return at;
  return `${d.toLocaleDateString("en-US", t - now > 6 * 24 * HOUR ? { month: "short", day: "numeric" } : { weekday: "short" })} ${at}`;
};

/** How long and how far, in one line: "until you stop it, on its PC · turn 12 · on for 3 h". */
export function pilotHow(p: PilotView, now: number): string {
  const how = p.until ? `until you stop it, ${p.until.live ? "live too" : "on its PC"}${p.until.keep ? `, leaves you ${p.until.keep}% of the plan` : ""}` : `at most ${p.maxTurns} turns or ${p.maxHours} h`;
  return [how, p.turns ? `turn ${p.turns}` : "starting", isOn(p) ? `on for ${span(now - p.startedAt)}` : `ended ${span(now - (p.endedAt ?? now))} ago`].join(" · ");
}

/** What it is doing, or why it isn't. */
export function pilotNow(p: PilotView, now: number): string {
  if (!isOn(p)) return p.why ?? "";
  if (p.rest) return p.rest.until && p.rest.until > now ? `${full(p.rest.why)} It goes on at ${clock(p.rest.until, now)}.` : p.rest.why;
  if (p.state === "held") return "Held: the fleet is paused.";
  return p.now ?? (p.last ? `Last: ${p.last.text}` : "Starting.");
}

/** What the turn that is running last wrote: "It wrote 4 min ago: …". */
export function pilotSaid(p: Pick<PilotView, "state" | "sofar">, now: number): string {
  const s = isOn(p) ? p.sofar?.said : undefined;
  return s ? `It wrote ${now - s.at < 60_000 ? "just now" : `${span(now - s.at)} ago`}: ${s.text}` : "";
}

/** How much there is to tell: a line for each turn that ended, and each commit of the one that runs. */
export const pilotDone = (p: Pick<PilotView, "did" | "sofar">): number => p.did.length + (p.sofar?.steps.length ?? 0);

/**
 * What it got done, newest first: the commits of the turn that runs, then one line a turn with what it committed (`steps`);
 * between them what else happened (a rest, an answer of the owner's). A run from before those lines has only its log. Not why it rests now (that stands beside it), and not that it started and nothing more.
 */
export function pilotStory(p: Pick<PilotView, "did" | "log" | "rest" | "sofar">): { at: number; text: string; done: boolean; steps?: string[] }[] {
  const news = p.sofar?.steps ?? [];
  const log = p.log.filter((l) => (!pilotDone(p) || !/^Turn \d+:/.test(l.text)) && !(p.rest && l.at >= p.rest.at - 5_000 && l.text.endsWith(p.rest.why)));
  if (!pilotDone(p) && log.length < 2) return [];
  // a turn that made one commit said the same in its own line
  return [...news.map((x) => ({ at: x.at, text: x.text, done: true })), ...p.did.map((d) => ({ at: d.at, text: d.text, done: true, ...((d.steps?.length ?? 0) > 1 ? { steps: d.steps } : {}) })), ...log.map((l) => ({ at: l.at, text: l.text, done: false }))].sort((a, b) => b.at - a.at);
}

const str = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** From another machine: only what this knows, under the name of the machine that was asked. */
export function cleanPilots(raw: unknown, host: string, label: string): PilotView[] {
  if (!Array.isArray(raw)) return [];
  const out: PilotView[] = [];
  for (const r of raw.slice(0, 40)) {
    const p = r as Partial<PilotView> | null;
    if (!p || !/^ap-[a-z0-9]{4,30}$/.test(String(p.id ?? "")) || !["running", "held", "done", "stopped", "needs-you"].includes(String(p.state))) continue;
    const rest = p.rest && typeof p.rest === "object" ? { kind: str(p.rest.kind, 20), why: str(p.rest.why, 400), at: num(p.rest.at), ...(num(p.rest.until) ? { until: num(p.rest.until) } : {}), ...(p.rest.fine === true ? { fine: true } : {}) } : undefined;
    out.push({
      id: p.id!,
      host,
      label,
      ...(/^[a-z]+:[\w.:-]{6,120}$/.test(String(p.key ?? "")) ? { key: p.key } : {}),
      tool: str(p.tool, 12) || "claude",
      folder: str(p.folder, 400),
      title: str(p.title, 200) || "A session",
      goal: str(p.goal, 400),
      ...(p.until && typeof p.until === "object" ? { until: { live: p.until.live === true, ...(num(p.until.keep) ? { keep: num(p.until.keep) } : {}) } } : {}),
      state: p.state as PilotView["state"],
      turns: num(p.turns),
      maxTurns: num(p.maxTurns),
      maxHours: num(p.maxHours),
      startedAt: num(p.startedAt),
      ...(num(p.endedAt) ? { endedAt: num(p.endedAt) } : {}),
      ...(str(p.why, 400) ? { why: str(p.why, 400) } : {}),
      ...(rest ? { rest } : {}),
      ...(str(p.now, 300) ? { now: str(p.now, 300) } : {}),
      ...(p.last && str(p.last.text, 400) ? { last: { at: num(p.last.at), text: str(p.last.text, 400) } } : {}),
      did: (Array.isArray(p.did) ? p.did : []).slice(-40).flatMap((d) => (d && str(d.text, 240) ? [{ turn: num(d.turn), at: num(d.at), text: str(d.text, 240), ...(Array.isArray(d.steps) && d.steps.length ? { steps: d.steps.slice(0, 12).map((x) => str(x, 160)).filter(Boolean) } : {}) }] : [])),
      ...(p.sofar && typeof p.sofar === "object"
        ? {
            sofar: {
              ...(p.sofar.said && str(p.sofar.said.text, 400) ? { said: { at: num(p.sofar.said.at), text: str(p.sofar.said.text, 400) } } : {}),
              steps: (Array.isArray(p.sofar.steps) ? p.sofar.steps : []).slice(-20).flatMap((x) => (x && str(x.text, 160) ? [{ at: num(x.at), text: str(x.text, 160) }] : [])),
            },
          }
        : {}),
      forMe: (Array.isArray(p.forMe) ? p.forMe : [])
        .filter((x) => x && /^f-[a-z0-9]{4,30}$/.test(String(x.id ?? "")) && typeof x.text === "string")
        .slice(0, 12)
        .map((x) => ({ id: x.id, text: str(x.text, 600), at: num(x.at), ...(Array.isArray(x.say) ? { say: x.say.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 60).slice(0, 4) } : {}) })),
      testsOpen: num(p.testsOpen),
      log: (Array.isArray(p.log) ? p.log : []).slice(-12).map((l) => ({ at: num(l?.at), text: str(l?.text, 400) })),
    });
  }
  return out;
}

const DAY = 86_400_000;
const post = (label: string, body: Record<string, unknown>, said: string, style?: "primary" | "danger") => ({ label, ...(style ? { style } : {}), method: "POST" as const, path: "/api/autopilot", body, said });

/**
 * The Board's items for them: what is on (running, with Stop), what one keeps for the owner (one card for each run, whose
 * questions are answered one by one; it rings only when the run can't go on without them), and what finished.
 */
export function pilotItems(pilots: PilotView[], now: number) {
  const out = [];
  for (const p of pilots) {
    const at = { host: p.host, id: p.id };
    const base = { kind: "agent" as const, title: p.title, machine: p.label, href: p.key ? `/projects?session=${encodeURIComponent(p.key)}` : `/workbench?folder=${encodeURIComponent(p.folder)}&host=${encodeURIComponent(p.host)}` };
    const stop = post("Stop", { action: "stop", ...at }, "Autopilot stopped. A turn already running finishes; nothing new is sent.", "danger");
    if (isOn(p)) {
      const blocked = isBlocked(p);
      const sparing = isSparing(p);
      const card = blocked || sparing;
      if (!card) out.push({ ...base, id: `pilot:${p.host}:${p.id}`, kindLabel: "On Autopilot", detail: `${full(pilotNow(p, now))} ${pilotHow(p, now).replace(/^./, (c) => c.toUpperCase())}`, state: "running" as const, at: p.startedAt, actions: [stop], pilot: p });
      if (card || p.forMe.length)
        out.push({
          ...base,
          id: `pilot-ask:${p.host}:${p.id}${card ? `:${p.rest!.at}` : ""}`,
          about: `pilot-ask:${p.host}:${p.id}${blocked ? ":stands" : sparing ? ":spares" : ""}`,
          kindLabel: blocked ? "Autopilot waits for you" : sparing ? "Autopilot is resting" : "Kept for you, it goes on meanwhile",
          detail: blocked ? p.rest!.why : sparing ? pilotNow(p, now) : p.forMe.map((x) => x.text).join(" · ").slice(0, 600),
          state: "waiting" as const,
          at: card ? p.rest!.at : Math.max(...p.forMe.map((x) => x.at)),
          ...(card ? {} : { told: true }),
          actions: blocked ? [post("Go on", { action: "go", ...at }, "It goes on now.", "primary"), stop] : sparing ? [post("Go on, use the rest", { action: "go", ...at }, "It goes on now and uses the rest of your plan.", "primary"), post("Let it rest", { action: "rest", ...at }, "It rests until the plan resets.")] : [],
          pilot: p,
        });
    } else if (p.state === "done" && now - (p.endedAt ?? 0) < DAY) {
      out.push({ ...base, id: `pilot-done:${p.host}:${p.id}`, kindLabel: "Autopilot finished", detail: `After ${p.turns} turn${p.turns === 1 ? "" : "s"}. ${p.last?.text ?? p.why ?? ""}`.trim(), state: "done" as const, at: p.endedAt });
    }
  }
  return out;
}

/** For the morning brief: what is on, and what it got done in the last day (else what it said last). */
export function pilotLines(pilots: PilotView[], now: number): string[] {
  const lately = (p: PilotView): string => {
    const did = [...p.did, ...(p.sofar?.steps ?? [])].filter((d) => d.at > now - DAY);
    if (!did.length) return p.rest || !p.last ? "" : ` It said last: ${p.last.text}`;
    return ` In the last day it got done: ${did.slice(-6).map((d) => d.text.replace(/[.\s]+$/, "")).join("; ")}${did.length > 6 ? `; and ${did.length - 6} step${did.length === 7 ? "" : "s"} before that` : ""}.`;
  };
  return pilots.filter(isOn).map((p) => `"${p.title}" on ${p.label}: ${pilotHow(p, now)}.${p.rest ? ` ${pilotNow(p, now)}` : ""}${lately(p)}${p.forMe.length ? ` It keeps ${p.forMe.length} question${p.forMe.length === 1 ? "" : "s"} for the owner.` : ""}`.trim());
}
