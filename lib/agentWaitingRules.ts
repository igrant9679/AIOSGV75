/**
 * Rule 147: what the owner's agents (email, watcher, meetings, spend, site health, client pulse) are waiting on the
 * owner for, as Board items. Pure (no imports; scripts/test-agent-waiting.mjs). Every button is a plain call to the
 * agent's own API, which the machine it is pressed on passes to the agents' home (rule 143's `agentRoute`). Items carry
 * `told`: the agent already notified the owner itself, so the Inbox's push doesn't say it twice.
 */

export interface AgentAction {
  label: string;
  style?: "primary" | "danger";
  method: "POST";
  path: string;
  body: Record<string, unknown>;
  said?: string;
  /** rule 350: seldom pressed: the Inbox's card keeps it behind "more" */
  rest?: true;
}
export interface AgentItem {
  id: string;
  kind: "agent";
  kindLabel: string;
  title: string;
  detail?: string;
  state: "waiting";
  at?: number;
  href: string;
  /** what the link says when it leads to the place where it is answered (default "Open") */
  hrefLabel?: string;
  /** rule 328: another place it leads to ("Make a rule" for an email), by the item's id: never an address or a subject */
  also?: { label: string; href: string };
  /** rule 247: words drafted to go out in the owner's name ("update:<run>", "pulse:<id>", "meeting:<key>",
   *  "watch:<change>", "note:<incident>"; lib/draftRules.ts): the card opens the whole draft, and only there is its Yes.
   *  Never a button here that sends it: three of these used to send an email of which only the subject was shown. */
  draft?: string;
  /** rule 275: what it is about when its id changes while it stays the same thing: a snooze goes along */
  about?: string;
  /** rule 380: something stands still until it is answered. Most of what an agent has can wait. */
  holds?: true;
  /** rule 275: when its time is up (a bill's day, a meeting): a snooze is over before that, and within a day of it it stands first */
  ends?: number;
  actions: AgentAction[];
  told: true;
}

/** the rule form, open for the email with this id */
export const ruleFrom = (id: string) => ({ label: "Make a rule", href: `/mail?tab=rules&email=${encodeURIComponent(id)}` });

const STANDS = "GitHub says it hasn't passed since";

export interface AgentFacts {
  mail?: {
    /** kind: file, trash or unsubscribe (a home on an older version doesn't say) */
    pending: { id: string; at: number; from: string; subject: string; why: string; kind?: string }[];
    asked: { id: string; at: number; from: string; text: string; by?: string; levelup?: string }[];
    /** 2026-12-20: important mail the agent already told the owner about (open ones) */
    /** `ask` (rule 271): what someone asks of the owner in that same message; it isn't in `asked` then */
    important?: { id: string; at: number; from: string; subject: string; why: string; /** rule 363: a rule of the owner's has it told, and can stop doing so for this sender */ quiet?: true; stands?: boolean; levelup?: string; ask?: { id: string; text: string; by?: string }; /** rule 334: every email about this matter, this one first; what it says; where a rule of the owner's put it */ ids?: string[]; says?: string; went?: string; /** rule 355: does the website it is about answer */ site?: string }[];
    /** 2026-12-20: meeting invites still open (the meeting hasn't ended) */
    invites?: { id: string; at: number; from: string; title: string; when: string; start?: number; organizer?: string; location?: string }[];
    /** rule 244: automated mail that says something of the owner's broke, left in the inbox and not rung about */
    /** `stands` (rule 338): GitHub was asked, and this build hasn't passed since */
    failed?: { id: string; at: number; from: string; subject: string; why: string; stands?: boolean; site?: string }[];
    /** rule 244: mailboxes that can't be read (the owner was told once) */
    troubles?: { id: string; label: string; since: number; error: string; signIn: boolean }[];
    /** rule 358: websites that keep going down and aren't down now (then the alert's own card says how often) */
    keeps?: { host: string; at: number; title: string; says: string }[];
    /** LevelUp is connected where the agent runs (Add to LevelUp buttons only then) */
    levelup?: boolean;
    /** rule 238: the newest daily report's first line; today's is a line of the morning message */
    report?: { at: number; line: string };
  };
  watch?: { id: string; at: number; watchName: string; summary: string; draft: { kind: "email" | "message"; to: string; subject?: string } }[];
  meetings?: { key: string; title: string; end: number; to: string; subject: string; text: string }[];
  spend?: { key: string; kind: string; text: string; at?: number; since?: number; auto?: true }[];
  sites?: { id: string; name: string; at: number; high: number; medium: number; first: string; cert?: string }[];
  pulse?: { id: string; client: string; at: number; subject: string; to?: string }[];
  /** rule 185: Teams and site updates waiting on the owner (lib/teamsUpdatesRules.ts flagsFrom + replyFlags) */
  teams?: { id: string; kind: "draft" | "stale" | "failed" | "replies"; title: string; detail?: string; at: number; runId: string; retry?: boolean; redraft?: boolean; about?: string }[];
  /** rule 191: incidents waiting on the owner, already shaped by lib/incidentRules.ts */
  incidents?: { id: string; kindLabel: string; title: string; detail?: string; at?: number; href: string; draft?: string; actions: AgentAction[] }[];
  /** rule 156: MeYouSocial items, already shaped by lib/communityRules.ts */
  community?: { id: string; kindLabel: string; title: string; detail?: string; at?: number; href: string; actions: AgentAction[] }[];
  /** rule 150: the calendar's coming events (cancelled ones left out), for the morning brief */
  calendar?: { title: string; start: number; end: number; allDay?: boolean; others: number }[];
}

