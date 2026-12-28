"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { draftHref } from "@/lib/draftRules";
import type { Wish } from "@/lib/draftRewriteRules";
import { post } from "../InboxParts";
import { Wishes } from "./DraftCard";

/** Rule 255: from a draft's own page to its card, where it is changed by saying what should change. */
export const SayLink = ({ draft }: { draft: string }) => <Link href={draftHref(draft)} className="inline-flex min-h-[28px] items-center text-[12px] text-ink-dim underline">Say what to change</Link>;

/** Rule 255: every wish that stands for this page's drafts, to look over and take away. Nothing to show = nothing on the page. */
export default function StandingWishes({ of }: { of: string }) {
  const [list, setList] = useState<Wish[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = (await readAnswer(fetch("/api/agent-waiting?wishes=1"), "your wishes")) as { wishes?: Wish[] };
    const kinds = of.split(" ");
    setList((r.wishes ?? []).filter((w) => kinds.includes(w.key.split(":")[0])));
  }, [of]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!list.length && !msg) return null;
  return (
    <div className="panel flex flex-col gap-1 p-4">
      <p className="text-sm font-semibold text-ink">What you asked for from now on</p>
      {list.length > 0 && <Wishes list={list} busy={busy} onRemove={(id) => { setBusy(true); void post("/api/agent-waiting", { action: "wish-remove", id }).then(async (r) => { setMsg(r.error ?? r.said ?? "Removed."); await load(); setBusy(false); }); }} />}
      {msg && <p className="text-[12px] text-ink">{msg}</p>}
    </div>
  );
}
