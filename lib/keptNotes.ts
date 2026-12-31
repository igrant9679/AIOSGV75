import { netNow, personNow } from "./pageNet";

/**
 * Rule 319: notes that are changed on a page and save themselves. This is the keeper of them, outside the page: what was typed is still
 * being saved, and still there, when its page was left. No React in it; components/ui/useKept.ts shows one of its notes,
 * lib/noteKinds.ts says which kinds there are. scripts/test-kept-notes.mjs.
 *
 * - One save at a time, each from what the last one left. Every text that is sent has a number (`id`). When no answer comes, the next save
 *   names the numbers before it (`tried`), and the machine knows which of them arrived: nothing has to be guessed from the words.
 * - What isn't saved yet is also kept in the browser, and sent on the next visit if this page ends first.
 */
export type KeptState = "idle" | "saving" | "saved" | "error" | "refused";
export interface Shown<T> {
  key: string | null;
  value: T;
  state: KeptState;
}
export interface Send<T> {
  key: string;
  mine: T;
  /** what `mine` was made from, as this page last heard it */
  was: T;
  id: string;
  /** sent before, without an answer; the newest first */
  tried: string[];
  /** the machine `was` came from: another one may have an older copy of the note */
  from?: string;
}
export interface Saved<T> {
  /** what the note says now: what was sent, together with what others wrote; an older machine doesn't say */
  now?: T;
  /** the machine that says so */
  on?: string;
  why?: string;
  /** it won't be taken however often it is sent: it isn't allowed, or it is too long */
  refused?: boolean;
}
/** Words that couldn't be saved: refused for good, or their page was left. */
export interface Unsent {
  id: string;
  what: string;
  /** they were refused, in the server's words; without it Daedalus goes on trying */
  why?: string;
  /** the whole note as it was typed */
  text: string;
  /** the owner gives them up */
  drop: () => void;
}
export interface Kind<T> {
  name: string;
  /** what the note is called in a sentence: “the journal of 30 December” */
  called: (key: string) => string;
  /** what it says, as text to take somewhere else */
  text: (value: T) => string;
  empty: T;
  /** a save starts this long after the last key */
  wait: number;
  merge: (was: T, mine: T, now: T) => T;
  save: (send: Send<T>) => Promise<Saved<T>>;
}
interface Note<T> {
  key: string;
  was: T;
  from?: string;
  mine: T;
  /** changed here and not saved yet */
  dirty: boolean;
  /** the number `mine` was sent with; none while it hasn't been */
  id: string;
  tried: string[];
  timer?: ReturnType<typeof setTimeout>;
  saving?: Promise<string | undefined>;
  /** which save counts: the answer to an earlier one says nothing any more */
  run: number;
  fails: number;
  /** why the last save was refused for good; what is typed next is sent all the same */
  refused?: string;
  /** when its first word that isn't saved was typed */
  since: number;
  /** what the note said when it was opened again with words here that aren't saved */
  fresh?: { now: T; on?: string };
  /** others' words that came in while the page still `shown` this */
  late?: { shown: T; theirs: T };
  /** where the browser keeps it, and what it holds there; undefined: nothing, or it couldn't (no room) */
  slot: string;
  held?: T;
  putAway?: ReturnType<typeof setTimeout>;
}
interface Watcher<T> {
  /** said once, not with every try */
  failed: (why: string, forGood: boolean) => void;
  /** others' words come onto the page: `after` is what it says then, `before` what it says now, if that isn't what it was drawn with */
  merged: (after: T, before?: T) => void;
}
/** what the browser keeps: words on their way, or a note for their page that somebody else sent them */
type Put<T> = { at: number; since: number; net: string | null; person: string | null; was: T; mine: T; from?: string; id: string; tried: string[] } | { at: number; taken: string };

