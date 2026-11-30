/**
 * Environments, the pure parts (rule 62): other fleets the owner manages from here through the web front, each
 * with its own machines, vault and data. Tested: scripts/test-environments.mjs.
 */

/** An environment's id: lowercase letters, digits and dashes, 2-30 long ("communityforce"). "home" is this fleet. */
export const ENV_ID_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;
export const HOME = "home";

/** An environment key names its environment: mce_<id>_<secret>. Null when it isn't one (a home machine's relay key). */
export function envIdOfKey(key: string | undefined | null): string | null {
  const m = /^mce_([a-z0-9][a-z0-9-]{1,29})_([A-Za-z0-9_-]{32,120})$/.exec(String(key ?? "").trim());
  return m && m[1] !== HOME ? m[1] : null;
}

/** A short id from a name: "CommunityForce" → "communityforce", "LSI Media Ops" → "lsi-media-ops". */
export function envIdFrom(name: string): string {
  const s = String(name ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/g, "");
  return s.length >= 2 && s !== HOME ? s : `env-${s || "x"}`.slice(0, 30);
}

type Any = any;
export interface EnvRow {
  id: string;
  name: string;
  at: number | null;
  error?: string;
  machines: number;
  machinesOn: number;
  working: number;
  jobsActive: number;
  failed24h: number;
  workOpen: number | null;
  yours: number | null;
  loginsAtLimit: number;
  schedulesFailing: number;
  issues: number;
  backupAgeHours: number | null;
  paused: boolean;
}

/** One environment's line in the comparison, from its overview (the same shape LevelUp's Overview uses). */
export function envRow(id: string, name: string, report: { at?: number; overview?: Any; error?: string } | null, now = Date.now()): EnvRow {
  const o = report?.overview;
  const ms = Array.isArray(o?.machines) ? o.machines : [];
  const backupAt = o?.backup?.lastAt ? Date.parse(o.backup.lastAt) : NaN;
  return {
    id,
    name,
    at: report?.at ?? null,
    error: report?.error,
    machines: ms.length,
    machinesOn: ms.filter((m: Any) => m.online).length,
    working: Number(o?.counts?.working) || 0,
    jobsActive: Number(o?.counts?.jobsActive) || 0,
    failed24h: Number(o?.counts?.failed24h) || 0,
    workOpen: o?.work ? Number(o.work.open) || 0 : null,
    yours: o?.work ? Number(o.work.yours) || 0 : null,
    loginsAtLimit: (Array.isArray(o?.accounts) ? o.accounts : []).filter((a: Any) => /limit/i.test(String(a.status ?? ""))).length,
    schedulesFailing: (Array.isArray(o?.schedules) ? o.schedules : []).filter((s: Any) => s.ok === false).length,
    issues: ms.reduce((n: number, m: Any) => n + (Array.isArray(m.issues) ? m.issues.length : 0), 0),
    backupAgeHours: Number.isFinite(backupAt) ? Math.max(0, Math.round((now - backupAt) / 3600e3)) : null,
    paused: o?.paused === true,
  };
}

/** What needs a look, in plain words, for one row ("2 of 4 machines off", "1 schedule failing"). */
export function envConcerns(r: EnvRow, staleHours = 12, now = Date.now()): string[] {
  const out: string[] = [];
  if (r.error) out.push(`no report: ${r.error}`);
  else if (!r.at) out.push("no report yet");
  else if (now - r.at > staleHours * 3600e3) out.push(`report is ${Math.round((now - r.at) / 3600e3)} h old`);
  if (r.machines && r.machinesOn < r.machines) out.push(`${r.machines - r.machinesOn} of ${r.machines} machine${r.machines === 1 ? "" : "s"} off`);
  if (r.failed24h) out.push(`${r.failed24h} job${r.failed24h === 1 ? "" : "s"} didn't finish`);
  if (r.loginsAtLimit) out.push(`${r.loginsAtLimit} login${r.loginsAtLimit === 1 ? "" : "s"} at the limit`);
  if (r.schedulesFailing) out.push(`${r.schedulesFailing} schedule${r.schedulesFailing === 1 ? "" : "s"} failing`);
  if (r.issues) out.push(`${r.issues} machine warning${r.issues === 1 ? "" : "s"}`);
  if (r.backupAgeHours !== null && r.backupAgeHours > 36) out.push(`vault backup ${r.backupAgeHours} h old`);
  if (r.paused) out.push("paused");
  return out;
}

/** The comparison as a Markdown table (the written report's data, and its fallback when no model is free). */
export function rowsMarkdown(rows: EnvRow[], now = Date.now()): string {
  const cell = (v: unknown) => String(v ?? "—").replace(/\|/g, "/");
  const lines = [
    "| Environment | Machines on | Working | Jobs | Didn't finish (24 h) | Work open | Yours | Logins at limit | Schedules failing | Backup | Report |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${cell(r.name)} | ${r.machinesOn}/${r.machines} | ${r.working} | ${r.jobsActive} | ${r.failed24h} | ${cell(r.workOpen)} | ${cell(r.yours)} | ${r.loginsAtLimit} | ${r.schedulesFailing} | ${r.backupAgeHours === null ? "—" : `${r.backupAgeHours} h ago`} | ${r.error ? `failed: ${cell(r.error).slice(0, 60)}` : r.at ? `${Math.round((now - r.at) / 60000)} min ago` : "none"} |`),
  ];
  return lines.join("\n");
}
