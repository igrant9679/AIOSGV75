import { createHash, randomBytes } from "crypto";
import os from "os";
import { PeerUnavailable, peerFetch } from "@/lib/peer";
import { sessionsSnapshot } from "@/lib/sessions";
import { readThread, type Thread } from "@/lib/sessionThread";
import { partsAnswer } from "@/lib/answerParts";
import { blocksOf, entryOf, placeOf, withBlock } from "@/lib/threadPartsRules";
import { readShareSettings } from "@/lib/sessionShare";
import { renameSessions, setHidden } from "@/lib/sessionNaming";
import { dismissJob, listJobs, localEntry, openLocal, readJobThread, refreshLanJobs, sendAgain, sessionJobsTick, startJob, type JobAccess, type JobMode, type OpenWhat } from "@/lib/sessionActions";
import { SESSION_KEY_RE, asSessionTool } from "@/lib/sessionTools";
import { startFanout } from "@/lib/fanout";
import { actorOf } from "@/lib/people";
import { keepAnswer } from "@/lib/hubHistory";
import { startedSays } from "@/lib/hubHistoryRules";
import { goingOf } from "@/lib/keepGoingRules";
import { deltaStep, newDelta, type DeltaState } from "@/lib/deltaRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const KEY_RE = SESSION_KEY_RE;
const G = globalThis as unknown as { __mcJobsDelta?: DeltaState };

/** A thread, or only "the same" when the page says it has this very one: an open one is asked for every 4 s, and is up to
 *  a third of a megabyte (rule 258). */
function threadAnswer(t: object, have: string | null): Response {
  const text = JSON.stringify(t);
  const tag = createHash("sha1").update(text).digest("base64url").slice(0, 16);
  if (have === tag) return Response.json({ same: true, tag });
  return new Response(`{"tag":"${tag}",${text.slice(1)}`, { headers: { "content-type": "application/json" } });
}

/** `light=1` (rule 318): its folded parts left out, and only the blocks that changed since what the page has. */
const threadFor = (url: URL, t: Thread): Response => (url.searchParams.get("light") ? partsAnswer(url.searchParams.get("have"), blocksOf(t)) : threadAnswer(t, url.searchParams.get("have")));
const NO_STEP = () => Response.json({ error: "That step isn't in the session any more." }, { status: 404 });

