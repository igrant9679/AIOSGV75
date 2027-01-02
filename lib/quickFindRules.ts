/**
 * The quick search (Ctrl K, the magnifier on a phone; rule 296): one box that finds a page, a setting, how something is
 * done, a conversation or a project from the words someone would use. Pure, client-safe, no imports; tested with real
 * questions by scripts/test-quick-find.mjs. What it searches is put together in components/CommandPalette.tsx.
 *
 * Until then it knew page names only ("page or agent…"), matched letters in order, and answered "No matches." to
 * "where do I add a mailbox", while the answer stood in the help text all along.
 */
export type FindKind = "page" | "setting" | "how" | "project" | "session" | "agent";

export interface FindItem {
  id: string;
  kind: FindKind;
  label: string;
  /** where it is, or what it is, in a few words: shown beside it */
  hint: string;
  href?: string;
  /** other words someone may use for it: as good as its name */
  words?: string;
  /** the answer itself (how) or what a setting does: read, but it weighs less */
  body?: string;
}

/** Words that say nothing about what is looked for. */
const STOP = new Set(
  ("a an and are as at be been but by can could d did do does for from get give go had has have having he her here him his how i if in into is it its just let like ll m make me mine my need needs of on once one or our " +
    "please s set should so some t than that the their them then there these they thing this those to too up us use using ve want wants was we were what when where which who why will with would you your " +
    "able way ability again also am any being daedalus mission control something specify still find see show tell exactly steps step functionality feature option setting settings page button located possible much many often mean means mode vs msg ms").split(" ")
);

/** Words that mean the same here. The first of each line stands for all of them. */
const SAME: string[][] = [
  ["add", "new", "create", "connect", "adding", "enter", "entered", "register", "invite", "pair", "pairing", "link", "attach"],
  ["remove", "delete", "trash", "uninstall", "disconnect", "drop"],
  ["change", "switch", "edit", "adjust", "modify", "replace", "rename", "choose", "pick", "select", "swap"],
  ["machine", "computer", "pc", "laptop", "desktop", "node", "server"],
  ["phone", "iphone", "ipad", "mobile", "android", "ios", "cell"],
  ["mail", "email", "mailbox", "inboxes", "gmail", "outlook", "hotmail", "office365", "o365"],
  ["notification", "alert", "ring", "notify", "ping", "buzz", "notific"],
  ["signin", "login", "logged", "signed", "sign", "authenticate", "authentication", "log", "signin", "oauth"],
  ["model", "llm", "opus", "sonnet", "haiku", "gemini", "gpt"],
  ["folder", "directory", "path"],
  ["project", "repo", "repository", "app"],
  ["snooze", "later", "postpone", "defer", "remind"],
  ["look", "theme", "dark", "light", "color", "colour", "font", "appearance", "layout"],
  ["cost", "spend", "price", "bill", "billing", "payment", "invoice", "receipt", "paid"],
  ["schedule", "cron", "daily", "weekly", "recurring", "nightly", "everyday"],
  ["stop", "cancel", "end", "halt", "kill", "abort", "quit"],
  ["pause", "hold"],
  ["update", "upgrade", "version", "install", "release"],
  ["assistant", "person", "people", "member", "teammate", "employee", "staff", "user"],
  ["slow", "sluggish", "lag", "maxed", "cpu", "processor"],
  ["popup", "popping", "window", "box", "blank"],
  ["trigger", "start", "run", "launch", "begin"],
  ["offline", "quiet", "unreachable", "gone"],
  ["all", "every", "everything"],
  ["off", "disable", "deactivate"],
  ["on", "enable", "activate"],
  ["autopilot", "autonomous", "unattended", "continue", "proceed", "going"],
  ["rule", "filter", "sort"],
  ["key", "token", "apikey", "password"],
  ["session", "chat", "conversation", "thread"],
  ["answer", "reply", "respond", "response"],
  ["undo", "revert", "rollback", "restore", "back"],
  ["wake", "wol", "asleep", "sleep"],
  ["post", "posts", "announce", "publish"],
  ["forum", "community", "moderation"],
  ["limit", "quota", "allowance", "usage", "plan", "used"],
  ["allow", "permission", "approve", "approval", "prompt", "bypass", "deny"],
  ["recipient", "recipients", "sender", "address"],
];

/** "machines", "changed", "replies", "posting" → what they share with "machine", "change", "reply", "post". Not for showing. */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 5 && /(?:sses|ches|shes|xes)$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3).replace(/([bdgmnprt])\1$/, "$1");
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2).replace(/([bdgmnprt])\1$/, "$1");
  return w.length > 3 && w.endsWith("e") ? w.slice(0, -1) : w;
}

const GROUP = new Map<string, string[]>();
for (const line of SAME) {
  const all = [...new Set(line.map(stem))];
  for (const w of all) GROUP.set(w, [...new Set([...(GROUP.get(w) ?? []), ...all])]);
}

