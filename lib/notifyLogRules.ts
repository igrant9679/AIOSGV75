/**
 * The notifications log (rule 113), the pure part: what a record of one notification holds, how a record that
 * arrived from another machine is checked, and how every machine's records are put together. No imports, so
 * scripts/test-notify-log.mjs runs it without a build.
 *
 * The owner couldn't be told whether the 11:58 "Idris-2 went quiet" alert (2026-12-07) reached the phone or
 * Telegram: the alert's own vault record is cleared once the machine is back, and nothing else kept it.
 */

export type NotifyChannel = "phone" | "telegram";

export interface NotifyEntry {
  at: number;
  channel: NotifyChannel;
  /** the notification's title and first line, shortened */
  what: string;
  /** a phone notification's tag ("no-master", "machine-quiet", "test", …) */
  tag?: string;
  /** phone: accepted by at least one device's push service; Telegram: accepted by Telegram */
  ok: boolean;
  /** "to 2 of 2 devices (iPhone, Windows)", "Bot API 400: chat not found", "nobody has notifications on" */
  detail: string;
  /** the machine that sent it (filled in when the machines' records are put together) */
  host?: string;
  label?: string;
}

export interface SharedNotifyLog {
  v: 1;
  host: string;
  label: string;
  publishedAt: number;
  entries: NotifyEntry[];
}

