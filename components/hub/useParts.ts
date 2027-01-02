"use client";

import { useCallback, useRef } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { haveOf, mergeParts, withHave } from "@/lib/answerPartsRules";

/**
 * Rule 286: look at `api` again and get the whole answer, though only the parts that changed were sent. The same object when
 * nothing did. An error comes back as it is ({ error }) and what the page has stays good for the next look.
 * `more`: what this one look asks besides ("?fresh=1"); the answer is of the same kind.
 */
export function useParts<V extends object>(api: string, what: string): (more?: string) => Promise<V> {
  const seen = useRef<V | null>(null);
  return useCallback(async (more = "") => {
    for (let i = 0; ; i++) {
      const base = seen.current;
      const j = await readAnswer(fetch(withHave(`${api}${more}`, haveOf(base))), what);
      if (typeof j.error === "string") return j as V;
      // another look came in meanwhile: these are changes to something the page no longer has
      if (seen.current !== base && i < 3) continue;
      const next = mergeParts(seen.current === base ? base : null, j);
      seen.current = next;
      return next;
    }
  }, [api, what]);
}
