/**
 * Rule 247: what goes out in the owner's name is read whole before the Yes, in the place where the Yes is. A waiting
 * card for an update, a client's update, a meeting follow-up, a watcher's email or a note after an incident names its
 * draft (`draft: "<kind>:<id>"`); opening the card brings the draft in one shape (DraftView): who it goes to, every
 * word of it, what holds it back, and the three calls that answer it (Yes / Change it / No). Pure and client-safe
 * (scripts/test-drafts.mjs). lib/drafts.ts gathers them on the agents' home; components/hub/DraftCard.tsx draws them.
 */
import { cleanRewriteState, goodWishKey, type RewriteState } from "./draftRewriteRules";
import { cleanFrom, LOST_MAILBOX, NO_MAILBOX, type FromView } from "./senderRules";

export type DraftKind = "update" | "pulse" | "meeting" | "watch" | "note";

/** A plain call to the API the draft's own page uses: nothing here can do more than that page. */
export interface DraftCall {
  path: string;
  body: Record<string, unknown>;
}
export interface DraftView {
  /** "<kind>:<id>" */
  ref: string;
  title: string;
  /** who or where it goes, in words */
  to: string;
  /** what the owner asked for, when it was asked in words (a question for members) */
  asked?: string;
  /** what it covers: an update's commits */
  covers?: { since: number; titles: string[]; count: number; docs?: string[] };
  at: number;
  /** an email's subject; none = the first line of the text is the title */
  subject?: string;
  /** the words, as they are kept and edited */
  text: string;
  /** the words as they go out, when that differs from `text` */
  sent?: string;
  /** post: headings, bullets and bold as Teams and the forums show them; plain: an email's plain text */
  form: "post" | "plain";
  /** "As it will look in Teams" */
  looks: string;
  /** why a Yes is refused as it stands */
  held: string[];
  /** a line under the text: items left out, the last try's failure */
  note?: string;
  /** an update's email list, ticked or not */
  people?: { address: string; name?: string; on: boolean }[];
  /** nobody but the ticked people get it */
  emailOnly?: boolean;
  /** who an email goes to, when the owner may type or change it here ("" = nobody yet) */
  address?: string;
  /** rule 391: the mailbox an email goes from, and the others it could; none when nothing is emailed, or its home doesn't say */
  from?: FromView;
  /** null: it can't be sent from here (a message through a website is the owner's to send) */
  yes: (DraftCall & { label: string; after: string }) | null;
  /** + { to: [addresses] } */
  tick?: DraftCall;
  /** + { text, subject? } */
  edit?: DraftCall;
  /** `ask`: why not, before it is closed ("update": what happens to the changes it covers) */
  no: DraftCall & { label: string; ask?: "update" | "reason" };
  /** the page it lives on */
  page: string;
  /** rule 255: its home rewrites it when told what should change (an older one doesn't say so, and gets no box for it) */
  say?: true;
  /** how the last rewrite went, or goes */
  rewrite?: RewriteState;
  /** what "from now on" would cover: this kind of draft */
  wish?: { key: string; label: string };
  /** the owner's wishes it was written with, and later ones will be */
  wishes?: { id: string; text: string }[];
}

const REF = /^(update|pulse|meeting|watch|note):([^\u0000-\u001f]{1,300})$/;
export function parseRef(v: unknown): { kind: DraftKind; id: string } | null {
  const m = typeof v === "string" ? REF.exec(v) : null;
  return m ? { kind: m[1] as DraftKind, id: m[2] } : null;
}
/** The Inbox opened on one draft (a phone alert's tap, the Board's link); too long for an alert's link: the Inbox itself. */
export const draftHref = (ref: string) => {
  const u = `/inbox?draft=${encodeURIComponent(ref)}`;
  return u.length > 200 ? "/inbox" : u;
};

const EMAIL = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;
export const addresses = (v: string) => v.split(/[,;\s]+/).filter(Boolean);
export const goodAddresses = (v: string) => {
  const l = addresses(v);
  return l.length > 0 && l.every((a) => EMAIL.test(a));
};

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Why Yes can't be pressed yet, in words (null: it can). */
export function yesProblem(v: DraftView, address = v.address): string | null {
  if (!v.yes) return null;
  if (v.rewrite?.going) return "It is being rewritten: read the new words first.";
  if (v.held.length) return `Held: ${v.held.join("; ")}. Change it first.`;
  // an update is posted all the same: only its emails need a mailbox
  if (v.from && !v.from.list.length && (v.emailOnly || !v.people)) return `${NO_MAILBOX} Your draft stays here until then.`;
  if (v.from?.lost && v.from.fixed && v.emailOnly) return LOST_MAILBOX;
  if (v.emailOnly && !(v.people ?? []).some((p) => p.on)) return v.people?.length ? "Tick who gets it." : "Nobody is on its email list: add people on its page, or press No.";
  if (v.address !== undefined) {
    if (!(address ?? "").trim()) return "Add who it goes to.";
    if (!goodAddresses(address ?? "")) return "One of the addresses isn't an email address.";
  }
  return null;
}

