/**
 * Rule 143: the site health agent's pure half (no imports; scripts/test-site-health.mjs). What a crawl found, turned
 * into issues; which issues are new since the last check; links, forms and WordPress versions read from a page.
 */

export interface Site {
  id: string;
  name: string;
  url: string;
  /** hours between checks */
  everyHours: number;
  /** most pages of the site read per check */
  maxPages: number;
  enabled: boolean;
  /** check links that leave the site too */
  external: boolean;
  createdAt: number;
}

export type Severity = "high" | "medium" | "low";
export interface Issue {
  /** stable across checks: kind + where */
  key: string;
  severity: Severity;
  kind: "down" | "slow" | "broken-link" | "broken-asset" | "external-link" | "certificate" | "mixed-content" | "form" | "wordpress" | "plugin" | "redirect-loop";
  text: string;
  url?: string;
  /** the page it was found on */
  on?: string;
}

export interface PageResult {
  url: string;
  status: number;
  ms: number;
  bytes: number;
  error?: string;
  forms?: { action: string; method: string }[];
}
export interface LinkResult {
  url: string;
  status: number;
  error?: string;
  on: string;
  external: boolean;
  asset?: boolean;
}
export interface CheckResult {
  at: number;
  tookMs: number;
  pages: PageResult[];
  links: LinkResult[];
  cert?: { validTo: number; issuer?: string; authorized: boolean; error?: string };
  mixed: { url: string; on: string }[];
  wordpress?: { version?: string; latest?: string };
  plugins: { slug: string; version?: string; latest?: string }[];
  formActions: { action: string; status: number; on: string }[];
}

export const SLOW_MS = 3000;
export const MAX_PAGES = 200;
export const MIN_HOURS = 1;

