import { draftHref } from "./draftRules";
import { modelFor } from "./aiModels";
import { readStored, replaceFile } from "./safeWrite";
import { isAuthExpired } from "./signInRules";
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { cleanPulseSettings, draftError, ownClients, parsePulse, pulseNote, PULSE_DEFAULTS, pulseDue, pulsePrompt, quietWeek, weekKey, type PulseFacts, type PulseSettings } from "./clientPulseRules";
import { wholeText } from "./wholeText";
import { cleanSenders } from "./senderRules";
import { senders as mailboxes } from "./mailSend";

/**
 * Rule 146: client pulse. Once a week (the owner's day and hour, Friday 16:00 by default), on the agents' home (the
 * Work home), a status draft per client from the week's facts: the GitHub report's repositories that belong to the
 * client (`areaOfRepo` + the owner's Repositories by area), Work tasks and LevelUp hand-offs filed under it, and
 * session notes whose title or project names it. Claude Sonnet with tools off writes it (facts fenced as data). The
 * drafts are private repository text: kept in data/client-pulse.json on this machine only, never in the vault (rule 44).
 * The owner edits, copies or presses Send; nothing is sent by itself.
 */

const DATA = path.join(process.cwd(), "data");
const FILE = path.join(DATA, "client-pulse.json");
const KEEP = 12;
const DAYS = 7;

export interface PulseDraft {
  id: string;
  client: string;
  week: string;
  at: number;
  subject?: string;
  text?: string;
  quiet?: boolean;
  error?: string;
  facts: number;
  sentAt?: number;
  sentTo?: string;
  sentFrom?: string;
  edited?: boolean;
}
interface Store {
  settings: PulseSettings;
  drafts: PulseDraft[];
  lastWeek?: string;
  /** clients asked for on the page ("all" = every chosen client) */
  asked: string[];
  running?: { client: string; startedAt: number };
}

async function read(): Promise<Store> {
  try {
    const j = await readStored(FILE) as Partial<Store>;
    return { settings: { ...PULSE_DEFAULTS, ...(j.settings ?? {}) }, drafts: j.drafts ?? [], lastWeek: j.lastWeek, asked: j.asked ?? [], running: j.running };
  } catch {
    return { settings: { ...PULSE_DEFAULTS }, drafts: [], asked: [] };
  }
}
async function update(fn: (s: Store) => void): Promise<Store> {
  const s = await read();
  fn(s);
  // newest first, KEEP per client
  const per = new Map<string, number>();
  s.drafts = s.drafts.sort((a, b) => b.at - a.at).filter((d) => {
    const n = (per.get(d.client) ?? 0) + 1;
    per.set(d.client, n);
    return n <= KEEP;
  });
  await fsp.mkdir(DATA, { recursive: true });
  await replaceFile(FILE, JSON.stringify(s, null, 1));
  return s;
}

async function knownClients(): Promise<string[]> {
  const { areaNames } = await import("./levelup");
  return areaNames().filter((n) => n !== "Personal");
}
/** Rule 226: the ticked clients, else the ones whose work this network has. */
async function chosen(s: PulseSettings): Promise<string[]> {
  const known = await knownClients();
  if (s.clients.length) return s.clients.filter((c) => known.includes(c));
  const [{ effectiveNetSettings }, { homeAskedAt }, { readEnvConfig }] = await Promise.all([import("./netSettings"), import("./netAlerts"), import("./environments")]);
  const managed = (await homeAskedAt().catch(() => null)) !== null;
  let others: string[] = [];
  try {
    others = readEnvConfig().envs.map((e) => e.name);
  } catch {
    /* no managed networks */
  }
  return ownClients(known, { networkName: effectiveNetSettings().networkName, managed, otherNetworks: others });
}

