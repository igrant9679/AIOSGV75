import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import tls from "tls";
import { AGAIN_MS, cleanSite, diffIssues, headline, isDue, issuesFrom, mayPass, normLink, pluginVersions, readPage, sameSite, wpVersion, type CheckResult, type Issue, type LinkResult, type PageResult, type Site } from "./siteHealthRules";
import { mustRead, readStored, renameOver, replaceFile } from "./safeWrite";

/**
 * Rule 143: the site health agent. On the agents' home (lib/agentHome.ts) the scheduler's instance checks each site the
 * owner listed every `everyHours`: it reads up to `maxPages` pages of the site, checks every link, picture and file on
 * them (and links leaving the site, when asked), the security certificate, forms' addresses (never submitted: a real
 * submission would send the owner mail), pages loading slowly, http:// files on https pages, and the WordPress and
 * plugin versions the pages reveal against wordpress.org. No model is used. New problems are a phone notification and a
 * Telegram message. A "Check now" is a request the scheduler instance picks up (rule 1: one instance runs checks).
 */

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "site-health.json");
/** what a check is doing right now: its own file, so progress writes never race the results */
const PROGRESS = path.join(DATA, "site-health-progress.json");
const setProgress = (p: { id: string; at: number; step?: string } | null) => replaceFile(PROGRESS, JSON.stringify(p ?? {})).catch(() => {});
async function readProgress(): Promise<{ id: string; at: number; step?: string } | null> {
  try {
    const j = JSON.parse(await fsp.readFile(PROGRESS, "utf8"));
    return j.id && Date.now() - j.at < 30 * 60e3 ? j : null;
  } catch {
    return null;
  }
}
const UA = "Mozilla/5.0 (compatible; DaedalusSiteHealth/1.0; +site owner's own check)";

interface Store {
  sites: Site[];
  results: Record<string, { at: number; tookMs: number; issues: Issue[]; pages: number; links: number; slowest?: { url: string; ms: number }; homeMs?: number; certDays?: number; certIssuer?: string; wordpress?: CheckResult["wordpress"]; error?: string; fixed?: number; added?: number }>;
  requested: Record<string, number>;
  history: { id: string; at: number; headline: string; issues: number }[];
}

