"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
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
}
export interface Saved<T> {
  /** what the note says now: what was sent, together with what others wrote (rule 319); an older machine doesn't say */
  now?: T;
  why?: string;
}

/**
 * Rule 319: a note that is changed on a page and saves itself. One save at a time, each from what the last one left; the page shows
 * what the note says now, and what was typed while it saved goes on top of that. Another note opened meanwhile: this one still saves.
 */
export function useKept<T, K>(o: { empty: T; wait: number; merge: (was: T, mine: T, now: T) => T; save: (key: K, mine: T, was: T) => Promise<Saved<T>>; failed: (why: string) => void; onMerged?: (before: T, after: T) => void }) {
  const [value, setValue] = useState<T>(o.empty);
  const [state, setState] = useState<KeptState>("idle");
  const cur = useRef<Open<T, K> | null>(null);
  const opts = useRef(o);
  opts.current = o;

  const show = useCallback((note: Open<T, K>, next: T) => {
    const before = note.mine;
    note.mine = next;
    if (cur.current !== note || before === next) return;
    opts.current.onMerged?.(before, next);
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
        if (cur.current === note) setState("saving");
        const sent = note.mine;
        const { now, why } = await opts.current.save(note.key, sent, note.was);
        note.saving = undefined;
        if (why) {
          if (cur.current === note) setState("error");
          opts.current.failed(why);
          return why;
        }
        note.was = now ?? sent;
        note.dirty = note.mine !== sent; // typed on while it was saved: its own timer runs
        show(note, note.dirty ? opts.current.merge(sent, note.mine, note.was) : note.was);
        if (cur.current === note) setState(note.dirty ? "saving" : "saved");
        return undefined;
      };
      return (note.saving = run());
    },
    [show],
  );

  /** Show a note. What is changed here and not saved yet stays: `settle` first. */
  const open = useCallback(
    (key: K, now: T) => {
      const note = cur.current;
      if (note && note.key === key && !note.dirty && !note.saving) {
        if (note.was === now) return;
        note.was = now;
        return show(note, now);
      }
      cur.current = { key, was: now, mine: now, dirty: false };
      setValue(now);
      setState("idle");
    },
    [show],
  );
  const close = useCallback(() => {
    cur.current = null;
    setValue(opts.current.empty);
    setState("idle");
  }, []);
  const change = useCallback(
    (next: T) => {
      const note = cur.current;
      if (!note) return;
      note.mine = next;
      note.dirty = true;
      setValue(next);
      setState("saving");
      if (note.timer) clearTimeout(note.timer);
      note.timer = setTimeout(() => void flush(note), opts.current.wait);
    },
    [flush],
  );
  const settle = useCallback((): Promise<string | undefined> => (cur.current ? flush(cur.current) : Promise.resolve(undefined)), [flush]);
  const isDirty = useCallback(() => Boolean(cur.current && (cur.current.dirty || cur.current.saving)), []);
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
