import { counted } from "./countWords";
import { modelFor } from "./aiModels";
import { mustRead, readStored, replaceFile } from "./safeWrite";
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import {
  absorb,
  afterRun,
  cleanApp,
  cleanNote,
  DEFAULT_SETTINGS,
  FIX_DONE,
  fixGoal,
  handoffFragment,
  incidentItems,
  isOpen,
  issueAlert,
  learnableSender,
  looksLikeAlert,
  matchApp,
  namedApp,
  notePrompt,
  parseAlert,
  goAlong,
  placeOf,
  withApp,
  prMerged,
  prText,
  quietLongEnough,
  senderMatches,
  siteAlert,
  suggestRepos,
  wantsNote,
  type Alert,
  type App,
  type Incident,
  type Settings,
} from "./incidentRules";
import { wholeText } from "./wholeText";

/**
 * Rule 191: incidents, on the agents' home (`agentHome`: the Work home, else the master), like the other agents.
 * data/incidents.json holds the project map, the incidents and the settings: local only (customer names, alert text),
 * never the vault. Each network runs its own: an app that lives in another network is handed over through the
 * owner's own browser (a link to the web front on that network, the alert in the #fragment), never machine to
 * machine. The fix is Autopilot (rule 155) on the machine with the repository; shipping is a pull request on the
 * owner's tap; a customer note is drafted and sent only on the owner's tap.
 */

const FILE = path.join(process.cwd(), "data", "incidents.json");
interface Store {
  apps: App[];
  incidents: Incident[];
  settings: Settings;
  /** fixes started by themselves (times), for the daily cap */
  autoStarts: number[];
  githubAt?: number;
}
const KEEP = 300;

async function read(): Promise<Store> {
  try {
    const j = await readStored(FILE);
    return { apps: Array.isArray(j.apps) ? j.apps : [], incidents: Array.isArray(j.incidents) ? j.incidents : [], settings: { ...DEFAULT_SETTINGS, ...(j.settings ?? {}) }, autoStarts: Array.isArray(j.autoStarts) ? j.autoStarts : [], githubAt: j.githubAt };
  } catch {
    return { apps: [], incidents: [], settings: { ...DEFAULT_SETTINGS }, autoStarts: [] };
  }
}
let chain: Promise<unknown> = Promise.resolve();
function change<T>(fn: (s: Store) => T | Promise<T>): Promise<T> {
  const next = chain.then(async () => {
    const s = await read();
    mustRead(FILE);
    const out = await fn(s);
    s.incidents = s.incidents.slice(0, KEEP);
    s.autoStarts = s.autoStarts.filter((t) => Date.now() - t < 86_400_000);
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await replaceFile(FILE, JSON.stringify(s, null, 1));
    return out;
  });
  chain = next.catch(() => {});
  return next;
}
const newId = () => `inc-${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
const fail = (msg: string, status = 400) => Object.assign(new Error(msg), { status });
const mailTo = (v: string) => v.split(/[,;\s]+/).filter((a) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(a)).slice(0, 10).join(", ") || undefined;
const log = (i: Incident, text: string) => {
  i.log.unshift({ at: Date.now(), text: text.slice(0, 400) });
  i.log = i.log.slice(0, 60);
};

async function on(): Promise<boolean> {
  const { moduleOn } = await import("./modules");
  return moduleOn("incidents");
}

/** This network's managed networks (id → name), for the map's "lives in" choice. Names stay on this machine. */
async function networks(): Promise<Record<string, string>> {
  try {
    const { readEnvConfig } = await import("./environments");
    return Object.fromEntries(readEnvConfig().envs.map((e) => [e.id, e.name]));
  } catch {
    return {};
  }
}
async function frontUrl(): Promise<string | null> {
  try {
    const u = (await (await import("./webFront")).readFront()).url;
    return u && /^https:\/\//.test(u) ? u.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}
const handoffLink = (base: string | null) => (inc: Incident, network: string) => (base ? `${base}/_front/env/${encodeURIComponent(network)}?to=${encodeURIComponent("/incidents")}#${handoffFragment(inc)}` : null);

// ─── telling the owner (each thing once, held through quiet hours) ───

async function tell(kind: keyof Incident["told"], inc: Incident, title: string, body: string): Promise<boolean> {
  if (inc.told[kind]) return true;
  const { readTalosSettings, inQuiet } = await import("./talosNotify");
  const t = await readTalosSettings().catch(() => null);
  if (t && inQuiet(new Date(), t.quietFrom, t.quietTo) && kind !== "back") return false;
  await import("./push").then((m) => m.sendPush({ title, body, tag: `incident-${inc.id}`, url: `/incidents?open=${inc.id}` })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`🚨 ${title}\n${body}`.slice(0, 3500), { pushed: true })).catch(() => {});
  inc.told[kind] = Date.now();
  return true;
}
const facts = (i: Incident) => `${i.error}${i.where ? ` (${i.where})` : ""} · ${i.count}×${i.affected.length ? ` · hit ${i.affected.slice(0, 3).join(", ")}` : ""}`;