async function read(): Promise<Store> {
  try {
    const j = (await readStored(FILE)) as Partial<Store>;
    return { sites: j.sites ?? [], results: j.results ?? {}, requested: j.requested ?? {}, history: j.history ?? [] };
  } catch (e) {
    // a file that exists but won't parse (mid-write): fail this read, never replace it with the seed or an empty list
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("The site list is being written; try again in a moment.");
    // the first time: the owner's own sites (named when this agent was asked for, 2026-12-10), SAVED at once: made up
    // fresh on every read, their ids changed between the scheduler picking one and checking it, so nothing ran
    const at = Date.now();
    const seed = ["https://www.meyousocial.com/", "https://lsi-media.com/"].map((url, i) => ({ id: `s-${(at + i).toString(36)}`, createdAt: at, ...(cleanSite({ url }) as { site: Omit<Site, "id" | "createdAt"> }).site }));
    const st: Store = { sites: seed, results: {}, requested: {}, history: [] };
    await write(st).catch(() => {});
    return st;
  }
}
async function write(s: Store): Promise<void> {
  await fsp.mkdir(DATA, { recursive: true });
  const tmp = `${FILE}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ ...s, history: s.history.slice(0, 400) }, null, 1));
  await renameOver(tmp, FILE);
}
async function change<T>(fn: (s: Store) => T): Promise<T> {
  const s = await read();
  mustRead(FILE);
  const r = fn(s);
  await write(s);
  return r;
}

// ─── reading the web ───

async function isPrivate(host: string): Promise<boolean> {
  const { privateHost } = await import("./webWatchRules");
  return privateHost(host);
}

/** One address, redirects followed by hand (never into a private address), timed. HTML bodies read up to 2 MB. */
async function get(url: string, o: { head?: boolean; body?: boolean } = {}): Promise<{ status: number; ms: number; final: string; html?: string; bytes: number; type?: string; error?: string }> {
  const t0 = Date.now();
  let cur = url;
  try {
    for (let hop = 0; hop < 7; hop++) {
      const u = new URL(cur);
      if (await isPrivate(u.hostname)) return { status: 0, ms: Date.now() - t0, final: cur, bytes: 0, error: "a private address" };
      const r = await fetch(cur, { method: o.head ? "HEAD" : "GET", redirect: "manual", headers: { "user-agent": UA, accept: o.body ? "text/html,*/*;q=0.8" : "*/*" }, signal: AbortSignal.timeout(20_000) });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
        void r.body?.cancel().catch(() => {});
        cur = new URL(r.headers.get("location")!, cur).toString();
        continue;
      }
      const type = r.headers.get("content-type") ?? "";
      if (o.body && /text\/html|xhtml/i.test(type)) {
        const reader = r.body?.getReader();
        const chunks: Uint8Array[] = [];
        let n = 0;
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          n += value.length;
          if (n > 2_000_000) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
        return { status: r.status, ms: Date.now() - t0, final: cur, html: Buffer.concat(chunks).toString("utf8"), bytes: n, type };
      }
      void r.body?.cancel().catch(() => {});
      return { status: r.status, ms: Date.now() - t0, final: cur, bytes: Number(r.headers.get("content-length")) || 0, type };
    }
    return { status: 0, ms: Date.now() - t0, final: cur, bytes: 0, error: "too many redirects" };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    return { status: 0, ms: Date.now() - t0, final: cur, bytes: 0, error: err.name === "TimeoutError" ? "no answer in 20 s" : (err.cause?.code ?? err.message).slice(0, 80) };
  }
}

/** A link: HEAD first; servers that refuse HEAD get a GET. */
async function probe(url: string): Promise<{ status: number; error?: string }> {
  const h = await get(url, { head: true });
  if (h.status === 405 || h.status === 501 || h.status === 403 || (h.status === 0 && !h.error?.includes("private"))) {
    const g = await get(url);
    return { status: g.status, error: g.error };
  }
  return { status: h.status, error: h.error };
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

function certOf(host: string): Promise<CheckResult["cert"]> {
  return new Promise((resolve) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 15_000, rejectUnauthorized: false }, () => {
      const c = s.getPeerCertificate();
      resolve({ validTo: Date.parse(c.valid_to), issuer: typeof c.issuer?.O === "string" ? c.issuer.O : undefined, authorized: s.authorized, error: s.authorized ? undefined : undefined });
      s.end();
    });
    s.on("timeout", () => (resolve({ validTo: 0, authorized: false, error: "no answer" }), s.destroy()));
    s.on("error", (e) => resolve({ validTo: 0, authorized: false, error: e.message.slice(0, 120) }));
  });
}

let wpLatest: { at: number; v?: string } = { at: 0 };
async function latestWordpress(): Promise<string | undefined> {
  if (Date.now() - wpLatest.at < 6 * 3600e3) return wpLatest.v;
  try {
    const j = (await (await fetch("https://api.wordpress.org/core/version-check/1.7/", { signal: AbortSignal.timeout(15_000) })).json()) as { offers?: { current?: string }[] };
    wpLatest = { at: Date.now(), v: j.offers?.[0]?.current };
  } catch {
    wpLatest = { at: Date.now() };
  }
  return wpLatest.v;
}
async function latestPlugin(slug: string): Promise<string | undefined> {
  try {
    const r = await fetch(`https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=${encodeURIComponent(slug)}&request[fields][sections]=0`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return undefined; // a plugin not on wordpress.org (bought elsewhere): nothing to compare
    const j = (await r.json()) as { version?: string; error?: string };
    return j.error ? undefined : j.version;
  } catch {
    return undefined;
  }
}

/** Read the site and check everything it links to. */
export async function crawl(site: Site, step: (s: string) => void = () => {}): Promise<CheckResult> {
  const t0 = Date.now();
  const start = site.url;
  const pages: PageResult[] = [];
  const queue = [start];
  const queued = new Set([start]);
  const linkOn = new Map<string, { on: string; asset: boolean }>();
  const mixed: CheckResult["mixed"] = [];
  const forms = new Map<string, string>();
  let wp: string | undefined;
  const plugins = new Map<string, string | undefined>();
  const NOT_PAGE = /\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|mp3|mov|docx?|xlsx?|pptx?|css|js|ico|woff2?|ttf|xml|txt)(\?|$)/i;
  let looks = 0;
  for (;;) {
    if (!queue.length || pages.length >= site.maxPages) {
      // rule 237: pages that answered with a server error, or not at all, are looked at again, gently, before they count
      const bad = pages.filter(mayPass);
      if (!bad.length || looks >= AGAIN_MS.length) break;
      step(`Looking again at ${bad.length} page${bad.length === 1 ? "" : "s"} that didn't answer well`);
      await new Promise((r) => setTimeout(r, AGAIN_MS[looks]));
      looks++;
      for (const p of bad) pages.splice(pages.indexOf(p), 1);
      queue.unshift(...bad.map((p) => p.url));
    }
    const batch = queue.splice(0, Math.min(looks ? 2 : 4, site.maxPages - pages.length));
    step(looks ? `Looking again (${batch[0]})` : `Reading pages (${pages.length + batch.length} of up to ${site.maxPages})`);
    const got = await pool(batch, 4, (u) => get(u, { body: true }));
    batch.forEach((u, i) => {
      const r = got[i];
      pages.push({ url: u, status: r.status, ms: r.ms, bytes: r.bytes, error: r.error });
      if (!r.html) return;
      if (!sameSite(r.final, start)) return; // redirected off the site: don't crawl there
      const p = readPage(r.html, r.final);
      wp ??= wpVersion(r.html);
      for (const pl of pluginVersions(r.html)) if (!plugins.get(pl.slug)) plugins.set(pl.slug, pl.version);
      for (const m of p.mixed) if (!mixed.some((x) => x.url === m && x.on === u)) mixed.push({ url: m, on: u }); // a page may be read twice
      for (const f of p.forms) if (f.action !== u && f.action !== r.final && sameSite(f.action, start)) forms.set(f.action, u);
      for (const l of p.links) {
        if (sameSite(l, start) && !NOT_PAGE.test(l)) {
          const key = l.replace(/\/$/, "");
          if (!queued.has(l) && !queued.has(key) && !queued.has(`${key}/`)) {
            queued.add(l);
            queue.push(l);
          }
        } else if (!linkOn.has(l)) linkOn.set(l, { on: u, asset: false });
      }
      for (const a of p.assets) if (!linkOn.has(a)) linkOn.set(a, { on: u, asset: true });
    });
  }
  // the front page is the first one (issuesFrom, homeMs), also when it had to be looked at again
  const front = pages.findIndex((p) => p.url === start);
  if (front > 0) pages.unshift(...pages.splice(front, 1));
  // same-site pages found but not read (over the page limit) are still checked as links
  for (const l of queue) if (!linkOn.has(l)) linkOn.set(l, { on: start, asset: false });
  const read = new Set(pages.map((p) => p.url));
  const internal = [...linkOn].filter(([u]) => sameSite(u, start) && !read.has(u)).slice(0, 250);
  const external = site.external ? [...linkOn].filter(([u, v]) => !sameSite(u, start) && !v.asset).slice(0, 80) : [];
  const assetsOff = [...linkOn].filter(([u, v]) => !sameSite(u, start) && v.asset).slice(0, 40);
  step(`Checking ${internal.length + external.length + assetsOff.length} links and files`);
  const checkList = [...internal, ...external, ...assetsOff];
  const checked = await pool(checkList, 6, ([u]) => probe(u));
  // the site's own links and files get the second look too (rule 237); other people's sites are only a minor note
  const unsure = checkList.map((_, i) => i).filter((i) => i < internal.length && mayPass(checked[i])).slice(0, 25);
  if (unsure.length) {
    step(`Looking again at ${unsure.length} link${unsure.length === 1 ? "" : "s"}`);
    await new Promise((r) => setTimeout(r, AGAIN_MS[0]));
    const again = await pool(unsure, 2, (i) => probe(checkList[i][0]));
    unsure.forEach((i, k) => (checked[i] = again[k]));
  }
  const links: LinkResult[] = checkList.map(([u, v], i) => ({ url: u, status: checked[i].status, error: checked[i].error, on: v.on, external: !sameSite(u, start), asset: v.asset }));
  step("Checking the certificate, forms and versions");
  const host = new URL(start).hostname;
  const cert = start.startsWith("https:") ? await certOf(host) : undefined;
  const askForms = (list: [string, string][]) => pool(list, 3, async ([action, on]) => ({ action, on, status: (await get(action)).status }));
  let formActions = await askForms([...forms].slice(0, 15));
  if (formActions.some(mayPass)) {
    step("Looking again at the forms");
    await new Promise((r) => setTimeout(r, AGAIN_MS[0]));
    const again = await askForms(formActions.filter(mayPass).map((f) => [f.action, f.on]));
    formActions = formActions.map((f) => again.find((a) => a.action === f.action) ?? f);
  }
  const latest = wp ? await latestWordpress() : undefined;
  const plist = [...plugins].slice(0, 15);
  const platest = wp ? await pool(plist, 3, ([slug]) => latestPlugin(slug)) : [];
  return {
    at: Date.now(),
    tookMs: Date.now() - t0,
    pages,
    links,
    cert,
    mixed: mixed.slice(0, 40),
    wordpress: wp ? { version: wp, latest } : undefined,
    plugins: wp ? plist.map(([slug, version], i) => ({ slug, version, latest: platest[i] })) : [],
    formActions,
  };
}

