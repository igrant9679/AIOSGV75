/**
 * Rule 236: the AI tools (Claude Code, Codex, Hermes) at the same version on every machine, with one press. Pure and
 * client-safe; scripts/test-tool-level.mjs. The part that reads and sends is lib/toolLevel.ts.
 *
 * On 26 Dec 2026 Claude Code was between 2.1.209 and 2.1.357 across eleven machines, Codex between 0.144 and 0.177 and
 * Hermes between 0.23 and 1.0. Each had its own Update button, per tool and per machine, and nothing said so.
 *
 * A tool's own `update` installs the NEWEST version there is, which may be one no machine here has run. Everything
 * Daedalus does by itself is `claude -p`, so a version that breaks that breaks every machine at once (rule 78). So, per
 * tool: one machine first; for Claude Code that machine also proves that an unattended call still works; then the others.
 * The master and the machine that answers the Hub go last. Nothing is interrupted: a machine that is using the tool is
 * asked again later.
 */
export const LEVEL_TOOLS = ["claude", "codex", "hermes"] as const;
export type LevelTool = (typeof LEVEL_TOOLS)[number];
export const TOOL_NAME: Record<LevelTool, string> = { claude: "Claude Code", codex: "Codex", hermes: "Hermes" };
/** from this number of its settings contract on (`CONTROLS`, lib/controlRules.ts) a machine proves the call and answers "busy" */
export const LEVEL_CONTROLS = 3;
/** asked again this long after a machine was found using the tool */
export const RETRY_MS = 10 * 60_000;
/** after this long a machine that never had a quiet moment is left as it is */
export const GIVE_UP_MS = 12 * 3_600_000;
/** a request nobody has any record of */
const LOST_MS = 10 * 60_000;
/** this many first machines may fail for reasons of their own before the others are left alone */
const FIRST_TRIES = 3;

/** "2.1.332" → a number that sorts; nothing readable = 0 */
export const verNum = (v?: string): number => (v ?? "0").split(/[^\d]+/).filter(Boolean).slice(0, 3).reduce((n, x, i) => n + Number(x) * [1e10, 1e5, 1][i], 0);

/** The setup job's target: "claude", or "claude/level" from here: a busy machine then answers, and that is no failure. */
export function cliTarget(target: unknown): { tool: LevelTool; level: boolean } | null {
  const m = typeof target === "string" ? target.match(/^(claude|codex|hermes)(\/level)?$/) : null;
  return m ? { tool: m[1] as LevelTool, level: !!m[2] } : null;
}

/** Which tools the files Windows blocked belong to. */
export const blockedBy = (files: string[]): LevelTool[] => [
  ...(files.some((f) => /[\\/](?:claude|claude-code)\.exe$|[\\/]\.local[\\/]share[\\/]claude[\\/]/i.test(f)) ? ["claude" as const] : []),
  ...(files.some((f) => /[\\/]codex(?:-[\w-]+)?\.exe$/i.test(f)) ? ["codex" as const] : []),
  ...(files.some((f) => /[\\/]hermes[\\/]/i.test(f)) ? ["hermes" as const] : []),
];

// ─── what a machine answers: written and read here, so the two can't drift apart ───