// ─── intake ───

/**
 * The email agent offers each new message here before classifying it (lib/mailAgent.ts runMail). Only messages that
 * look like an alert are read in full; one that parses as one becomes an incident and stays in the inbox, unfiled.
 */
export async function takeMailAlert(m: { account: string; ref: string; from: string; subject: string; snippet: string; date: number }, fullText: () => Promise<string>): Promise<boolean> {
  if (!(await on())) return false;
  const s = await read();
  if (!looksLikeAlert(m, s.apps)) return false;
  const text = await fullText().catch(() => m.snippet);
  const p = parseAlert(m.subject, text || m.snippet);
  if (!p) return false;
  const app = matchApp(s.apps, { from: m.from, appName: p.appName, text: `${m.subject}\n${text}` });
  await report({ ...p, source: "email", at: m.date, from: m.from, account: m.account, ref: m.ref, text: text || m.snippet, trusted: !!app && senderMatches(m.from, app.senders) });
  return true;
}

/** The emails that stand in an incident already: nobody has to hear of them a second time (rule 376). */
export async function mailsOfIncidents(): Promise<Set<string>> {
  return new Set((await read()).incidents.flatMap((i) => i.alerts.flatMap((x) => (x.source === "email" && x.ref ? [x.ref] : []))));
}

/** Site health found a new serious problem on a site that belongs to an app on the map. */
export async function fromSite(site: { id: string; name: string; url: string }, added: { key: string; severity: string; kind: string; text: string; url?: string; on?: string }[]): Promise<void> {
  if (!(await on())) return;
  const s = await read();
  let host = "";
  try {
    host = new URL(site.url).hostname;
  } catch {}
  const app = matchApp(s.apps, { site: site.id, host });
  if (!app) return; // a site that isn't an app's stays with the site health agent
  for (const i of added) {
    const a = siteAlert(site, i, Date.now());
    if (a) await report({ ...a, appName: app.name, trusted: true });
  }
}

/** Every 30 minutes: open GitHub issues labelled as bugs, in the map's repositories (they always wait for a tap). */
async function fromGithub(s: Store): Promise<void> {
  if (s.githubAt && Date.now() - s.githubAt < 30 * 60_000) return;
  await change((x) => void (x.githubAt = Date.now()));
  const repos = new Set(s.apps.filter((a) => a.repo && a.network === "here").map((a) => a.repo!));
  if (!repos.size) return;
  const r = await (await import("./githubReport")).readGithubReport().catch(() => null);
  for (const rep of r?.repos ?? []) {
    const id = String((rep as { id?: string }).id ?? "").toLowerCase();
    if (!repos.has(id)) continue;
    for (const i of rep.issues?.open ?? []) {
      if (Date.now() - (Date.parse(i.createdAt) || 0) > 14 * 86_400_000) continue;
      const a = issueAlert(i, id);
      if (a) await report({ ...a, trusted: false });
    }
  }
}

/** Gather one alert: a repeat joins its incident; a new one (or one that came back) is placed and maybe started. */
export async function report(a: Alert): Promise<Incident> {
  const r = await change((s) => {
    const app = matchApp(s.apps, { from: a.from, appName: a.appName, repo: a.source === "github" && a.ref ? a.ref.split("/").slice(3, 5).join("/") : undefined, text: `${a.title}\n${a.text}` });
    const got = absorb(s.incidents, a, app, Date.now(), newId);
    let start = false;
    if (got.isNew || got.cameBack) {
      const p = placeOf(got.incident, app);
      got.incident.state = p.state;
      got.incident.why = p.why;
      start = p.start;
    }
    return { ...got, app, start, inc: structuredClone(got.incident) };
  });
  if (r.isNew || r.cameBack) {
    if (r.inc.state === "unplaced") await suggestFor(r.inc.id).catch(() => {});
    if (r.start) await startFix(r.inc.id, { by: "auto" }).catch((e: Error) => change((s) => {
      const i = s.incidents.find((x) => x.id === r.inc.id);
      if (i) {
        i.why = e.message.slice(0, 200);
        log(i, `Couldn't start by itself: ${e.message}`);
      }
    }));
    await change(async (s) => {
      const i = s.incidents.find((x) => x.id === r.inc.id);
      if (!i) return;
      const app = s.apps.find((x) => x.id === i.app);
      const name = app?.name ?? namedApp(i);
      if (r.cameBack) await tell("back", i, `${name}: it came back after the fix`, `${i.title} · ${facts(i)}`);
      else
        await tell(
          "new",
          i,
          withApp(name, i.title),
          `${facts(i)}\n${i.state === "investigating" ? `Investigating on ${i.fix?.hostLabel ?? "the project's machine"}: you'll hear when a fix is ready.` : i.state === "elsewhere" ? "It belongs to another network: open it on the Board to hand it over." : i.state === "unplaced" ? "Which project is it? Answer on the Board." : "Tap Investigate & fix on the Board."}`,
        );
    });
  }
  return r.inc;
}