// ─── the agent ───

async function notify(site: Site, added: Issue[]): Promise<void> {
  const worth = added.filter((i) => i.severity !== "low");
  if (!worth.length) return;
  const body = `${worth.length} new: ${worth.slice(0, 3).map((i) => i.text).join("; ")}`.slice(0, 280);
  await import("./push").then((m) => m.sendPush({ title: `Site health: ${site.name}`, body, tag: `site-${site.id}`, url: "/sites" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`🌐 ${site.name}: ${worth.length} new problem${worth.length === 1 ? "" : "s"}\n${worth.slice(0, 8).map((i) => `- ${i.text}`).join("\n")}`, { pushed: true })).catch(() => {});
}

export async function checkSite(id: string): Promise<void> {
  const s = await read();
  const site = s.sites.find((x) => x.id === id);
  if (!site) return;
  const began = Date.now();
  await setProgress({ id, at: began, step: "Starting" });
  await change((x) => {
    delete x.requested[id];
  });
  let lastStep = 0;
  try {
    const r = await crawl(site, (step) => {
      if (Date.now() - lastStep < 3000) return;
      lastStep = Date.now();
      void setProgress({ id, at: began, step });
    });
    const issues = issuesFrom(site, r);
    const prev = s.results[id]?.issues;
    const { added, fixed } = diffIssues(s.results[id] ? prev : undefined, issues);
    const ok = r.pages.filter((p) => !p.error && p.status < 400);
    const slowest = ok.sort((a, b) => b.ms - a.ms)[0];
    await change((x) => {
      x.results[id] = { at: r.at, tookMs: r.tookMs, issues, pages: r.pages.length, links: r.links.length, slowest: slowest ? { url: slowest.url, ms: slowest.ms } : undefined, homeMs: r.pages[0]?.ms, certDays: r.cert && !r.cert.error ? Math.floor((r.cert.validTo - Date.now()) / 86_400_000) : undefined, certIssuer: r.cert?.issuer, wordpress: r.wordpress, added: added.length, fixed: fixed.length };
      x.history.unshift({ id, at: r.at, headline: headline(issues), issues: issues.length });
    });
    await setProgress(null);
    await notify(site, added);
    // rule 191: a serious new problem on a site that belongs to an app on the project map is also an incident
    await import("./incidents").then((m) => m.fromSite(site, added)).catch(() => {});
  } catch (e) {
    await change((x) => {
      x.results[id] = { ...(x.results[id] ?? { issues: [], pages: 0, links: 0, tookMs: 0 }), at: Date.now(), error: (e as Error).message.slice(0, 300) };
    });
    await setProgress(null);
  }
}

let busy = false;
export async function siteHealthTick(): Promise<void> {
  if (busy) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("sitehealth")) return;
  const s = await read();
  if (await readProgress()) return;
  const due = s.sites.find((x) => s.requested[x.id]) ?? s.sites.find((x) => isDue(x, s.results[x.id]?.at));
  if (!due) return;
  busy = true;
  try {
    await checkSite(due.id);
  } finally {
    busy = false;
  }
}

