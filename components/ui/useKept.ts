"use client";

import { useCallback, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { caretIn } from "@/lib/noteMergeRules";
import type { Kept, KeptState } from "@/lib/keptNotes";

export type { KeptState };

/**
 * Rule 319: a note that is changed on a page and saves itself. What is typed is kept by lib/keptNotes.ts, not by the page: a section that
 * is left, or loaded again, loses nothing. The page shows what the note says now.
 */
export function useKept<T>(kept: Kept<T>, o: { failed: (why: string, forGood: boolean) => void; onMerged?: (before: T, after: T) => void }) {
  const shown = useSyncExternalStore(kept.subscribe, kept.shown, kept.blank);
  /** what the page shows at this moment: a key pressed now changes THAT, whatever came in since */
  const drawn = useRef(shown);
  const opts = useRef(o);
  useLayoutEffect(() => {
    drawn.current = shown;
    opts.current = o;
  });
  useLayoutEffect(() => {
    kept.watch({ failed: (why, forGood) => opts.current.failed(why, forGood), merged: (after, before) => opts.current.onMerged?.(before ?? drawn.current.value, after) });
    return () => {
      kept.watch({ failed: (why, forGood) => opts.current.failed(why, forGood), merged: () => {} });
      kept.close();
    };
  }, [kept]);
  const change = useCallback((next: T | ((now: T) => T)) => kept.change(next, drawn.current), [kept]);
  return { value: shown.value, state: shown.state, open: kept.open, close: kept.close, isDirty: kept.isDirty, change };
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