/** For an app not on the map: this network's repositories whose name holds the app's name. */
async function suggestFor(id: string): Promise<void> {
  const s = await read();
  const inc = s.incidents.find((x) => x.id === id);
  if (!inc) return;
  const { fleetPlaces } = await import("./repoTasks");
  const places: { repo: string; host: string; hostLabel: string }[] = [];
  for (const [repo, list] of await fleetPlaces()) for (const p of list) if (p.kind === "machine" && p.edit && p.folder && p.folder !== "~") places.push({ repo, host: p.host, hostLabel: p.hostLabel });
  const suggest = suggestRepos(inc.appName, places);
  await change((x) => {
    const i = x.incidents.find((y) => y.id === id);
    if (i) i.suggest = suggest;
  });
}

// ─── the fix ───

async function placeFor(repo: string) {
  const { fleetPlaces } = await import("./repoTasks");
  const places = ((await fleetPlaces()).get(repo.toLowerCase()) ?? []).filter((p) => p.kind === "machine" && p.edit && (p.tool ?? "claude") === "claude" && p.folder && p.folder !== "~");
  // a project home (rule 199) is the only place fleetPlaces gives a homed repository; otherwise this machine first
  return places.find((p) => p.home) ?? places.find((p) => p.local) ?? places[0];
}

export async function startFix(id: string, o: { by: "auto" | "owner"; note?: string }): Promise<{ said: string }> {
  const s = await read();
  const inc = s.incidents.find((x) => x.id === id);
  if (!inc) throw fail("No such incident.", 404);
  const app = s.apps.find((a) => a.id === inc.app);
  if (!app) throw fail(`${namedApp(inc) || "Its app"} isn't on your project map: say which project it is first.`);
  if (app.network !== "here") throw fail(`${app.name} belongs to another network: hand it over there.`);
  if (!app.repo) throw fail(`No repository is set for ${app.name} on your project map.`);
  if (inc.state === "investigating") throw fail("It is already being investigated.");
  if (o.by === "auto") {
    const { isPaused } = await import("./fleetPause");
    if (isPaused()) throw fail("held: the fleet is paused");
    if (s.autoStarts.filter((t) => Date.now() - t < 86_400_000).length >= s.settings.perDay) throw fail(`held: ${s.settings.perDay} fixes started by themselves today`);
  }
  const place = await placeFor(app.repo);
  if (!place) {
    const { homeProblemFor } = await import("./repoTasks");
    const why = await homeProblemFor(app.repo).catch(() => null);
    throw fail(why ? `${o.by === "auto" ? "held: " : ""}${why}.` : `No machine has ${app.repo} checked out where Daedalus may edit it. Give ${app.name} a home (Projects → Project homes), or open the project on one machine first (a session in its folder, or Projects → New project from GitHub).`);
  }
  const { codeCall } = await import("./codeApi");
  // Autopilot commits to the branch the folder is on unless that is the main line: never fix on someone else's
  // branch (rule 199: MissionForge's clone was on PhoenixRaise's). Held, so the tick tries again once it is back.
  const { codeFolderProblem } = await import("./projectHomesRules");
  const st = await codeCall(place.local ? undefined : place.host, "status", { folder: place.folder }).catch((e: Error) => ({ unread: e.message }));
  const problem = "unread" in (st as object) ? `its code folder couldn't be read (${(st as { unread: string }).unread.slice(0, 120)})` : codeFolderProblem(st as Parameters<typeof codeFolderProblem>[0]);
  if (problem) throw fail(`${o.by === "auto" ? "held: " : ""}${app.name}: ${problem.replace(/^its code folder/, `its code folder on ${place.hostLabel}`)}. Put it back on its main line (or finish that branch), then press Investigate & fix.`);
  const r = (await codeCall(place.local ? undefined : place.host, "autopilot-start", { folder: place.folder, goal: fixGoal(inc, app, o.note), done: FIX_DONE, permitAuto: true, branch: true, maxTurns: 30, maxHours: 4 })) as { reply?: string; run?: { id: string; branch?: string } };
  const now = Date.now();
  await change((x) => {
    const i = x.incidents.find((y) => y.id === id);
    if (!i) return;
    i.fix = { host: place.host, hostLabel: place.hostLabel, folder: place.folder, repo: app.repo!, runId: r.run?.id, startedAt: now, branch: r.run?.branch, state: "running", tries: (i.fix?.tries ?? 0) + 1 };
    i.state = "investigating";
    i.why = `Autopilot on ${place.hostLabel}`;
    i.told = { ...i.told, review: undefined, stuck: undefined };
    log(i, `${o.by === "auto" ? "Started by itself" : "You started it"}: Autopilot on ${place.hostLabel}${r.run?.branch ? `, branch ${r.run.branch}` : ""}${o.note ? ` (with your note)` : ""}.`);
    if (o.by === "auto") x.autoStarts.push(now);
    // the owner's tap on an alert from a real sender: that sender may start the next one by itself
    const a = x.apps.find((y) => y.id === app.id);
    const learned = o.by === "owner" ? learnableSender(i.alerts.find((al) => al.source === "email")?.from) : null;
    if (a && learned && !senderMatches(learned, a.senders)) {
      a.senders = [...a.senders, learned].slice(0, 20);
      log(i, `Alerts from ${learned} are ${app.name}'s now: the next one starts by itself.`);
    }
  });
  await workTask(id, "doing").catch(() => {});
  return { said: `Autopilot started on ${place.hostLabel} in ${place.folder.split(/[\\/]/).pop()}, on its own branch. You'll hear when a fix is ready.` };
}

