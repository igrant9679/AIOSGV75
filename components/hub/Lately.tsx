"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { glyphOf } from "@/lib/glyphRules";
import { dayTime } from "@/lib/hourWords";
import { lately, latelySays, type LatelyEvent, type LatelyRow } from "@/lib/latelyRules";
import { sessionHref } from "@/lib/sessionAddress";
import { useMission } from "../store";
import FewFirst from "../ui/FewFirst";
import Glyph from "../ui/Glyph";
import Nothing from "../ui/Nothing";
import Panel from "../ui/Panel";
import { clockTime } from "./common";
import { useParts } from "./useParts";

/** Rule 371: what the sessions on every machine did lately, on the Overview; below it, what this browser did itself since it was opened. */
const FEW = 7;

export default function Lately({ delay = 0 }: { delay?: number }) {
  const ask = useParts<{ recent?: LatelyEvent[]; error?: string }>("/api/hub/events", "what happened lately");
  const [got, setGot] = useState<{ rows: LatelyRow[]; at: number } | null>(null);
  const [why, setWhy] = useState("");
  useEffect(() => {
    let live = true;
    const load = () =>
      ask()
        .then((j) => {
          if (!live) return;
          if (j.error || !Array.isArray(j.recent)) return setWhy(j.error ?? "The answer had no events in it.");
          setWhy("");
          setGot({ rows: lately(j.recent, Date.now()), at: Date.now() });
        })
        .catch((e: Error) => live && setWhy(e.message));
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [ask]);

  return (
    <Panel
      title="Lately"
      delay={delay}
      right={
        <Link href="/timeline" className="text-[12px] text-ink-faint underline hover:text-ink">
          Timeline
        </Link>
      }
    >
      <div className="flex flex-col gap-1 p-4">
        {!got && !why && <p className="text-[13px] text-ink-faint">Looking…</p>}
        {why && (
          <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>
            Couldn’t read what happened lately: {why}
          </p>
        )}
        {got && !got.rows.length && (
          <Nothing of={glyphOf({ kind: "session" })} seed="lately" className="text-[13px] text-ink-dim">
            No session has finished anything in the last days.
          </Nothing>
        )}
        {got && got.rows.length > 0 && (
          <ul className="flex flex-col gap-3">
            <FewFirst of={got.rows} few={FEW} draw={(r) => <Row key={r.id} r={r} now={got.at} />} />
          </ul>
        )}
        <Here />
      </div>
    </Panel>
  );
}

function Row({ r, now }: { r: LatelyRow; now: number }) {
  const waits = r.kind === "waiting";
  return (
    <li className="flex items-start gap-2.5">
      <Glyph of={glyphOf({ kind: "session" })} dot={waits ? "amber" : undefined} />
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px] leading-5 text-ink">
          <Link href={sessionHref(r.key)} className="font-semibold hover:underline">
            {r.title}
          </Link>{" "}
          <span className="text-ink-dim">{latelySays(r, (ts) => dayTime(ts, now))}</span>
        </p>
        {r.text && <p className="line-clamp-2 break-words text-[12px] leading-[1.45] text-ink-dim">{r.text}</p>}
        <p className="text-[12px] text-ink-faint">
          {dayTime(r.at, now)} · {r.machine}
        </p>
      </div>
    </li>
  );
}

/** A chat's reply, a saved setting, a note that couldn't be saved: only this browser knows of it, until the page is loaded again. */
function Here() {
  const { events } = useMission();
  if (!events.length) return null;
  return (
    <details className="mt-3 border-t border-line pt-2.5">
      <summary className="cursor-pointer text-[12px] text-ink-dim hover:text-ink">In this browser since it was opened ({events.length})</summary>
      <ul className="flex flex-col gap-1 pt-2">
        {events.map((e) => (
          <li key={e.id} className="break-words text-[12px] leading-[1.45] text-ink-dim">
            <span className="text-ink-faint">{clockTime(e.ts)}</span> {e.text}
          </li>
        ))}
      </ul>
    </details>
  );
}
