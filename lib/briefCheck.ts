import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { modelFor } from "./aiModels";
import { briefParts, checkDue, checkPrompt, goneSince, leaves, readCheck, type BriefThen, type PointMarks } from "./briefPointRules";
import { readStored } from "./safeWrite";

/**
 * Rule 270: during the day the master compares the morning brief's open points with what has happened since, and ticks
 * off what is over (lib/briefPointRules.ts has the rules, vault Cluster/morning.json the ticks, so every machine's
 * Inbox shows the same). One short Claude call without tools, only when something changed, at most 14 a day.
 * What was waiting when the brief was written stays in data/brief-check.json on this machine.
 */
const FILE = path.join(process.cwd(), "data", "brief-check.json");
interface Kept {
  /** the brief this is about (when it was written) */
  at: number;
  then: BriefThen;
  lastAt?: number;
  checks: number;
  /** what the last check looked at: the same again is no reason to ask */
  seen?: string;
  error?: string;
}
async function readKept(): Promise<Kept | null> {
  try {
    const k = await readStored(FILE) as Kept;
    return k && typeof k.at === "number" && Array.isArray(k.then?.waiting) ? k : null;
  } catch {
    return null;
  }
}
const keep = async (k: Kept) => {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await (await import("./safeWrite")).replaceFile(FILE, JSON.stringify(k, null, 1));
};

const g = globalThis as { __mcBriefCheck?: boolean };

export async function briefCheckTick(now = Date.now()): Promise<void> {
  if (g.__mcBriefCheck) return;
  g.__mcBriefCheck = true;
  let at: number | undefined;
  // on 30 Dec 2026 a day's brief stayed without one tick and nothing said why: the brief shows when it was looked at
  const looked = async (error?: string) => {
    if (at !== undefined) await (await import("./morningOnce")).noteLooked(at, { at: now, ...(error ? { error: error.replace(/\s+/g, " ").slice(0, 160) } : {}) });
  };
  try {
    if (!(await import("./cluster").then((m) => m.isMasterNow()))) return;
    const { todaysBrief, morningNow } = await import("./morning");
    const brief = await todaysBrief();
    if (!brief) return;
    const parts = briefParts(brief.text);
    const open = leaves(parts).filter((p) => !brief.marks?.[p.id!]); // one the owner opened again stays theirs
    const had = await readKept();
    const kept = had?.at === brief.at ? had : null;
    if (kept && !checkDue({ now, hour: new Date(now).getHours(), briefAt: brief.at, open: open.length, lastAt: kept.lastAt, checks: kept.checks })) return;
    at = brief.at;
    if (kept && ((await import("./fleetPause")).isPaused() || (await (await import("./standIn")).claudeOut()))) return;
    const { facts } = await morningNow(brief.at);
    const { ownWaiting, problemsOf, standing, workNotes } = await import("./morningRules");
    const state: BriefThen = {
      // what the owner snoozed is not over (rule 275)
      waiting: ownWaiting({ waiting: [...facts.waiting, ...(facts.snoozed ?? [])] }).map((i) => ({ id: i.id, title: `${i.kindLabel}: ${i.title}`, ...(i.machine ? { machine: i.machine } : {}) })),
      off: facts.machines.filter((m) => !m.online).map((m) => m.label),
      wrong: problemsOf(facts.machines),
    };
    // the first look at a new brief only notes what is so now: something that is over is seen against it
    if (!kept) return void (await keep({ at: brief.at, then: state, checks: 0 }));
    const gone = goneSince(kept.then, state);
    const seen = crypto.createHash("sha256").update(JSON.stringify([gone, state.waiting.map((w) => w.id).sort(), facts.worked.map((w) => [w.title, w.said ?? "", w.summary ?? ""])])).digest("hex").slice(0, 16);
    if (seen === kept.seen) {
      await keep({ ...kept, lastAt: now });
      return void (await looked());
    }
    // "say push the release now" is the commonest point of all, and no session need say its words again once it is out
    const { localDay } = await import("./talosNotify");
    const today = localDay(new Date(now));
    const news = (await import("./whatsNew")).WHATS_NEW.filter((x) => x.day === today).map((x) => x.title);
    const released = news.length ? ["RELEASED TODAY", `- Daedalus, also called Mission Control: a new version is out and installed. New in it today: ${news.join("; ")}.`, ""] : [];
    const text = [...released, "OVER SINCE THE BRIEF", ...(gone.length ? gone : ["- nothing that was waiting is gone"]), "", standing(facts), "", workNotes(facts.worked, brief.at, null, 9_000)].join("\n");
    const { claudeNoTools, extractJson } = await import("./githubReport");
    const r = await claudeNoTools(checkPrompt(open, parts, text), modelFor("brief-check"));
    let answer: { done?: unknown } | null = null;
    try {
      answer = r.error ? null : extractJson<{ done?: unknown }>(r.text);
    } catch {}
    // an answer that can't be read is no look: counted as one, the same facts were never asked about again
    const error = r.error || (Array.isArray(answer?.done) ? undefined : "Claude's answer couldn't be read.");
    await keep({ ...kept, lastAt: now, checks: kept.checks + 1, seen: error ? kept.seen : seen, error: error?.slice(0, 200) });
    await looked(error);
    if (error) return;
    const done = readCheck(answer, open, text);
    if (!done.length) return;
    const { redactSecrets } = await import("./sessionDigest");
    const marks: PointMarks = Object.fromEntries(done.map((d) => [d.id, { done: true, by: "daedalus", at: now, why: redactSecrets(d.why) }]));
    await (await import("./morningOnce")).markPoints(brief.at, marks);
  } catch (e) {
    await looked((e as Error).message).catch(() => {});
    throw e;
  } finally {
    g.__mcBriefCheck = false;
  }
}