/** a save that failed is tried again by itself, after so long */
const AGAIN_MS = [5_000, 15_000, 30_000, 60_000];
const MAX_TRIED = 300;
const PREFIX = "mc-kept|";
/** words of a page that may still be open are left to it; it would have come back to them by now */
const THEIRS_MS = 90_000;
/** …and a page that doesn't send its words any more, because they were refused, says this often that it still has them (a page in the
 *  background is let run once a minute) */
const STILL_MS = 40_000;
const DAY_MS = 86_400_000;

const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;

/** This page, and the one that was here before it was loaded again. */
let pages: { mine: string; before: string } | undefined;
function pageIds(): { mine: string; before: string } {
  if (pages) return pages;
  pages = { mine: newId(), before: "" };
  try {
    pages.before = sessionStorage.getItem("mc-page") ?? "";
    sessionStorage.setItem("mc-page", pages.mine);
  } catch {
    /* no storage: what isn't saved lives as long as the page */
  }
  return pages;
}
function readPut<T>(slot: string): Put<T> | null {
  try {
    const p = JSON.parse(localStorage.getItem(slot) ?? "null") as Put<T> | null;
    return p && typeof p === "object" && typeof p.at === "number" ? p : null;
  } catch {
    return null;
  }
}
function writePut<T>(slot: string, put: Put<T> | null): boolean {
  try {
    if (put) localStorage.setItem(slot, JSON.stringify(put));
    else localStorage.removeItem(slot);
    return true;
  } catch {
    return false; // full, or switched off
  }
}

interface Keeper {
  unsaved: () => number;
  /** notes that couldn't be saved so far and aren't on the page any more, or were refused */
  unsent: () => Unsent[];
  saveAll: (leaving: boolean) => void;
  resume: () => void;
}
const keepers = new Set<Keeper>();
let listening = false;
function listen(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  // the phone put away, the tab closed: the last words go now, not after the pause
  const away = () => {
    if (document.visibilityState === "hidden") for (const k of keepers) k.saveAll(true);
  };
  document.addEventListener("visibilitychange", away);
  if (typeof window === "undefined") return;
  window.addEventListener("online", () => {
    for (const k of keepers) k.saveAll(false);
  });
}
/** Is anything typed on this page still on its way? Then it doesn't load itself anew. */
export const unsavedNotes = (): number => [...keepers].reduce((n, k) => n + k.unsaved(), 0);
/** Words an earlier page couldn't save any more are saved now. */
export const resumeNotes = (): void => {
  for (const k of keepers) k.resume();
};

let unsent: Unsent[] = [];
const unsentViews = new Set<() => void>();
const lookUnsent = (): void => {
  const now = [...keepers].flatMap((k) => k.unsent());
  const said = (list: Unsent[]): string => JSON.stringify(list.map((u) => [u.id, u.why, u.why && u.text]));
  if (said(now) === said(unsent)) return;
  unsent = now;
  for (const v of [...unsentViews]) v();
};
/** Notes with words that couldn't be saved, whose page was left, or that were refused: nothing else on the screen says why. */
export const unsentNotes = (): Unsent[] => unsent;
export const watchUnsent = (view: () => void): (() => void) => {
  unsentViews.add(view);
  return () => void unsentViews.delete(view);
};

export interface Kept<T> {
  subscribe: (view: () => void) => () => void;
  shown: () => Shown<T>;
  blank: () => Shown<T>;
  watch: (w: Watcher<T>) => void;
  /** Show a note. `asked`: when it was asked for; an answer older than the last save of it is no news. */
  open: (key: string, now: T, how?: { asked?: number; on?: string }) => void;
  close: () => void;
  /** `drawn`: what the page shows at this moment; a key pressed changes THAT, whatever came in since. A function changes what is there. */
  change: (next: T | ((now: T) => T), drawn?: Shown<T>) => void;
  isDirty: () => boolean;
}

