"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { metaForPath } from "@/lib/accents";
import { PREFILL_MAX } from "@/lib/cardRules";
import { sessionHref, sessionIn } from "@/lib/sessionAddress";
import type { LiveSession } from "@/lib/sessionLive";
import type { SessionSummary } from "@/lib/sessions";
import { cameFrom, sameAs, useNamePage } from "../usePageName";
import { HubError, useHub } from "./common";
import { stubFromLive } from "./liveStub";
import { SessionDetail, useSessionJobs } from "./SessionPanel";
import { useParts } from "./useParts";

/**
 * Rule 343: one session, on a page of its own: /session?key=<key>[&prompt=<words for the reply box>]. It opened inside the list it belongs to,
 * 1,600 pixels down a page called Projects on a phone, under eight buttons, in a box that scrolled inside the page; its last words and the
 * reply box were further down still. Here it opens like a conversation: at its newest words, the reply box at the foot of the screen, its
 * name in the bar at the top, and what else can be done with it behind More.
 */
export default function SessionPage() {
  const asked = useSearchParams();
  const router = useRouter();
  const named = useMemo(() => sessionIn(asked.toString()), [asked]);
  const key = named?.key ?? "";
  const { hub, error, reload } = useHub(30_000);
  const { jobs, reloadJobs } = useSessionJobs();

  // what it does right now comes sooner than the list of sessions does, and knows one that only just began
  const askLive = useParts<{ live?: LiveSession[] }>("/api/hub/live", "live sessions");
  const [live, setLive] = useState<LiveSession[] | null>(null);
  const [liveAsked, setLiveAsked] = useState(false);
  useEffect(() => {
    let on = true;
    const look = () =>
      void askLive()
        .then((v) => on && v.live && setLive(v.live))
        .catch(() => {})
        .finally(() => on && setLiveAsked(true));
    look();
    const t = setInterval(() => document.visibilityState === "visible" && look(), 10_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [askLive]);

  // the page somebody came from in this window; a link opened from an alert came from nowhere
  const [from, setFrom] = useState<string | null>(null);
  useEffect(() => setFrom(cameFrom()), [key]);
  const fromName = from && from !== "/session" ? metaForPath(from).title : null;

  const all = useMemo(() => (hub?.sessions ?? []).filter((s) => s.key === key).sort((a, b) => b.updatedAt - a.updatedAt), [hub, key]);
  const l = live?.filter((x) => x.key === key).sort((a, b) => b.lastActivity - a.lastActivity)[0];
  const indexed = all.find((s) => !s.indexing && s.host === (l?.host ?? s.host)) ?? all.find((s) => !s.indexing);
  const s: SessionSummary | null = indexed ? (l && l.host === indexed.host ? { ...indexed, status: l.status } : indexed) : l ? stubFromLive(l) : null;
  const projectNames = useMemo(() => [...new Set((hub?.sessions ?? []).map((x) => x.project))].filter((n) => n !== "Unsorted").sort(), [hub]);
  useNamePage(s?.title ?? null);

  const backClass = "talk-back";
  const back =
    from ? (
      <button type="button" className={backClass} onClick={() => router.back()} aria-label={fromName ? `Back to ${fromName}` : "Back"}>
        ← <span>{fromName ?? "Back"}</span>
      </button>
    ) : (
      <Link href="/sessions" className={backClass} aria-label="All sessions">
        ← <span>Sessions</span>
      </Link>
    );

  // which machine is this one comes with the list: until then a session of another machine would be looked for here
  if (!s || !hub) {
    const looked = hub !== null && liveAsked;
    return (
      <div className="talk">
        <div className="talk-head">{back}</div>
        <HubError error={error} />
        <p className="py-6 text-[13px] leading-relaxed text-ink-dim" role="status">
          {!named ? (
            <>This address names no session. Open one from <Link href="/sessions" className="underline">Sessions</Link>.</>
          ) : !looked ? (
            "Looking for the session…"
          ) : (
            <>No machine reports this session: it was deleted, or its machine hasn&apos;t been seen for a while. Look for it in <Link href="/sessions" className="underline">Sessions</Link>.</>
          )}
        </p>
      </div>
    );
  }
  return (
    <SessionDetail
      key={`${s.host}|${s.key}`}
      s={s}
      hub={hub}
      jobs={jobs}
      reloadJobs={reloadJobs}
      reloadHub={() => void reload()}
      projectNames={projectNames}
      onOpenSession={(k) => router.push(sessionHref(k))}
      prefill={named?.prompt?.slice(0, PREFILL_MAX)}
      // once in the box they are the box's: an address that kept them would put them back over what was made of them, and after sending
      onPrefilled={() => sameAs(sessionHref(key))}
      page={{ back, where: live?.find((x) => x.host === s.host)?.hostLabel ?? hub?.machines.find((m) => m.host === s.host)?.label ?? s.host, step: l?.stuck ?? l?.looping ?? l?.step, since: l?.since }}
    />
  );
}
