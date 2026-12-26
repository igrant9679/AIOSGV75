/**
 * How a machine is connected: a cable or Wi-Fi, how strong the Wi-Fi is, how often it dropped (rule 101).
 * Pure: scripts/test-net-link.mjs.
 *
 * 2026-12-07: Idris-2 kept going quiet and its updates never arrived. It took a hand investigation to find it was on
 * Wi-Fi whose card answered on and off, with its cable port unused. The connection is now part of every machine's
 * load sample (lib/machineLoad.ts), shown on Fleet and in Health, and named when a machine goes quiet (rule 100).
 * Only the kind, signal, band, rate and drop count are kept: never the network's name or addresses.
 */

export interface NetLink {
  /** what carries its default route */
  kind: "wifi" | "wired" | "none";
  /** Wi-Fi signal, % (netsh); undefined = Windows didn't say (it needs location access on some builds) */
  signal?: number;
  /** "2.4 GHz" | "5 GHz" | "6 GHz" */
  band?: string;
  /** link speed, Mb/s (Wi-Fi: the receive rate) */
  rateMbps?: number;
  /** how often its Wi-Fi was gone in the last 24 hours (since rule 220: outages; before: event 8003, every hiccup) */
  drops24h?: number;
  /** when, newest last (rule 220): what lets the machines' drops be laid side by side */
  outages?: Outage[];
  /** when Windows was asked */
  at?: number;
  /** it has a wired port with no cable in it */
  cableFree?: boolean;
}

/** The Wi-Fi was gone from `at` (ms) for `s` seconds. */
export interface Outage {
  at: number;
  s: number;
}

export type LinkLevel = "ok" | "info" | "warn";

/** Weak below WEAK_SIGNAL, poor below POOR_SIGNAL; unsteady at DROPS_SOME drops a day, bad at DROPS_BAD (lib/quietRules.ts wifiHint uses the same 70 and 3). */
export const WEAK_SIGNAL = 70;
export const POOR_SIGNAL = 50;
export const DROPS_SOME = 3;
export const DROPS_BAD = 6;

const speed = (mbps: number) => (mbps >= 1000 ? `${Math.round(mbps / 100) / 10} Gb/s` : `${mbps} Mb/s`);

/** Short line for Fleet: "Wi-Fi 86% · 6 GHz · 2 drops today", "Cable 1 Gb/s". */
export function linkLine(l: NetLink | undefined): string {
  if (!l) return "";
  if (l.kind === "none") return "No network";
  if (l.kind === "wired") return `Cable${l.rateMbps ? ` ${speed(l.rateMbps)}` : ""}`;
  const parts = [`Wi-Fi${typeof l.signal === "number" ? ` ${l.signal}%` : ""}`];
  if (l.band) parts.push(l.band);
  if (l.drops24h) parts.push(`${l.drops24h} drop${l.drops24h === 1 ? "" : "s"} in 24 h`);
  return parts.join(" · ");
}

/** Is this connection a problem? Wi-Fi only: a cable is never the trouble here. `shared`: its drops that other machines had too. */
export function linkVerdict(l: NetLink | undefined, shared?: SharedWith): { level: LinkLevel; detail: string; fix?: string } | null {
  if (!l) return null;
  if (l.kind === "none") return { level: "warn", detail: "No network connection right now.", fix: "Check the Wi-Fi or plug in a network cable." };
  if (l.kind === "wired") return { level: "ok", detail: `On a network cable${l.rateMbps ? ` (${speed(l.rateMbps)})` : ""}.` };
  const sig = l.signal;
  const drops = l.drops24h ?? 0;
  // drops the other machines had in the same minutes are the network's: they don't count against this one
  const own = Math.max(0, drops - (shared?.hits ?? 0));
  const bad = (typeof sig === "number" && sig < POOR_SIGNAL) || own >= DROPS_BAD;
  const some = (typeof sig === "number" && sig < WEAK_SIGNAL) || own >= DROPS_SOME;
  const what: string[] = [];
  if (typeof sig === "number") what.push(`signal ${sig}%${l.band ? ` on ${l.band}` : ""}`);
  if (l.drops24h !== undefined) what.push(`dropped ${drops} time${drops === 1 ? "" : "s"} in the last 24 hours`);
  const line = `On Wi-Fi${what.length ? `: ${what.join(", ")}` : ""}.`;
  const same = shared?.times.length ? ` ${shared.hits >= drops ? (drops === 1 ? "That one" : "All of them") : `${shared.hits} of them`} came in the same minutes as on ${listed(shared.others)} (${listed(shared.times)}), which points to the router or the Wi-Fi itself, not this PC.` : "";
  const detail = line + same;
  if (!bad && !some) return shared && shared.times.length > 1 ? { level: "info", detail, fix: ROUTER_FIX } : { level: "ok", detail };
  const effect = " The other machines may not reach it while it drops: updates and remote requests wait, and it can look switched off.";
  const fix = l.cableFree
    ? "Plug in a network cable: it has a free wired port, and a cable doesn't drop."
    : "Move it or the router closer, or use a network cable if you can.";
  return { level: bad ? "warn" : "info", detail: detail + effect, fix };
}