export function keptNotes<T>(kind: Kind<T>): Kept<T> {
  const nothing: Shown<T> = { key: null, value: kind.empty, state: "idle" };
  let shown = nothing;
  let cur: Note<T> | null = null;
  /** notes that are not open any more and still have something to save */
  const left = new Set<Note<T>>();
  /** what the last save of a note answered, and when */
  const heard = new Map<string, { at: number; now: T; on?: string }>();
  const views = new Set<() => void>();
  /** other pages' words that nobody has said anything about for a while, and when they were last heard of */
  const seen = new Map<string, number>();
  let to: Watcher<T> = { failed: () => {}, merged: () => {} };
  let count = 0;

  const busy = (n: Note<T>): boolean => n.dirty || Boolean(n.saving);
  const stateOf = (n: Note<T>): KeptState => (n.refused ? "refused" : n.fails ? "error" : "saving");
  const publish = (note: Note<T> | null, state: KeptState): void => {
    if (cur !== note) return;
    shown = note ? { key: note.key, value: note.mine, state } : nothing;
    for (const v of [...views]) v();
  };
  const slotFor = (key: string): string => `${PREFIX}${pageIds().mine}|${kind.name}|${++count}|${key}`;
  const noteOf = (key: string, was: T, from: string | undefined): Note<T> => ({ key, was, from, mine: was, dirty: false, id: "", tried: [], run: 0, fails: 0, since: 0, slot: slotFor(key) });

  /** …and with a note there that somebody else sent these words meanwhile (this page was asleep), theirs counts as one of its own */
  const store = (note: Note<T>): void => {
    if (note.putAway) clearTimeout(note.putAway);
    note.putAway = undefined;
    const there = readPut<T>(note.slot);
    if (there && "taken" in there && there.taken !== note.id && !note.tried.includes(there.taken)) note.tried.unshift(there.taken);
    const net = netNow();
    if (net === undefined) return; // whose words they are isn't known yet
    const put = { at: Date.now(), since: note.since, net, person: personNow(), was: note.was, mine: note.mine, from: note.from, id: note.id, tried: note.tried };
    note.held = writePut<T>(note.slot, put) ? note.mine : undefined;
  };
  /** The words aren't this page's any more: thrown away, or another one has them. */
  const letGo = (note: Note<T>): void => {
    if (note.timer) clearTimeout(note.timer);
    note.run++; // an answer still on its way says nothing any more
    left.delete(note);
    if (note.fresh) [note.was, note.from] = [note.fresh.now, note.fresh.on];
    Object.assign(note, { fresh: undefined, held: undefined, dirty: false, saving: undefined, timer: undefined, id: "", tried: [], fails: 0, refused: undefined, since: 0 });
    show(note, note.was, "idle");
    lookUnsent();
  };
  /** …and says so again and again, or another open page would take them for the words of one that is gone */
  const hold = (note: Note<T>): void => {
    if (!note.refused) return;
    store(note);
    note.putAway = setTimeout(() => {
      note.putAway = undefined;
      const there = readPut<T>(note.slot);
      // another page took them while this one slept, or was kept for the browser's Back: it has them, or they were thrown away there
      if (note.refused && there && "taken" in there && note.held === note.mine) letGo(note);
      else hold(note);
    }, STILL_MS);
  };
  const forget = (note: Note<T>): void => {
    if (note.putAway) clearTimeout(note.putAway);
    note.putAway = undefined;
    writePut(note.slot, null);
  };
  /** Others' words come in, or what was typed is saved. */
  const show = (note: Note<T>, next: T, state: KeptState): void => {
    const news = note.mine !== next;
    note.mine = next;
    note.late = undefined;
    if (cur !== note) return;
    if (news) to.merged(next);
    publish(note, state);
  };

  /** Saves what is changed; resolves to why it couldn't, if so. The words stay then, and go with the next save. */
  const flush = (note: Note<T>, leaving = false): Promise<string | undefined> => {
    if (note.timer) clearTimeout(note.timer);
    note.timer = undefined;
    if (note.saving && !leaving) return note.saving.then((why) => why ?? note.saving ?? (note.dirty ? flush(note) : undefined));
    if (!note.dirty) return Promise.resolve(undefined);
    note.id ||= newId();
    store(note);
    const [run, sent] = [++note.run, note.mine];
    if (!note.fails) publish(note, "saving");
    const answer = kind
      .save({ key: note.key, mine: sent, was: note.was, id: note.id, tried: [...note.tried], from: note.from })
      .catch((): Saved<T> => ({ why: "Daedalus isn't answering just now." }))
      .then(({ now, on, why, refused }): string | undefined | Promise<string | undefined> => {
        if (run !== note.run) return note.saving; // sent once more since: that one's answer counts
        note.saving = undefined;
        note.refused = refused ? why : undefined;
        if (why) {
          if (!refused) note.timer ??= setTimeout(() => void flush(note), AGAIN_MS[Math.min(note.fails, AGAIN_MS.length - 1)]);
          publish(note, refused ? "refused" : "error");
          if (!note.fails++) to.failed(why, Boolean(refused));
          hold(note);
          lookUnsent();
          return why;
        }
        note.was = now ?? sent;
        note.from = on;
        note.fresh = undefined;
        note.tried = [];
        note.fails = 0;
        note.dirty = note.mine !== sent; // typed on while it was saved
        note.since = note.dirty ? Date.now() : 0;
        if (!note.dirty) note.id = "";
        heard.set(note.key, { at: Date.now(), now: note.was, on });
        if (heard.size > 40) heard.delete(heard.keys().next().value as string);
        show(note, note.dirty ? kind.merge(sent, note.mine, note.was) : note.was, note.dirty ? "saving" : "saved");
        lookUnsent();
        if (note.dirty) {
          store(note);
          note.timer ??= setTimeout(() => void flush(note), kind.wait);
          return undefined;
        }
        forget(note);
        left.delete(note);
        lookUnsent();
        // words of an earlier page, and the same note is open here
        if (cur && cur !== note && cur.key === note.key && !busy(cur)) {
          cur.was = note.was;
          cur.from = on;
          show(cur, note.was, shown.state);
        }
        return undefined;
      });
    return (note.saving = answer);
  };

  /** The note that was open: what isn't saved yet is saved now, and nobody waits for it. */
  const leave = (): void => {
    const note = cur;
    if (!note || !busy(note)) return;
    left.add(note);
    store(note);
    if (!note.saving) void flush(note);
    lookUnsent();
  };

  const kept: Kept<T> = {
    subscribe: (view) => {
      views.add(view);
      return () => void views.delete(view);
    },
    shown: () => shown,
    blank: () => nothing,
    watch: (w) => {
      to = w;
    },
    open: (key, now, how) => {
      const last = heard.get(key);
      const old = last !== undefined && how?.asked !== undefined && how.asked < last.at;
      const [text, on] = old ? [last.now, last.on] : [now, how?.on];
      if (cur?.key === key) {
        if (busy(cur)) return void (cur.fresh = { now: text, on }); // its own save brings in what others wrote
        cur.from = on;
        if (cur.was === text) return;
        cur.was = text;
        return show(cur, text, shown.state);
      }
      leave();
      // what was changed here and isn't saved yet is still there when the note is opened again
      const own = [...left].find((n) => n.key === key);
      if (own) {
        left.delete(own);
        own.fresh = { now: text, on };
        cur = own;
        if (!own.saving) own.timer ??= setTimeout(() => void flush(own), kind.wait);
        lookUnsent();
        return publish(own, stateOf(own));
      }
      cur = noteOf(key, text, on);
      publish(cur, "idle");
    },
    close: () => {
      leave();
      cur = null;
      publish(null, "idle");
    },
    change: (next, drawn) => {
      const note = cur;
      if (!note) return;
      let full: T;
      if (typeof next === "function") {
        full = (next as (now: T) => T)(note.mine);
        note.late = undefined;
        to.merged(full);
      } else {
        const was = drawn ? drawn.value : note.mine;
        // the page still shows another note: that key wasn't meant for this one
        if (drawn && drawn.key !== note.key && was !== note.mine) return;
        // others' words came in and aren't on the page yet: what is changed on it goes on top of them
        if (was === note.mine) note.late = undefined;
        else if (note.late?.shown !== was) note.late = { shown: was, theirs: note.mine };
        full = note.late ? kind.merge(was, next, note.late.theirs) : next;
        if (full !== next) to.merged(full, next);
      }
      if (note.id) {
        note.tried.unshift(note.id);
        note.id = "";
        // any of them may have got there: the first ones and the last ones are the likely ones
        if (note.tried.length > MAX_TRIED) note.tried.splice(MAX_TRIED >> 1, 1);
      }
      note.mine = full;
      note.dirty = true;
      note.since ||= Date.now();
      publish(note, stateOf(note));
      if (note.timer) clearTimeout(note.timer);
      note.timer = setTimeout(() => void flush(note), kind.wait);
      if (note.refused) {
        hold(note);
        lookUnsent(); // what can be copied is what stands there now
      } else note.putAway ??= setTimeout(() => store(note), 400);
    },
    isDirty: () => Boolean(cur && busy(cur)),
  };

  let looks = 0;
  const keeper: Keeper = {
    // one that is refused doesn't keep the page from loading anew: it is in the browser, and is sent once more then
    unsaved: () => [...left, ...(cur && busy(cur) ? [cur] : [])].filter((n) => !n.refused || n.held !== n.mine).length,
    unsent: () =>
      [...left, ...(cur?.refused ? [cur] : [])]
        .filter((n) => n.fails > 0)
        .map((n) => ({
          id: n.slot,
          what: kind.called(n.key),
          why: n.refused,
          text: kind.text(n.mine),
          drop: () => {
            forget(n);
            letGo(n);
          },
        })),
    saveAll: (leaving) => {
      for (const note of new Set(cur ? [...left, cur] : left)) {
        if (busy(note)) void flush(note, leaving);
      }
    },
    resume: () => {
      const net = netNow();
      if (net === undefined) return;
      let slots: string[] = [];
      try {
        slots = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX) && k.split("|")[2] === kind.name);
      } catch {
        return;
      }
      const { mine, before } = pageIds();
      let again = false;
      for (const slot of slots) {
        const [, page, , , ...rest] = slot.split("|");
        const put = readPut<T>(slot);
        const age = Date.now() - (put?.at ?? 0);
        if (page === mine) continue;
        // from its first word: each try writes it down anew
        const old = Date.now() - ((put && "since" in put && put.since) || put?.at || 0) > 60 * DAY_MS;
        if (!put || old || ("taken" in put && age > 3 * DAY_MS)) {
          writePut(slot, null);
          continue;
        }
        // somebody else's words, or another network's, wait until they are back
        if ("taken" in put || put.net !== net || put.person !== personNow() || (page !== before && age < THEIRS_MS)) continue;
        // a computer that slept wakes all its pages at once: the one they belong to gets until the next look to say that it still has them
        if (page !== before && seen.get(slot) !== put.at) {
          seen.set(slot, put.at);
          again = true;
          continue;
        }
        const note = noteOf(rest.join("|"), put.was, put.from);
        Object.assign(note, { mine: put.mine, dirty: true, since: put.since || put.at, id: put.id || newId(), tried: Array.isArray(put.tried) ? put.tried : [] });
        // kept as this page's own first; only then is the other one told
        store(note);
        if (note.held === undefined) {
          // no room for both
          writePut(slot, null);
          store(note);
          if (note.held === undefined) {
            writePut(slot, put);
            continue;
          }
        }
        writePut(slot, { at: Date.now(), taken: note.id });
        left.add(note);
        void flush(note);
      }
      // a page that was only just opened doesn't wait as long: it may be looked at for a moment only
      if (again && !looks++) setTimeout(() => keeper.resume(), 5_000);
      looks++;
    },
  };
  keepers.add(keeper);
  listen();
  return kept;
}
