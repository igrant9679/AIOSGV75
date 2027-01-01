import { counted } from "./countWords";
import { hourText, timeText } from "./hourWords";

/**
 * Rule 349: what each part of the Fleet page says about itself while it is folded. Fleet was 28,700 pixels on a phone: twenty parts, all of them open,
 * and whether anything was wrong in one of them was only seen by reading it. Each says one line from its own answer; `bad` makes it amber, and is only for
 * what the owner can do something about. Pure, tested by scripts/test-fleet-says.mjs.
 */
export type Says = { text: string; bad?: boolean };

const H = 3_600_000;
const DAY = 24 * H;
/** A nightly copy older than this missed a night. */
export const COPY_LATE = 36 * H;

/** "3 h ago": whole words, because this is read and not glanced at in a column. */
export function agoWords(at: number, now: number): string {
  const s = Math.max(0, now - at);
  if (s < 60_000) return "just now";
  if (s < H) return `${Math.round(s / 60_000)} min ago`;
  if (s < DAY) return `${Math.round(s / H)} h ago`;
  return `${counted(Math.round(s / DAY), "day")} ago`;
}

/** "A, B and 2 more" */
export const few = (names: string[], most = 2): string =>
  names.length <= most ? names.join(" and ") : `${names.slice(0, most).join(", ")} and ${names.length - most} more`;

const ACTIVE = ["queued", "sent", "running"];
type VersionOf = { label: string; online: boolean; /** what it runs; an old version doesn't say */ build?: unknown; buildDamaged?: unknown; compare: { behind: number; ahead?: number; docsOnly?: boolean } | null; job?: { status: string }; waiting?: unknown };
export function versionsSay(machines: VersionOf[], short: string | undefined, rolling = false): Says {
  const busy = machines.filter((m) => m.job && ACTIVE.includes(m.job.status));
  const broken = machines.filter((m) => m.buildDamaged);
  const behind = machines.filter((m) => m.compare && m.compare.behind > 0 && !m.compare.docsOnly);
  if (broken.length) return { text: `The version on ${few(broken.map((m) => m.label))} is incomplete`, bad: true };
  if (busy.length || rolling) return { text: busy.length ? `Updating ${few(busy.map((m) => m.label))}` : "An update is going round" };
  if (behind.length) {
    const off = behind.filter((m) => !m.online);
    // one that is off gets it when it is back: nothing to do about it
    return { text: `${few(behind.map((m) => m.label))} ${behind.length === 1 ? "is" : "are"} behind${off.length === behind.length ? ", and off" : ""}`, bad: off.length < behind.length };
  }
  // its version is known and GitHub's list hasn't got it. Without GitHub's answer (`short`) that can't be said of any
  const odd = machines.filter((m) => (m.compare ? (m.compare.ahead ?? 0) > 0 : m.build && short));
  if (odd.length) return { text: `${few(odd.map((m) => m.label))} ${odd.length === 1 ? "runs" : "run"} something that isn't on GitHub` };
  const silent = machines.filter((m) => !m.compare && !m.build);
  if (silent.length) return { text: `The version of ${few(silent.map((m) => m.label))} isn't known: run update.cmd there once`, bad: silent.some((m) => m.online) };
  if (machines.some((m) => !m.compare)) return { text: "GitHub hasn't answered yet" };
  if (!machines.length) return { text: "" };
  return { text: `${machines.length === 1 ? "Up to date" : `All ${machines.length} up to date`}${short ? ` (${short})` : ""}` };
}

type AccountOf = { tool: string; label: string; status: string; usedPercent?: number; windowLabel?: string };
export function accountsSay(accounts: AccountOf[]): Says {
  const at = accounts.filter((a) => a.status === "limited");
  if (at.length) return { text: `At its limit: ${few(at.map((a) => a.label))}`, bad: true };
  const near = accounts.filter((a) => a.status === "near");
  if (near.length) return { text: `Near its limit: ${few(near.map((a) => `${a.label}${a.usedPercent !== undefined ? ` ${Math.round(a.usedPercent)}%` : ""}`))}`, bad: true };
  const most = accounts.filter((a) => a.usedPercent !== undefined).sort((a, b) => b.usedPercent! - a.usedPercent!)[0];
  if (most) return { text: `Most used: ${most.label}, ${Math.round(most.usedPercent!)}%${most.windowLabel ? ` ${most.windowLabel}` : ""}` };
  return { text: accounts.length ? counted(accounts.length, "sign-in") : "No plans in use yet" };
}

