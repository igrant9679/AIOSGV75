"use client";

import { useEffect, useRef, useState } from "react";
import type { Ideas } from "@/lib/mailIdeas";

type Post = (body: unknown) => Promise<Record<string, unknown>>;
/** a whole address, or a whole company's "@domain" */
const COMPLETE = /^(?:[^\s@"<>\\,]+)?@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** The sender a From field is about: the last whole address in it, or "". */
export function senderIn(line: string): string {
  const all = line.split(",").map((x) => x.trim()).filter((x) => COMPLETE.test(x));
  return (all[all.length - 1] ?? "").toLowerCase();
}

/**
 * Rule 328: what the suggestions are counted from, for the sender the form is about: asked when it opens, and again when
 * another whole address stands in the field. What was known stays on the page until the new answer is there.
 */
export function useRuleIdeas(post: Post, wanted: boolean, who: string) {
  const [got, setGot] = useState<{ who: string; v: Ideas } | null>(null);
  const [failed, setFailed] = useState<{ who: string; text: string } | null>(null);
  const turn = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (!wanted) return;
    const mine = ++turn.current;
    // somebody typing an address goes through several that look whole ("sam@client.co")
    const t = setTimeout(() => {
      first.current = false;
      post({ action: "rule-ideas", ...(who ? { from: who } : {}) })
        .then((j) => mine === turn.current && (setGot({ who, v: j.ideas as Ideas }), setFailed(null)))
        .catch((e) => mine === turn.current && setFailed({ who, text: (e as Error).message }));
    }, first.current ? 0 : 600);
    return () => clearTimeout(t);
  }, [post, wanted, who]);
  const fits = got?.who === who;
  return { ideas: got?.v ?? null, fits, looking: wanted && !fits && failed?.who !== who, error: failed?.who === who ? failed.text : null };
}