export function cleanSite(v: unknown): { site: Omit<Site, "id" | "createdAt"> } | { error: string } {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  let u: URL;
  try {
    u = new URL(String(o.url ?? "").trim().replace(/^(?!https?:\/\/)/i, "https://"));
  } catch {
    return { error: "That isn't a web address." };
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".") || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) || u.hostname.endsWith(".local")) return { error: "Only public web addresses can be checked." };
  u.hash = "";
  const n = (x: unknown, d: number, lo: number, hi: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d);
  return {
    site: {
      name: String(o.name ?? "").trim().slice(0, 60) || u.hostname.replace(/^www\./, ""),
      url: u.toString(),
      everyHours: n(o.everyHours, 24, MIN_HOURS, 24 * 7),
      maxPages: n(o.maxPages, 40, 1, MAX_PAGES),
      enabled: o.enabled !== false,
      external: o.external === true,
    },
  };
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0*38;/g, "&").replace(/&quot;/g, '"').replace(/&#x2F;/gi, "/");

/** Same site: the same host, with or without "www.". */
export const siteHost = (h: string) => h.toLowerCase().replace(/^www\./, "");
export function sameSite(a: string, b: string): boolean {
  try {
    return siteHost(new URL(a).hostname) === siteHost(new URL(b).hostname);
  } catch {
    return false;
  }
}

/** A link worth following / checking: http(s), no fragment, no mail/phone/javascript. */
export function normLink(href: string, base: string): string | null {
  const h = decode(href.trim());
  if (!h || /^(#|mailto:|tel:|javascript:|data:|sms:|whatsapp:|fax:)/i.test(h)) return null;
  try {
    const u = new URL(h, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

/** Links (a href), assets (img/script/link/source/iframe), forms and http:// resources on an https page. */
export function readPage(html: string, url: string): { links: string[]; assets: string[]; forms: { action: string; method: string }[]; mixed: string[] } {
  const links = new Set<string>(), assets = new Set<string>(), mixed = new Set<string>();
  const body = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const m of body.matchAll(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1/gi)) {
    const l = normLink(m[2], url);
    if (l) links.add(l);
  }
  for (const m of body.matchAll(/<(img|script|source|iframe|link)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    if (tag === "link" && !/\brel\s*=\s*(["'])?[^"'>]*\b(stylesheet|icon|preload)\b/i.test(attrs)) continue;
    const src = /\b(?:src|href)\s*=\s*(["'])(.*?)\1/i.exec(attrs)?.[2];
    if (!src) continue;
    const l = normLink(src, url);
    if (!l) continue;
    assets.add(l);
    if (url.startsWith("https:") && l.startsWith("http:") && tag !== "iframe") mixed.add(l);
  }
  const forms: { action: string; method: string }[] = [];
  for (const m of body.matchAll(/<form\b([^>]*)>/gi)) {
    const action = /\baction\s*=\s*(["'])(.*?)\1/i.exec(m[1])?.[2];
    const method = (/\bmethod\s*=\s*(["'])?(\w+)/i.exec(m[1])?.[2] ?? "get").toLowerCase();
    const a = action ? normLink(action, url) : url;
    if (a) forms.push({ action: a, method });
  }
  return { links: [...links], assets: [...assets], forms, mixed: [...mixed] };
}

/** "WordPress 6.4.2" from the generator tag, if the site says. */
export function wpVersion(html: string): string | undefined {
  return /<meta[^>]+name=["']generator["'][^>]+content=["']WordPress\s+([\d.]+)/i.exec(html)?.[1] ?? /content=["']WordPress\s+([\d.]+)["'][^>]+name=["']generator/i.exec(html)?.[1];
}
/** Plugin slugs with the version their files are served with (?ver=), a hint, not proof. */
export function pluginVersions(html: string): { slug: string; version?: string }[] {
  const out = new Map<string, string | undefined>();
  for (const m of html.matchAll(/\/wp-content\/plugins\/([a-z0-9-_]+)\/[^"'\s>]*?(?:\?ver=([\d.]+))?["'\s>]/gi)) {
    const slug = m[1].toLowerCase();
    if (!out.has(slug) || (!out.get(slug) && m[2])) out.set(slug, m[2]);
  }
  return [...out].map(([slug, version]) => ({ slug, version })).slice(0, 40);
}

/** -1 when a is older than b ("6.4.2" < "6.5"), 0 same, 1 newer; null when either isn't a version. */
export function compareVersions(a?: string, b?: string): number | null {
  if (!a || !b || !/^\d+(\.\d+)*$/.test(a) || !/^\d+(\.\d+)*$/.test(b)) return null;
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** A status that says nothing about the link (the other site refuses robots, or limits us): not called broken. */
export const unsureStatus = (s: number) => s === 401 || s === 403 || s === 405 || s === 406 || s === 429 || s === 999 || s === 0;

const short = (u: string) => u.replace(/^https?:\/\//, "").slice(0, 120);

/** Everything a check found, as issues. Same input → same keys, so the next check can tell what's new. */
/** Rule 152: certificate authorities whose certificates renew themselves (by the host or a client) about 30 days before they end. */
export function autoRenews(issuer?: string): boolean {
  return /let'?s encrypt|zerossl|google trust|cloudflare|cpanel|amazon/i.test(issuer ?? "");
}

export function issuesFrom(site: Pick<Site, "url">, r: CheckResult, now = Date.now()): Issue[] {
  const out: Issue[] = [];
  const home = r.pages[0];
  if (!home || home.error || home.status >= 500 || home.status === 0) out.push({ key: "down", severity: "high", kind: "down", text: `The site didn't load: ${home?.error ?? `answered ${home?.status}`}`, url: site.url });
  else if (home.status >= 400) out.push({ key: "down", severity: "high", kind: "down", text: `The front page answers ${home.status}.`, url: site.url });
  for (const p of r.pages.slice(1)) if (p.status >= 400 && !unsureStatus(p.status)) out.push({ key: `page:${p.url}`, severity: p.status >= 500 ? "high" : "medium", kind: "broken-link", text: `${short(p.url)} answers ${p.status}`, url: p.url });
  for (const p of r.pages) if (!p.error && p.status < 400 && p.ms > SLOW_MS) out.push({ key: `slow:${p.url}`, severity: p.ms > SLOW_MS * 2 ? "medium" : "low", kind: "slow", text: `${short(p.url)} took ${(p.ms / 1000).toFixed(1)} s`, url: p.url });
  for (const l of r.links) {
    if (!(l.status >= 400 || l.error) || unsureStatus(l.status)) continue;
    const what = l.error ? `doesn't answer (${l.error})` : `answers ${l.status}`;
    if (l.external) out.push({ key: `ext:${l.url}`, severity: "low", kind: "external-link", text: `A link to ${short(l.url)} ${what}`, url: l.url, on: l.on });
    else out.push({ key: `${l.asset ? "asset" : "link"}:${l.url}`, severity: l.asset ? "medium" : "medium", kind: l.asset ? "broken-asset" : "broken-link", text: `${l.asset ? "A picture or file" : "A link"} on ${short(l.on)} points to ${short(l.url)}, which ${what}`, url: l.url, on: l.on });
  }
  if (r.cert) {
    const days = Math.floor((r.cert.validTo - now) / 86_400_000);
    const plural = `${days} day${days === 1 ? "" : "s"}`;
    if (r.cert.error) out.push({ key: "cert", severity: "high", kind: "certificate", text: `The security certificate can't be checked: ${r.cert.error}` });
    else if (!r.cert.authorized) out.push({ key: "cert", severity: "high", kind: "certificate", text: "Browsers don't trust the security certificate." });
    else if (days < 0) out.push({ key: "cert", severity: "high", kind: "certificate", text: "The security certificate has expired." });
    else if (days <= 14) out.push({ key: "cert", severity: days <= 5 ? "high" : "medium", kind: "certificate", text: `The security certificate expires in ${plural}${autoRenews(r.cert.issuer) ? ` and still hasn't renewed (${r.cert.issuer} certificates normally renew themselves with about 30 days left): check the host's SSL / AutoSSL settings now` : ""}.` });
    // rule 152: free certificates renew themselves at about 30 days left; one still under 25 probably isn't renewing
    else if (days <= 25 && autoRenews(r.cert.issuer)) out.push({ key: "cert", severity: "medium", kind: "certificate", text: `The security certificate expires in ${plural} and hasn't renewed yet: ${r.cert.issuer} certificates normally renew themselves with about 30 days left, so its automatic renewal may be failing. Check the host's SSL / AutoSSL settings.` });
    else if (days <= 30) out.push({ key: "cert", severity: "low", kind: "certificate", text: `The security certificate expires in ${plural}${autoRenews(r.cert.issuer) ? `; ${r.cert.issuer} certificates usually renew about now, so this should clear by itself within days` : r.cert.issuer ? ` (${r.cert.issuer}): make sure it is set to renew` : ": make sure it is set to renew"}.` });
  }
  for (const m of r.mixed.slice(0, 20)) out.push({ key: `mixed:${m.url}`, severity: "low", kind: "mixed-content", text: `${short(m.on)} loads ${short(m.url)} without https (browsers may block it)`, url: m.url, on: m.on });
  for (const f of r.formActions) if (f.status === 404 || f.status >= 500 || f.status === 0) out.push({ key: `form:${f.action}`, severity: "high", kind: "form", text: `A form on ${short(f.on)} sends to ${short(f.action)}, which ${f.status ? `answers ${f.status}` : "doesn't answer"}`, url: f.action, on: f.on });
  if (r.wordpress?.version && r.wordpress.latest && compareVersions(r.wordpress.version, r.wordpress.latest) === -1)
    out.push({ key: "wp-core", severity: "medium", kind: "wordpress", text: `WordPress ${r.wordpress.version} is installed; ${r.wordpress.latest} is out.` });
  for (const p of r.plugins) if (compareVersions(p.version, p.latest) === -1) out.push({ key: `plugin:${p.slug}`, severity: "low", kind: "plugin", text: `Plugin ${p.slug} looks like ${p.version} (from its files); ${p.latest} is out.` });
  const seen = new Set<string>();
  return out.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)));
}

/**
 * Rule 237: an answer that may be over a moment later (the server was busy, restarting or slow): look again before calling
 * it a problem. On 26 Dec 2026 five pages answered 500 for one moment and the owner was told of five serious problems;
 * all five were fine when anybody looked. "Not found" and the like are answers, and stay.
 */
export const mayPass = (r: { status: number; error?: string }): boolean => (r.status >= 500 || r.status === 0 || !!r.error) && !/redirect|private/i.test(r.error ?? "");
/** how long after the first look it looks again, and once more */
export const AGAIN_MS = [45_000, 150_000];

/** New since last time (to notify about) and fixed since last time. */
export function diffIssues(prev: Issue[] | undefined, now: Issue[]): { added: Issue[]; fixed: Issue[] } {
  const p = new Map((prev ?? []).map((i) => [i.key, i]));
  const n = new Map(now.map((i) => [i.key, i]));
  return { added: prev ? now.filter((i) => !p.has(i.key)) : now.filter((i) => i.severity === "high"), fixed: (prev ?? []).filter((i) => !n.has(i.key)) };
}

export const isDue = (s: Pick<Site, "enabled" | "everyHours">, lastAt: number | undefined, now = Date.now()) => s.enabled && (!lastAt || now - lastAt >= s.everyHours * 3600e3);

export function headline(issues: Issue[]): string {
  if (!issues.length) return "All good.";
  const c = (s: Severity) => issues.filter((i) => i.severity === s).length;
  return [c("high") && `${c("high")} serious`, c("medium") && `${c("medium")} to fix`, c("low") && `${c("low")} minor`].filter(Boolean).join(", ");
}

/**
 * Rule 153: "Fix with Claude" on a site problem opens the Hub (Agent mode) with this request typed in. Nothing runs until
 * the owner presses Send there, choosing the machine and what the session may do. Plain text, one paragraph per idea.
 */
export function fixPrompt(site: { name: string; url: string }, i: { kind: string; text: string; url?: string; on?: string }): string {
  const where = [i.url && `Address: ${i.url}`, i.on && i.on !== i.url && `Found on: ${i.on}`].filter(Boolean).join("\n");
  const how =
    i.kind === "certificate"
      ? "Find out why the certificate hasn't renewed (the host's SSL / AutoSSL or Let's Encrypt settings, DNS, a failed validation) and renew it, or tell me exactly what to do in the hosting panel."
      : i.kind === "mixed-content"
        ? "Change the address to https wherever the site sets it (page builder settings, theme options, the media library or the database), check the page still loads it, and tell me what you changed."
        : i.kind === "plugin" || i.kind === "wordpress"
          ? "Check the changelog for anything that could break the site, then update it, or tell me how to update it safely (a backup first)."
          : "Find the cause and fix it, or tell me exactly how to fix it if you can't reach the site from here.";
  return [
    `Site health found a problem on ${site.name} (${site.url}): ${i.text}`,
    where,
    how,
    "Ask me before publishing anything on the live site. When you are done, say what you changed and how to check it.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