const listed = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// ─── rule 220: whose fault a drop is ───
export const ROUTER_FIX = "Restart the router. If it keeps happening, a network cable keeps the machines you can't do without connected.";
/** back within this long: it moved to another band or access point, nobody noticed */
export const ROAM_S = 3;
/** gone, back and gone again within this long is one outage (Raider18, 25 Dec 2026: four events, 11:15 to 11:18) */
export const SAME_OUTAGE_MS = 2 * 60_000;
export const MAX_OUTAGES = 20;
/** machines whose Wi-Fi went within this long of one another lost it together */
export const TOGETHER_MS = 3 * 60_000;
const DAY_MS = 86_400_000;

export interface WifiEvent {
  t: number;
  up: boolean;
}

/**
 * Outages from Windows' own Wi-Fi log: gone (8003) until connected again (8001). `downs` are the machine's restarts
 * and sleeps (rule 131): the Wi-Fi going off with the PC is not a drop.
 */
export function outagesFrom(events: WifiEvent[], downs: { at?: number; back: number }[] = []): Outage[] {
  const sorted = events.filter((e) => Number.isFinite(e.t)).sort((a, b) => a.t - b.t || Number(a.up) - Number(b.up));
  const spans: { at: number; end: number }[] = [];
  let gone: number | null = null;
  for (const e of sorted) {
    if (!e.up) gone ??= e.t;
    else if (gone !== null) {
      spans.push({ at: gone, end: e.t });
      gone = null;
    }
  }
  const slack = 60_000;
  const off = (s: { at: number; end: number }) => downs.some((d) => s.at <= d.back + slack && s.end >= (d.at ?? d.back) - slack);
  const out: { at: number; end: number }[] = [];
  for (const s of spans) {
    if (s.end - s.at < ROAM_S * 1000 || off(s)) continue;
    const last = out[out.length - 1];
    if (last && s.at - last.end <= SAME_OUTAGE_MS) last.end = s.end;
    else out.push({ ...s });
  }
  return out.slice(-MAX_OUTAGES).map((s) => ({ at: s.at, s: Math.round((s.end - s.at) / 1000) }));
}

/** What another machine's heartbeat says, checked before use. */
export function cleanOutages(raw: unknown, now: number): Outage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((o): o is Outage => typeof o?.at === "number" && typeof o?.s === "number" && o.s >= 0 && o.at > now - DAY_MS && o.at <= now + TOGETHER_MS)
    .slice(-MAX_OUTAGES)
    .map((o) => ({ at: o.at, s: o.s }));
}

export interface SharedDrop {
  /** when the first of them lost it, and when the last had it back */
  at: number;
  until: number;
  hosts: string[];
  labels: string[];
  /** how many of its outages each of `hosts` had in it */
  hits: number[];
}
export interface SharedWith {
  others: string[];
  times: string[];
  /** how many of this machine's drops these were */
  hits: number;
}

/**
 * Drops that several machines on one network had together, oldest first. Two flaky machines meet by chance now and
 * then, so a pair counts only when, at the rate each drops, that chance is under one in ten; three together always do.
 */