export async function siteHealthView() {
  const s = await read();
  return { sites: s.sites, results: s.results, requested: s.requested, running: await readProgress(), history: s.history.slice(0, 60) };
}

export async function siteHealthPost(b: Record<string, unknown>): Promise<unknown> {
  if (b.action === "save") {
    const c = cleanSite(b.site);
    if ("error" in c) throw Object.assign(new Error(c.error), { status: 400 });
    const id = typeof (b.site as { id?: unknown })?.id === "string" ? String((b.site as { id: string }).id) : "";
    return change((s) => {
      const old = s.sites.find((x) => x.id === id);
      if (old) Object.assign(old, c.site);
      else {
        if (s.sites.length >= 30) throw Object.assign(new Error("30 sites at most."), { status: 400 });
        const site = { ...c.site, id: `s-${crypto.randomBytes(4).toString("hex")}`, createdAt: Date.now() };
        s.sites.push(site);
        s.requested[site.id] = Date.now();
      }
      return { ok: true };
    });
  }
  if (b.action === "remove") return change((s) => {
    s.sites = s.sites.filter((x) => x.id !== b.id);
    delete s.results[String(b.id)];
    return { ok: true };
  });
  if (b.action === "check") return change((s) => {
    const ids = b.id === "all" ? s.sites.map((x) => x.id) : s.sites.some((x) => x.id === b.id) ? [String(b.id)] : [];
    for (const id of ids) s.requested[id] = Date.now();
    return { ok: true, queued: ids.length };
  });
  throw Object.assign(new Error("Unknown action."), { status: 400 });
}

export { normLink };
