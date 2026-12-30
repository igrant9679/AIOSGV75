import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { modelFor } from "./aiModels";
import { draftHash, plainDraft } from "./drafts";
import { parseRef, type DraftKind, type DraftView } from "./draftRules";
import { mustRead, readStoredSync, replaceFile } from "./safeWrite";
import { isAuthExpired } from "./signInRules";
import { addWish, cleanSay, cleanWishes, goodWishKey, parseRewrite, REWRITE_MAX_MS, rewritePrompt, wishLines, type RewriteState, type Wish } from "./draftRewriteRules";

/**
 * Rule 255: "Say what should change". On the agents' home, where the drafts are: Claude with no tools writes the draft
 * again from the owner's words, the draft and the facts it was made from, and the new words are saved through the
 * draft's own edit, with its checks. It runs here to the end whoever is still looking (a phone goes to sleep): the card
 * asks how it goes. Nothing goes out: the Yes is still for the words shown. The old words are kept and can be put back.
 * data/draft-rewrites.json quotes the drafts, so it stays on the home like they do (rule 44); read fresh each time (rule 1).
 */

const FILE = path.join(process.cwd(), "data", "draft-rewrites.json");
const KEEP_MS = 30 * 86_400_000;
const PAST = 10;

interface Past {
  say: string;
  at: number;
  old: { subject?: string; text: string };
  /** the draft's words after it: only while they are the ones shown can the old ones be put back */
  made: string;
  missing?: string;
}
interface Rec {
  at: number;
  going?: { say: string; at: number; pid: number };
  /** `of`: the words it was about */
  failed?: { say: string; why: string; at: number; of: string };
  past: Past[];
}
interface Store {
  drafts: Record<string, Rec>;
  wishes: Wish[];
}

function readStore(): Store {
  try {
    const j = readStoredSync(FILE) as Partial<Store>;
    const drafts: Record<string, Rec> = {};
    for (const [k, r] of Object.entries(j.drafts && typeof j.drafts === "object" ? j.drafts : {})) if (parseRef(k) && r && typeof r === "object") drafts[k] = { ...r, at: Number(r.at) || 0, past: Array.isArray(r.past) ? r.past.filter((p) => p && typeof p.made === "string" && typeof p.old?.text === "string") : [] };
    return { drafts, wishes: cleanWishes(j.wishes) };
  } catch {
    return { drafts: {}, wishes: [] };
  }
}
const g = globalThis as { __mcRewriteLock?: Promise<unknown> };
function update<T>(fn: (s: Store) => T): Promise<T> {
  const run = (g.__mcRewriteLock ?? Promise.resolve()).then(async () => {
    const s = readStore();
    mustRead(FILE);
    const out = fn(s);
    for (const [k, r] of Object.entries(s.drafts)) if (Date.now() - r.at > KEEP_MS) delete s.drafts[k];
    await fsp.mkdir(path.dirname(FILE), { recursive: true });
    await replaceFile(FILE, JSON.stringify(s, null, 1));
    return out;
  });
  g.__mcRewriteLock = run.catch(() => {});
  return run as Promise<T>;
}
const err = (message: string, status = 400) => Object.assign(new Error(message), { status });
const alive = (r?: Rec) => !!r?.going && r.going.pid === process.pid && Date.now() - r.going.at < REWRITE_MAX_MS;

/** Being written again right now: a newer draft must not take its place meanwhile. */
export const isRewriting = (ref: string) => alive(readStore().drafts[ref]);
/** What a writer's prompt gets for this kind of draft ("" = nothing). */
export const wishesFor = (key: string): string => wishLines(readStore().wishes.filter((w) => w.key === key).reverse());

/** A draft as its card shows it: how a rewrite of it goes, and the wishes that stand for its kind. */
export function withRewrite(d: DraftView): DraftView {
  const s = readStore();
  const r = s.drafts[d.ref];
  const hash = draftHash(d.subject, d.text);
  const last = r?.past[r.past.length - 1];
  const state: RewriteState = {
    ...(alive(r) ? { going: { say: r!.going!.say, at: r!.going!.at } } : {}),
    ...(r?.going && !alive(r) ? { failed: { say: r.going.say, why: "It was cut off before it was done (Daedalus restarted there). Try again.", at: r.going.at } } : r?.failed && !r.going && r.failed.of === hash ? { failed: { say: r.failed.say, why: r.failed.why, at: r.failed.at } } : {}),
    ...(last && last.made === hash ? { done: { say: last.say, at: last.at, old: last.old, ...(last.missing ? { missing: last.missing } : {}) } } : {}),
  };
  const wishes = d.wish ? s.wishes.filter((w) => w.key === d.wish!.key).map((w) => ({ id: w.id, text: w.text })) : [];
  return { ...d, ...(d.edit ? { say: true as const } : {}), ...(Object.keys(state).length ? { rewrite: state } : {}), ...(wishes.length ? { wishes } : {}) };
}