/**
 * GET                     → { host, jobs, remoteReplies }: the newest 200 jobs, a third of a megabyte
 * GET ?job=<id>[,<id>…]    → the same with only these jobs (up to 32): for whoever follows one (rule 291)
 * GET ?since=<rev>        → the same with `rev`, `jobs` holding only what changed after that look and `delta` the ids that are gone;
 *                           an empty or unknown `rev` gets them all, without `delta` (rules 266, 291)
 * GET ?thread=<key>       → full thread of a session on THIS machine (tool calls included)
 *        &limit=<n>          newest n entries (default 600, 0 = all)
 *        &have=<tag>         the `tag` of the thread the page has: { same: true } when nothing changed
 *        &light=1            for a page (rule 318): long tool calls with their line only (`more`), in blocks, and with `have` only the blocks that changed
 *        &entry=<id>&at=<n>  one tool call whole: { entry: { input, output? } }; `at` = its place in the whole session, an id may repeat
 * GET ?jobThread=<jobId>  → full thread fetched from another machine
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  try {
    const at = placeOf(url.searchParams.get("at"));
    const key = url.searchParams.get("thread");
    if (key) {
      if (!KEY_RE.test(key)) return Response.json({ error: "bad key" }, { status: 400 });
      const snap = await sessionsSnapshot();
      const s = snap.sessions.find((x) => x.key === key);
      if (!s) return Response.json({ error: "not on this machine", remote: true }, { status: 404 });
      const step = url.searchParams.get("entry");
      if (step) {
        const entry = await localEntry(key, step, at);
        return entry ? Response.json({ entry }) : NO_STEP();
      }
      const limit = Math.max(0, Math.min(Number(url.searchParams.get("limit") ?? 600) || 0, 20_000));
      const t = await readThread(s, url.searchParams.get("light") ? withBlock(limit) : limit);
      if (!t) return Response.json({ error: "The session file couldn't be found." }, { status: 404 });
      return threadFor(url, t);
    }
    // another machine's session, read straight over the LAN (refreshed live by the UI)
    const lanThread = url.searchParams.get("lanThread");
    if (lanThread) {
      const host = url.searchParams.get("host") ?? "";
      if (!KEY_RE.test(lanThread) || !/^[\w.-]{1,64}$/.test(host)) return Response.json({ error: "bad key or host" }, { status: 400 });
      try {
        const step = url.searchParams.get("entry");
        const ask = `/peer/thread?key=${encodeURIComponent(lanThread)}`;
        if (step) {
          // an older machine doesn't know "entry" and sends the whole thread: the step is in there
          const r = await peerFetch<{ entry?: object } & Partial<Thread>>(host, `${ask}&entry=${encodeURIComponent(step)}${at === undefined ? "" : `&at=${at}`}`, { timeoutMs: 8_000 });
          const entry = r.entry ?? (r.entries ? entryOf({ entries: r.entries, total: r.total ?? r.entries.length }, step, at) : null);
          return entry ? Response.json({ entry }) : NO_STEP();
        }
        // all of a long conversation takes its time
        const whole = url.searchParams.get("limit") === "0";
        return threadFor(url, await peerFetch<Thread>(host, `${ask}${url.searchParams.get("light") ? "&light=1" : ""}${whole ? "&limit=0" : ""}`, { timeoutMs: whole ? 45_000 : 8_000 }));
      } catch (e) {
        const lan = e instanceof PeerUnavailable;
        return Response.json({ error: (e as Error).message, lan: !lan }, { status: lan ? 503 : 502 });
      }
    }
    const jobThread = url.searchParams.get("jobThread");
    if (jobThread) {
      const t = await readJobThread(jobThread);
      if (!t) return Response.json({ error: "not fetched yet" }, { status: 404 });
      const step = url.searchParams.get("entry");
      if (!step) return url.searchParams.get("light") ? threadFor(url, t) : Response.json(t);
      const entry = entryOf(t, step, at);
      return entry ? Response.json({ entry }) : NO_STEP();
    }
    await refreshLanJobs().catch(() => {}); // in-flight jobs on LAN machines: fresh progress
    const [jobs, settings] = await Promise.all([listJobs(), readShareSettings()]);
    const rest = { host: os.hostname(), remoteReplies: settings.remoteReplies };
    const only = url.searchParams.get("job");
    if (only !== null) {
      const ids = new Set(only.split(",").slice(0, 32));
      return Response.json({ ...rest, jobs: jobs.filter((j) => ids.has(j.id)) });
    }
    const since = url.searchParams.get("since");
    if (since === null) return Response.json({ ...rest, jobs });
    const st = (G.__mcJobsDelta ??= newDelta(randomBytes(6).toString("hex")));
    const seen = new Set<string>();
    const d = deltaStep(st, { jobs: jobs.filter((j) => !seen.has(j.id) && seen.add(j.id)) }, (_l, x) => (x as { id: string }).id, since);
    return Response.json({ ...rest, jobs: d.lists.jobs, rev: d.rev, ...(d.full ? {} : { delta: d.gone.jobs }) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * { action: "reply", key, prompt, access?, fork?, same?, whenFree?, nextStep?, permit?, model?, attachments? }   whenFree: wait until the session is free; nextStep (with whenFree: true): a Claude session that is working reads it at its next step instead, where its Claude Code can (rule 293; for "tell it now that …"); same: continue an open (idle) session itself instead of a branch
 *      permit: "plan" = read and propose a plan, change nothing; "auto" (with access "edit") = also run commands by itself, each judged by the tool's own safety check
 *      model: e.g. "opus" | "sonnet" | "haiku" for Claude; attachments: ids from POST /api/hub/attach (pictures and files for the message)
 * { action: "new", home?: a project home's name (rule 199: its machine and code folder; host and folder may be left out), host, folder, tool, agent?, bot?, project?, prompt, access?, autoMove?, door?, resume? }   door: true (tool "hermes", the owner only): the Hub's message to the front door, so Hermes also gets Daedalus's own tools; resume: the Hermes session id to carry on (GET /api/hub/front-door says which machine and Bot)   autoMove {tried?, account?}: the machine was picked automatically, so if it hasn't started the request in 4 minutes it is moved to the next-best machine (rule 115; the job then has movedTo)   agent: an ACP agent's id (tool "acp"); bot: a Hermes Bot (profile) name on that machine (tool "hermes")
 * { action: "fanout", hosts? | all?, tool, bot?, prompt, access?, model? }   ONE request run on several machines (or every machine that can take it): one new session on each, in its home folder, under its own access setting; returns { group, started, skipped } and Flow shows them together
 * { action: "withdraw", jobId, why? }            take back a reply / new session that hasn't started (sent or queued), to send it elsewhere; never one that is running → { withdrawn, reason? }
 * { action: "stop-server", host?, server: { pid, born } }   stop a project's test server on that machine (rule 332; the owner's alone), if it still is that one
 * { action: "close-idle", host?, ids }   close those open Claude sessions on that machine (this one when left out), each only if it is still open, idle 2 h+ and no request runs in it: judged there; the conversation is kept (rule 118; the Board's and Inbox's "Close the idle sessions"; the owner only) → { ok, said, closed, skipped }, or { error }
 * { action: "relocate", jobId, host?, stop? }    send a new session that machine (host: the one that SENT it; this one when left out) sent, that hasn't started (sent or queued), to the best machine not yet tried: taken back first, never a running one (rules 116-117; the Board's and Inbox's "Send to another machine"; stop: true stops it instead) → { ok, said }, or 409 { error }
 * { action: "thread", key }                     (a session on another machine)
 * { action: "open", what: terminal|folder|editor, key? | folder?, tool? }
 * { action: "hide", keys, hidden }
 * { action: "move", keys, project }             ("" = automatic project)
 * { action: "dismiss", id }
 * { action: "again", id }                       send a reply / new session / local task that didn't finish once more, exactly as it was asked (the owner; once per request)
 * { action: "sync" }                            (exchange with other machines now)
 * { action: "stop", key | jobId }               (asks first in the UI for interactive sessions)
 * { action: "import", key, host, folder, openTerminal?, hideSource? }   move a session here → there
 * { action: "export", key, folder, openTerminal?, hideSource? }         move a session there → here
 */
