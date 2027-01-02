/**
 * Rule 277: how much of a plan is used, as Claude Code itself says it. Every headless run prints one line about the account's
 * limits (`rate_limit_event`), also the small calls Daedalus makes all day, so the figure costs nothing extra. Pure, no
 * imports: scripts/test-plan-use.mjs. lib/planUse.ts keeps the readings, lib/sessions.ts puts them on the Claude meter,
 * lib/accountUsage.ts takes the newest of every machine on the account, and Autopilot leaves the owner their part (rule 278).
 */

/** One limit of a plan: the week's, the five hours', or one model's share of the week. */
export interface PlanWindow {
  /** as Fleet → Accounts shows it: "weekly", "5h window", "weekly, Opus" */
  label: string;
  /** 0-100 */
  used: number;
  resetsAt?: number;
  /** when that was so */
  at: number;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const KIND = /^[a-z][a-z0-9_]{2,40}$/;
const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, twelve: 12 };

/** "seven_day" → "weekly", "five_hour" → "5h window", "seven_day_opus" → "weekly, Opus". */
export function planLabel(kind: string): string {
  const m = /^([a-z]+|\d+)_(day|hour)s?(?:_(.+))?$/.exec(kind);
  const n = m ? (NUMBERS[m[1]] ?? Number(m[1])) : NaN;
  if (!m || !n) return kind.replace(/_/g, " ");
  const base = m[2] === "hour" ? `${n}h window` : n === 7 ? "weekly" : n === 1 ? "daily" : `${n}-day window`;
  return m[3] ? `${base}, ${m[3].split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")}` : base;
}

/** The limits one line of `claude -p --output-format stream-json` tells about; none for any other line. */
export function readRateEvent(e: unknown, at: number): PlanWindow[] {
  const o = e as { type?: unknown; rate_limit_info?: Record<string, unknown> } | null;
  const info = o?.type === "rate_limit_event" && o.rate_limit_info && typeof o.rate_limit_info === "object" ? o.rate_limit_info : null;
  if (!info) return [];
  const one = (kind: string, w: { utilization?: unknown; resetsAt?: unknown }): PlanWindow[] => {
    const u = num(w?.utilization);
    if (u === undefined || u < 0 || !KIND.test(kind)) return [];
    const reset = num(w.resetsAt);
    // a share (0.15); a version that says 15 is understood too
    return [{ label: planLabel(kind), used: Math.min(100, Math.round(u > 2 ? u : u * 100)), ...(reset ? { resetsAt: reset < 1e12 ? reset * 1000 : reset } : {}), at }];
  };
  const all = info.unifiedWindows && typeof info.unifiedWindows === "object" ? Object.entries(info.unifiedWindows as Record<string, { utilization?: unknown; resetsAt?: unknown }>).slice(0, 12).flatMap(([k, w]) => one(k, w ?? {})) : [];
  return all.length ? all : typeof info.rateLimitType === "string" ? one(info.rateLimitType, info) : [];
}

/**
 * Rule 378: what happens when a plan's limit is reached. "off": work stops, and nothing more is charged. "on": it goes on, and is charged by
 * use (Claude calls it usage credits, before that extra usage). "using": that is so now. "empty": switched on, but the credit is used up or its spending cap reached, so work stops.
 */