/** What Yes sends: the draft's own call, with the address the owner saw or typed, and the mailbox they saw or picked. */
export function yesBody(v: DraftView, address = v.address, from = v.from?.id): Record<string, unknown> {
  return { ...(v.yes?.body ?? {}), ...(v.address !== undefined ? { to: addresses(address ?? "").join(", ") } : {}), ...(from && v.from && !v.from.fixed ? { from } : {}) };
}

/**
 * Why not, for an update. It decides what happens to the changes in it: a No used to close the draft and nothing else,
 * so the same changes were drafted again a day later (2026-12-23: three changes the owner had turned down as already
 * posted came back, and went out a second time).
 */
export const DECLINE_CHOICES: { label: string; skip: boolean; after: string }[] = [
  { label: "Already posted", skip: true, after: "These changes won't come back." },
  { label: "Not worth a post", skip: true, after: "These changes won't come back." },
  { label: "Not now", skip: false, after: "They come along in the next draft." },
];

// ─── one shape for each kind ───

export function updateDraft(
  r: { id: string; stream?: string; newerAt?: number; streamName: string; chatName: string; target?: string; kind?: string; via?: string; gist?: string; ranAt: number; since: number; commits: { title: string }[]; docs?: string[]; text?: string; hash?: string; problems?: string[]; dropped?: string[]; emailTo?: string[] },
  list: { address: string; name?: string }[],
): DraftView {
  const site = r.target === "site";
  const email = r.via === "email";
  const question = r.kind === "question";
  // somebody taken off the stream's list since it was written isn't counted, and gets nothing (rule 391)
  const to = (r.emailTo ?? []).filter((a) => list.some((p) => p.address === a));
  const forums = r.chatName.replace(/^MeYouSocial:\s*/, "");
  const where = email ? "email only (nothing is posted)" : site ? `the MeYouSocial forums (${forums}), as the AI team` : `the Teams chat \u201c${r.chatName}\u201d`;
  return {
    ref: `update:${r.id}`,
    title: question ? `${r.streamName}: a question for members` : r.streamName,
    to: where,
    ...(r.gist ? { asked: r.gist } : {}),
    ...(question ? {} : { covers: { since: r.since, count: r.commits.length, titles: r.commits.slice(0, 60).map((c) => c.title.slice(0, 200)), ...(r.docs?.length ? { docs: r.docs } : {}) } }),
    at: r.ranAt,
    text: r.text ?? "",
    form: "post",
    looks: email ? "As it will look in the email (the first line is the subject)" : site ? "As it will look on MeYouSocial (the first line is the topic's title)" : "As it will look in Teams",
    held: r.problems ?? [],
    ...(r.newerAt || r.dropped?.length ? { note: [r.newerAt ? "More work has landed since this was written. You changed these words, so they stay; the newer work comes in the next update." : "", r.dropped?.length ? `Left out because they didn't trace to a commit: ${r.dropped.join("; ").slice(0, 500)}` : ""].filter(Boolean).join(" ") } : {}),
    ...(list.length ? { people: list.map((p) => ({ address: p.address, ...(p.name ? { name: p.name } : {}), on: to.includes(p.address) })) } : {}),
    ...(email ? { emailOnly: true } : {}),
    yes: {
      label: email ? "Yes, email it" : to.length ? "Yes, post and email it" : "Yes, post it",
      after: email ? `Emails ${people(to.length)} within a minute.` : `Goes to ${where}${to.length ? `, and by email to ${people(to.length)}` : ""} within a minute.`,
      path: "/api/teams-updates",
      body: { action: "approve", id: r.id, hash: r.hash, to },
    },
    ...(list.length ? { tick: { path: "/api/teams-updates", body: { action: "email-to", id: r.id } } } : {}),
    edit: { path: "/api/teams-updates", body: { action: "edit", id: r.id } },
    no: { label: "No", ask: question ? "reason" : "update", path: "/api/teams-updates", body: { action: "decline", id: r.id } },
    page: "/teams-updates",
    ...(r.stream ? { wish: question ? { key: `question:${r.stream}`, label: `every question for members from ${r.streamName}` } : { key: `update:${r.stream}`, label: `every update for ${r.streamName}` } } : {}),
  };
}