export async function POST(req: Request) {
  let b: {
    action?: string;
    key?: string;
    keys?: unknown;
    prompt?: string;
    access?: string;
    fork?: boolean;
    host?: string;
    folder?: string;
    tool?: string;
    project?: string;
    what?: string;
    hidden?: boolean;
    id?: string;
    jobId?: string;
    openTerminal?: boolean;
    hideSource?: boolean;
    dispatch?: string;
    model?: unknown;
    web?: unknown;
    agent?: unknown;
    bot?: unknown;
    hosts?: unknown;
    all?: boolean;
    whenFree?: boolean;
    nextStep?: boolean;
  };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const keys = Array.isArray(b.keys) ? (b.keys as unknown[]).filter((k): k is string => typeof k === "string" && KEY_RE.test(k)) : [];
  const actor = await actorOf(req);
  // a question of the Hub (`hid`, rule 385): what was started for it goes into its entry here, for the page may be gone before this is answered
  const noted = <T,>(run: () => Promise<T>, of: (r: T) => Parameters<typeof startedSays>[0]): Promise<T> =>
    keepAnswer("start", (b as { hid?: unknown }).hid, async () => ({ by: actor.role === "owner" ? undefined : actor.id }), run, (r) => startedSays(of(r), (b as { as?: unknown }).as));
  try {
    switch (b.action) {
      case "reply":
      case "new":
      case "thread":
      case "stop":
      case "import":
      case "export": {
        const needsKey = b.action !== "new" && !(b.action === "stop" && b.jobId);
        if (needsKey && (!b.key || !KEY_RE.test(b.key))) return Response.json({ error: "bad key" }, { status: 400 });
        const doorAsked = b.action === "new" && (b as { door?: unknown }).door === true;
        if (doorAsked && actor.role !== "owner") return Response.json({ error: "Talking to Hermes through the Hub is the owner's." }, { status: 403 });
        // rule 250: letting a session put its work live by itself is the owner's word, as pushing the main branch is (rule 82)
        if (actor.role !== "owner" && goingOf(typeof b.prompt === "string" ? b.prompt : "") === "live") return Response.json({ error: "Letting a session put its work live by itself is the owner's. Choose \"On its PC\"." }, { status: 403 });
        // rule 199: a request that names a project with a home starts on its machine, in its code folder
        const homeAsked = b.action === "new" ? (b as { home?: unknown }).home : undefined;
        if (typeof homeAsked === "string" && homeAsked.trim()) {
          const [{ resolveHome }, { codeFolder }, { machineHost }] = await Promise.all([import("@/lib/projectHomes"), import("@/lib/projectHomesRules"), import("@/lib/machineTargets")]);
          let h;
          try {
            h = resolveHome(homeAsked);
          } catch (e) {
            return Response.json({ error: (e as Error).message }, { status: 400 });
          }
          const asked = typeof b.host === "string" && b.host.trim() ? machineHost(b.host, [{ host: h.host, label: h.hostLabel ?? h.host }]) : "";
          if (asked && asked !== h.host) return Response.json({ error: `${h.name}'s home is ${h.hostLabel ?? h.host}: leave the machine out, or name that one.` }, { status: 400 });
          b.host = h.host;
          if (typeof b.folder !== "string" || !b.folder || b.folder === "~") b.folder = codeFolder(h);
          if (typeof b.project !== "string" || !b.project) b.project = h.name;
        }
        const start = () => startJob({
          mode: b.action as JobMode,
          key: b.key,
          prompt: b.prompt,
          access: (b.access === "edit" ? "edit" : "answer") as JobAccess,
          fork: b.fork === true,
          same: (b as { same?: boolean }).same === true,
          collect: (b as { collect?: boolean }).collect === true,
          autoMove: b.action === "new" && (b as { autoMove?: unknown }).autoMove && typeof (b as { autoMove?: unknown }).autoMove === "object" ? ((b as { autoMove: { tried?: string[]; account?: string } }).autoMove) : undefined,
          host: b.host,
          folder: b.folder,
          tool: asSessionTool(b.tool),
          project: typeof b.project === "string" ? b.project.slice(0, 80) : undefined,
          jobId: typeof b.jobId === "string" ? b.jobId : undefined,
          openTerminal: b.openTerminal === true,
          hideSource: b.hideSource !== false,
          dispatch: typeof b.dispatch === "string" ? b.dispatch.slice(0, 300) : undefined,
          // Flow: Talos / the Hub say so in a header; anything else came from you in the app
          origin: /^[a-z-]{2,20}$/.test(req.headers.get("x-mc-origin") ?? "") ? (req.headers.get("x-mc-origin") as string) : "you",
          model: typeof b.model === "string" ? b.model : undefined,
          web: typeof b.web === "boolean" ? b.web : undefined,
          agent: typeof b.agent === "string" ? b.agent : undefined,
          bot: typeof b.bot === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(b.bot) ? b.bot : undefined,
          // rule 165: the Hub's message to the front door: Hermes with Daedalus's own tools. The owner's alone.
          door: doorAsked,
          resume: doorAsked && typeof (b as { resume?: unknown }).resume === "string" ? String((b as { resume: string }).resume) : undefined,
          whenFree: b.whenFree === true,
          nextStep: b.nextStep === true,
          answers: typeof (b as { answers?: unknown }).answers === "number" ? (b as { answers: number }).answers : undefined,
          permit: (b as { permit?: string }).permit === "plan" ? "plan" : (b as { permit?: string }).permit === "auto" ? "auto" : undefined,
          attachments: Array.isArray((b as { attachments?: unknown }).attachments) ? ((b as { attachments: unknown[] }).attachments.filter((x) => typeof x === "string") as string[]) : undefined,
          by: actor.role === "owner" ? undefined : actor.name,
        });
        const job = b.action === "new" ? await noted(start, (j) => ({ job: j })) : await start();
        if ((b.action === "stop" || b.action === "export") && job.status === "error") return Response.json({ error: job.error, job }, { status: 400 });
        return Response.json({ job });
      }
      case "local": {
        // rule 168: a low-complexity, text-only task for a local model (no tools, no files, no memory: rule 23).
        // The machine is the one named, else chosen here; the MODEL is always that machine's own choice (rule 42).
        if (typeof b.prompt !== "string" || !b.prompt.trim()) return Response.json({ error: "What should the local model do (prompt)?" }, { status: 400 });
        const { chooseLocalHost } = await import("@/lib/localTask");
        const { localTaskAnswer, localWaitMs } = await import("@/lib/localTaskRules");
        let host = typeof b.host === "string" && /^[\w.-]{1,80}$/.test(b.host) ? b.host : "";
        if (!host) {
          const pick = await chooseLocalHost();
          if ("why" in pick) return Response.json({ error: pick.why }, { status: 409 });
          host = pick.host;
        }
        const job = await startJob({
          mode: "local",
          prompt: b.prompt,
          access: "answer",
          host,
          project: typeof b.project === "string" ? b.project.slice(0, 80) : undefined,
          dispatch: typeof b.dispatch === "string" ? b.dispatch.slice(0, 300) : undefined,
          origin: /^[a-z-]{2,20}$/.test(req.headers.get("x-mc-origin") ?? "") ? (req.headers.get("x-mc-origin") as string) : "you",
          by: actor.role === "owner" ? undefined : actor.name,
        });
        // wait a while for the answer, so one call gives it back; a longer task is read later by its job
        const until = Date.now() + ((b as { wait?: unknown }).wait === false ? 0 : localWaitMs((b as { waitSeconds?: unknown }).waitSeconds));
        let cur = job;
        while (Date.now() < until && (cur.status === "sent" || cur.status === "queued" || cur.status === "running")) {
          await new Promise((r) => setTimeout(r, 1500));
          cur = (await listJobs()).find((j) => j.id === job.id) ?? cur;
        }
        return Response.json({ job: cur, ...localTaskAnswer(cur, Date.now()) });
      }
      case "withdraw": {
        // rule 115: the Hub takes back a request a machine hasn't started, to send it to the next one
        if (typeof b.jobId !== "string") return Response.json({ error: "jobId required" }, { status: 400 });
        const { withdrawJob } = await import("@/lib/sessionActions");
        const why = typeof (b as { why?: unknown }).why === "string" ? String((b as { why: string }).why) : "Taken back before it started.";
        return Response.json(await withdrawJob(b.jobId, why));
      }
      case "relocate": {
        // rule 116/117: the owner sends a request nothing is starting to another machine (or stops it), on the machine
        // that sent it (`host`; this one when left out)
        if (typeof b.jobId !== "string") return Response.json({ error: "jobId required" }, { status: 400 });
        const from = typeof (b as { host?: unknown }).host === "string" ? String((b as { host: string }).host) : "";
        const what = (b as { stop?: unknown }).stop === true ? "stop" : "relocate";
        const { actOnStuck } = await import("@/lib/stuckRequests");
        const { actorOf } = await import("@/lib/people");
        try {
          const r = await actOnStuck(from, b.jobId, what, (await actorOf(req).catch(() => null))?.name);
          return Response.json(r);
        } catch (e) {
          return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 409 });
        }
      }
      case "close-idle": {
        // rule 118: the owner closes a strained machine's idle Claude sessions (the Board's "Close the idle sessions");
        // the machine that has them judges each again. Never a member's or viewer's to do: which sessions to keep is the owner's
        const ids = Array.isArray((b as { ids?: unknown }).ids) ? ((b as { ids: unknown[] }).ids).filter((x): x is string => typeof x === "string") : [];
        const host = typeof (b as { host?: unknown }).host === "string" ? String((b as { host: string }).host) : "";
        const { actorOf } = await import("@/lib/people");
        const actor = await actorOf(req).catch(() => null);
        if (actor && actor.role !== "owner") return Response.json({ error: "Closing sessions is the owner's to do." }, { status: 403 });
        try {
          return Response.json(await (await import("@/lib/closeIdle")).closeIdle(host, ids, actor?.name));
        } catch (e) {
          return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 409 });
        }
      }
      case "stop-server": {
        // rule 332: the owner stops a project's test server that holds much of a machine's memory; the machine looks it up again
        const { host, server } = b as { host?: unknown; server?: unknown };
        const { actorOf } = await import("@/lib/people");
        const actor = await actorOf(req).catch(() => null);
        if (actor && actor.role !== "owner") return Response.json({ error: "Stopping a test server is the owner's to do." }, { status: 403 });
        try {
          return Response.json(await (await import("@/lib/stopServer")).stopServer(typeof host === "string" ? host : "", server, actor?.name));
        } catch (e) {
          return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 409 });
        }
      }
      case "fanout": {
        const hosts = Array.isArray(b.hosts) ? (b.hosts as unknown[]).filter((h): h is string => typeof h === "string" && /^[\w.-]{1,64}$/.test(h)) : [];
        const r = await noted(() => startFanout({
          hosts,
          all: b.all === true,
          tool: asSessionTool(b.tool),
          prompt: String(b.prompt ?? ""),
          access: (b.access === "edit" ? "edit" : "answer") as JobAccess,
          bot: typeof b.bot === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(b.bot) ? b.bot : undefined,
          model: typeof b.model === "string" ? b.model : undefined,
          origin: /^[a-z-]{2,20}$/.test(req.headers.get("x-mc-origin") ?? "") ? (req.headers.get("x-mc-origin") as string) : "you",
          collect: (b as { collect?: boolean }).collect === true,
        }), (x) => x);
        return Response.json(r);
      }
      case "open": {
        const what = (["terminal", "folder", "editor"].includes(b.what ?? "") ? b.what : "folder") as OpenWhat;
        const message = await openLocal(what, {
          key: b.key && KEY_RE.test(b.key) ? b.key : undefined,
          folder: b.folder,
          tool: asSessionTool(b.tool),
        });
        return Response.json({ ok: true, message });
      }
      case "hide":
        if (!keys.length) return Response.json({ error: "no sessions" }, { status: 400 });
        await setHidden(keys, b.hidden !== false);
        return Response.json({ ok: true });
      case "move":
        if (!keys.length) return Response.json({ error: "no sessions" }, { status: 400 });
        await renameSessions(keys, { project: typeof b.project === "string" ? b.project : "" });
        return Response.json({ ok: true });
      case "again":
        // rule 249: a request that didn't finish, sent again as it was asked (the owner's: it may be one of theirs)
        if (typeof b.id !== "string") return Response.json({ error: "id required" }, { status: 400 });
        return Response.json({ job: await sendAgain(b.id) });
      case "dismiss":
        if (b.id) await dismissJob(b.id);
        return Response.json({ ok: true });
      case "sync":
        // pick up requests from / results for other machines now, not at the next 15 s tick
        await sessionJobsTick(0);
        return Response.json({ ok: true, jobs: await listJobs() });
      default:
        return Response.json({ error: "unknown action" }, { status: 400 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