const DAY = 86_400_000;
const PLACEHOLDER = /\[(what we agreed|next steps)\]/i;
/** Rule 388: cut where a word ends, and it says so. Just as long as the limit and with no end: an older version cut it there. */
const cut = (s: string, n: number): string => (s.length < n || (s.length === n && !/[\p{L}\p{N},]$/u.test(s)) ? s : `${s.slice(0, n - 1).replace(/\s+\S{0,40}$/, "").replace(/[\s,;:(–—-]+$/, "")}…`);
const nameOf = (from: string) => (/^\s*"?([^"<]+?)"?\s*</.exec(from.slice(0, 300))?.[1] ?? from).trim().slice(0, 60);
/** "Harbour Bank: Your statement", or in words what couldn't be read of it (rule 330) */
const mailTitle = (from: string, subject: string, max = 110) => {
  const who = nameOf(from), what = subject.trim().slice(0, max);
  return who || what ? `${who || "Sender not known"}: ${what || "(no subject)"}` : "An email whose sender and subject couldn't be read";
};
/** somebody "always", "never" and "next time" can be said about */
const named = (from: string) => from.includes("@");
const DAY_RE = /^\s*(\d{4})-(\d\d)-(\d\d)(?!\d)/;
/** ", by Sun, Jan 3", or as it was written when that is no date */
const byWords = (by?: string): string => {
  const m = by ? DAY_RE.exec(by) : null;
  return !by ? "" : `, by ${m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : by}`;
};
/** The end of a day ("2027-01-03", or a moment on it), when that is still to come; today's and tomorrow's stand first. Anything else said there is words, not a day. */
function untilDay(by: string | number | undefined, now: number): { ends?: number; holds?: true } {
  const m = typeof by === "string" ? DAY_RE.exec(by) : null;
  const day = typeof by === "number" ? new Date(by) : m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  const ends = day?.setHours(23, 59, 0, 0) ?? NaN;
  return ends > now ? { ends, ...(ends - now < 2 * DAY ? { holds: true as const } : {}) } : {};
}
/** draftHref in lib/draftRules.ts, written out: this file imports nothing (scripts/test-drafts.mjs keeps them the same) */
const toDraft = (ref: string) => ((u) => (u.length > 200 ? "/inbox" : u))(`/inbox?draft=${encodeURIComponent(ref)}`);
const board = (id: string): AgentAction => ({ label: "Dismiss", method: "POST", path: "/api/board", body: { action: "dismiss", ids: [id] } });

