"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { countOf, newSince, sinceSay, type DoneGroup, type DoneLine, type GotDone as Done } from "@/lib/gotDoneRules";
import { glyphOf } from "@/lib/glyphRules";
import { sessionHref } from "@/lib/sessionAddress";
import FewFirst from "../ui/FewFirst";
import Glyph from "../ui/Glyph";
import CardLink from "./CardLink";
import { ago } from "./common";
import { useLooked } from "./useLooked";

/**
 * Rule 345: on the Hub, what the owner's sessions got done in the last day, each in its own words, with what is new since this
 * browser was last here. What comes by itself (updates, daily reports) is one line at the end.
 */
const SESSIONS = 6;

/** Asked once a minute: it changes when a turn ends. Until the first answer it is null. */
export function useGotDone(): Done | null {
  const [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/board?done=1")
        .then((r) => r.json())
        .then((d: Done) => live && Array.isArray(d.groups) && setDone(d))
        .catch(() => {});
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return done;
}

export default function GotDone({ done }: { done: Done | null }) {
  const since = useLooked("hub");
  const lines = done ? [...done.groups.flatMap((g) => g.lines), ...done.other] : [];
  const fresh = newSince(lines, since);
  // a link leads here (/#done): what stands above grows when the answer comes, and would push this out of sight
  const box = useRef<HTMLElement>(null);
  const here = Boolean(done);
  useEffect(() => {
    if (here && window.location.hash === "#done") box.current?.scrollIntoView();
  }, [here]);
  return (
    <section ref={box} id="done" className="panel scroll-mt-20 p-4" aria-label="What got done">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 pb-1">
        <h2 className="text-[15px] font-semibold text-ink">What got done</h2>
        {done && done.total > 0 && <span className="text-[12px] text-ink-faint">{done.total} in the last 24 hours</span>}
      </div>
      {!done && <p className="py-2 text-[13px] text-ink-faint">Looking…</p>}
      {done && !done.total && <p className="py-2 text-[13px] text-ink-dim">Nothing was finished in the last 24 hours.</p>}
      {done && since > 0 && done.total > 0 && (
        <p className="pb-1 text-[12px] text-ink-dim">
          {fresh ? <b className="font-semibold text-ink">{fresh} new</b> : "Nothing new"} since you were last here, {sinceSay(since, Date.now())}
        </p>
      )}
      {done && (
        <div className="flex flex-col">
          <FewFirst of={done.groups} few={SESSIONS} draw={(g) => <Group key={g.id} g={g} since={since} few={done.groups.length > 2 ? 2 : 3} />} />
          {done.other.length > 0 && (
            <ul className="done-group flex flex-col gap-1.5">
              <FewFirst
                of={done.other}
                few={4}
                draw={(o) => (
                  <li key={o.id} className="done-line">
                    <When at={o.at} isNew={since > 0 && o.at > since} />
                    {o.href ? (
                      <CardLink href={o.href} className="min-w-0 break-words hover:underline">
                        {o.title}
                      </CardLink>
                    ) : (
                      <span className="min-w-0 break-words">{o.title}</span>
                    )}
                  </li>
                )}
              />
            </ul>
          )}
        </div>
      )}
      {done && done.upkeep.length > 0 && <p className="break-words pt-2 text-[12px] text-ink-faint">By itself: {done.upkeep.join(" · ")}</p>}
    </section>
  );
}

function Group({ g, since, few }: { g: DoneGroup; since: number; few: number }) {
  const fresh = newSince(g.lines, since);
  const name = <span className="line-clamp-2 break-words text-[13px] font-semibold leading-5 text-ink">{g.title}</span>;
  return (
    <div className="done-group">
      <div className="flex items-start gap-2.5">
        <Glyph of={glyphOf({ kind: "session", kindLabel: g.on ? "On Autopilot" : "Session" })} dot={g.on && !g.rests ? "lime" : undefined} />
        <div className="min-w-0 flex-1">
          {g.key ? (
            <Link href={sessionHref(g.key)} className="hover:underline">
              {name}
            </Link>
          ) : (
            name
          )}
          <span className={`block text-[12px] text-ink-faint ${g.on && g.rests ? "" : "truncate"}`}>{[g.machine, g.on ? (g.rests ?? "still at work") : "", `${countOf(g.lines)} done`, fresh && fresh < countOf(g.lines) ? `${fresh} new` : ""].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      <ul className="done-lines">
        <FewFirst of={g.lines} few={few} className="done-more" draw={(l, i) => <Line key={`${l.at}-${i}`} l={l} isNew={since > 0 && l.at > since} />} />
      </ul>
    </div>
  );
}

function Line({ l, isNew }: { l: DoneLine; isNew: boolean }) {
  return (
    <li className="done-line">
      <When at={l.at} isNew={isNew} />
      <div className="min-w-0">
        <span className="break-words">{l.text}</span>
        {l.steps && (
          <details className="text-[12px] text-ink-dim">
            <summary className="min-h-[28px] w-fit cursor-pointer py-1 text-ink-faint">{partsSay(l.steps.length, l.n)}</summary>
            <ul className="flex flex-col gap-0.5 pb-1">
              {l.steps.map((s, i) => (
                <li key={i} className="break-words">
                  · {s}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

const partsSay = (shown: number, all = shown) => (all > shown ? `in ${all} parts; the last ${shown}` : `in ${shown} parts`);

const When = ({ at, isNew }: { at: number; isNew: boolean }) => (
  <span className="done-when" data-new={isNew ? "" : undefined} title={`${new Date(at).toLocaleString()}${isNew ? " · new since you were last here" : ""}`}>
    {ago(at)}
    {isNew && <span className="sr-only"> new</span>}
  </span>
);