// ─── what each kind was made from ───

interface Source {
  /** what the draft is, in the prompt's words */
  what: string;
  facts: string;
  avoid?: string[];
  open?: boolean;
  gaps?: boolean;
  /** why the new words can't go out as they are */
  problems: (subject: string | undefined, text: string) => Promise<string[]>;
}
const FACTS_MAX = 45_000;
const clip = (s: string) => (s.length > FACTS_MAX ? `${s.slice(0, FACTS_MAX)}\n[Daedalus shortened the facts here]` : s);

async function sourceOf(kind: DraftKind, id: string): Promise<Source> {
  const { secretIn } = await import("./vaultBackupRules");
  const keys = async (subject: string | undefined, text: string) => (secretIn(`${subject ?? ""}\n${text}`) ? ["it looks like it holds a key or password"] : []);
  switch (kind) {
    case "update": {
      const f = await (await import("./teamsUpdates")).rewriteFacts(id);
      return { what: f.what, facts: clip(f.facts), avoid: f.avoid, open: f.open, problems: (_s, text) => f.problems(text) };
    }
    case "pulse": {
      const m = await import("./clientPulse");
      const d = (await m.clientPulseView()).drafts.find((x) => x.id === id);
      return { what: "a weekly status update by email for a client", facts: d ? clip(JSON.stringify(await m.factsFor(d.client, d.at), null, 1)) : "", problems: keys };
    }
    case "meeting": {
      const b = (await (await import("./meetings")).meetingsView()).briefs.find((x) => x.key === id);
      return { what: "a follow-up email after a meeting", facts: b ? clip([`Meeting: ${b.title}, ${new Date(b.start).toString()}`, `With: ${b.others.map((p) => p.name || p.email).join(", ")}`, `The owner's notes from it: ${b.notes?.trim() || "(none)"}`, `The brief written before it: ${b.text ?? "(none)"}`].join("\n")) : "", gaps: true, problems: keys };
    }
    case "watch": {
      const v = await (await import("./webWatch")).watchView();
      const c = v.changes.find((x) => x.id === id);
      const w = v.watches.find((x) => x.id === c?.watch);
      return { what: c?.draft?.kind === "message" ? "a message to send through a website" : "an email about a change on a web page", facts: c ? clip([`The page: ${w ? `${w.name} (${w.url})` : "(no longer watched)"}`, `What changed: ${c.summary}`, `Added:\n${c.added.join("\n")}`, `Removed:\n${c.removed.join("\n")}`, w?.action?.brief ? `What the owner wants said in these: ${w.action.brief}` : ""].filter(Boolean).join("\n")) : "", problems: keys };
    }
    case "note":
      return { what: "an email to the people a failure of an app hit", facts: clip(await (await import("./incidents")).noteFacts(id)), problems: keys };
  }
}
const MODEL: Record<DraftKind, string> = { update: "updates", pulse: "clients", meeting: "meetings", watch: "watch", note: "incidents" };

/** Save words through the draft's own edit: the same limits and checks as words typed on its page. */
async function saveWords(d: DraftView, words: { subject?: string; text: string }, who: { name: string; role: string }): Promise<void> {
  if (!d.edit) throw err("The words of this draft can't be changed.", 409);
  const b = { ...d.edit.body, text: words.text, ...(d.subject !== undefined ? { subject: words.subject ?? "" } : {}) } as Record<string, unknown>;
  switch (parseRef(d.ref)!.kind) {
    case "update":
      return void (await (await import("./teamsUpdates")).teamsUpdatesPost(b, who));
    case "pulse":
      return void (await (await import("./clientPulse")).clientPulsePost(b));
    case "meeting":
      return void (await (await import("./meetings")).meetingsPost(b));
    case "watch":
      return void (await (await import("./webWatch")).editDraft(String(b.change), b));
    case "note":
      return void (await (await import("./incidents")).incidentsPost(b));
  }
}

const MISSED = "The draft was changed while it was being rewritten, so that change stands. Say it again if you still want it.";