type ImportantMail = NonNullable<NonNullable<AgentFacts["mail"]>["important"]>[number];
/** what the owner's rule is called when an email is told only because of it ("your rule: Receipts") */
const ruleOf = (why: string) => (why.startsWith("your rule: ") ? why.slice(11) : "");
/**
 * Important mail that waits for the owner, the newest first. What only a rule of theirs has told is news (rule 334):
 * after two days it leaves the Inbox and the morning brief by itself, and the Email page keeps it.
 */
export const waitingMail = (list: ImportantMail[] | undefined, now: number): ImportantMail[] =>
  (list ?? []).filter((x) => x.ask || !ruleOf(x.why) || now - x.at < 2 * DAY).sort((a, b) => b.at - a.at);

export function agentItems(f: AgentFacts, now = Date.now()): AgentItem[] {
  const out: AgentItem[] = [];
  const push = (i: Omit<AgentItem, "kind" | "state" | "told" | "hrefLabel">) =>
    out.push({ ...i, ...(i.draft ? { href: toDraft(i.draft), hrefLabel: "Read and answer" } : {}), kind: "agent", state: "waiting", told: true });

  // email: messages it wouldn't move without the owner's OK (one item, they are decided together on /mail)
  const pend = f.mail?.pending ?? [];
  if (pend.length) {
    const newest = [...pend].sort((a, b) => b.at - a.at)[0];
    const leave = newest.kind === "unsubscribe";
    push({
      id: `agent:mail:pending:${newest.id}`,
      about: "mail:pending",
      kindLabel: "Email agent",
      title: pend.length > 1 ? `${pendingWords(pend)} for your OK` : leave ? `Unsubscribe from ${nameOf(newest.from)}?` : `An email waits for your OK${newest.subject.trim() ? `: ${newest.subject.slice(0, 80)}` : ""}`,
      detail: pend.slice(0, 3).map((p) => `${mailTitle(p.from, p.subject, 60)} (${cut(p.why, 60)})`).join(" · "),
      at: newest.at,
      href: "/mail",
      ...(pend.length === 1 ? { also: ruleFrom(newest.id) } : {}),
      actions:
        pend.length === 1
          ? [
              { label: leave ? "Yes, unsubscribe" : "Just this once", style: "primary", method: "POST", path: "/api/mail", body: { action: "decide", id: newest.id, yes: true } },
              ...(named(newest.from) ? [{ label: "Always for this sender", rest: true as const, method: "POST" as const, path: "/api/mail", body: { action: "decide", id: newest.id, yes: true, remember: "always" } }] : []),
              { label: "No", method: "POST", path: "/api/mail", body: { action: "decide", id: newest.id, yes: false } },
              ...(named(newest.from) ? [{ label: "Never for this sender", rest: true as const, method: "POST" as const, path: "/api/mail", body: { action: "decide", id: newest.id, yes: false, remember: "never" } }] : []),
            ]
          : [],
    });
  }
  // email: a mailbox that isn't being read
  for (const t of f.mail?.troubles ?? [])
    push({
      id: `agent:mail:trouble:${t.id}:${t.since}`,
      kindLabel: "Email agent",
      title: `${t.label.slice(0, 80)} isn't being read`,
      detail: t.signIn ? "Its sign-in ended: open Email, Mailboxes & settings, and sign in again. New mail there isn't sorted or watched until then." : t.error.slice(0, 200),
      at: t.since,
      href: t.signIn ? "/mail?tab=settings" : "/mail",
      ...(t.signIn ? { holds: true as const } : {}), // nothing else can end that; any other trouble is tried again
      actions: [],
    });
  // email: a website that keeps going down, as one matter; its times are on the Email page, to copy
  for (const k of f.mail?.keeps ?? [])
    push({
      id: `agent:mail:keeps:${k.host}`,
      kindLabel: "Website",
      title: k.title,
      detail: `${k.says} Its times are on the Email page, ready to send to whoever hosts it.`,
      at: k.at,
      href: "/mail#keeps-going-down",
      actions: [{ label: "Done", method: "POST", path: "/api/mail", body: { action: "keeps-down-done", host: k.host }, said: "Done. It comes back if it happens three more times within a week." }],
    });
  // email: something of the owner's reported a failure (one item per sender, the newest five)
  const broke = new Map<string, NonNullable<NonNullable<AgentFacts["mail"]>["failed"]>>();
  for (const x of [...(f.mail?.failed ?? [])].sort((a, b) => b.at - a.at)) {
    const who = x.from.trim().toLowerCase() || x.id; // two without a sender aren't from the same one
    broke.set(who, [...(broke.get(who) ?? []), x]);
  }
  for (const l of [...broke.values()].slice(0, 5))
    push({
      id: `agent:mail:failed:${l[0].id}`,
      kindLabel: "Failure notice (email)",
      title: mailTitle(l[0].from, l[0].subject),
      detail: [cut(l[0].why, 160), l[0].site ? cut(l[0].site, 200) : "", l[0].stands ? STANDS : "", l.length > 1 ? `and ${l.length - 1} more from there` : ""].filter(Boolean).join(" · ") || undefined,
      at: l[0].at,
      href: "/mail",
      also: ruleFrom(l[0].id),
      actions: [
        { label: "Done", style: "primary", method: "POST", path: "/api/mail", body: { action: "look-done", ids: l.map((x) => x.id).slice(0, 100) }, said: "Off the list. The email stays in your inbox." },
        ...(named(l[0].from) ? [{ label: "Tell me next time", rest: true as const, method: "POST" as const, path: "/api/mail", body: { action: "look-tell", id: l[0].id } }] : []),
      ],
    });
  // email: important mail (the newest eight)
  for (const x of waitingMail(f.mail?.important, now).slice(0, 8)) {
    const ids = x.ids ?? [x.id];
    const rule = ruleOf(x.why);
    const why = rule && x.went ? `your rule (${rule.slice(0, 80)}) put it in ${x.went}` : cut(x.why, 160);
    push({
      id: `agent:mail:important:${x.id}`,
      kindLabel: "Important email",
      title: mailTitle(x.from, x.subject),
      detail: [x.ask ? `Asked of you: ${cut(x.ask.text, 160)}${byWords(x.ask.by)}` : rule && x.says ? cut(x.says, 160) : "", x.site ? cut(x.site, 200) : "", why, x.stands ? STANDS : "", ids.length > 1 ? `and ${ids.length - 1} earlier about the same` : ""].filter(Boolean).join(" · ") || undefined,
      at: x.at,
      ...untilDay(x.ask?.by, now),
      href: "/mail",
      also: ruleFrom(x.id),
      actions: [
        { label: "Done", style: "primary", method: "POST", path: "/api/mail", body: { action: "important", id: x.id, ...(ids.length > 1 ? { ids } : {}), status: "done" } },
        ...(f.mail?.levelup && !x.levelup ? [{ label: "Add to LevelUp", rest: true as const, method: "POST" as const, path: "/api/mail", body: x.ask ? { action: "to-levelup", what: "followup", id: x.ask.id } : { action: "to-levelup", what: "important", id: x.id } }] : []),
        ...(x.quiet ? [{ label: "Stop telling me about these", rest: true as const, method: "POST" as const, path: "/api/mail", body: { action: "rule-quiet", id: x.id } }] : []),
        { label: "Dismiss", rest: true, method: "POST", path: "/api/mail", body: { action: "important", id: x.id, ...(ids.length > 1 ? { ids } : {}), status: "dismissed" } },
      ],
    });
  }
  // email: meeting invites (answered only by the owner's tap: Accept sends the answer to the organizer)
  for (const v of [...(f.mail?.invites ?? [])].sort((x, y) => y.at - x.at).slice(0, 8))
    push({
      id: `agent:mail:invite:${v.id}`,
      kindLabel: "Meeting invite",
      title: `${cut(v.title, 110)} · ${v.when}`,
      detail: `From ${v.organizer || nameOf(v.from)}${v.location ? ` · ${v.location.slice(0, 80)}` : ""}`,
      at: v.at,
      ...(v.start !== undefined && v.start > now ? { ends: v.start } : {}),
      href: "/mail",
      actions: [
        { label: f.mail?.levelup ? "Accept + add to LevelUp" : "Accept", style: "primary", method: "POST", path: "/api/mail", body: { action: "invite", id: v.id, answer: "accept", levelup: true } },
        ...(f.mail?.levelup ? [{ label: "Accept only", method: "POST" as const, path: "/api/mail", body: { action: "invite", id: v.id, answer: "accept", levelup: false } }] : []),
        { label: "Decline", style: "danger", method: "POST", path: "/api/mail", body: { action: "invite", id: v.id, answer: "decline" } },
        { label: "Dismiss", method: "POST", path: "/api/mail", body: { action: "invite", id: v.id, answer: "dismiss" } },
      ],
    });
  // email: someone asked the owner for something (the newest five)
  for (const a of [...(f.mail?.asked ?? [])].sort((x, y) => y.at - x.at).slice(0, 5))
    push({
      id: `agent:mail:asked:${a.id}`,
      kindLabel: "Asked of you (email)",
      title: cut(a.text, 140),
      detail: `From ${nameOf(a.from)}${byWords(a.by)}`,
      at: a.at,
      ...untilDay(a.by, now),
      href: "/mail",
      also: ruleFrom(a.id),
      actions: [
        { label: "Done", style: "primary", method: "POST", path: "/api/mail", body: { action: "followup", id: a.id, status: "done" } },
        ...(f.mail?.levelup && !a.levelup ? [{ label: "Add to LevelUp", rest: true as const, method: "POST" as const, path: "/api/mail", body: { action: "to-levelup", what: "followup", id: a.id } }] : []),
        { label: "Dismiss", rest: true, method: "POST", path: "/api/mail", body: { action: "followup", id: a.id, status: "dismissed" } },
      ],
    });
  // watcher: drafts waiting for the owner (an email's Yes is under the whole text; a site message is theirs to send)
  for (const c of f.watch ?? []) {
    if (now - c.at > 7 * DAY) continue;
    push({
      id: `agent:watch:${c.id}`,
      kindLabel: "Website watcher",
      title: `${c.watchName}: ${cut(c.summary, 120)}`,
      detail: c.draft.kind === "email" ? `A drafted email to ${c.draft.to}${c.draft.subject ? `: ${c.draft.subject}` : ""}` : `A drafted message for ${c.draft.to || "the site"}: copy it and send it there yourself.`,
      at: c.at,
      href: "/watch",
      draft: `watch:${c.id}`,
      actions: [{ label: "Dismiss", method: "POST", path: "/api/web-watch", body: { action: "draft", change: c.id, decision: "dismiss" } }],
    });
  }
  // meetings: follow-ups drafted and not sent (three days)
  for (const m of f.meetings ?? []) {
    if (now - m.end > 3 * DAY) continue;
    const gaps = PLACEHOLDER.test(m.text);
    push({
      id: `agent:meeting:${m.key}`,
      kindLabel: "Meeting follow-up",
      title: `Follow-up for ${cut(m.title, 100)}`,
      detail: gaps ? "Drafted with gaps for what was agreed: open it, fill them in, then send." : `To ${m.to || "nobody yet"}: ${m.subject}`,
      at: m.end,
      href: "/meetings",
      draft: `meeting:${m.key}`,
      actions: [{ label: "Dismiss", method: "POST", path: "/api/meetings", body: { action: "dismiss", key: m.key } }],
    });
  }
  // spend: what it is warning about now (renewals, price rises, bills due, unused)
  for (const s of f.spend ?? []) {
    if (s.auto) continue; // it pays itself: a line in the brief, nothing to do
    const id = `agent:spend:${s.key}`;
    // the day to pay it by, or to stop a plan before it renews. A bill that is overdue still has to be paid; what has renewed is over
    const until = s.kind === "due" || s.kind === "renews-soon" ? untilDay(s.at, now) : {};
    push({ id, ...until, ...(s.kind === "due" && s.at !== undefined && !until.ends ? { holds: true as const } : {}), kindLabel: s.kind === "due" ? "Bill due" : s.kind === "renews-soon" ? "Renewal soon" : s.kind === "price-up" ? "Price went up" : s.kind === "extra-use" ? "Charged by use" : "Still using it?", title: cut(s.text, 160), at: s.since ?? s.at, href: "/spend", actions: [board(id)] });
  }
  // site health: a site with serious problems now
  for (const s of f.sites ?? []) {
    // rule 152: a certificate running out (and not renewing) is told even when it is only "medium"
    if (s.cert && !s.high) {
      const id = `agent:cert:${s.id}:${s.cert.slice(0, 50)}`;
      push({ id, kindLabel: "Certificate", title: `${s.name}: ${cut(s.cert, 160)}`, at: s.at, href: "/sites", actions: [{ label: "Check again", style: "primary", method: "POST", path: "/api/site-health", body: { action: "check", id: s.id }, said: "Queued: results in a minute or two." }, board(id)] });
    }
    if (!s.high) continue;
    const id = `agent:site:${s.id}:${s.high}:${s.first.slice(0, 40)}`;
    push({ id, kindLabel: "Site health", title: `${s.name}: ${s.high} serious problem${s.high === 1 ? "" : "s"}`, detail: `${cut(s.first, 160)}${s.medium ? ` (and ${s.medium} more to fix)` : ""}`, at: s.at, href: "/sites", actions: [{ label: "Check again", style: "primary", method: "POST", path: "/api/site-health", body: { action: "check", id: s.id }, said: "Queued: results in a minute or two." }, board(id)] });
  }
  // client pulse: this week's drafts not sent
  for (const p of f.pulse ?? []) {
    if (now - p.at > 6 * DAY) continue;
    const id = `agent:pulse:${p.id}`;
    push({ id, kindLabel: "Client update", title: `${p.client}: this week's update is drafted`, detail: p.to ? `${p.subject} · to ${p.to}` : `${p.subject} · nobody to send it to yet: open it and add the address.`, at: p.at, href: "/pulse", draft: `pulse:${p.id}`, actions: [board(id)] });
  }
  // rule 185: Teams and site updates: a draft for the owner's Yes (given where it is read whole: `draft`), one waiting
  // over two days, a run that failed (a post the owner had said Yes to can be tried again), or members' answers
  for (const t of f.teams ?? []) {
    const id = `agent:teams:${t.id}`;
    const again: AgentAction[] = t.kind === "failed" && t.retry ? [{ label: "Try again", style: "primary", method: "POST", path: "/api/teams-updates", body: { action: "retry", id: t.runId } }] : t.kind === "failed" && t.redraft ? [{ label: "Draft it again", style: "primary", method: "POST", path: "/api/teams-updates", body: { action: "redraft", id: t.runId } }] : [];
    push({ id, kindLabel: t.kind === "failed" ? "Update failed" : t.kind === "replies" ? "Members answered" : "Update", title: t.title, detail: t.detail, at: t.at, href: "/teams-updates", ...(t.about ? { about: t.about } : {}), ...(t.kind === "draft" || t.kind === "stale" ? { draft: `update:${t.runId}` } : {}), actions: [...again, board(id)] });
  }
  // rule 191: incidents (shaped by incidentRules: each state's own buttons)
  // nobody works on one until the owner has said whose it is, or what to do; the note to the people it hit can wait
  for (const c of (f.incidents ?? []).slice(0, 25)) push({ ...c, ...(c.id.endsWith(":note") ? {} : { holds: true as const }) });
  // rule 156: MeYouSocial (shaped by communityRules; its own Dismiss keeps them off until something new happens)
  for (const c of (f.community ?? []).slice(0, 25)) push({ ...c, ...(c.kindLabel.endsWith(" overdue") ? { holds: true as const } : {}) });
  return out;
}