const plainBold = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1");
const MAIL_LOOK = "As the email will read";
const FROM = "Sent as soon as you press it.";

export function pulseDraft(d: { id: string; client: string; at: number; subject?: string; text?: string }, to: string, hash: string): DraftView {
  const text = d.text ?? "";
  return {
    ref: `pulse:${d.id}`,
    title: `${d.client}: this week's update`,
    to: to || `nobody yet: no address is saved for ${d.client}`,
    at: d.at,
    subject: d.subject ?? "",
    text,
    ...(plainBold(text) !== text ? { sent: plainBold(text) } : {}),
    form: "plain",
    looks: MAIL_LOOK,
    held: d.subject?.trim() ? [] : ["it has no subject"],
    address: to,
    yes: { label: "Yes, email it", after: `${FROM} The address and the mailbox are kept for ${d.client}'s next one.`, path: "/api/client-pulse", body: { action: "send", id: d.id, hash } },
    edit: { path: "/api/client-pulse", body: { action: "edit", id: d.id } },
    no: { label: "Not this week", path: "/api/board", body: { action: "dismiss", ids: [`agent:pulse:${d.id}`] } },
    page: "/pulse",
    wish: { key: `pulse:${d.client}`, label: `every update for ${d.client}` },
  };
}

const GAPS = /\[(what we agreed|next steps)\]/i;
export function meetingDraft(m: { key: string; title: string; end: number; to: string; subject: string; text: string }): DraftView {
  return {
    ref: `meeting:${m.key}`,
    title: `Follow-up for ${m.title}`,
    to: m.to || "nobody yet",
    at: m.end,
    subject: m.subject,
    text: m.text,
    form: "plain",
    looks: MAIL_LOOK,
    held: [...(GAPS.test(m.text) ? ["it still has [gaps] for what was agreed"] : []), ...(m.subject.trim() ? [] : ["it has no subject"])],
    address: m.to,
    // the words travel with the Yes, so what is sent is what was shown
    yes: { label: "Yes, send it", after: FROM, path: "/api/meetings", body: { action: "send", key: m.key, subject: m.subject, text: m.text } },
    edit: { path: "/api/meetings", body: { action: "followup-edit", key: m.key } },
    no: { label: "Don't send one", path: "/api/meetings", body: { action: "dismiss", key: m.key } },
    page: "/meetings",
    wish: { key: "meeting", label: "every meeting follow-up" },
  };
}

export function watchDraft(c: { id: string; watch?: string; at: number; summary: string; draft: { kind: "email" | "message"; to: string; subject?: string; text: string; error?: string } }, watchName: string, hash: string): DraftView {
  const d = c.draft;
  const email = d.kind === "email";
  return {
    ref: `watch:${c.id}`,
    title: `${watchName}: ${c.summary}`.slice(0, 200),
    to: d.to || (email ? "nobody yet" : "the site"),
    at: c.at,
    ...(email || d.subject ? { subject: d.subject ?? "" } : {}),
    text: d.text,
    form: "plain",
    looks: email ? MAIL_LOOK : "The message, for you to send on the site",
    held: [],
    ...(d.error ? { note: `The last try didn't go: ${d.error}` } : {}),
    yes: email ? { label: "Yes, send it", after: FROM, path: "/api/web-watch", body: { action: "draft", change: c.id, decision: "send", hash } } : null,
    edit: { path: "/api/web-watch", body: { action: "draft-edit", change: c.id } },
    no: { label: email ? "Don't send it" : "Done with it", path: "/api/web-watch", body: { action: "draft", change: c.id, decision: "dismiss" } },
    page: "/watch",
    ...(c.watch ? { wish: { key: `watch:${c.watch}`, label: `every draft from ${watchName}` } } : {}),
  };
}

export function noteDraft(i: { id: string; app?: string; title: string; appName: string; affected: string[]; note: { subject: string; text: string; to?: string; draftedAt: number } }, hash: string): DraftView {
  const who = i.affected.slice(0, 3).join(", ");
  return {
    ref: `note:${i.id}`,
    title: `Note to ${who || "the people it hit"}: ${i.appName} is fixed`,
    to: i.note.to || `nobody yet${who ? `: it hit ${who}` : ""}`,
    at: i.note.draftedAt,
    subject: i.note.subject,
    text: i.note.text,
    form: "plain",
    looks: MAIL_LOOK,
    held: [],
    address: i.note.to ?? "",
    yes: { label: "Yes, send it", after: FROM, path: "/api/incidents", body: { action: "note-send", id: i.id, hash } },
    edit: { path: "/api/incidents", body: { action: "note-save", id: i.id } },
    no: { label: "Don't send one", path: "/api/incidents", body: { action: "note-done", id: i.id } },
    page: `/incidents?open=${encodeURIComponent(i.id)}`,
    ...(i.app ? { wish: { key: `note:${i.app}`, label: `every note after a failure in ${i.appName}` } } : {}),
  };
}

