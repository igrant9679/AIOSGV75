"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { caretIn } from "@/lib/noteMergeRules";

export type KeptState = "idle" | "saving" | "saved" | "error";
interface Open<T, K> {
  key: K;
  /** what the note said when this page last heard of it: sent along, so what others wrote since stays */
  was: T;
  mine: T;
  /** changed here and not saved yet */
  dirty: boolean;
  timer?: ReturnType<typeof setTimeout>;
  saving?: Promise<string | undefined>;
  /** sent, and no answer came: the note may have it all the same (newest first) */
  tried: T[];
  fails: number;
  /** others' words that came in while the page still `shown` this */
  late?: { shown: T; theirs: T };
}
export interface Saved<T> {
  /** what the note says now: what was sent, together with what others wrote (rule 319); an older machine doesn't say */
  now?: T;
  why?: string;
}
/** a save that failed is tried again by itself, after so long */
const AGAIN_MS = [5_000, 15_000, 30_000, 60_000];

/**
 * Rule 319: a note that is changed on a page and saves itself. One save at a time, each from what the last one left; the page shows
 * what the note says now, and what was typed while it saved goes on top of that. Another note opened meanwhile: this one still saves,
 * also when it couldn't at first.
 */
export function useKept<T, K>(o: {
  empty: T;
  wait: number;
  merge: (was: T, mine: T, now: T, tried?: readonly T[]) => T;
  save: (key: K, mine: T, was: T, tried: readonly T[]) => Promise<Saved<T>>;
  /** said once, not with every try */
  failed: (why: string) => void;
  onMerged?: (before: T, after: T) => void;
}) {
  const [value, setValue] = useState<T>(o.empty);
  const [state, setState] = useState<KeptState>("idle");
  const cur = useRef<Open<T, K> | null>(null);
  /** notes that are not open any more and still have something to save */
  const left = useRef(new Map<K, Open<T, K>>());
  const opts = useRef(o);
  opts.current = o;
  /** what the page shows at this moment: a key pressed now changes THAT, whatever came in since */
  const drawn = useRef<{ note: Open<T, K> | null; value: T }>({ note: null, value: o.empty });
  useLayoutEffect(() => {
    drawn.current = { note: cur.current, value };
  });

  const show = useCallback((note: Open<T, K>, next: T) => {
    const before = note.mine;
    note.mine = next;
    note.late = undefined;
    if (cur.current !== note || before === next) return;
    opts.current.onMerged?.(drawn.current.value, next);
    setValue(next);
  }, []);

  /** Saves what is changed; resolves to why it couldn't, if so. The words stay on the page then, and go with the next save. */
  const flush = useCallback(
    async (note: Open<T, K>): Promise<string | undefined> => {
      if (note.timer) clearTimeout(note.timer);
      note.timer = undefined;
      if (note.saving) {
        const why = await note.saving;
        if (why) return why;
        return note.dirty && !note.saving ? flush(note) : note.saving;
      }
      if (!note.dirty) return undefined;
      const run = async () => {
        if (cur.current === note && !note.fails) setState("saving");
        const sent = note.mine;
        const { now, why } = await opts.current.save(note.key, sent, note.was, note.tried);
        note.saving = undefined;
        if (why) {
          if (note.tried[0] !== sent) note.tried = [sent, ...note.tried];
          // any of them may have got there: the first ones and the last ones are the likely ones
          if (note.tried.length > 4) note.tried.splice(2, 1);
          note.timer ??= setTimeout(() => void flush(note), AGAIN_MS[Math.min(note.fails, AGAIN_MS.length - 1)]);
          if (cur.current === note) setState("error");
          if (!note.fails++) opts.current.failed(why);
          return why;
        }
        note.was = now ?? sent;
        note.tried = [];
        note.fails = 0;
        note.dirty = note.mine !== sent; // typed on while it was saved: its own timer runs
        show(note, note.dirty ? opts.current.merge(sent, note.mine, note.was) : note.was);
        if (cur.current === note) setState(note.dirty ? "saving" : "saved");
        else if (!note.dirty && left.current.get(note.key) === note) left.current.delete(note.key);
        return undefined;
      };
      return (note.saving = run());
    },
    [show],
  );

  /** The note that was open: what isn't saved yet is saved all the same. */
  const leave = useCallback(() => {
    const note = cur.current;
    if (!note || (!note.dirty && !note.saving)) return;
    left.current.set(note.key, note);
    if (!note.saving) note.timer ??= setTimeout(() => void flush(note), opts.current.wait);
  }, [flush]);
  /** Show a note. What was changed here and isn't saved yet is still there when it is opened again. */
  const open = useCallback(
    (key: K, now: T) => {
      const note = cur.current;
      if (note && note.key === key && !note.dirty && !note.saving) {
        if (note.was === now) return;
        note.was = now;
        return show(note, now);
      }
      leave();
      const own = left.current.get(key);
      left.current.delete(key);
      if (own && (own.dirty || own.saving)) {
        if (!own.saving) {
          own.mine = opts.current.merge(own.was, own.mine, now, own.tried);
          own.was = now;
          own.tried = [];
        }
        cur.current = own;
        setValue(own.mine);
        return setState(own.fails ? "error" : "saving");
      }
      cur.current = { key, was: now, mine: now, dirty: false, tried: [], fails: 0 };
      setValue(now);
      setState("idle");
    },
    [show, leave],
  );
  const close = useCallback(() => {
    leave();
    cur.current = null;
    setValue(opts.current.empty);
    setState("idle");
  }, [leave]);
  const change = useCallback(
    (next: T) => {
      const note = cur.current;
      const { note: of, value: shown } = drawn.current;
      // the page still shows another note: that key wasn't meant for this one
      if (!note || (of !== note && shown !== note.mine)) return;
      // others' words came in and aren't on the page yet: what is changed on it goes on top of them
      if (shown === note.mine) note.late = undefined;
      else if (note.late?.shown !== shown) note.late = { shown, theirs: note.mine };
      const full = note.late ? opts.current.merge(shown, next, note.late.theirs) : next;
      if (full !== next) opts.current.onMerged?.(next, full);
      note.mine = full;
      note.dirty = true;
      setValue(full);
      setState("saving");
      if (note.timer) clearTimeout(note.timer);
      note.timer = setTimeout(() => void flush(note), opts.current.wait);
    },
    [flush],
  );
  const settle = useCallback((): Promise<string | undefined> => (cur.current ? flush(cur.current) : Promise.resolve(undefined)), [flush]);
  const isDirty = useCallback(() => Boolean(cur.current && (cur.current.dirty || cur.current.saving)), []);

  // the phone put away, the tab closed: the last words go now, not after the pause
  useEffect(() => {
    const away = () => {
      if (document.visibilityState === "hidden") void settle();
    };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, [settle]);
  return { value, state, open, close, change, settle, isDirty };
}

/** For a text box: when others' words come in, the caret and the scroll stay where they are. */
export function useCaret(box: RefObject<HTMLTextAreaElement | null>, value: string): (before: string, after: string) => void {
  const put = useRef<{ from: number; to: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const [el, p] = [box.current, put.current];
    put.current = null;
    if (!el || !p) return;
    el.setSelectionRange(p.from, p.to);
    el.scrollTop = p.top;
  }, [box, value]);
  return useCallback(
    (before, after) => {
      const el = box.current;
      if (el && document.activeElement === el) put.current = { from: caretIn(before, after, el.selectionStart), to: caretIn(before, after, el.selectionEnd), top: el.scrollTop };
    },
    [box],
  );
}
