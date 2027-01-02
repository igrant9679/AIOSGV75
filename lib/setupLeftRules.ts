/**
 * Rule 229: one list of what is left for the owner to set up. The answer to "what do you need from me?" used to be
 * written out by hand in a session each time (asked on 22 Dec and 24 Dec 2026), and was out of date a day later. Each
 * line is worked out from what is really set up, so it closes by itself; one the owner doesn't want is put away with
 * "Not for me" and stays put away. Pure and client-safe; scripts/test-setup-left.mjs.
 *
 * In the facts, `undefined` = that part doesn't apply here (its module is off, or it belongs to the owner's own
 * network): no line. `null` = it couldn't be read just now: said as such, never as "to do".
 */
export interface SetupFacts {
  /** the network is looked after from another one: what belongs to the owner (phone, calendars…) is set up there; a mailbox is each network's own */
  managed: boolean;
  /** the machine the agents live on, by name */
  home: string;
  /** `app`: the Hermes app is paired with a machine that answers */
  alerts?: { to: string; phones: number; app: boolean; unsure: string | null; telegram: boolean } | null;
  mail?: { label: string; signedIn: boolean; trial: boolean }[] | null;
  calendars?: number | null;
  projectHomes?: number | null;
  incidents?: { apps: number; signature: boolean } | null;
  streams?: { total: number; on: number } | null;
  testerLogins?: number | null;
  /** MeYouSocial's AI team account is saved */
  community?: boolean | null;
  assistants?: number | null;
  levelup?: boolean | null;
  autoInstall?: boolean | null;
  backup?: { on: boolean; lastAt?: number } | null;
  /** the primary and the backup, when Windows waits there at the sign-in screen after a restart */
  waitAtSignIn?: string[] | null;
  /** rule 362: new sessions in Codex, Gemini CLI and ZCode are told what was done before. `there`: a machine has one of them. `waiting`: Codex waits there for the owner's approval */
  startMemory?: { on: boolean; there: boolean; waiting: string[] } | null;
}

export type SetupState = "todo" | "done" | "skipped" | "unknown";
export interface SetupItem {
  id: string;
  title: string;
  why: string;
  /** what to do, in order */
  how: string;
  href: string;
  link: string;
  state: SetupState;
  /** now: something you started, or that alerts or safety depend on. later: when you want what it gives */
  when: "now" | "later";
  /** typed at a machine's own screen, not through the web front */
  atMachine?: true;
}