/**
 * Rule 150: "Today from your agents", for the morning brief (Telegram digest, the Inbox's brief, the phone's brief).
 * Plain lines, no model: today's meetings still to come (tomorrow's after 17:00 when today's are over), bills and
 * renewals due within a week, price rises, sites with serious problems, and what is drafted or waiting for an OK.
 * `short` is one phrase for a notification: what today holds beside the cards that wait, which are counted and named
 * there already (rule 383). What only says that all is well stands last. Times are written in the machine's own time
 * zone (`clock`).
 */
export interface AgentDay {
  lines: string[];
  short: string;
}
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** Rule 367: an unsubscribe is asked about a sender, the rest about an email: "10 emails and 13 unsubscribes wait". */
function pendingWords(pend: { kind?: string }[]): string {
  const leave = pend.filter((p) => p.kind === "unsubscribe").length, move = pend.length - leave;
  return `${[move ? many(move, "email", "emails") : "", leave ? many(leave, "unsubscribe", "unsubscribes") : ""].filter(Boolean).join(" and ")} ${pend.length === 1 ? "waits" : "wait"}`;
}
/** Rule 383: the email report's first line without its noughts, and without what waits for an OK: the next line says that. */
export function reportLine(line: string): string {
  const m = /^(Email, the last \d+ hours: )(.+?)\.?$/.exec(line.trim());
  if (!m) return line;
  const says = m[2].split(", ").filter((p) => !/^0 /.test(p) && !/^\d+ waiting for you$/.test(p));
  return says.length ? `${m[1]}${says.join(", ")}.` : "";
}

