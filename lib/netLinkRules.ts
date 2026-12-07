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
  /** Wi-Fi disconnects in the last 24 hours (WLAN-AutoConfig event 8003) */
  drops24h?: number;
  /** it has a wired port with no cable in it */
  cableFree?: boolean;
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

/** Is this connection a problem? Wi-Fi only: a cable is never the trouble here. */
export function linkVerdict(l: NetLink | undefined): { level: LinkLevel; detail: string; fix?: string } | null {
  if (!l) return null;
  if (l.kind === "none") return { level: "warn", detail: "No network connection right now.", fix: "Check the Wi-Fi or plug in a network cable." };
  if (l.kind === "wired") return { level: "ok", detail: `On a network cable${l.rateMbps ? ` (${speed(l.rateMbps)})` : ""}.` };
  const sig = l.signal;
  const drops = l.drops24h ?? 0;
  const bad = (typeof sig === "number" && sig < POOR_SIGNAL) || drops >= DROPS_BAD;
  const some = (typeof sig === "number" && sig < WEAK_SIGNAL) || drops >= DROPS_SOME;
  const what: string[] = [];
  if (typeof sig === "number") what.push(`signal ${sig}%${l.band ? ` on ${l.band}` : ""}`);
  if (l.drops24h !== undefined) what.push(`dropped ${drops} time${drops === 1 ? "" : "s"} in the last 24 hours`);
  const detail = `On Wi-Fi${what.length ? `: ${what.join(", ")}` : ""}.`;
  if (!bad && !some) return { level: "ok", detail };
  const effect = " The other machines may not reach it while it drops: updates and remote requests wait, and it can look switched off.";
  const fix = l.cableFree
    ? "Plug in a network cable: it has a free wired port, and a cable doesn't drop."
    : "Move it or the router closer, or use a network cable if you can.";
  return { level: bad ? "warn" : "info", detail: detail + effect, fix };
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
