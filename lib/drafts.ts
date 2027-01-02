import { cleanDraft, draftHref, meetingDraft, noteDraft, parseRef, pulseDraft, updateDraft, watchDraft, type DraftView } from "./draftRules";
import { textHash } from "./teamsUpdatesRules";
import { fromView } from "./senderRules";

/**
 * Rule 247: one draft, whole, for whoever is about to say Yes to it (the Inbox's card). Read on the agents' home from
 * the agent's own data each time (rule 1); any other machine asks the home over the LAN (GET /api/agent-waiting?draft=
 * through the peer read door) and checks what comes back. A draft that isn't waiting any more says what became of it.
 */

/** `unknown`: nothing by that name here (the page adds that it may belong to another network) */
export type DraftAnswer = { draft: DraftView } | { gone: string; newer?: string; unknown?: true };

/** The exact words of an email: its Yes names them, so an email changed since it was shown isn't sent. */
export const draftHash = (subject: string | undefined, text: string | undefined) => textHash(`${subject ?? ""}\n${text ?? ""}`);
/** Refuse a Yes for other words than the ones it was given for (`hash` missing = a page that sends the words themselves). */
export function sameWords(hash: unknown, subject: string | undefined, text: string | undefined): void {
  if (hash !== undefined && hash !== draftHash(subject, text)) throw Object.assign(new Error("The draft changed since this showed it: read it again, then press Yes."), { status: 409 });
}

const g = globalThis as { __mcSending?: Set<string> };
/** One send of a draft at a time: a second tap (or the same Yes from the phone and the PC) must not send it twice. */
export async function sendOnce<T>(ref: string, send: () => Promise<T>): Promise<T> {
  const now = (g.__mcSending ??= new Set());
  if (now.has(ref)) throw Object.assign(new Error("It is being sent right now."), { status: 409 });
  now.add(ref);
  try {
    return await send();
  } finally {
    now.delete(ref);
  }
}

const day = (t?: number) => (t ? new Date(t).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

/** One draft with how a rewrite of it goes and the wishes that stand for its kind (rule 255). */
export async function localDraft(ref: unknown): Promise<DraftAnswer> {
  const a = await plainDraft(ref);
  return "draft" in a ? { draft: (await import("./draftRewrite")).withRewrite(a.draft) } : a;
}

/** Rule 391: with the mailbox it goes from: `own` is the one chosen for its client, its stream or its meeting. */
async function mailed(draft: DraftView, own?: string, fixed = false): Promise<DraftAnswer> {
  const s = await (await import("./mailSend")).senders();
  return { draft: s ? { ...draft, from: fromView(s, own, fixed) } : draft };
}

export async function plainDraft(ref: unknown): Promise<DraftAnswer> {
  const r = parseRef(ref);
  if (!r) return { gone: "That link doesn't name a draft." };
  const { moduleOn } = await import("./modules");
  const off: DraftAnswer = { gone: "That agent is switched off.", unknown: true };
  const none: DraftAnswer = { gone: "That draft isn't there any more.", unknown: true };
  switch (r.kind) {
    case "update": {
      if (!moduleOn("teamsupdates")) return off;
      const t = (await import("./teamsUpdates")).teamsDraft(r.id);
      return "draft" in t && t.draft.people?.length ? mailed(t.draft, t.sender, true) : t;
    }
    case "pulse": {
      if (!moduleOn("clientpulse")) return off;
      const v = await (await import("./clientPulse")).clientPulseView();
      const d = v.drafts.find((x) => x.id === r.id);
      if (!d?.text) return none;
      if (d.sentAt) return { gone: `It was emailed to ${d.sentTo ?? "them"} on ${day(d.sentAt)}.` };
      return mailed(pulseDraft(d, v.settings.recipients[d.client] ?? "", draftHash(d.subject, d.text)), v.settings.senders?.[d.client]);
    }
    case "meeting": {
      if (!moduleOn("meetings")) return off;
      const b = (await (await import("./meetings")).meetingsView()).briefs.find((x) => x.key === r.id);
      const f = b?.followUp;
      if (!b || !f?.text) return none;
      if (f.sentAt) return { gone: `It was sent to ${f.to} on ${day(f.sentAt)}.` };
      return mailed(meetingDraft({ key: b.key, title: b.title, end: b.end, to: f.to, subject: f.subject, text: f.text }), b.mailbox);
    }
    case "watch": {
      if (!moduleOn("webwatch")) return off;
      const v = await (await import("./webWatch")).watchView();
      const c = v.changes.find((x) => x.id === r.id);
      if (!c?.draft) return none;
      if (c.draft.status !== "waiting") return { gone: `That draft was ${c.draft.status}${c.draft.decidedAt ? ` on ${day(c.draft.decidedAt)}` : ""}.` };
      const draft = watchDraft({ ...c, draft: c.draft }, v.watches.find((w) => w.id === c.watch)?.name ?? "A watch", draftHash(c.draft.subject, c.draft.text));
      return c.draft.kind === "email" ? mailed(draft) : { draft };
    }
    case "note": {
      if (!moduleOn("incidents")) return off;
      const i = await (await import("./incidents")).incidentNote(r.id);
      if (!i) return none;
      if (i.note.sentAt) return { gone: `That note was dealt with on ${day(i.note.sentAt)}.` };
      return mailed(noteDraft(i, draftHash(i.note.subject, i.note.text)), i.note.account);
    }
  }
}

/** On any machine: here when this is the agents' home, else asked of it. */
export async function draftFor(ref: unknown): Promise<DraftAnswer> {
  if (!parseRef(ref)) return { gone: "That link doesn't name a draft." };
  const { agentHome, homeGet, homeError } = await import("./agentHome");
  const home = await agentHome();
  if (home.isThis) return localDraft(ref);
  let r: Record<string, unknown>;
  try {
    r = await homeGet(home, `/api/agent-waiting?local=1&draft=${encodeURIComponent(String(ref))}`, 20_000);
  } catch (e) {
    throw new Error(homeError(e, home, "the drafts"));
  }
  if (typeof r?.error === "string") throw new Error(r.error);
  if (typeof r?.gone === "string") return { gone: r.gone.slice(0, 300), ...(parseRef(r.newer) ? { newer: String(r.newer) } : {}), ...(r.unknown === true ? { unknown: true as const } : {}) };
  const draft = cleanDraft(r?.draft);
  if (!draft) throw new Error(`${home.label} runs an older version of Daedalus, so the draft can't be shown here yet: open its page, or update that machine in Fleet → Versions.`);
  return { draft };
}

/** A phone alert's link: the draft itself. */
export { draftHref };