export function agentDay(f: AgentFacts, now = Date.now()): AgentDay {
  const lines: string[] = [];
  /** all is well, or nothing is on: under what has to be looked at */
  const calm: string[] = [];
  const short: string[] = [];
  const endOfDay = new Date(now);
  endOfDay.setHours(24, 0, 0, 0);
  const eod = endOfDay.getTime();
  const meet = (e: { title: string; start: number; allDay?: boolean; others: number }) => `${e.allDay ? "all day" : clock(e.start)} ${e.title.slice(0, 70)}${e.others ? ` (with ${many(e.others, "other", "others")})` : ""}`;
  if (f.calendar) {
    const cal = [...f.calendar].sort((a, b) => a.start - b.start);
    const today = cal.filter((e) => e.end > now && e.start < eod);
    if (today.length) {
      lines.push(`📅 Today: ${today.slice(0, 6).map(meet).join("; ")}${today.length > 6 ? `; and ${today.length - 6} more` : ""}`);
      short.push(many(today.length, "meeting", "meetings"));
    } else if (new Date(now).getHours() >= 17) {
      const tomorrow = cal.filter((e) => e.start >= eod && e.start < eod + DAY);
      if (tomorrow.length) lines.push(`📅 Tomorrow: ${tomorrow.slice(0, 4).map(meet).join("; ")}${tomorrow.length > 4 ? `; and ${tomorrow.length - 4} more` : ""}`);
      else calm.push("📅 Nothing left on the calendar today or tomorrow.");
      // what ended over six hours ago isn't in the list any more: in the afternoon "none today" could be wrong
    } else calm.push(new Date(now).getHours() >= 12 || cal.some((e) => e.end <= now) ? "📅 No more meetings today." : "📅 No meetings today.");
  }
  const money = (f.spend ?? []).filter((s) => s.kind === "due" || s.kind === "renews-soon" || s.kind === "price-up" || s.kind === "extra-use");
  if (money.length) {
    lines.push(`💳 ${money.slice(0, 5).map((s) => s.text.replace(/\.$/, "")).join("; ")}${money.length > 5 ? `; and ${money.length - 5} more on the Spend page` : ""}`);
    const due = money.filter((s) => s.kind !== "price-up" && s.kind !== "extra-use" && !s.auto).length;
    if (due) short.push(many(due, "bill or renewal due", "bills or renewals due"));
  }
  if (f.sites) {
    for (const s of f.sites) if (s.cert && !s.high) lines.push(`🔒 ${s.name}: ${cut(s.cert.replace(/^The security certificate/, "its certificate"), 200)}`);
    const bad = f.sites.filter((s) => s.high);
    if (bad.length) {
      lines.push(`🩺 ${bad.map((s) => `${s.name}: ${many(s.high, "serious problem", "serious problems")}${s.first ? ` (${cut(s.first, 90)})` : ""}`).join("; ")}`);
      short.push(many(bad.length, "site with problems", "sites with problems"));
    } else if (f.sites.length) {
      const checked = f.sites.filter((s) => s.at && now - s.at < 2 * DAY).length;
      // nothing looked at is not good news
      (checked === f.sites.length ? calm : lines).push(`🩺 ${checked === f.sites.length ? `${many(checked, "site", "sites")} checked, nothing serious` : checked ? `${checked} of ${f.sites.length} sites checked in the last two days, nothing serious there` : f.sites.length === 1 ? "Your site wasn't checked in the last two days" : `None of your ${f.sites.length} sites was checked in the last two days`}`);
    }
  }
  // rule 191: incidents that wait on the owner (a fix to ship, a project to name, a note to send)
  const inc = f.incidents ?? [];
  if (inc.length) {
    lines.push(`🚨 ${many(inc.length, "incident waits", "incidents wait")} on you: ${inc.slice(0, 3).map((i) => cut(i.title, 90)).join("; ")}${inc.length > 3 ? `; and ${inc.length - 3} more` : ""}`);
  }
  const report = f.mail?.report;
  const reported = report && new Date(report.at).toDateString() === new Date(now).toDateString() ? reportLine(report.line) : "";
  if (reported) lines.push(`📬 ${cut(reported, 260)}`);
  const asks: string[] = [];
  const imp = waitingMail(f.mail?.important, now).length;
  if (imp) asks.push(`${many(imp, "important email", "important emails")} open`);
  const broke = f.mail?.failed?.length ?? 0;
  if (broke) asks.push(`${many(broke, "failure notice", "failure notices")} in your mail`);
  for (const k of f.mail?.keeps ?? []) lines.push(`🔁 ${k.title}: its times are on the Email page, for whoever hosts it`);
  const inv = f.mail?.invites?.length ?? 0;
  if (inv) asks.push(`${many(inv, "meeting invite", "meeting invites")} to answer`);
  const pend = f.mail?.pending.length ?? 0;
  if (pend) asks.push(`${pendingWords(f.mail!.pending)} for your OK`);
  const asked = f.mail?.asked.length ?? 0;
  if (asked) asks.push(`${many(asked, "email asks", "emails ask")} something of you`);
  const watch = (f.watch ?? []).filter((c) => now - c.at <= 7 * DAY).length;
  if (watch) asks.push(`${many(watch, "watcher draft", "watcher drafts")} to send`);
  const follow = (f.meetings ?? []).filter((m) => now - m.end <= 3 * DAY).length;
  if (follow) asks.push(`${many(follow, "meeting follow-up", "meeting follow-ups")} to send`);
  const pulse = (f.pulse ?? []).filter((p) => now - p.at <= 6 * DAY);
  if (pulse.length) asks.push(`client update${pulse.length === 1 ? "" : "s"} drafted for ${[...new Set(pulse.map((p) => p.client))].join(", ")}`);
  const teams = (f.teams ?? []).filter((t) => t.kind === "draft" || t.kind === "stale");
  if (teams.length) asks.push(`${many(teams.length, "update waits", "updates wait")} for your Yes: ${[...new Set(teams.map((t) => t.title.split(":")[0].replace(/ updates$/i, "")))].join(", ")}`);
  if (asks.length) lines.push(`✉️ ${asks.join("; ")}`);
  return { lines: [...lines, ...calm], short: short.join(" · ") };
}