async function rewrite(d: DraftView, say: string, who: { name: string; role: string }): Promise<{ past?: Past; why?: string; of?: string }> {
  const { kind, id } = parseRef(d.ref)!;
  const src = await sourceOf(kind, id);
  const { claudeNoTools, extractJson } = await import("./githubReport");
  const { redactSecrets } = await import("./sessionDigest");
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await claudeNoTools(
      rewritePrompt({ what: `${src.what}: \u201c${d.title}\u201d`, to: d.to, form: d.form, open: src.open, subject: d.subject, text: d.text, say, facts: src.facts, avoid: src.avoid, gaps: src.gaps, problems }),
      modelFor(MODEL[kind]),
    );
    if (r.error) return { why: isAuthExpired(r.error) ? r.error : `The writer failed: ${r.error.replace(/\s+/g, " ").slice(0, 300)}` };
    const w = parseRewrite(extractJson(r.text), d);
    if (typeof w === "string") return { why: w };
    const words = { ...(w.subject !== undefined ? { subject: redactSecrets(w.subject) } : {}), text: redactSecrets(w.text) };
    problems = await src.problems(words.subject, words.text);
    // an update that is still held is kept and says so, like a first draft; anything else with a key in it is not
    if (problems.length && (attempt === 0 || kind !== "update")) {
      if (attempt === 0) continue;
      return { why: `The new words couldn't be kept: ${problems.join("; ")}.` };
    }
    const now = await plainDraft(d.ref);
    if (!("draft" in now)) return { why: now.gone };
    const is = draftHash(now.draft.subject, now.draft.text);
    if (is !== draftHash(d.subject, d.text)) return { why: MISSED, of: is };
    await saveWords(now.draft, words, who);
    const after = await plainDraft(d.ref);
    if (!("draft" in after)) return { why: after.gone };
    return { past: { say, at: Date.now(), old: { text: d.text, ...(d.subject !== undefined ? { subject: d.subject } : {}) }, made: draftHash(after.draft.subject, after.draft.text), ...(w.missing ? { missing: w.missing } : {}) } };
  }
  return { why: "It couldn't be rewritten." };
}

async function work(d: DraftView, say: string, startedAt: number, who: { name: string; role: string }): Promise<void> {
  const r = await rewrite(d, say, who).catch((e: Error) => ({ why: e.message.slice(0, 400), past: undefined, of: undefined }));
  await update((s) => {
    const rec = s.drafts[d.ref];
    if (!rec || rec.going?.at !== startedAt) return;
    delete rec.going;
    rec.at = Date.now();
    if (r.past) {
      delete rec.failed;
      rec.past = [...rec.past, r.past].slice(-PAST);
    } else rec.failed = { say, why: r.why ?? "It couldn't be rewritten.", at: Date.now(), of: r.of ?? draftHash(d.subject, d.text) };
  });
}

/** POST /api/agent-waiting on the home. The owner's alone (the route checks). */
export async function draftsPost(b: Record<string, unknown>, who: { name: string; role: string }): Promise<unknown> {
  if (b.action === "wish-remove") {
    const gone = await update((s) => {
      const n = s.wishes.length;
      s.wishes = s.wishes.filter((w) => w.id !== b.id);
      return n !== s.wishes.length;
    });
    if (!gone) throw err("That wish isn't there any more.", 404);
    return { said: "Removed: later drafts are written without it." };
  }
  if (b.action !== "rewrite" && b.action !== "rewrite-undo") throw err("Unknown action.");
  const ref = parseRef(b.draft) ? String(b.draft) : null;
  if (!ref) throw err("Name the draft.");
  const a = await plainDraft(ref);
  if (!("draft" in a)) throw err(a.gone, 409);
  const d = a.draft;
  if (!d.edit) throw err("The words of this draft can't be changed.", 409);
  if (b.action === "rewrite") {
    const say = cleanSay(b.say);
    if (!say) throw err("Say in a few words what should change.");
    const at = Date.now();
    const wish = b.always === true && d.wish && goodWishKey(d.wish.key) ? { id: `w-${at.toString(36)}-${crypto.randomBytes(2).toString("hex")}`, key: d.wish.key, label: d.wish.label, text: say, at } : null;
    await update((s) => {
      const rec = (s.drafts[ref] ??= { at, past: [] });
      if (alive(rec)) throw err("It is being rewritten already: wait for that one.", 409);
      rec.at = at;
      rec.going = { say, at, pid: process.pid };
      delete rec.failed;
      if (wish) s.wishes = addWish(s.wishes, wish);
    });
    void work(d, say, at, who);
    return { said: `Rewriting it: usually under a minute.${wish ? ` It counts for ${d.wish!.label} from now on.` : ""}` };
  }
  const rec = readStore().drafts[ref];
  const last = rec?.past[rec.past.length - 1];
  if (alive(rec)) throw err("It is being rewritten: wait for that one.", 409);
  if (!last || last.made !== draftHash(d.subject, d.text)) throw err("Its words were changed since, so there is nothing to put back.", 409);
  await saveWords(d, last.old, who);
  await update((s) => {
    const x = s.drafts[ref];
    if (x?.past.length && x.past[x.past.length - 1].made === last.made) x.past.pop();
  });
  return { said: "The words are as they were before." };
}

/** Every wish that stands, for the pages that list them. */
export const wishesView = () => ({ wishes: readStore().wishes });
