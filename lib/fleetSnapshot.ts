import os from "os";
import fs from "fs";
import path from "path";
import { quietLine } from "./cpuRules";
import { cleanPower, downText, stopText } from "./restartRules";

/**
 * One picture of the whole fleet for Talos (lib/talos.ts) and the digest (lib/talosNotify.ts): machines,
 * accounts, live sessions, jobs, Work, LevelUp hand-offs, runs, missions, approvals, permission prompts,
 * schedules, GitHub "waiting on you", the pause and health problems.
 *
 * Most of it is shared already (vault summaries). What only one machine holds (Work and the GitHub report
 * live on the machine whose GitHub CLI is signed in, private repository text kept out of the vault) is
 * fetched from each machine over the LAN when asked (`localPart`, peer route GET /peer/talos-local), so it
 * never goes into the vault. Every section is best effort: one that fails says so instead of sinking the rest.
 */

type Any = any;
const safe = async <T,>(fn: () => Promise<T>, label: string, errors: string[]): Promise<T | null> => {
  try {
    return await fn();
  } catch (e) {
    errors.push(`${label}: ${(e as Error).message.slice(0, 120)}`);
    return null;
  }
};

/** What only THIS machine knows: its Work tasks, its GitHub report, its LevelUp link. Names and counts plus the top items. */
export async function localPart(): Promise<Any> {
  const errors: string[] = [];
  const out: Any = { host: os.hostname(), at: Date.now() };
  const home = (await import("./workHome")).isWorkHome(); // old copies on other machines aren't Work any more (rule 48)
  const work = !home ? null : await safe(async () => {
    const { readTasks, assigneeLabel } = await import("./repoTasks");
    const tasks = await readTasks();
    if (!tasks.length) return null;
    // rule 231: a step that left its document doesn't count, and what its document calls optional isn't "yours to do"
    const { isLive, isOptional, ownersShare } = await import("./workStepRules");
    const open = tasks.filter(isLive);
    const mine = ownersShare(open);
    const count = (f: (t: Any) => boolean) => open.filter(f).length;
    const byWho: Record<string, number> = {};
    for (const t of open) {
      const k = t.assignee.kind === "none" ? "nobody" : t.assignee.kind === "me" && isOptional(t) ? "you, when you like" : assigneeLabel(t.assignee);
      byWho[k] = (byWho[k] ?? 0) + 1;
    }
    const byRepo: Record<string, number> = {};
    for (const t of open) byRepo[t.repo] = (byRepo[t.repo] ?? 0) + 1;
    const item = (t: Any) => ({ id: t.id, title: t.title.slice(0, 160), repo: t.repo, status: t.status, who: t.assignee.kind === "none" ? "nobody" : assigneeLabel(t.assignee), area: t.area ?? null, priority: t.priority, approval: t.approval, source: t.source.kind });
    return {
      open: open.length,
      byStatus: { inbox: count((t) => t.status === "inbox"), todo: count((t) => t.status === "todo"), doing: count((t) => t.status === "doing"), review: count((t) => t.status === "review") },
      byWho,
      byRepo,
      levelupWaitingApproval: open.filter((t) => t.origin?.kind === "levelup" && t.approval !== "approved").map(item),
      doing: open.filter((t) => t.status === "doing").map(item),
      review: open.filter((t) => t.status === "review").slice(0, 30).map(item),
      yours: [...mine.now.sort((a, b) => a.priority - b.priority), ...mine.later].slice(0, 40).map((t) => ({ ...item(t), ...(isOptional(t) ? { optional: true } : {}) })),
      fleetReady: open.filter((t) => t.status === "todo" && (t.assignee.kind === "machine" || t.assignee.kind === "teammate") && !t.origin).slice(0, 40).map(item),
    };
  }, "work", errors);
  if (work) out.work = work;
  const gh = await safe(async () => {
    const { readGithubReport } = await import("./githubReport");
    const r: Any = await readGithubReport();
    if (!r || r.anonymous) return null;
    // "waiting on you" lives per repository (GitHub's signals + the status documents' items)
    const waiting: Any[] = (r.repos ?? []).flatMap((x: Any) => (x.waiting ?? []).map((w: Any) => ({ ...w, repo: x.id }))).sort((a: Any, b: Any) => (a.priority ?? 3) - (b.priority ?? 3));
    // the documents' steps are Work tasks already: counted there, not a second time as GitHub's (rule 231)
    const signals = waiting.filter((w) => w.kind !== "doc");
    return { at: r.docsAt ?? r.generatedAt, repos: (r.repos ?? []).length, headline: r.overall?.headline, waiting: signals.length, inDocuments: waiting.length - signals.length, topWaiting: [...signals, ...waiting.filter((w) => w.kind === "doc")].slice(0, 15).map((w: Any) => ({ title: String(w.title ?? w.text ?? "").slice(0, 160), repo: w.repo, kind: w.kind })) };
  }, "github", errors);
  if (gh) out.github = gh;
  const lu = await safe(async () => {
    const { readLevelupConfig, readLevelupStatus } = await import("./levelup");
    const c = readLevelupConfig();
    return c ? { connected: true, status: readLevelupStatus() } : null;
  }, "levelup", errors);
  if (lu) out.levelup = lu;
  if (errors.length) out.errors = errors;
  return out;
}