/** The incident as a Work task (Work, Flow and the reports see it): created on the first fix, moved along after. */
async function workTask(id: string, status: "doing" | "review" | "done" | "dismissed"): Promise<void> {
  const s = await read();
  const inc = s.incidents.find((x) => x.id === id);
  const app = s.apps.find((a) => a.id === inc?.app);
  if (!inc || !app?.repo) return;
  const { mutateTasks, noteTask } = await import("./repoTasks");
  const taskId = `incident-${inc.id}`;
  const now = Date.now();
  await mutateTasks((all) => {
    let w = all.find((x) => x.id === taskId);
    if (!w && status !== "doing") return; // closing an incident nobody started a fix for makes no task
    if (!w) {
      w = { id: taskId, repo: app.repo!, title: `Fix: ${inc.title}`.slice(0, 200), source: { kind: "incident", label: `${app.name} incident`, url: inc.url }, owner: false, priority: 1, status, assignee: { kind: "none" }, access: "edit", firstSeen: now, lastSeen: now, updatedAt: now, history: [] };
      all.push(w);
    }
    w.status = status;
    if (inc.fix) w.assignee = { kind: "machine", host: inc.fix.host, hostLabel: inc.fix.hostLabel, tool: "claude", folder: inc.fix.folder };
    w.origin = { kind: "incident", id: inc.id };
    w.approval = "approved";
    w.brief = fixGoal(inc, app);
    if (status !== "doing" && inc.fix?.summary) w.result = { text: inc.fix.summary.slice(0, 4000), at: now };
    w.updatedAt = now;
    noteTask(w, `Incident: ${status}`);
  });
}

type RunView = { run?: { id: string; state: string; why?: string; turns: number; branch?: string; log?: { at: number; text: string }[]; tests: { status: string; text: string }[] } | null; earlier?: { id: string; state: string; why?: string; turns: number; branch?: string; log?: { at: number; text: string }[]; tests: { status: string; text: string }[] }[] };

