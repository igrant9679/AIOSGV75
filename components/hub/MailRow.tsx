"use client";

import { useState, type ReactNode } from "react";
import { siteWords, type SiteLook } from "@/lib/siteLookRules";

/**
 * Rule 335: one email in a list of the Email page. What it is, who it is from, and the one or two buttons the row is there
 * for: beside the second line on a phone, at the end of the row on a wide screen. The rest is behind "more": with five
 * buttons under each, a phone showed four emails and twenty-four buttons. `below` is what a button opened (a folder
 * picker), and stands whether "more" is open or not.
 */
export default function MailRow({ children, meta, main, rest, below }: { children: ReactNode; meta: ReactNode; main: ReactNode; rest?: ReactNode; below?: ReactNode }) {
  const [more, setMore] = useState(false);
  return (
    <div className="border-b border-line last:border-b-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5">
        <div className="col-span-2 min-w-0 [overflow-wrap:anywhere] sm:col-span-1">{children}</div>
        <p className={`col-start-1 min-w-0 font-mono text-[11px] leading-4 text-ink-faint [overflow-wrap:anywhere] ${more ? "" : "line-clamp-2 sm:line-clamp-1"}`}>{meta}</p>
        <div className="col-start-2 flex items-center gap-2 sm:row-span-2 sm:row-start-1">
          {main}
          {rest && (
            <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="small-btn cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px] transition-colors hover:bg-white/[0.06]" style={{ borderColor: "var(--color-line)", color: "var(--color-ink-faint)" }}>
              {more ? "less" : "more"}
            </button>
          )}
        </div>
        {more && rest && <div className="col-span-2 flex flex-wrap justify-end gap-2 pt-1">{rest}</div>}
      </div>
      {below}
    </div>
  );
}

export type BuildStands = { at: number; url: string };
/** Rule 338: a failed build GitHub was asked about, still not repaired: what GitHub says, and the run to look at. */
export function BuildLine({ build }: { build?: BuildStands }) {
  if (!build) return null;
  // asked days ago (GitHub wasn't to be had since): the hour alone would read as today's
  const at = new Date(build.at), today = at.toDateString() === new Date().toDateString();
  return (
    <p className="text-[12px] text-ink-faint">
      {`It hasn't passed since (GitHub, ${at.toLocaleString(undefined, { ...(today ? {} : { weekday: "short", month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" })}). `}
      <a className="underline" href={build.url} target="_blank" rel="noreferrer">See what failed</a>
    </p>
  );
}

/** Rule 355: an alert that a website is down: whether it answers Daedalus, and how often it was reported lately. */
export function SiteLine({ site, times }: { site?: SiteLook; times?: number }) {
  const says = siteWords(site, times, Date.now());
  return says ? <p className="text-[12px] text-ink-faint">{`${site ? says : says.charAt(0).toUpperCase() + says.slice(1)}.`}</p> : null;
}

/** A list that shows its first few, and says how many more there are. */
export function FirstFew<T>({ list, first, row }: { list: T[]; first: number; row: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? list : list.slice(0, first)).map(row)}
      {list.length > first && (
        <button type="button" aria-expanded={all} className="cursor-pointer px-4 py-2.5 text-left text-[12px] text-ink-faint underline" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show the other ${list.length - first}`}
        </button>
      )}
    </>
  );
}