/**
 * Several machines can hold Work (each one whose GitHub CLI is signed in builds the list from the same
 * repositories), so the same task appears on each, under the same id. One picture: counts over the union of
 * ids, each task as its most recently changed copy, and which machines hold a copy.
 */
export function mergeWork(holders: Any[]): Any[] {
  if (holders.length <= 1) return holders;
  const lists = ["levelupWaitingApproval", "doing", "review", "yours", "fleetReady"] as const;
  const merged: Any = { heldBy: holders.map((h) => h.heldBy).join(", "), copies: holders.map((h) => ({ machine: h.heldBy, open: h.open })) };
  for (const k of lists) {
    const seen = new Map<string, Any>();
    for (const h of holders) for (const t of h[k] ?? []) if (!seen.has(t.id)) seen.set(t.id, { ...t, heldBy: h.heldBy });
    merged[k] = [...seen.values()];
  }
  // counts: the copy with the most open tasks is the fullest picture; the others are mostly the same tasks
  const fullest = [...holders].sort((a, b) => (b.open ?? 0) - (a.open ?? 0))[0];
  merged.open = fullest.open;
  merged.byStatus = fullest.byStatus;
  merged.byWho = fullest.byWho;
  merged.byRepo = fullest.byRepo;
  merged.countsFrom = fullest.heldBy;
  merged.note = `The same repositories' tasks are kept on ${holders.length} machines (${merged.heldBy}); counts are from ${fullest.heldBy}'s copy.`;
  return [merged];
}

/**
 * The whole fleet, as seen from this machine (plus the other machines' local parts over the LAN).
 * `quick` (the Board): a machine that is slow to answer is shown with its last answer, and the schedules are left out.
 */