export async function factsFor(client: string, now = Date.now()): Promise<PulseFacts> {
  const since = now - DAYS * 86_400_000;
  const recent = (iso?: string) => !!iso && Date.parse(iso) >= since;
  const [{ readAreas }, { areaOfRepo }, { clientInText }] = await Promise.all([import("./levelup"), import("./levelupRules"), import("./outputsRules")]);
  const map = readAreas().repos;
  const extra = await knownClients();
  const facts: PulseFacts = { client, days: DAYS, repos: [], work: { done: [], doing: [], waiting: [], todo: [] }, sessions: [] };
  try {
    const { readGithubReport } = await import("./githubReport");
    const rep = await readGithubReport();
    for (const r of rep?.repos ?? []) {
      if (areaOfRepo(r.id, map) !== client) continue;
      const row = {
        repo: r.id,
        commits: r.commits.items.filter((c) => recent(c.date)).map((c) => c.message.split("\n")[0].slice(0, 160)),
        merged: r.prs.merged.filter((p) => recent(p.at)).map((p) => p.title),
        open: r.prs.open.map((p) => p.title),
        issuesClosed: r.issues.closed.filter((i) => recent(i.at)).map((i) => i.title),
        releases: r.releases.filter((x) => recent(x.at)).map((x) => x.name || x.tag),
      };
      if (row.commits.length || row.merged.length || row.open.length || row.issuesClosed.length || row.releases.length) facts.repos.push(row);
    }
  } catch {}
  try {
    const { readTasks } = await import("./repoTasks");
    for (const t of await readTasks()) {
      if (t.status === "dismissed") continue;
      if (t.area !== client && areaOfRepo(t.repo, map) !== client) continue;
      if (t.status === "done") {
        // one that only left its document isn't known to be done: never told to a client as work done (rule 231)
        if (t.updatedAt >= since && t.closedBy !== "source") facts.work.done.push(t.title);
      } else if (t.goneFromSource && (t.status === "todo" || t.status === "inbox")) continue;
      else if (t.status === "doing") facts.work.doing.push(t.title);
      else if (t.status === "review") facts.work.waiting.push(t.title);
      else facts.work.todo.push(t.title);
    }
  } catch {}
  try {
    const { searchNotes } = await import("./sessionIndex");
    const r = await searchNotes({ days: DAYS, limit: 300 });
    for (const h of r.hits) {
      if (clientInText(`${h.title} ${h.project} ${h.folder ?? ""}`, extra) !== client || !h.summary) continue;
      facts.sessions.push({ title: h.title.slice(0, 160), summary: h.summary.slice(0, 500), done: (h.done ?? []).slice(0, 6), open: (h.open ?? []).slice(0, 6) });
      if (facts.sessions.length >= 25) break;
    }
  } catch {}
  return facts;
}

async function draftFor(client: string): Promise<PulseDraft> {
  const now = Date.now();
  const f = await factsFor(client, now);
  const base = { id: crypto.randomBytes(5).toString("hex"), client, week: weekKey(now), at: now, facts: 0 };
  const { factCount } = await import("./clientPulseRules");
  base.facts = factCount(f);
  if (quietWeek(f)) return { ...base, quiet: true };
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const r = await claudeNoTools(pulsePrompt(f, (await import("./draftRewrite")).wishesFor(`pulse:${client}`)), modelFor("clients"));
  const d = parsePulse(extractJson(r.text));
  return d ? { ...base, ...d } : { ...base, error: draftError(r.error, isAuthExpired) };
}

let busy = false;
export async function clientPulseTick(): Promise<void> {
  if (busy) return;
  const { agentHome } = await import("./agentHome");
  if (!(await agentHome()).isThis) return;
  const { moduleOn } = await import("./modules");
  if (!moduleOn("clientpulse")) return;
  const { isPaused } = await import("./fleetPause");
  if (await isPaused()) return;
  busy = true;
  try {
    const s = await read();
    const clients = await chosen(s.settings);
    const weekly = pulseDue(s.settings, s.lastWeek);
    const todo = weekly ? clients : s.asked.includes("all") ? clients : s.asked.filter((c) => clients.includes(c));
    // rule 261: the week's drafts wait while nothing can write (asked for now, the draft says why it can't)
    if (weekly && (await import("./standIn").then((m) => m.claudeOut()))) return;
    if (!todo.length) {
      if (s.asked.length) await update((x) => void (x.asked = []));
      return;
    }
    const made: PulseDraft[] = [];
    for (const c of todo) {
      await update((x) => void (x.running = { client: c, startedAt: Date.now() }));
      const d = await draftFor(c).catch((e: Error) => ({ id: crypto.randomBytes(5).toString("hex"), client: c, week: weekKey(Date.now()), at: Date.now(), facts: 0, error: e.message.slice(0, 300) }) as PulseDraft);
      made.push(d);
      await update((x) => {
        x.drafts.unshift(d);
        x.asked = x.asked.filter((a) => a !== c);
      });
    }
    await update((x) => {
      x.running = undefined;
      x.asked = x.asked.filter((a) => a !== "all");
      if (weekly) x.lastWeek = weekKey(Date.now());
    });
    const note = pulseNote(made);
    const ready = made.filter((d) => d.text);
    if (note) {
      await import("./push").then((m) => m.sendPush({ ...note, tag: ready.length ? "client-pulse" : "client-pulse-none", url: ready.length === 1 ? draftHref(`pulse:${ready[0].id}`) : ready.length ? "/inbox" : "/pulse" })).catch(() => {});
      await import("./telegram").then((m) => m.sendTelegram(`📰 ${note.title}: ${note.body}`, { pushed: true })).catch(() => {});
    }
  } finally {
    busy = false;
  }
}