export type Proof = "yes" | "no" | "unknown";
const PROVED = "Daedalus's own calls work with it.";
const NOT_TRIED = "Daedalus's own calls couldn't be tried with it there";
const FAILS = "Daedalus's own calls fail with it";
export const busyText = (label: string, n: number, name: string) => `${label} is running ${n === 1 ? "a session" : `${n} sessions`} with ${name} right now. Try again when ${n === 1 ? "it has" : "they have"} finished.`;
export const isBusy = (t?: string): boolean => /\bis running (?:a session|\d+ sessions) with .+ right now\b/.test(t ?? "");
export function updatedText(label: string, name: string, before: string, after: string, proof?: { proof: Proof; why?: string }): string {
  const head = after !== before ? `Updated ${name} on ${label} from ${before} to ${after}. New sessions use it.` : `${name} on ${label} is up to date (${after}).`;
  return !proof ? head : proof.proof === "yes" ? `${head} ${PROVED}` : `${head} ${NOT_TRIED}${proof.why ? `: ${proof.why}` : ""}.`;
}
export const provedBadText = (label: string, name: string, before: string, after: string, error: string) => `${name} on ${label} is now ${after} (it was ${before}), but ${FAILS}: ${error}. To go back, run there: claude install ${before}`;
export function readAnswer(text?: string): { to?: string; proof: Proof } {
  const t = text ?? "";
  const to = t.match(/(?: to |→ |up to date \(|is now )v?(\d+\.\d+(?:\.\d+)?[-\w]*(?:\.\d+)*)/)?.[1];
  return { ...(to ? { to } : {}), proof: t.includes(FAILS) ? "no" : t.includes(PROVED) ? "yes" : "unknown" };
}

// ─── the plan and its steps ───

export interface LevelMachine {
  host: string;
  label: string;
  online: boolean;
  /** changes from here are possible there */
  can: boolean;
  /** why not, in the settings page's own words */
  why?: string;
  /** it is new enough to prove an unattended call and to answer "busy" instead of failing */
  proves?: boolean;
  /** the master, or the machine that answers the Hub */
  last?: boolean;
  versions: Partial<Record<LevelTool, string>>;
  /** tools whose files Windows blocks there: a new version could stop working altogether */
  blocked?: LevelTool[];
  /** how many sessions run in each tool there now; absent = it couldn't be asked */
  busy?: Partial<Record<LevelTool, number>>;
}
export interface LevelItem {
  host: string;
  label: string;
  from?: string;
  /** wait: to be sent; skip: nothing is sent (`note` says why) */
  state: "wait" | "sent" | "done" | "failed" | "off" | "skip";
  jobId?: string;
  sentAt?: number;
  nextAt?: number;
  to?: string;
  note?: string;
}
export interface ToolRun {
  tool: LevelTool;
  state: "first" | "rest" | "held" | "done";
  /** the version that proved itself on `on` */
  target?: string;
  on?: string;
  onHost?: string;
  /** the version that failed on `onHost` the time before: that machine goes first again */
  again?: string;
  note?: string;
  items: LevelItem[];
}
export interface LevelRun {
  id: string;
  /** the machine that follows it */
  host: string;
  by: string;
  auto?: true;
  startedAt: number;
  at: number;
  state: "running" | "done" | "cancelled";
  tools: ToolRun[];
  told?: number;
  tells?: number;
}

const item = (m: LevelMachine, tool: LevelTool): LevelItem => {
  const base = { host: m.host, label: m.label, from: m.versions[tool] };
  if (!m.online) return { ...base, state: "off", note: "is off" };
  if (!m.can) return { ...base, state: "skip", note: m.why ?? "can't be changed from here" };
  if (m.blocked?.includes(tool)) return { ...base, state: "skip", note: "Smart App Control blocks its files there, so a new version might not start" };
  return { ...base, state: "wait" };
};
/** Tools where one machine is behind another, with the machines that are behind. */
export function behindBy(machines: LevelMachine[]): { tool: LevelTool; newest: string; behind: LevelMachine[] }[] {
  return LEVEL_TOOLS.flatMap((tool) => {
    const have = machines.filter((m) => verNum(m.versions[tool]) > 0);
    const top = [...have].sort((a, b) => verNum(b.versions[tool]) - verNum(a.versions[tool]))[0];
    const behind = top ? have.filter((m) => verNum(m.versions[tool]) < verNum(top.versions[tool])) : [];
    return behind.length ? [{ tool, newest: top.versions[tool]!, behind }] : [];
  });
}
/**
 * What one press does; null when there is nothing that can be sent. `last`: the run before. A version that broke
 * Daedalus's own calls on one machine must not be tried on the next one with every press (or every night): the machine
 * that has it goes first again, and the others wait until it works there. When that machine is off, a night leaves the
 * tool alone; a press is the owner's word and starts over.
 */
export function planLevel(machines: LevelMachine[], by: { host: string; label: string; auto?: boolean }, now: number, last: LevelRun | null = null): LevelRun | null {
  const tools = behindBy(machines).flatMap(({ tool, behind }): ToolRun[] => {
    const bad = last?.tools.find((t) => t.tool === tool && t.state === "held" && t.target && t.onHost);
    const had = bad && machines.find((m) => m.host.toLowerCase() === bad.onHost!.toLowerCase());
    const first = had ? item(had, tool) : null;
    if (!bad || first?.state !== "wait") return bad && by.auto ? [] : [{ tool, state: "first", items: behind.map((m) => item(m, tool)) }];
    return [{ tool, state: "first", again: bad.target, onHost: had!.host, items: [first, ...behind.filter((m) => m !== had).map((m) => item(m, tool))] }];
  });
  if (!tools.some((t) => t.items.some((i) => i.state === "wait"))) return null;
  for (const t of tools) if (!t.items.some((i) => i.state === "wait")) t.state = "done";
  return { id: `lv-${now.toString(36)}`, host: by.host, by: by.label, ...(by.auto ? { auto: true as const } : {}), startedAt: now, at: now, state: "running", tools };
}

export interface JobNow {
  status: string;
  reply?: string;
  error?: string;
}
const ENDED = ["done", "error", "expired", "cancelled"];

/**
 * One look at a run: what its requests came to, and what to send now. Returns a new run; the caller sends `send` and puts
 * the job's id on the item (or marks it failed). One tool at a time on a machine, one machine first per tool.
 */
export function levelStep(was: LevelRun, machines: LevelMachine[], job: (id: string) => JobNow | null, now: number): { run: LevelRun; send: { tool: LevelTool; host: string }[] } {
  const run: LevelRun = structuredClone(was);
  const send: { tool: LevelTool; host: string }[] = [];
  if (run.state !== "running") return { run, send };
  const at = (h: string) => machines.find((m) => m.host.toLowerCase() === h.toLowerCase());
  const late = now - run.startedAt > GIVE_UP_MS;

  // what came back
  for (const t of run.tools) {
    for (const i of t.items) {
      if (i.state !== "sent") continue;
      const j = i.jobId ? job(i.jobId) : null;
      if (!j) {
        if (now - (i.sentAt ?? run.startedAt) > LOST_MS) Object.assign(i, { state: "failed", note: "the request was lost" });
        continue;
      }
      if (!ENDED.includes(j.status)) continue;
      if (isBusy(j.reply) || isBusy(j.error)) {
        Object.assign(i, { state: "wait", nextAt: now + RETRY_MS, note: `is using ${TOOL_NAME[t.tool]}` });
        continue;
      }
      const a = readAnswer(j.status === "done" ? j.reply : j.error);
      if (j.status === "done") {
        Object.assign(i, { state: "done", ...(a.to ? { to: a.to } : {}), note: undefined });
        if (t.state === "first" && (t.tool !== "claude" || a.proof === "yes")) Object.assign(t, { state: "rest", target: a.to, on: i.label, onHost: i.host });
      } else {
        Object.assign(i, { state: "failed", ...(a.to ? { to: a.to } : {}), note: (j.error ?? "no answer came back").replace(/\s+/g, " ").slice(0, 300) });
        // it installed, and then Daedalus's own calls failed: the others must not get that version
        if (a.proof === "no") Object.assign(t, { state: "held", note: i.note, on: i.label, onHost: i.host, target: a.to });
      }
    }
    // the first one now has a version newer than anybody had: the machines that were level a moment ago are behind it
    if (t.state === "rest" && t.target) {
      for (const m of machines) {
        const v = m.versions[t.tool];
        if (v && verNum(v) < verNum(t.target) && !t.items.some((i) => i.host.toLowerCase() === m.host.toLowerCase())) t.items.push(item(m, t.tool));
      }
    }
    // a machine that is back on, or gone meanwhile
    for (const i of t.items) {
      const m = at(i.host);
      if (i.state === "off" && m?.online) Object.assign(i, { ...item(m, t.tool), from: i.from, note: undefined });
      else if (i.state === "wait" && m && !m.online) Object.assign(i, { state: "off", note: "is off" });
      else if (i.state === "wait" && late) Object.assign(i, { state: "skip", note: `was using ${TOOL_NAME[t.tool]} all the time` });
    }
  }

  // what goes out now
  const taken = new Set(run.tools.flatMap((t) => t.items.filter((i) => i.state === "sent").map((i) => i.host.toLowerCase())));
  for (const t of run.tools) {
    if (t.state !== "first" && t.state !== "rest") continue;
    const flying = t.items.some((i) => i.state === "sent");
    const waiting = t.items.filter((i) => i.state === "wait");
    if (!waiting.length && !flying) {
      t.state = "done";
      continue;
    }
    if (t.state === "first") {
      if (flying) continue;
      if (t.items.filter((i) => i.state === "failed").length >= FIRST_TRIES) {
        Object.assign(t, { state: "held", note: t.items.filter((i) => i.state === "failed").map((i) => `${i.label}: ${i.note}`).join(" · ").slice(0, 600) });
        continue;
      }
    }
    // the machine where the last version failed: nobody else gets one before it works there, whatever comes back
    if (t.state === "first" && t.again) {
      const h = t.items.find((i) => i.host === t.onHost)!;
      if (h.state !== "wait") {
        Object.assign(t, { state: "held", on: h.label, target: t.again, note: h.note ?? `${h.label} couldn't prove it: that Claude Code is signed out or at its limit` });
        continue;
      }
      waiting.splice(0, waiting.length, h);
    }
    const rank = (i: LevelItem) => Number(!!at(i.host)?.last) * 2 + Number(!at(i.host)?.proves);
    const ready = waiting.filter((i) => (i.nextAt ?? 0) <= now && !taken.has(i.host.toLowerCase())).sort((a, b) => rank(a) - rank(b));
    // the master and the Hub's machine wait for the others, but not for one that keeps being used
    const others = t.items.some((i) => !at(i.host)?.last && (i.state === "sent" || (i.state === "wait" && !i.nextAt)));
    for (const i of ready) {
      const m = at(i.host);
      if (m?.last && others) continue;
      const n = m?.busy?.[t.tool] ?? 0;
      if (n > 0) {
        Object.assign(i, { nextAt: now + RETRY_MS, note: `is using ${TOOL_NAME[t.tool]}` });
        continue;
      }
      Object.assign(i, { state: "sent", sentAt: now, jobId: undefined, nextAt: undefined, note: undefined });
      taken.add(i.host.toLowerCase());
      send.push({ tool: t.tool, host: i.host });
      if (t.state === "first") break;
    }
  }
  if (run.tools.every((t) => t.state === "done" || t.state === "held")) run.state = "done";
  return { run, send };
}

// ─── in words ───

const listOf = (l: string[]) => (l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
const names = (t: ToolRun, ...s: LevelItem["state"][]) => t.items.filter((i) => s.includes(i.state)).map((i) => i.label);

/** One line per tool, for the page and the message at the end. `stopped`: the owner ended the run, so nothing more is promised. */
export function toolLine(t: ToolRun, stopped = false): string {
  const n = TOOL_NAME[t.tool];
  const busy = t.items.filter((i) => i.state === "wait" && i.nextAt).map((i) => i.label);
  if (t.state === "held") return t.target ? `${n}: stopped after ${t.on}. ${t.target} is installed there, but Daedalus's own calls fail with it, so the other machines keep theirs. ${t.note ?? ""}`.trim() : `${n}: stopped, nothing else is sent. ${t.note ?? ""}`.trim();
  if (t.state === "first") {
    const on = names(t, "sent")[0];
    if (stopped) return on ? `${n}: ${on} was sent the newest version and finishes that; no other machine is.` : `${n}: nothing was sent.`;
    return on ? `${n}: trying the newest version on ${on} first.` : busy.length ? `${n}: ${listOf(busy)} ${busy.length === 1 ? "is" : "are"} using it; asked again every 10 minutes.` : `${n}: about to start.`;
  }
  const done = t.items.filter((i) => i.state === "done");
  const v = t.target ?? done[0]?.to;
  const parts = [done.length ? `${listOf(done.map((i) => i.label))} ${done.length === 1 ? "has" : "have"} ${v ?? "the newest version"}` : t.state === "done" ? "nothing was changed" : ""];
  if (t.state === "rest" && names(t, "sent").length) parts.push(`updating ${listOf(names(t, "sent"))}`);
  const left = names(t, "wait");
  if (stopped && left.length) parts.push(`${listOf(left)} ${left.length === 1 ? "keeps" : "keep"} the old version`);
  if (!stopped && t.state === "rest" && busy.length) parts.push(`${listOf(busy)} ${busy.length === 1 ? "is" : "are"} using it, asked again every 10 minutes`);
  const off = names(t, "off");
  if (off.length) parts.push(`${listOf(off)} ${off.length === 1 ? "is" : "are"} off`);
  for (const i of t.items) if (i.state === "failed" || i.state === "skip") parts.push(`not on ${i.label}: ${(i.note ?? "").replace(/^It /, "it ").replace(/\.$/, "")}`);
  return `${n}: ${parts.filter(Boolean).join("; ")}.`.replace(/\.+$/, ".");
}
/** The one message at the end of a run. Null when nothing happened that is worth one. */
export function levelNote(run: LevelRun): { title: string; body: string } | null {
  if (run.state !== "done") return null;
  const bad = run.tools.some((t) => t.state === "held" || t.items.some((i) => i.state === "failed"));
  const did = run.tools.some((t) => t.items.some((i) => i.state === "done"));
  // at night only what really changed is news: a machine that can't update would otherwise say so every morning
  const news = run.tools.some((t) => (t.state === "held" && !!t.target && t.target !== t.again) || t.items.some((i) => i.state === "done" && i.to && i.to !== i.from));
  if (run.auto ? !news : !bad && !did) return null;
  return { title: bad ? "AI tools: not every update worked" : "AI tools updated", body: run.tools.map((t) => toolLine(t)).join("\n").slice(0, 900) };
}

// ─── by itself, when the owner switched it on ───

export interface LevelSettings {
  auto: boolean;
  at?: number;
  by?: string;
}
export function cleanLevelSettings(v: unknown): LevelSettings {
  const o = (v ?? {}) as Partial<LevelSettings>;
  return { auto: o.auto === true, ...(typeof o.at === "number" ? { at: o.at } : {}), ...(typeof o.by === "string" ? { by: o.by.slice(0, 80) } : {}) };
}
/** Between 3 and 5 at night, once a day at most, and not while another run is under way. */
export function autoLevelDue(s: LevelSettings, last: LevelRun | null, now: Date): boolean {
  return s.auto && now.getHours() >= 3 && now.getHours() < 5 && last?.state !== "running" && now.getTime() - (last?.startedAt ?? 0) > 20 * 3_600_000;
}
/** A run whose machine went away must not stand in the way of the next press. */
export const levelBlocks = (run: LevelRun | null, driverOn: boolean, now: number): boolean => run?.state === "running" && driverOn && now - run.startedAt < GIVE_UP_MS + 3_600_000;