export async function buildSnapshot(opts: { peers?: boolean; quick?: boolean } = {}): Promise<Any> {
  const errors: string[] = [];
  const snap: Any = { at: Date.now(), from: os.hostname() };

  // Rule 265: every part starts now, side by side (none of them throws, see `safe`); each is awaited where it is used. One after
  // another, a build took the sum of every machine's slowest answer.
  const clusterP: Promise<Any> = safe(async () => (await import("./cluster")).clusterStatus(), "machines", errors);
  const remoteP: Promise<Any> = safe(async () => (await import("./sessionShare")).readRemoteSessions(), "summaries", errors);
  const localP: Promise<Any> = safe(async () => (await import("./sessionShare")).localSummary(), "this machine", errors);
  const homesP: Promise<Any> = safe(async () => (await import("./projectHomes")).readHomes(), "project homes", errors);
  const pauseP: Promise<Any> = safe(async () => (await import("./fleetPause")).readPause(), "pause", errors);
  const liveP: Promise<Any> = safe(async () => (await (await import("./fleetLive")).fleetLive()).live, "live sessions", errors);
  const jobsP: Promise<Any> = safe(async () => (await import("./sessionActions")).listJobs(), "jobs", errors);
  const runsP: Promise<Any> = safe(async () => (await import("./runs")).listRuns(30), "runs", errors);
  const missionsP: Promise<Any> = safe(async () => (await import("./missions")).listMissions(), "missions", errors);
  const approvalsP: Promise<Any> = safe(async () => (await import("./approvals")).listApprovals(), "approvals", errors);
  const permsP: Promise<Any> = safe(async () => (await import("./permissions")).pendingFleet(), "permission prompts", errors);
  const meP: Promise<Any> = safe(() => localPart(), "this machine's work", errors);
  const theirsP: Promise<Any[]> = (async () => {
    if (opts.peers === false) return [];
    const others = ((await clusterP)?.nodes ?? []).filter((n: Any) => n.host !== os.hostname() && n.online).map((n: Any) => ({ host: n.host, label: n.label ?? n.host }));
    const { askMachines } = await import("./fleetAsk");
    return askMachines<Any>("/peer/talos-local", others, { waitMs: opts.quick ? 900 : 8_000, timeoutMs: 6_000, keepMs: opts.quick ? 10 * 60_000 : 0 });
  })().catch(() => []);

  const cluster: Any = await clusterP;
  const remote: Any[] = (await remoteP) ?? [];
  const local: Any = await localP;
  const summaries = [...(local ? [local] : []), ...remote];
  const health: Record<string, Any> = {};
  await safe(async () => {
    const { vaultInfo } = await import("./vault");
    const dir = path.join(vaultInfo().base, "Cluster", "health");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        health[f.replace(/\.json$/, "")] = (j.checks ?? []).filter((c: Any) => c.level === "fail" || c.level === "warn").map((c: Any) => ({ level: c.level, label: c.label, detail: String(c.detail ?? "").slice(0, 200) }));
      } catch {
        /* one file */
      }
    }
  }, "health", errors);

  snap.machines = (cluster?.nodes ?? []).map((n: Any) => {
    const s = summaries.find((x) => x.host === n.host);
    return {
      host: n.host,
      label: n.label ?? n.host,
      role: n.role,
      master: !!n.isMaster,
      online: !!n.online,
      oneDriveNotSyncing: n.syncStalled === true || undefined,
      lastSeenMinutesAgo: n.ts ? Math.round((Date.now() - n.ts) / 60000) : null,
      // how late its heartbeat FILE is (OneDrive): `ts` is when it was last heard at all, often over the web front
      syncLagMinutes: n.syncStalled === true && n.vaultTs ? Math.round((Date.now() - n.vaultTs) / 60000) : undefined,
      // rule 123: why it went quiet, from its last shared report
      whyOffline: n.online ? undefined : quietLine(n.load),
      // rule 131: its last restart / shutdown / crash / sleep, from its own System log ("why did X go quiet?")
      ...(() => {
        const p = cleanPower(n.power);
        const last = p?.downs[p.downs.length - 1];
        const stop = p?.stops?.[p.stops.length - 1];
        return p ? { ...(p.stops ? { daedalusLastStoppedByItself: stop ? `${stopText(stop)}.` : "not in two weeks" } : {}), runningSince: p.bootAt ? new Date(p.bootAt).toISOString() : undefined, lastDown: last ? `${downText(last)}.` : "none in two weeks", powerReadMinutesAgo: Math.round((Date.now() - p.readAt) / 60000) } : {};
      })(),
      lan: n.lanAddrs?.length ? "yes" : "no",
      load: n.load ? { cpu: n.load.cpu, memUsed: n.load.memUsed, commitUsed: n.load.commitUsed, memTotalGb: n.load.memTotalGb } : null,
      version: s?.build?.short ?? null,
      // rule 127: its build was left incomplete by an update that didn't finish (it repairs itself)
      buildDamagedSince: s?.buildDamaged ? new Date(s.buildDamaged.since).toISOString() : undefined,
      allowsFromOtherMachines: s?.acceptsReplies ?? null,
      health: health[n.host] ?? [],
      subscriptions: (s?.subscriptions ?? []).map((m: Any) => ({ tool: m.tool, plan: m.plan, account: m.account, accountLabel: m.accountLabel, status: m.status, usedPercent: m.usedPercent, resetsAt: m.resetsAt ? new Date(m.resetsAt).toISOString() : undefined, ...(m.signIn ? { signIn: m.signIn } : {}), note: m.note })),
      localModel: s?.localModel?.model ?? null,
      acpAgents: (s?.acpAgents ?? []).map((a: Any) => a.label),
    };
  });
  snap.master = cluster?.master ?? null;
  // rule 199: where each project lives. A request about one of these goes to its home (POST /api/hub/sessions
  // { action: "new", home: <name>, prompt } starts a session there; leave host and folder out)
  const homes = (await homesP) ?? [];
  if (homes.length) snap.projectHomes = homes.map((h: Any) => ({ name: h.name, alsoCalled: h.words?.length ? h.words : undefined, repo: h.repo, machine: h.hostLabel ?? h.host, host: h.host, folder: h.code || h.folder, ...(h.code ? { notesFolder: h.folder } : {}) }));
  snap.pause = await pauseP;

  // live sessions (every machine's summary) and jobs (this machine's view of what it sent and received)
  // Sessions open right now, from the same live list Command → Live sessions shows. "Open" includes the ones
  // sitting idle in an app or terminal: asked "do I have any active sessions?", the first version of this
  // counted only the ones mid-reply and said one when five were open (2026-11-28).
  const live: Any[] = (await liveP) ?? [];
  const openNow = live.length
    ? live.map((x: Any) => ({ key: x.key, machine: x.hostLabel ?? x.host, tool: x.tool, project: x.project, title: String(x.title ?? "").slice(0, 120), state: x.status === "running" ? "working" : x.status === "waiting" ? "waiting on the owner" : "idle (open, doing nothing)", openIn: x.interactive ? "an app or terminal" : "the background", lastActivityMinutesAgo: Math.max(0, Math.round((Date.now() - (x.lastActivity ?? x.since ?? Date.now())) / 60000)), stuck: x.stuck || x.looping || undefined }))
    : summaries.flatMap((s) => (s.sessions ?? []).filter((x: Any) => x.status === "running" || x.status === "waiting" || x.live).map((x: Any) => ({ key: x.key, machine: s.label, tool: x.tool, project: x.project, title: String(x.title ?? "").slice(0, 120), state: x.status === "running" ? "working" : x.status })));
  snap.sessions = {
    howToRead: "open = every session open right now on any machine. Asked about active or open sessions, list ALL of them, the working ones first, then waiting, then idle; say how many of each.",
    counts: { open: openNow.length, working: openNow.filter((x: Any) => x.state === "working").length, waiting: openNow.filter((x: Any) => String(x.state).startsWith("waiting")).length, idle: openNow.filter((x: Any) => String(x.state).startsWith("idle")).length },
    open: openNow.slice(0, 60),
    recentCount: summaries.reduce((a, s) => a + (s.sessions ?? []).filter((x: Any) => Date.now() - (x.updatedAt ?? 0) < 24 * 3600e3).length, 0),
  };
  const jobs: Any[] = (await jobsP) ?? [];
  snap.jobs = {
    active: jobs.filter((j) => ["queued", "sent", "running", "waiting"].includes(j.status)).map((j) => ({ id: j.id, mode: j.mode, machine: j.hostLabel, tool: j.tool, status: j.status, title: String(j.title ?? j.prompt ?? "").slice(0, 100), waitReason: j.waitReason })),
    // a job someone stopped on purpose isn't a failure
    failedLast24h: jobs.filter((j) => j.status === "error" && !/^stopped\b/i.test(String(j.error ?? "")) && Date.now() - (j.finishedAt ?? j.createdAt ?? 0) < 24 * 3600e3).slice(0, 20).map((j) => ({ id: j.id, mode: j.mode, machine: j.hostLabel, tool: j.tool, ...(j.mode === "local" ? {} : { title: String(j.title ?? j.prompt ?? "").slice(0, 100) }), error: String(j.error ?? "").slice(0, 160) })),
  };
  const runs: Any[] = (await runsP) ?? [];
  snap.runs = runs.filter((r) => !["done", "failed", "stopped"].includes(r.status) || Date.now() - (r.updatedAt ?? 0) < 3 * 24 * 3600e3).map((r) => ({ id: r.id, title: r.title, status: r.status, machine: r.hostLabel, tasks: (r.tasks ?? []).length, done: (r.tasks ?? []).filter((t: Any) => t.status === "done").length, at: r.updatedAt }));
  const missions: Any[] = (await missionsP) ?? [];
  snap.missions = missions.filter((m) => m.status === "running" || Date.now() - (m.createdAt ?? 0) < 24 * 3600e3).slice(0, 15).map((m) => ({ id: m.id, title: String(m.title ?? m.prompt ?? "").slice(0, 100), status: m.status, strategy: m.strategy, at: m.finishedAt ?? m.createdAt }));
  const approvals: Any[] = (await approvalsP) ?? [];
  snap.approvals = approvals.filter((a) => a.status === "pending").map((a) => ({ id: a.id, kind: a.kind, source: a.source, ageMinutes: Math.round((Date.now() - a.ts) / 60000), what: String(a.payload ?? "").slice(0, 200) }));
  const perms: Any = await permsP;
  // the step in full is for the Inbox (rule 310); a model that is given this snapshot, or another network, gets the line only
  const full = (p: Any) => (opts.quick && p.full ? { full: String(p.full).slice(0, 7000) } : {});
  snap.permissionPrompts = (perms?.items ?? []).map((p: Any) => ({ id: p.id, machine: p.hostLabel ?? p.host, host: p.host, tool: String(p.key ?? "").split(":")[0] || undefined, what: String(p.summary ?? p.toolName ?? "").slice(0, 300), ...full(p), project: String(p.cwd ?? "").split(/[\\/]/).filter(Boolean).pop(), key: p.key, at: p.createdAt, session: p.session, ends: p.expiresAt, always: Boolean(p.suggestions) || undefined }));
  // asked by one of the app's own runs, nobody answered in time: can still be approved (rule 86)
  const named = new Map(summaries.flatMap((s) => (s.sessions ?? []).map((x: Any) => [x.key, String(x.title ?? "").slice(0, 120)])));
  // rule 311: a look that a setting of its machine would have answered: the machine itself said so when it was asked
  const mine = await (await import("./permissionBypass")).readBypass().catch(() => null);
  const asksAll = (host: string) => (host === os.hostname() ? mine?.level : summaries.find((s) => s.host === host)?.permBypass) === "off";
  snap.missedPermissions = (perms?.missed ?? []).map((p: Any) => ({ ...(p.looks === true && asksAll(p.host) ? { looks: true } : {}), session: named.get(p.key) || p.session || undefined, id: p.id, machine: p.hostLabel ?? p.host, host: p.host, what: String(p.summary ?? p.toolName ?? "").slice(0, 300), ...full(p), folder: String(p.cwd ?? "").split(/[\\/]/).pop() || undefined, key: p.key, at: p.createdAt }));
  // the list that RUNS: this machine's when it is the master, else the master's, read from it (rule 91)
  const schedules: Any[] =
    (opts.quick ? null : await safe(
      async () => {
        const own = await (await import("./schedules")).listSchedules();
        const { scheduleHome, schedulesThere } = await import("./scheduleHome");
        const home = await scheduleHome();
        if (home.runsHere) return own;
        snap.schedulesNote = home.master ? `Schedules run on ${home.master.label} (the master); this is its list.` : "No machine is the master right now, so no schedule runs.";
        if (!home.master) return [];
        const there = await schedulesThere(home.master.host);
        if ("error" in there) throw new Error(`${home.master.label}'s schedules can't be read: ${there.error}`);
        return there.schedules;
      },
      "schedules",
      errors,
    )) ?? [];
  snap.schedules = schedules.map((s) => ({ id: s.id, title: s.title, enabled: s.enabled, freq: s.freq, time: s.time, weekday: s.weekday, lastRun: s.lastRun ? new Date(s.lastRun).toISOString() : null, lastStatus: s.lastStatus ?? null, nextRun: s.nextRun ? new Date(s.nextRun).toISOString() : null }));

  // the machines' own local parts (Work, GitHub report, LevelUp link)
  const parts: Any[] = [];
  const me = (await meP) ?? { host: os.hostname() };
  if (me.work || me.github || me.levelup) parts.push({ ...me, label: snap.machines.find((m: Any) => m.host === me.host)?.label ?? me.host });
  for (const a of await theirsP) {
    const p: Any = a.value ? { ...a.value, label: a.label } : { host: a.host, label: a.label, unreachable: (a.error?.message ?? "no answer yet").slice(0, 100) };
    if (p.work || p.github || p.levelup || p.unreachable) parts.push(p);
  }
  snap.work = mergeWork(parts.filter((p) => p.work).map((p) => ({ heldBy: p.label, ...p.work })));
  snap.github = parts.filter((p) => p.github).map((p) => ({ heldBy: p.label, ...p.github }))[0] ?? null;
  snap.levelup = parts.filter((p) => p.levelup).map((p) => ({ heldBy: p.label, ...p.levelup }));
  const unreachable = parts.filter((p) => p.unreachable).map((p) => `${p.label} (${p.unreachable})`);
  if (unreachable.length) snap.notReachedOverLan = unreachable;
  if (errors.length) snap.errors = errors;
  return snap;
}