export const clip = (s: unknown, n: number): string => {
  const t = (typeof s === "string" ? s : "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** A record from another machine is data: keep only known fields, shortened. Null when it isn't a record. */
export function cleanEntry(x: unknown): NotifyEntry | null {
  if (!x || typeof x !== "object") return null;
  const e = x as Record<string, unknown>;
  if (typeof e.at !== "number" || !Number.isFinite(e.at)) return null;
  if (e.channel !== "phone" && e.channel !== "telegram") return null;
  return {
    at: e.at,
    channel: e.channel,
    what: clip(e.what, 160),
    tag: typeof e.tag === "string" && /^[\w:-]{1,40}$/.test(e.tag) ? e.tag : undefined,
    ok: e.ok === true,
    detail: clip(e.detail, 200),
  };
}

/** One machine's shared file, checked; null when it isn't one. */
export function cleanShared(x: unknown): SharedNotifyLog | null {
  if (!x || typeof x !== "object") return null;
  const f = x as Record<string, unknown>;
  if (f.v !== 1 || typeof f.host !== "string" || !Array.isArray(f.entries)) return null;
  const host = clip(f.host, 64);
  return {
    v: 1,
    host,
    label: clip(f.label, 64) || host,
    publishedAt: typeof f.publishedAt === "number" ? f.publishedAt : 0,
    entries: f.entries.map(cleanEntry).filter((e): e is NotifyEntry => e !== null),
  };
}

export interface NotifyView {
  entries: NotifyEntry[];
  counts: { phone: number; telegram: number; failed: number };
  /** each machine's shared copy and how old it is: a machine's newest sends show only once it has shared them */
  machines: { host: string; label: string; publishedAt: number; self: boolean }[];
}

/** This machine's live records plus every other machine's shared copy, newest first, since `since`. */
export function mergeNotify(self: { host: string; label: string; entries: NotifyEntry[] }, shared: SharedNotifyLog[], since: number, now = Date.now()): NotifyView {
  const me = self.host.toLowerCase();
  const all: NotifyEntry[] = self.entries.map((e) => ({ ...e, host: self.host, label: self.label }));
  const machines: NotifyView["machines"] = [{ host: self.host, label: self.label, publishedAt: now, self: true }];
  for (const f of shared) {
    if (f.host.toLowerCase() === me) continue;
    machines.push({ host: f.host, label: f.label, publishedAt: f.publishedAt, self: false });
    for (const e of f.entries) all.push({ ...e, host: f.host, label: f.label });
  }
  const entries = all.filter((e) => e.at >= since).sort((a, b) => b.at - a.at);
  return {
    entries,
    counts: {
      phone: entries.filter((e) => e.channel === "phone").length,
      telegram: entries.filter((e) => e.channel === "telegram").length,
      failed: entries.filter((e) => !e.ok).length,
    },
    machines: machines.sort((a, b) => (a.self ? -1 : b.self ? 1 : a.label.localeCompare(b.label))),
  };
}

/** "7d" / "24h" / "3" (days) → milliseconds; 1 day to 30 days, 7 by default. */
export function cleanSpan(x: string | null | undefined): number {
  const m = /^(\d{1,3})\s*([dh]?)$/i.exec((x ?? "").trim());
  const HOUR = 3_600_000;
  if (!m) return 7 * 24 * HOUR;
  const n = Number(m[1]) * (m[2].toLowerCase() === "h" ? HOUR : 24 * HOUR);
  return Math.min(30 * 24 * HOUR, Math.max(HOUR, n));
}

/** Words for a phone send's outcome. */
export function phoneDetail(r: { sent: number; failed: number; gone: number; total: number; labels: string[]; /** of `failed`: no answer at all, so this machine's own connection (rule 215) */ unreached?: number }): string {
  if (!r.total) return "nobody has phone notifications switched on";
  const names = r.labels.length ? ` (${r.labels.join(", ")})` : "";
  const cut = r.unreached ?? 0;
  const extra = [r.failed - cut > 0 && `${r.failed - cut} refused by the push service`, cut > 0 && `the push service couldn't be reached for ${cut} (this machine's own connection)`, r.gone && `${r.gone} no longer valid (removed)`].filter(Boolean).join(", ");
  return `to ${r.sent} of ${r.total} device${r.total === 1 ? "" : "s"}${names}${extra ? `; ${extra}` : ""}`;
}

const PHONE_RE = /\b(?:iPhone|iPad|Android)\b/i;

export interface NotifyHealth {
  level: "ok" | "info" | "warn";
  detail: string;
  fix?: string;
}

/**
 * Health's "Notifications reach you" (rule 114), judged by the master from the devices signed up for phone
 * notifications and the last day of the notifications log (every machine's). Never "fail": a fail is what makes
 * Health send a Telegram message, and this check is often about Telegram itself.
 */
export function notifyHealth(devices: { label: string }[], entries: NotifyEntry[], telegramSetUp: boolean, hermesApp?: string | null): NotifyHealth {
  const phones = devices.filter((d) => PHONE_RE.test(d.label));
  const tg = entries.filter((e) => e.channel === "telegram").sort((a, b) => b.at - a.at);
  const ph = entries.filter((e) => e.channel === "phone" && e.tag !== "test").sort((a, b) => b.at - a.at);
  const who = (e: NotifyEntry) => e.label || e.host || "a machine";
  const problems: string[] = [];
  let level: NotifyHealth["level"] = "ok";
  let fix: string | undefined;
  const raise = (l: "info" | "warn") => {
    if (l === "warn" || level === "ok") level = l;
  };

  if (tg[0] && !tg[0].ok) {
    raise("warn");
    problems.push(`The last Telegram message (from ${who(tg[0])}) didn't get through: ${tg[0].detail}.`);
    fix = "Check the bot token and chat ID in Settings → This network → Telegram on the machine that sent it.";
  } else if (tg.some((e) => !e.ok)) {
    raise("info");
    problems.push(`${tg.filter((e) => !e.ok).length} of ${tg.length} Telegram messages in the last day didn't get through (the latest did).`);
  }
  if (!telegramSetUp) {
    raise("info");
    problems.push("This network has no Telegram chat set, so alerts go to phones only.");
  }
  // reaching nobody because nobody signed up is said below; this is devices that were there and refused it
  if (ph[0] && !ph[0].ok && !/^nobody|no longer gets/.test(ph[0].detail)) {
    raise("warn");
    problems.push(`The last phone notification (from ${who(ph[0])}) reached no device: ${ph[0].detail}.`);
    fix ??= hermesApp && /Hermes app/.test(ph[0].detail) ? "Inbox → Send a test to the Hermes app. If it fails again, open the app and reconnect it to that Hermes; until then alerts take the other way." : "Open Daedalus on the phone, Inbox → Notifications on this device: switch off and on again, then Send a test.";
  }
  if (hermesApp) {
    /* rule 206: the Hermes app is the phone; a browser signed up as well is only the way round */
  } else if (!devices.length) {
    raise("info");
    problems.push("No device gets phone notifications.");
    fix ??= "On your phone: Inbox → Notifications on this device → Switch on (on an iPhone, add Daedalus to the home screen first).";
  } else if (!phones.length) {
    raise("info");
    problems.push(`Only ${[...new Set(devices.map((d) => d.label))].join(", ")} get${devices.length === 1 ? "s" : ""} phone notifications: no phone is signed up.`);
    fix ??= "On your phone: Inbox → Notifications on this device → Switch on (on an iPhone, add Daedalus to the home screen first).";
  }
  const sent = `In the last day: ${ph.filter((e) => e.ok).length} phone notification${ph.filter((e) => e.ok).length === 1 ? "" : "s"} and ${tg.filter((e) => e.ok).length} Telegram message${tg.filter((e) => e.ok).length === 1 ? "" : "s"} got through.`;
  if (level === "ok") {
    const on = phones.map((d) => d.label);
    if (hermesApp) return { level, detail: `${sent} The Hermes app is reached through ${hermesApp}.` };
    return { level, detail: `${sent} Phones signed up: ${[...new Set(on)].join(", ")}.` };
  }
  return { level, detail: `${problems.join(" ")} ${sent}`, fix };
}