/** Follow each open incident one step. */
async function follow(s: Store): Promise<void> {
  const { codeCall } = await import("./codeApi");
  for (const inc0 of s.incidents.filter((i) => ["investigating", "review", "shipping", "live"].includes(i.state))) {
    const fx = inc0.fix;
    try {
      if (inc0.state === "investigating" || inc0.state === "review") {
        if (!fx) continue;
        if (inc0.state === "review" && fx.endedAt && Date.now() - (fx.endedAt ?? 0) > 3 * 86_400_000) continue; // its tests no longer move
        const v = (await codeCall(fx.host, "autopilot", { folder: fx.folder })) as RunView;
        const run = [v.run, ...(v.earlier ?? [])].find((r) => r && (!fx.runId || r.id === fx.runId));
        if (!run) continue;
        await change(async (x) => {
          const i = x.incidents.find((y) => y.id === inc0.id);
          if (!i?.fix) return;
          i.fix.turns = run.turns;
          i.fix.branch = run.branch ?? i.fix.branch;
          i.fix.tests = run.tests.slice(0, 20).map((t) => ({ text: t.text.slice(0, 200), status: t.status }));
          if (i.state !== "investigating" || run.state === "running" || run.state === "held") return;
          const last = [...(run.log ?? [])].reverse().find((l) => /CAUSE:|FIX:/i.test(l.text))?.text ?? run.log?.[run.log.length - 1]?.text ?? run.why ?? "";
          i.fix.summary = last.slice(0, 4000);
          i.fix.state = run.state;
          i.fix.why = run.why;
          i.fix.endedAt = Date.now();
          const next = afterRun(run);
          i.state = next.state;
          i.why = next.why;
          log(i, next.state === "review" ? `A fix is ready on ${run.branch ?? "its branch"} after ${counted(run.turns, "turn")}.` : `Autopilot stopped: ${next.why}`);
          const app = x.apps.find((a) => a.id === i.app);
          if (next.state === "review") await tell("review", i, `${app?.name ?? i.appName}: a fix is ready`, `${i.title}\nShip it (a pull request) from the Board.`);
          else await tell("stuck", i, `${app?.name ?? i.appName}: the fix stopped`, `${i.title}\n${next.why}`);
        });
        if (run.state !== "running" && run.state !== "held" && inc0.state === "investigating") await workTask(inc0.id, run.state === "done" ? "review" : "doing").catch(() => {});
      } else if (inc0.state === "shipping") {
        if (!fx || (inc0.pr?.checkedAt && Date.now() - inc0.pr.checkedAt < 5 * 60_000)) continue;
        const v = (await codeCall(fx.host, "pr-status", { folder: fx.folder })) as { pr?: { url: string; number: number; state: string } | null };
        await change(async (x) => {
          const i = x.incidents.find((y) => y.id === inc0.id);
          if (!i || i.state !== "shipping") return;
          i.pr = { ...(i.pr ?? { openedAt: Date.now() }), checkedAt: Date.now(), ...(v.pr && (!i.pr?.url || v.pr.url === i.pr.url) ? { state: v.pr.state, url: v.pr.url, number: v.pr.number } : {}) };
          if (prMerged(i.pr)) await goLive(x, i, "The pull request was merged.");
        });
      } else if (inc0.state === "live") {
        if (wantsNote(inc0) && !(await import("./standIn").then((m) => m.claudeOut()))) await draftNote(inc0.id).catch(() => {});
        if (quietLongEnough(inc0, s.settings, Date.now()))
          await change((x) => {
            const i = x.incidents.find((y) => y.id === inc0.id);
            if (!i) return;
            i.state = "closed";
            i.closedAt = Date.now();
            i.why = `no new alerts for ${s.settings.watchDays} days after the fix went live`;
            log(i, `Closed by itself: ${i.why}.`);
          });
      }
    } catch {
      // that machine is away or older: try again next time
    }
  }
}

async function goLive(x: Store, i: Incident, how: string): Promise<void> {
  i.state = "live";
  i.liveAt = Date.now();
  i.why = "live; watching for it to come back";
  log(i, `${how} Live: watching for the same failure for ${x.settings.watchDays} days.`);
  const app = x.apps.find((a) => a.id === i.app);
  await tell("live", i, `${app?.name ?? i.appName}: the fix is live`, `${i.title}\n${app?.markFixed ? `Mark it fixed in ${app.name} too: ${app.markFixed}. ` : "Mark it fixed in the app's own alert settings too, so a new failure is reported. "}${i.affected.length ? "A note to the people it hit is being drafted for you." : ""}`);
  void workTask(i.id, "done").catch(() => {});
}

async function draftNote(id: string): Promise<void> {
  const s = await read();
  const inc = s.incidents.find((x) => x.id === id);
  const app = s.apps.find((a) => a.id === inc?.app);
  if (!inc || !app) throw fail("No such incident.", 404);
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const r = await claudeNoTools(notePrompt(inc, app, s.settings.signature, (await import("./draftRewrite")).wishesFor(`note:${app.id}`)), modelFor("incidents"));
  const note = cleanNote(extractJson(r.text));
  if (!note) throw fail(`The note couldn't be written${r.error ? `: ${r.error}` : ""}.`, 502);
  await change((x) => {
    const i = x.incidents.find((y) => y.id === id);
    if (!i) return;
    i.note = { ...note, account: app.mailbox ?? i.alerts.find((a) => a.account)?.account, draftedAt: Date.now() };
    log(i, "A note to the people it hit is drafted: on the Board for you to send.");
  });
}

// ─── the tick ───

