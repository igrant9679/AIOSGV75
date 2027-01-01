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
  /** rule 225, on a managed network: handed to the owner's own network ("home"), or one that network sends itself ("own"); not a failure */
  passed?: "home" | "own";
  /**
   * Rule 257: one that reached nobody here, whole, with the page it opens. The owner's own network has it sealed for the
   * owner's devices (lib/netAlerts.ts); it is kept on this network only.
   */
  note?: { title: string; body: string; url: string };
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

/** The whole text of an alert that reached nobody, checked; undefined when there is none. */
export function cleanWhole(x: unknown): NotifyEntry["note"] {
  const n = x as { title?: unknown; body?: unknown; url?: unknown } | null | undefined;
  if (!n || typeof n !== "object" || typeof n.title !== "string" || !n.title.trim()) return undefined;
  const url = typeof n.url === "string" && n.url.length <= 500 && /^\/(?![/\\])/.test(n.url) ? n.url : "/inbox";
  return { title: clip(n.title, 140), body: clip(n.body, 400), url };
}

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
    tag: typeof e.tag === "string" && /^[\w:-]{1,60}$/.test(e.tag) ? e.tag : undefined, // waitingNote's tags have 60
    ok: e.ok === true,
    detail: clip(e.detail, 200),
    ...(e.ok !== true && cleanWhole(e.note) ? { note: cleanWhole(e.note) } : {}),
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
  /** rule 350: how many alerts that were (an older version doesn't say) */
  told?: { alerts: number; failed: number };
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

const OWN_LINE_RE = /this machine's own connection/;
/**
 * Rule 225: failures that say nothing about Telegram or the phone. A machine that had lost its own connection (its
 * phone send in the same minutes couldn't reach the push service at all) couldn't have sent anything anywhere: on
 * 25 Dec 2026 Idris-2, off the Wi-Fi, accounted for 51 "Telegram messages that didn't get through".
 */
export function cutOffFailures(entries: NotifyEntry[]): Set<NotifyEntry> {
  const lost = entries.filter((e) => e.channel === "phone" && !e.ok && OWN_LINE_RE.test(e.detail));
  return new Set(entries.filter((e) => !e.ok && (OWN_LINE_RE.test(e.detail) || lost.some((l) => (l.host ?? "") === (e.host ?? "") && Math.abs(l.at - e.at) < 5 * 60_000))));
}

const NOTHING_HERE_RE = /^(?:nobody has phone notifications|no chat ID set|handed to your own network)/;
/**
 * Rule 225: on a network whose alerts the owner's own one passes on (rule 216), an alert left three records, all
 * "failed": no phone here, no Telegram here, handed over. It is one alert, and it did reach the owner. `passedOn`
 * says which are handed over (netAlertRules `alertsOf`); the rest (the morning summary, a test) the owner's own
 * network has in its own words. The records themselves stay as they are: handing over is read from them.
 */
export function foldPassedOn(entries: NotifyEntry[], passedOn: (e: NotifyEntry) => boolean): NotifyEntry[] {
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 60);
  const out: (NotifyEntry & { group?: boolean })[] = [];
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    if (e.ok || !NOTHING_HERE_RE.test(e.detail)) {
      out.push(e);
      continue;
    }
    const goes = passedOn(e);
    const twin = out.find((x) => x.group && x.host === e.host && x.at - e.at < 3 * 60_000 && ((x.channel !== e.channel && x.at - e.at < 5000) || words(x.what).startsWith(words(e.what).slice(0, 24)) || words(e.what).startsWith(words(x.what).slice(0, 24))));
    if (twin) {
      if (goes && twin.passed !== "home") Object.assign(twin, { passed: "home", detail: PASSED });
      continue;
    }
    out.push({ ...e, passed: goes ? "home" : "own", detail: goes ? PASSED : "nothing is set up here for it, and your own network sends its own", group: true });
  }
  return out.map((e) => {
    const { group, ...rest } = e;
    void group;
    return rest;
  });
}
const PASSED = "passed on to you through your own network";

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

/**
 * Rule 350: how one that got through reads in the list: to how many devices, never every one of their names (the whole
 * record is a tap away). Anything else is said in its own words.
 */
export function sentShort(e: { channel: NotifyChannel; ok: boolean; detail: string }): string {
  if (!e.ok) return e.detail;
  if (e.channel === "telegram") return "on Telegram";
  const m = /^to (\d+) of (\d+) devices?/.exec(e.detail);
  if (!m) return e.detail;
  const n = m[2] === "1" ? "1 device" : `${m[2]} devices`;
  return m[1] === m[2] ? `to ${n}` : `to ${m[1]} of ${n}`;
}

const plainWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 24);
/**
 * Rule 350: how many alerts the records are. One sent to the phones and to Telegram leaves two; it is one alert, and it didn't get through only
 * when neither took it (somebody without Telegram read that half of their alerts were lost).
 */
export function alertsTold(entries: NotifyEntry[]): { alerts: number; failed: number } {
  const out: { at: number; host: string; words: string; by: NotifyChannel[]; ok: boolean }[] = [];
  for (const e of [...entries].sort((a, b) => b.at - a.at)) {
    const host = (e.host ?? "").toLowerCase(), words = plainWords(e.what), ok = e.ok || Boolean(e.passed);
    const twin = out.find((x) => x.host === host && !x.by.includes(e.channel) && x.at - e.at < 60_000 && words && x.words && (x.words.startsWith(words) || words.startsWith(x.words)));
    if (twin) {
      twin.by.push(e.channel);
      twin.ok ||= ok;
    } else out.push({ at: e.at, host, words, by: [e.channel], ok });
  }
  return { alerts: out.length, failed: out.filter((x) => !x.ok).length };
}