export function sharedDrops(machines: { host: string; label: string; outages?: unknown }[], now: number): SharedDrop[] {
  const all = machines.flatMap((m) => cleanOutages(m.outages, now).map((o) => ({ ...o, host: m.host, label: m.label })));
  const count = (host: string) => all.filter((o) => o.host === host).length;
  all.sort((a, b) => a.at - b.at);
  const groups: (typeof all)[] = [];
  for (const o of all) {
    const g = groups[groups.length - 1];
    // by when they went, not by overlap: a laptop taken out for hours would otherwise share everybody's drops
    if (g && o.at - g[g.length - 1].at <= TOGETHER_MS) g.push(o);
    else groups.push([o]);
  }
  const out: SharedDrop[] = [];
  for (const g of groups) {
    const hosts = [...new Set(g.map((o) => o.host))];
    if (hosts.length < 2) continue;
    if (hosts.length === 2 && (count(hosts[0]) * count(hosts[1]) * 2 * TOGETHER_MS) / DAY_MS >= 0.1) continue;
    out.push({ at: g[0].at, until: Math.max(...g.map((o) => o.at + o.s * 1000)), hosts, labels: hosts.map((h) => g.find((o) => o.host === h)!.label), hits: hosts.map((h) => g.filter((o) => o.host === h).length) });
  }
  return out;
}

const clock = (ms: number, now: number) => {
  const d = new Date(ms);
  const h = d.getHours();
  const t = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
  return d.toDateString() === new Date(now).toDateString() ? t : `${t} yesterday`;
};

/** One machine's part in the shared drops, for its Health line; undefined = none of its drops was shared. */
export function sharedWith(shared: SharedDrop[], host: string, now: number): SharedWith | undefined {
  const mine = shared.filter((d) => d.hosts.includes(host));
  if (!mine.length) return undefined;
  const others = [...new Set(mine.flatMap((d) => d.labels.filter((_, i) => d.hosts[i] !== host)))].sort();
  return { others, times: mine.map((d) => clock(d.at, now)), hits: mine.reduce((n, d) => n + d.hits[d.hosts.indexOf(host)], 0) };
}

/** "11:15 AM (Raider18 and SabineDELL)", for Fleet and the alert. */
export const dropLine = (d: SharedDrop, now: number) => `${clock(d.at, now)} (${listed([...d.labels].sort())})`;

/** said once: a drop may still be going on, and the machines need a moment to report theirs */
export const SETTLE_DROP_MS = 10 * 60_000;

/**
 * The one alert: the Wi-Fi went for several machines at once, twice or more within a day, and it wasn't said in the
 * last day. A single time is news to nobody (a router restarts now and then); Health and Fleet show it.
 */
export function dropAlert(shared: SharedDrop[], toldAt: number | undefined, now: number): { title: string; body: string } | null {
  const done = shared.filter((d) => d.until <= now - SETTLE_DROP_MS);
  if (done.length < 2 || (toldAt && Math.abs(now - toldAt) < DAY_MS)) return null;
  const machines = new Set(done.flatMap((d) => d.hosts)).size;
  return {
    title: `The Wi-Fi dropped on several machines at once, ${done.length === 2 ? "twice" : `${done.length} times`} in a day`,
    body: `${done.slice(-4).map((d) => dropLine(d, now)).join("; ")}. ${machines} machines losing it in the same minutes points to the router or the Wi-Fi itself, not the PCs. ${ROUTER_FIX}`,
  };
}

/** Why a machine was silent from `since` (rule 100's "is back"), when its own Wi-Fi log explains it. */
export function wifiGap(l: NetLink | undefined, since: number, now: number): string | undefined {
  if (l?.kind !== "wifi") return undefined;
  const slack = 3 * 60_000;
  const hit = cleanOutages(l.outages, now).filter((o) => o.at >= since - slack && o.at <= now && o.s >= 60);
  if (!hit.length) return undefined;
  const longest = hit.reduce((a, b) => (b.s > a.s ? b : a));
  const end = longest.at + longest.s * 1000;
  return `Windows kept running, but its Wi-Fi was gone from ${clock(longest.at, now)} to ${clock(end, now)}.`;
}

/** Parse `netsh wlan show interfaces` (English labels; other languages give nothing, which is fine). */
export function parseNetsh(out: string): Pick<NetLink, "signal" | "band" | "rateMbps"> {
  const field = (label: string) => out.match(new RegExp(`^\\s*${label}\\s*:\\s*(.+?)\\s*$`, "im"))?.[1];
  const sig = Number(field("Signal")?.replace("%", ""));
  const band = field("Band");
  const rate = Number(field("Receive rate \\(Mbps\\)"));
  return {
    signal: Number.isFinite(sig) && sig >= 0 && sig <= 100 && field("Signal") ? sig : undefined,
    band: band && /GHz/i.test(band) ? band.replace(/\s+/g, " ") : undefined,
    rateMbps: Number.isFinite(rate) && rate > 0 ? Math.round(rate) : undefined,
  };
}