let busy = false;
export async function incidentsTick(): Promise<void> {
  if (busy || !(await on())) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  busy = true;
  try {
    const s = await read();
    if (!s.apps.length && !s.incidents.length) return;
    await fromGithub(s).catch(() => {});
    await follow(s);
    // ones still told nothing (quiet hours) and new ones that couldn't start because the fleet was paused
    for (const i of s.incidents.filter((x) => isOpen(x) && !x.told.new && Date.now() - x.firstAt < 86_400_000))
      await change(async (x) => {
        const y = x.incidents.find((z) => z.id === i.id);
        if (y) await tell("new", y, withApp(x.apps.find((a) => a.id === y.app)?.name ?? namedApp(y), y.title), facts(y));
      });
    for (const i of s.incidents.filter((x) => x.state === "new" && /^held:/.test(x.why ?? ""))) {
      const app = s.apps.find((a) => a.id === i.app);
      if (app && placeOf(i, app).start) await startFix(i.id, { by: "auto" }).catch(() => {});
    }
  } finally {
    busy = false;
  }
}

// ─── the page, the Board, the brief ───

export async function incidentsView() {
  const s = await read();
  const nets = await networks();
  const base = await frontUrl();
  const accounts = await import("./mailAgent").then((m) => m.mailView()).then((v) => v.accounts.map((a) => ({ id: a.id, label: a.label, provider: a.provider })), () => []);
  return {
    settings: s.settings,
    apps: s.apps,
    incidents: s.incidents.slice(0, 120),
    networks: nets,
    front: base,
    accounts,
    senders: await import("./mailSend").then((m) => m.senders()),
    links: Object.fromEntries(s.incidents.filter((i) => i.state === "elsewhere").map((i) => [i.id, handoffLink(base)(i, s.apps.find((a) => a.id === i.app)?.network ?? "")])),
    items: await incidentBoard(),
  };
}

export async function incidentBoard() {
  const s = await read();
  return incidentItems(s.incidents, s.apps, { now: Date.now(), networks: await networks(), handoff: handoffLink(await frontUrl()) });
}
/** The note to the people an incident hit, for the Inbox's card (rule 247). */
export async function incidentNote(id: string) {
  const s = await read();
  const i = s.incidents.find((x) => x.id === id);
  if (!i?.note || (i.state !== "live" && !i.note.sentAt)) return null;
  return { id: i.id, app: i.app, title: i.title, appName: s.apps.find((a) => a.id === i.app)?.name ?? i.appName, affected: i.affected, note: i.note };
}
/** Rule 255: what a note was made from, for changing it in words: what failed, when, for whom, the cause and the fix. */
export async function noteFacts(id: string): Promise<string> {
  const { causeAndFix } = await import("./incidentRules");
  const i = (await read()).incidents.find((x) => x.id === id);
  if (!i) return "";
  const cf = causeAndFix(i.fix?.summary ?? "");
  return [`What failed: ${i.title}`, `Error: ${i.error}`, `When: ${new Date(i.firstAt).toUTCString()} to ${new Date(i.lastAt).toUTCString()}, ${i.count} times`, i.affected.length ? `Who it hit: ${i.affected.join("; ")}` : "", cf.cause ? `Cause: ${cf.cause}` : "", cf.fix ? `What changed: ${cf.fix}` : ""].filter(Boolean).join("\n");
}
export async function incidentLines(): Promise<string[]> {
  return (await import("./incidentRules")).incidentDay((await read()).incidents);
}

// ─── the owner's actions ───

