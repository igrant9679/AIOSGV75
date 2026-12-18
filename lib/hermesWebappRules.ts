/**
 * Rule 182: Hermes's own web dashboard is retired (Hermes 0.23: "The Web Dashboard is deprecated: the gateway's
 * Webapp and Hermes Desktop replace it"). Pure parts of the move, tested by scripts/test-hermes-webapp.mjs.
 *
 * The Webapp is served by Hermes's gateway at the address the dashboard had (127.0.0.1:9119), once
 * webapp.enabled is true in Hermes's config. It refuses to be framed (CSP frame-ancestors 'none'), so the
 * Control Room opens it in a tab, with the one-use link `hermes webapp --no-open` prints (valid 60 seconds).
 */

export const WEBAPP_HOST = "127.0.0.1";
export const WEBAPP_PORT = 9119;

/** What this machine's move to the Webapp came to (data/hermes-webapp.json). */
export interface WebappState {
  /** moved: the gateway serves the Webapp; unsupported: this Hermes has no Webapp; failed: try again later */
  state: "moved" | "unsupported" | "failed";
  at: number;
  /** HERMES_BIN when it was decided: a new launcher (an update) asks again at once */
  bin?: string;
  /** the Hermes version when it was decided ("unsupported" is asked again when it changes) */
  version?: string;
  error?: string;
  /** the port it serves on (9119 unless the owner's Web Access chose another) */
  port?: number;
}

export const RETRY_FAILED_MS = 6 * 60 * 60_000;
export const RECHECK_UNSUPPORTED_MS = 24 * 60 * 60_000;

/** Whether to try the move now, from what was decided before. */
export function shouldTryMove(prev: WebappState | null, now: { bin: string; version?: string; at: number }): boolean {
  if (!prev) return true;
  if (prev.bin !== now.bin) return true;
  if (prev.state === "moved") return false;
  if (prev.state === "unsupported") return (!!now.version && now.version !== prev.version) || now.at - prev.at > RECHECK_UNSUPPORTED_MS;
  return now.at - prev.at > RETRY_FAILED_MS;
}

/** "Hermes Agent v0.23.6+1810.g0df7a0a (…)" -> "0.23.6" */
export function hermesVersion(out: string): string | undefined {
  return out.match(/Hermes Agent v?(\d+\.\d+(?:\.\d+)?)/i)?.[1];
}

/** `hermes webapp --help` printed its own usage: this Hermes has the Webapp. */
export function hasWebapp(helpOut: string, code: number): boolean {
  return code === 0 && /usage:\s*hermes webapp/i.test(helpOut);
}

/** `hermes config get webapp.enabled` -> true / false / unknown */
export function configBool(out: string): boolean | undefined {
  const last = out.trim().split(/\r?\n/).pop()?.trim().toLowerCase() ?? "";
  if (/^(true|yes|1)$/.test(last)) return true;
  if (/^(false|no|0|none|null|)$/.test(last)) return false;
  return undefined;
}

/** `hermes webapp --status`: the address it serves, or null ("The Webapp is off", "not running"). */
export function servingAt(out: string): string | null {
  const m = out.match(/Serving at (https?:\/\/[^\s]+)/i);
  if (!m) return null;
  try {
    const u = new URL(m[1]);
    return /^https?:$/.test(u.protocol) ? u.toString().replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * The one-use link from `hermes webapp --no-open`, only when it is this machine's own Webapp:
 * http://127.0.0.1:9119/webapp/launch#ticket=… (or localhost). Anything else is refused.
 */
export function launchLink(out: string): string | null {
  for (const m of out.matchAll(/https?:\/\/[^\s"'<>]+/g)) {
    let u: URL;
    try {
      u = new URL(m[0]);
    } catch {
      continue;
    }
    if (u.protocol !== "http:") continue;
    if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") continue;
    if (!u.pathname.startsWith("/webapp")) continue;
    if (!/^#ticket=[A-Za-z0-9._~%-]{8,}$/.test(u.hash)) continue;
    return u.toString();
  }
  return null;
}

/** `hermes config get webapp.port` -> a port, else 9119 */
export function portOf(out?: string): number {
  const n = Number((out ?? "").trim().split(/\r?\n/).pop()?.trim());
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : WEBAPP_PORT;
}

/** The gateway's own words about whether it runs: "Gateway is running", "Running manually". */
export function gatewayRunning(out: string): boolean {
  return /gateway is running|gateway process running|running manually/i.test(out) && !/not running|no gateway process/i.test(out);
}

/** Hermes's output, its last lines, without colour codes or anything that looks like a ticket. */
export function tail(out: string, n = 4): string {
  return out
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/(ticket|token|key)=[^\s&]+/gi, "$1=…")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-n)
    .join(" · ")
    .slice(0, 400);
}