/** What the folded list says about itself. `bad`: some didn't get through. */
export function toldSays(counts: { alerts: number; failed: number } | null, when: string): { text: string; bad?: boolean } {
  if (!counts) return { text: "Looking…" };
  const n = counts.alerts;
  if (!n) return { text: `Nothing ${when}.` };
  if (!counts.failed) return { text: n === 1 ? `1 alert ${when}, and it got through.` : `${n} alerts ${when}, all got through.` };
  return { text: counts.failed === n ? `${n === 1 ? "1 alert" : `${n} alerts`} ${when}, and ${n === 1 ? "it didn't get" : "none got"} through.` : `${counts.failed} of ${n} alerts ${when} didn't get through.`, bad: true };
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
export function notifyHealth(devices: { label: string; touch?: boolean; at?: number }[], entries: NotifyEntry[], telegramSetUp: boolean, hermesApp?: string | null): NotifyHealth {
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

  // rule 225: what a machine without a connection couldn't send says nothing about Telegram or the phone
  const cut = cutOffFailures(entries);
  const lastTg = tg.find((e) => !cut.has(e));
  const lostTg = tg.filter((e) => !e.ok && !cut.has(e));
  const cutTg = tg.filter((e) => cut.has(e));
  const from = (es: NotifyEntry[]) => {
    const n = new Map<string, number>();
    for (const e of es) n.set(who(e), (n.get(who(e)) ?? 0) + 1);
    return n.size === 1 ? `all from ${[...n.keys()][0]}` : [...n].sort((a, b) => b[1] - a[1]).map(([w, k]) => `${k} from ${w}`).join(", ");
  };
  const cutSay = cutTg.length ? ` ${cutTg.length} more ${cutTg.length === 1 ? "was" : "were"} tried by ${[...new Set(cutTg.map(who))].join(" and ")} while cut off from the internet, so nothing could be sent from there.` : "";
  if (lastTg && !lastTg.ok) {
    raise("warn");
    problems.push(`The last Telegram message (from ${who(lastTg)}) didn't get through: ${lastTg.detail}.`);
    fix = "Check the bot token and chat ID in Settings → This network → Telegram on the machine that sent it.";
  } else if (lostTg.length) {
    raise("info");
    problems.push(`${lostTg.length} of ${tg.length - cutTg.length} Telegram messages in the last day didn't get through, ${from(lostTg)} (the latest did).`);
  }
  if (!telegramSetUp) {
    raise("info");
    problems.push("This network has no Telegram chat set, so alerts go to phones only.");
  }
  // reaching nobody because nobody signed up is said below; this is devices that were there and refused it
  const lastPh = ph.find((e) => !cut.has(e));
  if (lastPh && !lastPh.ok && !/^nobody|no longer gets/.test(lastPh.detail)) {
    raise("warn");
    problems.push(`The last phone notification (from ${who(lastPh)}) reached no device: ${lastPh.detail}.`);
    fix ??= hermesApp && /Hermes app/.test(lastPh.detail) ? "Inbox → Send a test to the Hermes app. If it fails again, open the app and reconnect it to that Hermes; until then alerts take the other way." : "Open Daedalus on the phone, Inbox → Notifications on this device: switch off and on again, then Send a test.";
  }
  if (hermesApp) {
    /* rule 206: the Hermes app is the phone; a browser signed up as well is only the way round */
  } else if (!devices.length) {
    raise("info");
    problems.push("No device gets phone notifications.");
    fix ??= "On your phone: Inbox → Notifications on this device → Switch on (on an iPhone, add Daedalus to the home screen first).";
  } else if (!phones.length && devices.some((d) => d.touch === undefined && /^Mac\b/.test(d.label))) {
    // rule 223: an iPad says it is a Mac; only the device, or the owner, can say which
    const d = devices.find((x) => x.touch === undefined && /^Mac\b/.test(x.label))!;
    raise("info");
    problems.push(`${d.label} gets phone notifications and may be your iPad or iPhone: they say they are Macs. Until you say which, Telegram gets your alerts too.`);
    fix ??= "Inbox → Devices that get notifications: press Test beside it, see what rings, then press Yes, my iPad or iPhone. Opening Daedalus on it settles it too.";
  } else if (!phones.length) {
    raise("info");
    problems.push(`Only ${[...new Set(devices.map((d) => d.label))].join(", ")} get${devices.length === 1 ? "s" : ""} phone notifications: no phone is signed up.`);
    fix ??= "On your phone: Inbox → Notifications on this device → Switch on (on an iPhone, add Daedalus to the home screen first).";
  }
  const sent = `In the last day: ${ph.filter((e) => e.ok).length} phone notification${ph.filter((e) => e.ok).length === 1 ? "" : "s"} and ${tg.filter((e) => e.ok).length} Telegram message${tg.filter((e) => e.ok).length === 1 ? "" : "s"} got through.${cutSay}`;
  if (level === "ok") {
    const on = phones.map((d) => d.label);
    if (hermesApp) return { level, detail: `${sent} The Hermes app is reached through ${hermesApp}.` };
    return { level, detail: `${sent} Phones signed up: ${[...new Set(on)].join(", ")}.` };
  }
  return { level, detail: `${problems.join(" ")} ${sent}`, fix };
}