export interface ExtraUse {
  says: "off" | "on" | "using" | "empty";
  at: number;
  /** "using": when the limit that was passed starts again, ms: from then on the plan pays again */
  until?: number;
  /** read in the login's own profile, which knows the switch and nothing else */
  switch?: true;
}
const SAYS = ["off", "on", "using", "empty"];
/** Why it is refused, as Claude Code 2.1.358 lists it. What isn't here means that nobody switched it on (disabled, a limit of 0). */
const REFUSED: Record<string, ExtraUse["says"] | null> = { out_of_credits: "empty", org_level_disabled_until: "empty", fetch_error: null, unknown: null };
const ms = (v: unknown): number | undefined => ((n) => (n === undefined ? n : n < 1e12 ? n * 1000 : n))(num(v));
/** From the same line as the limits; null when it doesn't say (an older version). */
export function readExtra(e: unknown, at: number): ExtraUse | null {
  const o = e as { type?: unknown; rate_limit_info?: { overageStatus?: unknown; overageDisabledReason?: unknown; isUsingOverage?: unknown; resetsAt?: unknown } } | null;
  const i = o?.type === "rate_limit_event" ? o.rate_limit_info : null;
  if (!i || typeof i !== "object") return null;
  const until = ms(i.resetsAt);
  if (i.isUsingOverage === true) return { says: "using", at, ...(until ? { until } : {}) };
  if (i.overageStatus === "allowed" || i.overageStatus === "allowed_warning") return { says: "on", at };
  if (i.overageStatus !== "rejected") return null;
  const why = String(i.overageDisabledReason ?? "");
  const says = why in REFUSED ? REFUSED[why] : "off";
  return says && { says, at };
}
/** From another machine or a file: only what this knows. */
export function cleanExtra(raw: unknown): ExtraUse | undefined {
  const x = raw as ExtraUse | null | undefined;
  return x && SAYS.includes(x.says) && num(x.at) !== undefined ? { says: x.says, at: x.at, ...(num(x.until) ? { until: x.until } : {}), ...(x.switch === true ? { switch: true as const } : {}) } : undefined;
}
/** The switch as Claude Code keeps it in the login's profile: known before anything ran here. */
export function switchOf(profile: { hasExtraUsageEnabled?: unknown; profileFetchedAt?: unknown } | null | undefined): ExtraUse | undefined {
  const at = num(profile?.profileFetchedAt);
  return typeof profile?.hasExtraUsageEnabled === "boolean" && at !== undefined ? { says: profile.hasExtraUsageEnabled ? "on" : "off", at, switch: true } : undefined;
}
/** One line for a login, in words. */
export const extraWords = (x: ExtraUse): string =>
  ({
    off: "Usage credits are off: at the limit work stops, and nothing is charged beyond the plan.",
    on: "Usage credits are on: past the limit work goes on, and is charged on top of the plan.",
    using: "Past its plan: its work is charged by use now (usage credits).",
    empty: "Usage credits are on, but used up or at their spending cap: at the limit work stops.",
  })[x.says];

/** Readings of one account put together: the newest of each limit, without those that have started again since. */
export function mergeWindows(lists: (PlanWindow[] | undefined)[], now: number): PlanWindow[] {
  const by = new Map<string, PlanWindow>();
  for (const w of lists.flatMap((l) => l ?? [])) {
    const had = by.get(w.label);
    if (!had || w.at > had.at) by.set(w.label, w);
  }
  return [...by.values()].filter((w) => w.resetsAt === undefined || w.resetsAt > now).sort((a, b) => b.used - a.used);
}

/** From another machine or a file: only what this knows. */
export function cleanWindows(raw: unknown): PlanWindow[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 12).flatMap((r) => {
    const w = r as Partial<PlanWindow> | null;
    const used = num(w?.used);
    const at = num(w?.at);
    if (!w || typeof w.label !== "string" || !w.label || used === undefined || at === undefined) return [];
    return [{ label: w.label.slice(0, 40), used: Math.max(0, Math.min(100, used)), ...(num(w.resetsAt) ? { resetsAt: w.resetsAt } : {}), at }];
  });
}

/** "weekly" → "this week's plan", for a sentence ("82% of this week's plan is used"). */
export function windowWords(label: string): string {
  const [base, model] = label.split(", ");
  const hours = /^(\d+)h window$/.exec(base);
  const t = base === "weekly" ? "this week's plan" : base === "daily" ? "today's plan" : hours ? `this ${hours[1]}-hour window` : "the plan";
  return model ? `${t} for ${model}` : t;
}

/**
 * The limit that says it is time to leave the rest to the owner, or null while there is room. `keep`: how much stays
 * theirs, in percent. Of several, the one that takes longest to start again.
 */
export function pastShare(windows: PlanWindow[], keep: number, now: number): PlanWindow | null {
  if (keep <= 0) return null;
  const over = windows.filter((w) => w.used >= 100 - keep && (w.resetsAt === undefined || w.resetsAt > now));
  return over.sort((a, b) => (b.resetsAt ?? Infinity) - (a.resetsAt ?? Infinity))[0] ?? null;
}