export async function incidentsPost(b: Record<string, unknown>): Promise<unknown> {
  const id = typeof b.id === "string" ? b.id : "";
  const one = async () => {
    const s = await read();
    const inc = s.incidents.find((x) => x.id === id);
    if (!inc) throw fail("No such incident.", 404);
    return { s, inc, app: s.apps.find((a) => a.id === inc.app) };
  };
  switch (b.action) {
    case "report": {
      // the owner pasted an alert (or opened a hand-off from another network)
      const text = wholeText(b.text, 8000, "a pasted report");
      if (text.length < 10) throw fail("Paste the alert's text.");
      const [first, ...rest] = text.split("\n");
      const p = parseAlert(first, rest.join("\n")) ?? parseAlert("", text) ?? { appName: "", title: first.slice(0, 160), error: (rest.find((l) => l.trim()) ?? first).slice(0, 300), where: "", count: 1, affected: [] };
      const appName = typeof b.app === "string" && b.app.trim() ? b.app.trim().slice(0, 60) : p.appName;
      const affected = Array.isArray(b.affected) ? b.affected.map((x) => String(x).slice(0, 120)).filter(Boolean).slice(0, 12) : p.affected;
      const inc = await report({ ...p, appName, affected: affected.length ? affected : p.affected, source: "manual", at: Date.now(), ref: `manual:${crypto.createHash("sha256").update(text).digest("hex").slice(0, 16)}`, text, trusted: true });
      return { said: inc.state === "investigating" ? `Investigating on ${inc.fix?.hostLabel}.` : inc.state === "unplaced" ? "Saved: say which project it is." : "Saved.", id: inc.id };
    }
    case "investigate":
      return startFix(id, { by: "owner", note: typeof b.note === "string" ? b.note : undefined });
    case "place": {
      const { inc } = await one();
      const nets = Object.keys(await networks());
      const repo = typeof b.repo === "string" ? b.repo.toLowerCase() : undefined;
      const network = typeof b.network === "string" ? b.network : "here";
      let went = 0;
      await change((x) => {
        const i = x.incidents.find((y) => y.id === id)!;
        // an alert that names no app: the answer's repository says which one it is, and what a new one is called
        let a = x.apps.find((y) => y.id === i.app) ?? (repo && !namedApp(i) ? x.apps.find((y) => y.repo === repo && y.network === "here") : undefined);
        const learned = learnableSender(i.alerts.find((al) => al.source === "email")?.from);
        if (!a) {
          a = cleanApp({ name: namedApp(i) || repo?.split("/")[1] || i.appName, network, repo, senders: learned ? [learned] : [], auto: true }, nets) ?? undefined;
          if (!a) throw fail("That app needs a name.");
          if (x.apps.some((y) => y.id === a!.id)) a.id = `${a.id}-${crypto.randomBytes(2).toString("hex")}`;
          x.apps.push(a);
        } else {
          if (repo) a.repo = repo;
          if (b.network) a.network = nets.includes(network) || network === "here" ? network : a.network;
        }
        i.app = a.id;
        i.appName = a.name;
        const p = placeOf({ ...i, trusted: true }, a);
        i.state = p.state;
        i.why = p.why;
        log(i, `You placed it: ${a.network === "here" ? a.repo : `another network (${a.network})`}.`);
        // the answer is about the app: its other failures that waited for it go along (rule 313)
        went = goAlong(x.incidents, a, Date.now(), id);
      });
      const now = (await one()).inc;
      const along = went ? ` ${went === 1 ? "Its other failure went" : `Its other ${went} failures went`} along.` : "";
      if (now.state === "new") {
        const r = await startFix(id, { by: "owner" });
        return along ? { ...r, said: `${r.said}${along}` } : r;
      }
      return { said: `${now.state === "elsewhere" ? "Saved on your project map: open it on the Board to hand it to that network." : `Saved on your project map${inc.appName ? ` for ${inc.appName}` : ""}.`}${along}` };
    }
    case "ship": {
      const { inc, app } = await one();
      if (inc.state !== "review" || !inc.fix || !app) throw fail("There's no fix ready to ship.");
      const { codeCall } = await import("./codeApi");
      const st = (await codeCall(inc.fix.host, "status", { folder: inc.fix.folder })) as { branch?: string };
      if (inc.fix.branch && st.branch && st.branch !== inc.fix.branch) throw fail(`The project on ${inc.fix.hostLabel} is on ${st.branch} now, not ${inc.fix.branch}: switch it back (Workbench) and press Ship again.`);
      const t = prText(inc, app);
      const r = (await codeCall(inc.fix.host, "pr", { folder: inc.fix.folder, title: t.title, body: t.body })) as { reply?: string; url?: string };
      await change((x) => {
        const i = x.incidents.find((y) => y.id === id)!;
        i.pr = { url: r.url, number: Number(/\/pull\/(\d+)/.exec(r.url ?? "")?.[1]) || undefined, state: "OPEN", openedAt: Date.now() };
        i.state = "shipping";
        i.why = "waiting for the pull request to be merged";
        log(i, `You shipped it: ${r.reply ?? "pull request opened"}`);
      });
      return { said: `${r.reply ?? "Pull request opened."} Merge it on GitHub to make it live; Daedalus notices.`, url: r.url };
    }
    case "live":
      await change(async (x) => {
        const i = x.incidents.find((y) => y.id === id);
        if (!i) throw fail("No such incident.", 404);
        await goLive(x, i, "You said it's live.");
      });
      return { said: "Marked live: watching for it to come back." };
    case "note-draft":
      await draftNote(id);
      return { said: "Drafted." };
    case "note-save":
      await change((x) => {
        const i = x.incidents.find((y) => y.id === id);
        if (!i?.note) throw fail("There's no note to change.");
        if (typeof b.subject === "string" && b.subject.trim()) i.note.subject = b.subject.trim().slice(0, 140);
        i.note.text = wholeText(b.text, 3000, "a note to the affected customer") || i.note.text;
        if (typeof b.to === "string") i.note.to = mailTo(b.to);
        if (typeof b.account === "string") i.note.account = b.account.slice(0, 40) || undefined;
      });
      return { said: "Saved." };
    case "note-drafts": {
      const { inc } = await one();
      if (!inc.note) throw fail("There's no note yet.");
      const r = await (await import("./mailAgent")).draftAsOwner({ account: inc.note.account, to: inc.note.to, subject: inc.note.subject, text: inc.note.text });
      await change((x) => {
        const i = x.incidents.find((y) => y.id === id)!;
        i.note!.inDrafts = Date.now();
        i.note!.account = r.account;
        log(i, `The note is in ${r.label}'s Drafts.`);
      });
      return { said: `It's in ${r.label}'s Drafts folder${inc.note.to ? "" : ": add the address there and send it"}.` };
    }
    case "note-send": {
      const { sameWords, sendOnce } = await import("./drafts");
      return sendOnce(`note:${id}`, async () => {
        const { inc } = await one();
        const n = inc.note;
        if (!n) throw fail("There's no note yet.");
        // rule 247: a card's Yes names the words it showed, and may carry the address typed there
        if (b.hash !== undefined && n.sentAt) throw fail("That note was dealt with already.", 409);
        sameWords(b.hash, n.subject, n.text);
        const to = typeof b.to === "string" ? mailTo(b.to) : n.to;
        if (!to) throw fail("Add who it goes to first.");
        const r = await (await import("./mailAgent")).sendAsOwner({ to, subject: n.subject, text: n.text, account: typeof b.from === "string" && b.from ? b.from : n.account });
        await change((x) => {
          const i = x.incidents.find((y) => y.id === id)!;
          i.note!.to = to;
          i.note!.sentAt = Date.now();
          log(i, `You sent the note to ${to} from ${r.from}.`);
        });
        return { said: `Sent to ${to} from ${r.from}.` };
      });
    }
    case "note-done":
      await change((x) => {
        const i = x.incidents.find((y) => y.id === id);
        if (i?.note) {
          i.note.sentAt = i.note.sentAt ?? Date.now();
          log(i, "You dealt with the note yourself.");
        }
      });
      return { said: "Done." };
    case "mute":
    case "close":
    case "reopen": {
      const also = Array.isArray(b.also) ? b.also.filter((v): v is string => typeof v === "string").slice(0, 50) : [];
      await change((x) => {
        const i = x.incidents.find((y) => y.id === id);
        if (!i) throw fail("No such incident.", 404);
        if (b.action === "mute") {
          const h = Math.max(1, Math.min(24 * 30, Number(b.hours) || 24));
          i.state = "muted";
          i.mutedUntil = Date.now() + h * 3_600_000;
          log(i, `Muted for ${h} h.`);
        } else if (b.action === "close") {
          // one card for an app's failures closes the ones it names (rule 313)
          for (const c of x.incidents.filter((y) => y === i || (also.includes(y.id) && y.state === "unplaced"))) {
            c.state = "closed";
            c.closedAt = Date.now();
            log(c, "You closed it.");
          }
        } else {
          i.state = i.fix?.endedAt ? (i.pr ? "shipping" : "review") : "new";
          i.closedAt = undefined;
          i.mutedUntil = undefined;
          log(i, "You opened it again.");
        }
      });
      if (b.action === "close") await workTask(id, "dismissed").catch(() => {});
      return { said: b.action === "mute" ? "Muted: repeats are counted quietly." : b.action === "close" ? "Closed." : "Opened again." };
    }
    case "app-save": {
      const app = cleanApp(b.app, Object.keys(await networks()));
      if (!app) throw fail("Give the app a name.");
      await change((x) => {
        x.apps = [...x.apps.filter((a) => a.id !== app.id), app].slice(0, 60);
        // incidents waiting for this app go on from where they are
        goAlong(x.incidents, app, Date.now());
      });
      return { said: `${app.name} saved.` };
    }
    case "app-remove":
      await change((x) => void (x.apps = x.apps.filter((a) => a.id !== b.appId)));
      return { said: "Removed from the map (its incidents are kept)." };
    case "settings":
      await change((x) => {
        const v = (b.settings ?? {}) as Partial<Settings>;
        if (typeof v.signature === "string") x.settings.signature = v.signature.trim().slice(0, 60);
        if (typeof v.watchDays === "number") x.settings.watchDays = Math.max(1, Math.min(30, Math.round(v.watchDays)));
        if (typeof v.perDay === "number") x.settings.perDay = Math.max(0, Math.min(30, Math.round(v.perDay)));
      });
      return { said: "Saved." };
  }
  throw fail("Unknown action.");
}