export async function clientPulseView() {
  const s = await read();
  return { settings: s.settings, senders: await mailboxes(), known: await knownClients(), clients: await chosen(s.settings), drafts: s.drafts.slice(0, 120), lastWeek: s.lastWeek ?? null, asked: s.asked, running: s.running && Date.now() - s.running.startedAt < 20 * 60_000 ? s.running : null };
}

export async function clientPulsePost(b: Record<string, unknown>): Promise<unknown> {
  switch (b.action) {
    case "settings": {
      const known = await knownClients();
      const asked = (b.settings as { senders?: unknown } | undefined)?.senders;
      await update((s) => void (s.settings = { ...cleanPulseSettings(b.settings, s.settings, known), ...(asked ? { senders: cleanSenders(asked, s.settings.senders ?? {}, known) } : {}) }));
      return { ok: true };
    }
    case "draft": {
      const c = String(b.client ?? "all").slice(0, 80);
      await update((s) => {
        if (!s.asked.includes(c)) s.asked.push(c);
      });
      return { ok: true };
    }
    case "edit":
      await update((s) => {
        const d = s.drafts.find((x) => x.id === b.id);
        if (!d) throw Object.assign(new Error("No such draft."), { status: 404 });
        if (d.sentAt) throw Object.assign(new Error("It was sent already."), { status: 409 });
        if (typeof b.subject === "string") d.subject = b.subject.trim().slice(0, 200);
        if (typeof b.text === "string") d.text = wholeText(b.text, 8000, "a client update");
        d.edited = true;
      });
      return { ok: true, said: "Saved." };
    case "remove":
      await update((s) => void (s.drafts = s.drafts.filter((x) => x.id !== b.id)));
      return { ok: true };
    case "send":
      return (await import("./drafts")).sendOnce(`pulse:${String(b.id)}`, async () => {
        const s = await read();
        const d = s.drafts.find((x) => x.id === b.id);
        if (!d) throw Object.assign(new Error("No such draft."), { status: 404 });
        // rule 247: a card's Yes names the words it showed; the page sends the words themselves
        if (b.hash !== undefined) {
          if (d.sentAt) throw Object.assign(new Error("It was sent already."), { status: 409 });
          (await import("./drafts")).sameWords(b.hash, d.subject, d.text);
        }
        const to = String(b.to ?? s.settings.recipients[d.client] ?? "").split(",").map((x) => x.trim()).filter((x) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(x)).slice(0, 10).join(", ");
        const subject = String(b.subject ?? d.subject ?? "").trim().slice(0, 200);
        const text = wholeText(b.text ?? d.text, 8000, "a client update");
        if (!to || !subject || !text) throw Object.assign(new Error("A recipient, a subject and the text are all needed."), { status: 400 });
        const { sendAsOwner, senders } = await import("./mailAgent");
        // rule 391: from the mailbox the card showed, which is that client's from now on, like the address
        const from = typeof b.from === "string" && b.from ? b.from : undefined;
        const usual = (await senders()).usual;
        const r = await sendAsOwner({ to, subject, text: text.replace(/\*\*(.+?)\*\*/g, "$1"), account: from ?? s.settings.senders?.[d.client] });
        await update((x) => {
          const y = x.drafts.find((z) => z.id === d.id);
          if (y) Object.assign(y, { sentAt: Date.now(), sentTo: to, sentFrom: r.from, subject, text });
          // 2026-12-20, the owner: don't make me type the address every week. What was sent to is that client's from now on.
          if (b.remember !== false) x.settings.recipients = { ...x.settings.recipients, [d.client]: to };
          if (b.remember !== false && from) x.settings.senders = cleanSenders({ [d.client]: from === usual ? "" : from }, x.settings.senders ?? {}, [d.client]);
        });
        return { ok: true, said: `Sent to ${to} from ${r.from}.` };
      });
  }
  throw Object.assign(new Error("Unknown action."), { status: 400 });
}