// ─── a draft from another machine is checked on arrival ───

/** The only addresses a draft's buttons may call, whichever machine described it. */
export const DRAFT_PATHS = ["/api/teams-updates", "/api/client-pulse", "/api/meetings", "/api/web-watch", "/api/incidents", "/api/board"];
const PAGES = /^\/(?:teams-updates|pulse|meetings|watch|incidents)(?:\?open=[\w%.~-]{1,300})?$/;

export function cleanDraft(v: unknown): DraftView | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  const s = (x: unknown, n: number) => (typeof x === "string" ? x.slice(0, n) : "");
  const call = (x: unknown): DraftCall | null => {
    const c = x as Partial<DraftCall> | null;
    return c && typeof c === "object" && typeof c.path === "string" && DRAFT_PATHS.includes(c.path) && c.body && typeof c.body === "object" && !Array.isArray(c.body) ? { path: c.path, body: c.body } : null;
  };
  if (!parseRef(d.ref) || typeof d.text !== "string") return null;
  const no = call(d.no);
  const yes = call(d.yes);
  if (!no || (d.yes && !yes)) return null;
  const y = (d.yes ?? {}) as Record<string, unknown>;
  const n = d.no as Record<string, unknown>;
  const cov = d.covers as Record<string, unknown> | undefined;
  const wish = d.wish as Record<string, unknown> | undefined;
  const rewrite = cleanRewriteState(d.rewrite);
  return {
    ref: String(d.ref),
    title: s(d.title, 300) || "A draft",
    to: s(d.to, 600),
    ...(d.asked ? { asked: s(d.asked, 3000) } : {}),
    ...(cov && typeof cov === "object" ? { covers: { since: Number(cov.since) || 0, count: Number(cov.count) || 0, titles: (Array.isArray(cov.titles) ? cov.titles : []).filter((x) => typeof x === "string").slice(0, 60).map((x) => String(x).slice(0, 200)), ...(Array.isArray(cov.docs) ? { docs: cov.docs.filter((x) => typeof x === "string").slice(0, 10).map(String) } : {}) } } : {}),
    at: Number(d.at) || 0,
    ...(typeof d.subject === "string" ? { subject: s(d.subject, 300) } : {}),
    text: s(d.text, 20_000),
    ...(typeof d.sent === "string" ? { sent: s(d.sent, 20_000) } : {}),
    form: d.form === "post" ? "post" : "plain",
    looks: s(d.looks, 200),
    held: (Array.isArray(d.held) ? d.held : []).filter((x) => typeof x === "string").slice(0, 10).map((x) => String(x).slice(0, 300)),
    ...(d.note ? { note: s(d.note, 800) } : {}),
    ...(Array.isArray(d.people) ? { people: (d.people as Record<string, unknown>[]).filter((p) => p && typeof p.address === "string").slice(0, 60).map((p) => ({ address: s(p.address, 254), ...(p.name ? { name: s(p.name, 120) } : {}), on: p.on === true })) } : {}),
    ...(d.emailOnly === true ? { emailOnly: true } : {}),
    ...(typeof d.address === "string" ? { address: s(d.address, 1000) } : {}),
    ...(cleanFrom(d.from) ? { from: cleanFrom(d.from) } : {}),
    yes: yes ? { ...yes, label: s(y.label, 60) || "Yes", after: s(y.after, 400) } : null,
    ...(call(d.tick) ? { tick: call(d.tick)! } : {}),
    ...(call(d.edit) ? { edit: call(d.edit)! } : {}),
    no: { ...no, label: s(n.label, 60) || "No", ...(n.ask === "update" || n.ask === "reason" ? { ask: n.ask } : {}) },
    page: PAGES.test(String(d.page)) ? String(d.page) : "/inbox",
    ...(d.say === true ? { say: true as const } : {}),
    ...(rewrite ? { rewrite } : {}),
    ...(wish && goodWishKey(wish.key) ? { wish: { key: wish.key, label: s(wish.label, 200) } } : {}),
    ...(Array.isArray(d.wishes) ? { wishes: (d.wishes as Record<string, unknown>[]).filter((w) => w && typeof w.id === "string" && typeof w.text === "string").slice(0, 10).map((w) => ({ id: s(w.id, 60), text: s(w.text, 1000) })) } : {}),
  };
}