/** Two words said as one thing, in one word: "sign in", "log in", "pop up", "api key". */
const joined = (t: string) =>
  t
    .replace(/\bsign(?:ed|ing|s)?[ -]?(?:in|on)\b/g, " signin ")
    .replace(/\blog(?:ged|ging|s)?[ -]?(?:in|on)\b/g, " signin ")
    .replace(/\bpop(?:s|ping|ped)?[ -]?ups?\b/g, " popup ")
    .replace(/\boffice ?365\b/g, " office365 ")
    .replace(/\be-mail/g, "email");

const split = (t: string): string[] =>
  joined(
    String(t ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[’']/g, " ")
  )
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** The words of a question that say what is looked for; all of them when none do ("where is it?"). */
export function askedWords(q: string): string[] {
  const all = split(q);
  const said = all.filter((w) => w.length > 1 && !STOP.has(w));
  return [...new Set((said.length ? said : all.filter((w) => w.length > 1)).map(stem))].slice(0, 12);
}

/** Is this a question or a wish in a sentence, rather than the name of something? */
export const isQuestion = (q: string): boolean => /\?\s*$/.test(q) || /^\s*(?:how|where|what|which|who|why|when|can|could|do|does|did|is|are|should|will|i (?:want|need|can|don)|give me|show me|tell me)\b/i.test(q);

/**
 * A question that names a network ("add the email account for the Garden network") asks about the same place, there. The
 * name used to pull up whatever text happens to hold it. So it is taken out of the question, with the word "network"
 * beside it, and handed back (rule 393). A name that is an everyday word here ("Office") counts only beside "network".
 */
export function aboutNetwork<N extends { name: string }>(q: string, nets: N[]): { q: string; net?: N } {
  const said = split(q);
  for (const net of [...nets].sort((a, b) => b.name.length - a.name.length)) {
    const name = split(net.name).join("");
    if (name.length < 3) continue;
    for (let i = 0; i < said.length; i++) {
      let to = i;
      let w = "";
      while (to < said.length && w.length < name.length) w += said[to++];
      if (w !== name) continue;
      const beside = said[to] === "network" ? 1 : 0;
      if (!beside && to - i === 1 && (STOP.has(name) || GROUP.has(stem(name)))) continue;
      const rest = [...said.slice(0, i), ...said.slice(to + beside)].filter((x) => x.length > 1 || x === "i");
      // nothing else was asked: the name itself is what is looked for
      if (!rest.some((x) => x.length > 1 && !STOP.has(x))) return { q };
      return { q: `${rest.join(" ")}${/\?\s*$/.test(q) ? "?" : ""}`, net };
    }
  }
  return { q };
}

interface Read {
  item: FindItem;
  label: Set<string>;
  words: Set<string>;
  body: Set<string>;
  plain: string;
  other: string;
}

/** What is searched, read once: the same list is asked at every letter typed. */
export interface FindIndex {
  reads: Read[];
  /** in how many items a word stands: a rare one says more */
  seen: Map<string, number>;
}

const setOf = (t: string | undefined): Set<string> => new Set(split(t ?? "").map(stem));

export function readItems(items: FindItem[]): FindIndex {
  const seen = new Map<string, number>();
  const reads = items.map((item) => {
    const r: Read = { item, label: setOf(item.label), words: setOf(`${item.words ?? ""} ${item.hint}`), body: setOf(item.body), plain: ` ${split(item.label).join(" ")} `, other: ` ${split(`${item.words ?? ""} ${item.hint}`).join(" ")} ` };
    for (const w of new Set([...r.label, ...r.words, ...r.body])) seen.set(w, (seen.get(w) ?? 0) + 1);
    return r;
  });
  return { reads, seen };
}

const starts = (set: Set<string>, w: string): boolean => {
  for (const x of set) if (x.startsWith(w)) return true;
  return false;
};

/** How well one word meets one item: its name, then its other words, then its text; the start of a word counts a little less. */
function meets(r: Read, w: string): number {
  if (r.label.has(w)) return 10;
  if (r.words.has(w)) return 6;
  if (w.length > 1 && starts(r.label, w)) return 7;
  if (w.length > 2 && starts(r.words, w)) return 4;
  if (r.body.has(w)) return 2.5;
  if (w.length > 3 && starts(r.body, w)) return 1.5;
  return 0;
}

export interface Found {
  item: FindItem;
  score: number;
}

/**
 * The items that answer what was typed, best first. Every word counts by how rare it is; an item must meet more than half
 * of what was asked. A question leans to the answers, a word or two to the pages.
 */
export function quickFind(index: FindIndex, q: string, max = 9): Found[] {
  const words = askedWords(q);
  if (!words.length) return [];
  const n = Math.max(1, index.reads.length);
  const weight = words.map((w) => {
    const near = new Set([w, ...(GROUP.get(w) ?? [])]);
    let c = 0;
    for (const x of near) c = Math.max(c, index.seen.get(x) ?? 0);
    // a word nothing here knows ("trigger", a name) can't tell one answer from another: it must not sink them all
    return c ? Math.log(1 + n / (1 + c)) + 0.35 : 0.5;
  });
  const whole = weight.reduce((a, b) => a + b, 0);
  const asks = isQuestion(q) || split(q).length > 3;
  const typed = ` ${split(q).join(" ")} `;
  const out: (Found & { covers: number })[] = [];
  for (const r of index.reads) {
    let got = 0;
    let score = 0;
    words.forEach((w, i) => {
      let best = meets(r, w);
      if (best < 6) for (const x of GROUP.get(w) ?? []) if (x !== w) best = Math.max(best, meets(r, x) * 0.7);
      if (best > 0) got += weight[i];
      score += best * weight[i];
    });
    const covers = got / whole;
    if (covers < 0.3) continue;
    score = (score / whole) * covers * covers;
    // its own name, as typed
    if (r.plain === typed) score += 14;
    else if (r.plain.startsWith(typed.trimEnd())) score += 7;
    else if (typed.trim().length > 3 && r.plain.includes(typed.trimEnd())) score += 2;
    if (words.length > 1 && r.other.includes(typed)) score += 6;
    if (asks ? r.item.kind === "how" : r.item.kind === "page") score += 1.2;
    out.push({ item: r.item, score, covers });
  }
  out.sort((a, b) => b.score - a.score || a.item.label.length - b.item.label.length);
  // what meets most of the question; when nothing does, the nearest few rather than none
  const good = out.filter((x) => x.covers >= 0.55 && x.score >= 1.6);
  const list = good.length ? good : out.slice(0, 3).filter((x) => x.score >= 0.4);
  // one page's own steps don't fill the list
  const per = new Map<string, number>();
  return list
    .filter((x) => {
      if (!x.item.id.startsWith("step:")) return true;
      const k = (per.get(x.item.href ?? "") ?? 0) + 1;
      per.set(x.item.href ?? "", k);
      return k <= 3;
    })
    .slice(0, max)
    .map(({ item, score }) => ({ item, score }));
}

/**
 * Where an answer leads: the panel it names first ("**Fleet → Versions → Update all**") when that panel has an address of
 * its own, also for an answer that was given no address at all.
 */
export function deeperLink(href: string | undefined, answer: string, places: { where: string; href: string }[]): string | undefined {
  if (href?.includes("#")) return href;
  const said = /\*\*([^*]+→[^*]+)\*\*/.exec(answer)?.[1]?.toLowerCase();
  if (!said) return href;
  const at = places
    .filter((p) => (href ? p.href.startsWith(`${href}#`) : true) && (said === p.where.toLowerCase() || said.startsWith(`${p.where.toLowerCase()} →`)))
    .sort((a, b) => b.where.length - a.where.length)[0];
  return at?.href ?? href;
}

/** What the box asks of /api/find for: three letters say too little. */
export const worthAsking = (q: string): boolean => askedWords(q).join("").length >= 3;

export interface FindRow extends FindItem {
  /** when it was last used, ms */
  at: number;
  /** one question and its answer, or something Daedalus started itself: shown only when nothing else goes by the words */
  minor?: boolean;
}

/**
 * Conversations and projects by their name: most of the words must be there, and between two that fit alike the one used
 * last comes first. A question ("how do I…") is about Daedalus, so only a name that holds every word of it is shown.
 */
export function findNamed(rows: FindRow[], q: string, now: number, max = 5): FindRow[] {
  const need = isQuestion(q) ? 0.99 : 0.75;
  const words = askedWords(q);
  if (!worthAsking(q)) return [];
  const hits = (r: FindRow) => {
    const name = setOf(r.label);
    const more = setOf(`${r.words ?? ""} ${r.hint}`);
    let n = 0;
    let inName = 0;
    for (const w of words) {
      const here = name.has(w) || (w.length > 1 && starts(name, w));
      if (here) inName++;
      if (here || more.has(w) || (w.length > 2 && starts(more, w))) n++;
    }
    return { n: n / words.length, inName: inName / words.length };
  };
  const met = rows.map((r) => ({ r, ...hits(r) })).filter((x) => x.n >= need && x.inName > 0);
  return (met.some((x) => !x.r.minor) ? met.filter((x) => !x.r.minor) : met)
    .map((x) => ({ r: x.r, score: x.n * 4 + x.inName * 4 + 3 * Math.exp(-Math.max(0, now - x.r.at) / (21 * 86_400_000)) }))
    .sort((a, b) => b.score - a.score || b.r.at - a.r.at)
    .slice(0, max)
    .map((x) => x.r);
}