type SetupOf = { label: string; clis: { name: string; version?: string }[]; modelPull?: { model: string; state: string } };
/** Is `a` a newer version than `b`? By its numbers: 2.1.9 comes before 2.1.10. */
export function newerVersion(a: string, b: string): boolean {
  const n = (v: string) => (v.match(/\d+/g) ?? []).slice(0, 4).map(Number);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
export function setupSay(machines: SetupOf[], jobs: { status: string; hostLabel?: string }[]): Says {
  const busy = jobs.filter((j) => j.status === "running" || j.status === "queued");
  if (busy.length) return { text: `A change is under way${busy[0].hostLabel ? ` on ${busy[0].hostLabel}` : ""}` };
  const pull = machines.find((m) => m.modelPull?.state === "running");
  if (pull) return { text: `${pull.label} is downloading ${pull.modelPull!.model}` };
  const claude = machines.map((m) => ({ label: m.label, v: m.clis.find((c) => c.name === "Claude Code")?.version })).filter((m): m is { label: string; v: string } => Boolean(m.v));
  const newest = claude.reduce<string | null>((a, m) => (!a || newerVersion(m.v, a) ? m.v : a), null);
  const older = claude.filter((m) => newest && newerVersion(newest, m.v));
  // most of them behind one: say who has it, not everybody who hasn't
  if (older.length > claude.length / 2) return { text: `Only ${few(claude.filter((m) => !older.includes(m)).map((m) => m.label))} ${claude.length - older.length === 1 ? "has" : "have"} the newest Claude Code` };
  if (older.length) return { text: `An older Claude Code on ${few(older.map((m) => m.label))}` };
  return { text: claude.length > 1 ? `The same Claude Code on all ${claude.length}` : "" };
}

export function fallbackSay(enabled: boolean, order: string[], steps: { step: string; label: string; ok: boolean }[]): Says {
  if (!enabled) return { text: "At a limit, work waits: switched off" };
  const next = order.map((s) => steps.find((x) => x.step === s)).filter((s) => s?.ok).map((s) => s!.label);
  return next.length ? { text: `At a limit: ${next.slice(0, 3).join(", then ")}` } : { text: "At a limit, no other tool is ready", bad: true };
}

export function wakeSay(machines: { label: string; online: boolean; canWake: boolean; level: string }[]): Says {
  const off = machines.filter((m) => !m.online);
  const can = machines.filter((m) => m.canWake).length;
  if (off.length) return { text: `${few(off.map((m) => m.label))} ${off.length === 1 ? "is" : "are"} off${off.some((m) => m.canWake) ? ", can be woken" : ""}`, bad: off.some((m) => m.canWake) };
  return { text: machines.length ? `All on. ${can} of ${machines.length} can be woken` : "" };
}

export function outputsSay(v: { config: { enabled: boolean } | null; here?: string | null; check?: { ok: boolean } | null }): Says {
  if (!v.config) return { text: "Not set up" };
  if (!v.config.enabled) return { text: "Switched off" };
  if (v.check && !v.check.ok) return { text: "The folder can't be used", bad: true };
  const folder = v.here?.split(/[\\/]/).filter(Boolean).pop();
  return { text: folder ? `Copied to ${folder}` : "On" };
}

export function vaultBackupSay(c: { enabled: boolean; lastAt?: number; lastBy?: string; lastResult?: string } | null | undefined, now: number): Says {
  if (!c) return { text: "Not set up" };
  if (!c.enabled) return { text: "Switched off" };
  if (c.lastResult?.startsWith("Didn't")) return { text: "The last copy didn't work", bad: true };
  if (!c.lastAt) return { text: "No copy yet" };
  return { text: `Last copy ${agoWords(c.lastAt, now)}${c.lastBy ? ` by ${c.lastBy}` : ""}`, bad: now - c.lastAt > COPY_LATE };
}

type Copier = { host: string; label?: string; finishedAt?: number; error?: string; running?: boolean; /** left out of the backup, by the owner */ off?: boolean };
/** `on`: the machines that are on. One that is off or gone for good is not late, and neither is one that has never made a copy: it says so inside. */
export function machineBackupSay(c: { enabled: boolean; hour: number } | null | undefined, others: Copier[], on: string[], now: number): Says {
  if (!c) return { text: "Not set up" };
  if (!c.enabled) return { text: "Switched off" };
  const out = others.filter((o) => o.off);
  const here = others.filter((o) => on.includes(o.host) && !o.off);
  const broken = here.filter((o) => o.error && !o.running);
  if (broken.length) return { text: `Didn't work on ${few(broken.map((o) => o.label ?? o.host))}`, bad: true };
  const late = here.filter((o) => o.finishedAt && !o.running && now - o.finishedAt > COPY_LATE);
  if (late.length) return { text: `No copy of ${few(late.map((o) => o.label ?? o.host))} for ${counted(Math.round((now - Math.min(...late.map((o) => o.finishedAt!))) / DAY), "day")}`, bad: true };
  return { text: out.length ? `Each night after ${hourText(c.hour)}, not ${few(out.map((o) => o.label ?? o.host))}` : `Every machine, each night after ${hourText(c.hour)}` };
}

/** `approve`: the machines where Codex waits for the owner's approval before it tells a new session anything (rule 362) */
export function notesSay(s: { enabled: boolean }, sessions: number, noted: number, paused?: string, approve: string[] = []): Says {
  if (approve.length) return { text: `Codex waits for your approval on ${few(approve)}`, bad: true };
  if (!s.enabled) return { text: "Switched off" };
  if (paused) return { text: "Waiting: Claude can't write here just now" };
  return { text: `${noted.toLocaleString("en-US")} notes of ${sessions.toLocaleString("en-US")} sessions` };
}

export function frontSay(v: { url: string | null; mode: string; state: { connected: boolean } }): Says {
  if (!v.url) return { text: "Not set up" };
  if (v.mode === "off") return { text: "This machine stays off it" };
  return v.state.connected ? { text: v.mode === "view" ? "Connected, for looking only" : "Connected" } : { text: "Not connected", bad: true };
}

export const actionsSay = (unmatched: number, rows: number): Says =>
  unmatched ? { text: `${counted(unmatched, "request")} nobody says they sent`, bad: true } : { text: rows ? "Every request is accounted for" : "None yet" };

export function networkSay(listening: boolean, machines: { label: string; online: boolean; mode: string; network?: string; probe?: { ok: boolean } | null }[]): Says {
  if (!listening) return { text: "Other machines can't reach this one directly", bad: true };
  const near = machines.filter((m) => m.online && m.mode !== "offlan" && m.network !== "other");
  const deaf = near.filter((m) => m.probe && !m.probe.ok);
  if (deaf.length) return { text: `${few(deaf.map((m) => m.label))} ${deaf.length === 1 ? "doesn't" : "don't"} answer directly`, bad: true };
  if (!machines.length) return { text: "Only this machine" };
  return { text: near.length ? `${counted(near.length, "other machine")} on this network` : "No other machine on this network" };
}

export function limitsSay(v: { maxRunning: number; timeoutMin: number; commands: boolean }): Says {
  const t = v.timeoutMin % 60 ? `${v.timeoutMin} min` : `${v.timeoutMin / 60} h`;
  return { text: `${v.maxRunning} at once, ${t} each${v.commands ? "" : ", no commands"}` };
}

export const peopleSay = (people: { name: string }[]): Says => ({ text: people.length ? few(people.map((p) => p.name)) : "Only you" });

export function alertsSay(hooksOn: boolean, hook: string | undefined): Says {
  if (!hooksOn) return { text: "Switched off" };
  return hook === "missing" || hook === "outdated" ? { text: "On, but not in place on this machine yet", bad: true } : { text: "On for all your machines" };
}

export function bridgeSay(v: { settings: { enabled: boolean }; statusUpdatedAt?: number | null; tasks: { status: string }[] }, now: number): Says {
  const wait = v.tasks.filter((t) => t.status === "awaiting-approval").length;
  if (!v.settings.enabled) return { text: "Switched off" };
  if (wait) return { text: `${counted(wait, "task")} waiting for your yes`, bad: true };
  return { text: v.statusUpdatedAt ? `Status written ${agoWords(v.statusUpdatedAt, now)}` : "On" };
}

export function talosSay(s: { notify: boolean; digest: boolean; digestAt: string } | null, routine: boolean | undefined): Says {
  if (!s) return { text: "" };
  const parts = [s.notify ? "Tells you what happens" : "Quiet", s.digest ? `a summary at ${timeText(s.digestAt)}` : "", routine ? "routine work without a yes" : ""].filter(Boolean);
  return { text: parts.join(", ") };
}
