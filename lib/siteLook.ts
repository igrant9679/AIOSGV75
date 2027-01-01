import dns from "dns/promises";
import tls from "tls";
import type { Found, SiteAsked } from "./siteLookRules";

/**
 * Rule 355, the part that touches the world: does this website answer? One plain request for its front page, as any
 * visitor's browser sends it: nothing is sent along, and nothing of the page is kept. Never a private address, for the
 * name comes out of an email.
 */
const UA = "Mozilla/5.0 (compatible; SiteCheck/1.0)";
const LIMIT = 12_000;

async function isPublic(host: string): Promise<boolean> {
  const { privateHost } = await import("./webWatchRules");
  if (privateHost(host)) return false;
  const all = await dns.lookup(host, { all: true });
  // a tailnet's addresses (100.64.0.0/10) are the owner's own machines
  return all.length > 0 && all.every((a) => ((ip) => !privateHost(ip) && !/^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip))(a.address.replace(/^::ffff:/i, "")));
}

async function ask(url: string): Promise<Found> {
  let cur = url;
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(cur);
    if (!/^https?:$/.test(u.protocol) || !(await isPublic(u.hostname))) return { ok: false, what: "it leads nowhere public" };
    const r = await fetch(cur, { redirect: "manual", cache: "no-store", headers: { "user-agent": UA, accept: "text/html,*/*;q=0.8" }, signal: AbortSignal.timeout(LIMIT) });
    void r.body?.cancel().catch(() => {});
    const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (to) {
      cur = new URL(to, cur).toString();
      continue;
    }
    // a page that refuses a program may be there for everybody else, or the trouble itself: nothing is concluded from it
    return { ok: r.status < 400, what: `it says ${r.status}`, ...(r.status >= 400 && r.status < 500 && r.status !== 404 && r.status !== 410 ? { unsure: true } : {}) };
  }
  return { ok: false, what: "it sends you in circles" };
}

const CODES: Record<string, string> = { ENOTFOUND: "its name isn't found", ECONNREFUSED: "the connection is refused", ECONNRESET: "the connection breaks off", CERT_HAS_EXPIRED: "its certificate has run out" };
const wordsFor = (e: unknown): string => {
  const x = e as Error & { code?: string; cause?: { code?: string } };
  const code = x.cause?.code ?? x.code ?? "";
  return x.name === "TimeoutError" || /TIMEOUT|TIMEDOUT/.test(code) ? `no answer in ${LIMIT / 1000} seconds` : CODES[code] ?? "no connection";
};

function certEnds(host: string): Promise<{ until: number; valid: boolean } | null> {
  return new Promise((resolve) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: LIMIT, rejectUnauthorized: false }, () => {
      const t = Date.parse(s.getPeerCertificate().valid_to ?? "");
      resolve(Number.isFinite(t) ? { until: t, valid: s.authorized } : null);
      s.end();
    });
    s.on("timeout", () => (resolve(null), s.destroy()));
    s.on("error", () => resolve(null));
  });
}

/** Null: nothing can be said, because this machine's own connection is out (rule 31) or the certificate couldn't be read. */
export async function lookAtSite(s: SiteAsked): Promise<Found | null> {
  if (s.kind === "cert") {
    const c = (await isPublic(s.host).catch(() => false)) ? await certEnds(s.host) : null;
    return c ? { ok: false, what: "", ...c } : null;
  }
  const first = await ask(`https://${s.host}/`).catch((e): Found => ({ ok: false, what: wordsFor(e) }));
  if (first.ok || first.unsure) return first;
  // a slow moment isn't an outage: once more; a site that never had https is asked without
  const again = await ask(`http${first.what === CODES.ECONNREFUSED ? "" : "s"}://${s.host}/`).catch((e): Found => ({ ok: false, what: wordsFor(e) }));
  if (again.ok || again.unsure) return again;
  return (await (await import("./steady")).internetAnswers()) ? again : null;
}