const names = (l: string[]) => (l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
const BACKUP_OLD_MS = 4 * 86_400_000;

/** Every line, the ones that need the owner now first. `skips` = the ids they answered "Not for me" to. */
export function setupItems(f: SetupFacts, skips: string[] = [], now = Date.now()): SetupItem[] {
  const out: SetupItem[] = [];
  const add = (fact: unknown, i: Omit<SetupItem, "state" | "when"> & { done: boolean; when?: "now" | "later" }) => {
    if (fact === undefined) return;
    const { done, when = "later", ...rest } = i;
    out.push({ ...rest, when, state: fact === null ? "unknown" : done ? "done" : skips.includes(i.id) ? "skipped" : "todo" });
  };
  const own = <T,>(v: T | undefined): T | undefined => (f.managed ? undefined : v);

  const a = own(f.alerts);
  add(a, {
    id: "phone", when: "now", done: Boolean(a && (a.phones > 0 || (a.to === "hermes" && a.app))),
    title: "Alerts on your phone",
    why: `A question, a failure or something ready for your yes reaches you wherever you are.${a?.telegram ? " Until then Telegram gets them." : ""}`,
    how: `${a?.unsure ? `“${a.unsure}” on the list may be your iPad or iPhone: press Test beside it in the Inbox to find out. Otherwise, on` : "On"} your phone open Daedalus from the home screen, pick this network at the top, then Inbox → Switch on.`,
    href: "/inbox#notifications", link: "Open the Inbox",
  });

  const mail = f.mail;
  const out1 = (mail ?? []).filter((m) => !m.signedIn).map((m) => m.label);
  if (out1.length)
    add(mail, { id: "mail-sign-in", when: "now", done: false, title: `Sign in again: ${names(out1)}`, why: "The Email agent can't read it until then.", how: "On the Email page: sign in to it again (Microsoft), or give it a new app password (Gmail, Apple).", href: "/mail?tab=settings", link: "Open Email" });

  const st = own(f.streams);
  add(st, {
    id: "updates", when: st && st.total > 0 ? "now" : "later", done: Boolean(st && st.on > 0),
    title: st && st.total > 0 ? "Switch your Teams and site updates on" : "Teams and site updates",
    why: "What's new and how-to posts for your groups and members, drafted from the work that was really done. Each one waits for your Yes.",
    how: st && st.on > 0 ? (st.on >= st.total ? "Every one you made is on." : `${st.on} of the ${st.total} you made ${st.on === 1 ? "is" : "are"} on. Switch the others on when you want them on a schedule; until then you can draft one by hand.`) : st && st.total > 0 ? `${st.total === 1 ? "The one you made is" : `The ${st.total} you made are`} off. Open one, check where it posts, then switch it on.` : "Say which chat or forum gets which app's updates, and on which days.",
    href: "/teams-updates", link: "Open the updates",
  });

  const b = f.backup;
  const late = Boolean(b?.on && b.lastAt && now - b.lastAt > BACKUP_OLD_MS);
  add(b, {
    id: "backup", when: "now", done: Boolean(b?.on && !late),
    title: late ? "The nightly copy of your notes stopped" : "A nightly copy of your notes",
    why: "A bad sync or a deletion can then be undone note by note, from a private GitHub repository.",
    how: late ? "Fleet → Vault backup says what stopped it." : "Fleet → Vault backup: name a private repository and switch it on.",
    href: "/fleet#vault-backup", link: "Open Vault backup",
  });

  add(mail, {
    id: "mail", done: Boolean(mail?.length),
    title: f.managed ? "A mailbox for this network" : "Your mailboxes",
    why: f.managed ? "Updates, follow-ups and notes written here are emailed from it. Until there is one, no email can go out from here." : "Mail sorted into folders, junk cleared, and what needs you put in one place.",
    how: `Add ${f.managed ? "it" : "each one"} on the Email page: Microsoft with a sign-in code; Gmail and Apple with an app password, typed on one of ${f.managed ? "its" : "your"} machines.${f.managed ? " Is the address connected in your own network too? Then set what may happen by itself to Never here, or its mail is sorted twice." : ""}`,
    href: "/mail?tab=settings", link: "Open Email", atMachine: true,
  });
  const trial = (mail ?? []).filter((m) => m.signedIn && m.trial).map((m) => m.label);
  if (trial.length)
    add(mail, { id: "mail-trial", done: false, title: `Let the Email agent sort ${names(trial)}`, why: "It is on trial: it shows what it would do and moves nothing, except by your own rules.", how: "Look over its choices on the Email page. When they are right, press Let it act on its own.", href: "/mail", link: "Open Email" });

  const c = own(f.calendars);
  add(c, { id: "calendars", done: Boolean(c), title: "Your calendars", why: "A brief before each meeting, and the follow-ups after it.", how: "On the Meetings page add a calendar's private address, or sign a Microsoft mailbox in again with its calendar.", href: "/meetings?tab=calendars", link: "Open Meetings", atMachine: true });

  add(f.projectHomes, { id: "project-homes", done: Boolean(f.projectHomes), title: "Where each project lives", why: "Work, Incidents, the Hub and Hermes then send a project's work to the right machine and folder.", how: "Projects → Project homes: pick a project, its machine and its folder.", href: "/projects?homes=1", link: "Open Project homes" });

  const i = own(f.incidents);
  add(i, {
    id: "incidents", done: Boolean(i && i.apps > 0 && i.signature),
    title: i && i.apps > 0 ? "Your name under incident notes" : "The apps whose failures are followed",
    why: i && i.apps > 0 ? "The note to the people a failure hit ends with it." : "A failure email becomes a looked-into problem with a proposed fix, instead of one more email.",
    how: i && i.apps > 0 ? "Incidents → Settings: type the signature." : "Incidents → Project map: add an app, its repository and where its alerts come from.",
    href: "/incidents", link: "Open Incidents",
  });

  add(f.testerLogins, { id: "tester", done: Boolean(f.testerLogins), title: "Test accounts for the Tester", why: "It can then try the pages of your apps that need a sign-in, also for a session that is still on Autopilot.", how: `Make an ordinary account (not an administrator) in each app, then type its sign-in on the Tester page at ${f.home}'s own screen.`, href: "/tester", link: "Open the Tester", atMachine: true });

  const cm = own(f.community);
  add(cm, { id: "community", done: Boolean(cm), title: "The AI team's account on your site", why: "First replies and answers can then be posted under the AI team's name instead of yours.", how: `Make the account on the site, then type its Application Password on the Feedback page at ${f.home}'s own screen.`, href: "/feedback", link: "Open Feedback", atMachine: true });

  add(f.assistants, { id: "assistants", done: Boolean(f.assistants), title: "Your assistants", why: "Each works with a sign-in of their own, and you see who did what.", how: "Fleet → People: add a person and give them their link.", href: "/fleet#people", link: "Open People" });

  const l = own(f.levelup);
  add(l, { id: "levelup", done: Boolean(l), title: "LevelUp", why: "Tasks handed over in LevelUp are done here, and emails can become tasks and events there.", how: "Make a key in LevelUp, then Work → LevelUp → Connect on one of your machines.", href: "/work", link: "Open Work", atMachine: true });

  const sm = f.startMemory?.there === false ? undefined : f.startMemory;
  add(sm, {
    id: "start-memory", when: sm?.on ? "now" : "later", done: Boolean(sm?.on && !sm.waiting.length),
    title: sm?.on && sm.waiting.length ? `Approve Daedalus in Codex on ${names(sm.waiting)}` : "Codex, Gemini and ZCode know what was done",
    why: "A new session there is told at its start what earlier sessions did in that project, as Claude Code's are.",
    how: sm?.on && sm.waiting.length ? "Codex runs a new hook only after you have approved it, once on each machine: press Review hooks in the Codex app (or Settings → Hooks), or type /hooks in its terminal window." : "Fleet → Session notes: switch it on. Codex then asks you once on each machine to approve it.",
    href: "/fleet#session-notes", link: "Open Session notes",
  });

  add(f.autoInstall, { id: "auto-install", done: Boolean(f.autoInstall), title: "Releases install by themselves", why: "No Update all to press: one machine first, then the rest.", how: "Fleet → Versions: switch it on.", href: "/fleet#versions", link: "Open Versions" });

  const w = f.waitAtSignIn;
  add(w, {
    id: "power-cut", done: Boolean(w && !w.length),
    title: w?.length ? `${names(w)} after a restart` : "Coming back after a restart",
    why: "Windows waits there at the sign-in screen, so Daedalus stays off until somebody signs in.",
    how: "Microsoft's Autologon, run by you on that PC, signs Windows in by itself. The price: anyone who can reach the PC is then in it. Leave this one if it stands where others can get to it.",
    href: "/fleet#wake-power-cuts", link: "Open Wake & power cuts", atMachine: true,
  });

  const rank = (x: SetupItem) => (x.state === "todo" ? (x.when === "now" ? 0 : 1) : x.state === "unknown" ? 2 : x.state === "skipped" ? 3 : 4);
  return out.map((x, n) => ({ x, n })).sort((p, q) => rank(p.x) - rank(q.x) || p.n - q.n).map((p) => p.x);
}

/** "2 need you now, 5 when you like; 9 set up." */
export function setupLine(items: SetupItem[]): string {
  const n = items.filter((i) => i.state === "todo" && i.when === "now").length;
  const l = items.filter((i) => i.state === "todo" && i.when === "later").length;
  const d = items.filter((i) => i.state === "done").length;
  if (!n && !l) return "Nothing is waiting on you.";
  return `${[n ? `${n} need${n === 1 ? "s" : ""} you now` : "", l ? `${l} when you like` : ""].filter(Boolean).join(", ")}${d ? `; ${d} set up` : ""}.`;
}

export const cleanSkips = (v: unknown): string[] => {
  const l = (v as { skips?: unknown } | null)?.skips;
  return Array.isArray(l) ? [...new Set(l.filter((x): x is string => typeof x === "string" && /^[a-z][a-z-]{1,40}$/.test(x)))].slice(0, 60) : [];
};
