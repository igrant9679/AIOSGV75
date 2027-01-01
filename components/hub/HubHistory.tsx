"use client";

import { useEffect, useState } from "react";
import { sessionHref } from "@/lib/sessionAddress";
import Link from "next/link";
import Markdown from "../Markdown";
import { ago } from "./common";
import { CHANNEL_NAME, entryLine, type HistoryCoverage, type HubChannel, type HubEntry } from "@/lib/hubHistoryRules";

/**
 * The Hub's Recent list (rule 158): the questions asked here before, searchable, each with its answer. "Continue"
 * puts the question and answer back into the conversation, so a follow-up has them as context.
 */
const WAY: Record<HubEntry["route"], { l: string; c: string }> = {
  fleet: { l: "Fleet", c: "var(--ac-violet)" },
  agent: { l: "Agent", c: "var(--ac-cyan, var(--ac-lime))" },
  chat: { l: "Chat", c: "var(--ac-amber)" },
};
const ENDED = ["done", "error", "expired"];
/** how many questions stand there before "Show more": those of the last days, and never fewer than the last few (rule 345) */
const FEW = 8;
const FEWEST = 3;
const LATELY_MS = 2 * 86_400_000;
const CHANNEL_COLOUR: Record<HubChannel, string> = { telegram: "var(--ac-cyan)", jarvis: "var(--ac-magenta)", connector: "var(--ac-lime)", hermes: "var(--ac-amber)" };
const chip = (e: HubEntry) => (e.channel ? { l: CHANNEL_NAME[e.channel].replace("Claude connector", "Claude"), c: CHANNEL_COLOUR[e.channel] } : WAY[e.route]);

export default function HubHistory({ bump, onAskAgain, onContinue }: { bump: number; onAskAgain: (q: string) => void; onContinue: (e: HubEntry) => void }) {
  const [entries, setEntries] = useState<HubEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [machines, setMachines] = useState<HistoryCoverage[]>([]);
  const key = (e: HubEntry) => `${e.host ?? ""}|${e.id}`;
  const [q, setQ] = useState("");
  const [way, setWay] = useState<"" | HubEntry["route"]>("");
  // "": what people asked. The questions of Claude sessions had pushed the owner's own out of the short list (rule 317)
  const [from, setFrom] = useState<"" | "any" | "hub" | HubChannel>("");
  const [claude, setClaude] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [all, setAll] = useState(false);
  // what narrows the list stands there once it is wanted (rule 345): three rows of it on a phone, above questions of two weeks ago
  const [find, setFind] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    const t = setTimeout(
      () => {
        const u = new URLSearchParams({ limit: more ? "200" : "40" });
        if (q.trim()) u.set("q", q.trim());
        if (way) u.set("route", way);
        if (!from) u.set("mine", "1");
        else if (from !== "any") u.set("from", from);
        fetch(`/api/hub/history?${u}`)
          .then((r) => r.json())
          .then((j) => {
            if (!live) return;
            if (j.error) return setErr(j.error);
            setErr("");
            setEntries(j.entries ?? []);
            setTotal(j.total ?? 0);
            setClaude(j.claude ?? 0);
            setMachines(j.machines ?? []);
          })
          .catch((e) => live && setErr((e as Error).message));
      },
      q ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, way, from, more, bump]);

  // an Agent answer still coming: look again now and then (the server fills it in from the job)
  const waiting = (entries ?? []).some((e) => (e.job && !ENDED.includes(e.job.status)) || e.group?.items.some((i) => !ENDED.includes(i.status)));
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setTick((x) => x + 1), 20_000);
    return () => clearTimeout(t);
  }, [waiting, tick]);
  useEffect(() => {
    if (!tick) return;
    fetch(`/api/hub/history?limit=${more ? 200 : 40}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}${way ? `&route=${way}` : ""}${!from ? "&mine=1" : from !== "any" ? `&from=${from}` : ""}`)
      .then((r) => r.json())
      .then((j) => j.entries && setEntries(j.entries))
      .catch(() => {});
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const forget = async (e: HubEntry) => {
    const id = e.id;
    if (!window.confirm(`Forget this question and its answer? It is removed from the Hub history of ${e.machine ?? "this machine"}.`)) return;
    const r = await fetch("/api/hub/history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "forget", id, host: e.host }) }).then((x) => x.json()).catch(() => ({ error: "couldn't reach Daedalus" }));
    if (r.error) return setErr(r.error);
    setEntries((x) => (x ?? []).filter((y) => key(y) !== key(e)));
    setTotal((n) => Math.max(0, n - 1));
  };

  // always shown, empty or not: hiding it when there was nothing yet made it flash and vanish, which looked broken
  const found = entries ?? [];
  // rule 289: the newest few; forty rows stood between the question box and the machines on a phone
  const few = Math.min(FEW, Math.max(FEWEST, found.filter((e) => e.at > Date.now() - LATELY_MS).length));
  const short = !all && !q.trim() && !way && (!from || from === "any") && found.length > few + 2;
  const shown = short ? found.slice(0, few) : found;
  const older = total - (from ? 0 : claude) - shown.length;
  return (
    <div className="panel flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[15px] font-semibold text-ink">Recent questions</p>
        <span className="text-[12px] text-ink-faint">{total ? `${total} kept on ${machines.filter((m) => m.ok).length > 1 ? `${machines.filter((m) => m.ok).length} machines` : "this machine"}` : ""}</span>
        <span className="flex-1" />
        {(total > 0 || find) && (
          <button type="button" aria-expanded={find} onClick={() => (find ? (setFind(false), setQ(""), setWay(""), setFrom("")) : setFind(true))} className="min-h-[32px] cursor-pointer text-[12px] text-ink-faint underline hover:text-ink">
            {find ? "Close search" : "Search"}
          </button>
        )}
      </div>
      {find && (
      <div className="flex flex-wrap items-center gap-2">
        <span className="studio-seg" style={{ display: "inline-flex" }} role="group" aria-label="Which way it went">
          {(["", "fleet", "agent", "chat"] as const).map((w) => (
            <button key={w || "all"} type="button" aria-pressed={way === w} onClick={() => setWay(w)}>
              {w ? WAY[w].l : "All"}
            </button>
          ))}
        </span>
        <select value={from} onChange={(e) => setFrom(e.target.value as typeof from)} aria-label="Asked from" title="Where it was asked" className="h-8 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink">
          {([["", "Without Claude’s"], ["any", "Asked anywhere"], ["hub", "In the Hub"], ["telegram", "On Telegram"], ["jarvis", "To JARVIS"], ["connector", "Through Claude"], ["hermes", "Through Hermes"]] as const).map(([v, l]) => (
            <option key={v || "mine"} value={v} style={{ background: "var(--color-panel)" }}>
              {l}
            </option>
          ))}
        </select>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search questions and answers"
          aria-label="Search the Hub's history"
          autoFocus
          className="h-8 w-full min-w-0 rounded-lg border border-line bg-transparent px-2.5 text-[12px] text-ink outline-none placeholder:text-ink-faint focus:border-[color:var(--ac-violet)] sm:w-56"
        />
      </div>
      )}
      {(find || !short) && machines.some((m) => !m.ok) && (
        <p className="text-[11px] text-ink-faint" title="Each machine keeps the questions asked on it; they are read over your local network when you look">
          Not included: {machines.filter((m) => !m.ok).map((m) => `${m.machine} (${m.why ?? "no answer"})`).join(", ")}
        </p>
      )}
      {err && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{err}</p>}
      {entries === null && <p className="text-[12px] text-ink-faint">Loading…</p>}
      {entries && !shown.length && <p className="text-[12px] text-ink-faint">{q || way || from ? "Nothing matches." : claude > 0 ? "You haven't asked anything yet." : "Nothing asked yet. From now on, every question you ask here, on Telegram, to JARVIS or through Claude is kept, on whichever machine answered it, and listed here from all your machines. Questions from before 10 Dec weren't saved."}</p>}
      <div className="flex flex-col">
        {shown.map((e) => {
          const isOpen = open === key(e);
          const elsewhere = machines.filter((m) => m.ok).length > 1 && e.machine ? e.machine : "";
          return (
            <div key={key(e)} className="border-t border-line first:border-t-0">
              <button type="button" onClick={() => setOpen(isOpen ? null : key(e))} aria-expanded={isOpen} className="flex w-full cursor-pointer items-start gap-2.5 py-2 text-left hover:bg-white/[0.03]">
                <span className="w-9 shrink-0 pt-0.5 text-right font-mono text-[11px] text-ink-faint" title={new Date(e.at).toLocaleString()}>
                  {ago(e.at)}
                </span>
                <span className="shrink-0 rounded-full border px-1.5 text-[10px] font-semibold leading-5" style={{ color: chip(e).c, borderColor: `color-mix(in srgb, ${chip(e).c} 45%, transparent)` }} title={e.channel ? `Asked through ${CHANNEL_NAME[e.channel]}` : `Asked in the Hub, went to ${WAY[e.route].l}`}>
                  {chip(e).l}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-[13px] font-semibold text-ink ${isOpen ? "whitespace-pre-wrap" : "truncate"}`}>{e.q}</span>
                  {!isOpen && (
                    <span className="block truncate text-[12px] text-ink-dim">
                      {elsewhere && <span className="text-ink-faint">{elsewhere} · </span>}
                      {entryLine(e)}
                    </span>
                  )}
                </span>
              </button>
              {isOpen && (
                <div className="flex flex-col gap-2 pb-3 pl-[5.5rem] pr-1">
                  {(e.via || elsewhere) && <p className="text-[11px] text-ink-faint">{elsewhere ? `Kept on ${elsewhere} · ` : ""}{e.via}{e.channel ? ` · asked through ${CHANNEL_NAME[e.channel]}` : ""}{e.web ? " · asked through the web front" : ""}</p>}
                  {e.answer && !(e.job && !ENDED.includes(e.job.status)) && (
                    <div className="text-[13px] leading-6 text-ink">
                      <Markdown>{e.answer}</Markdown>
                    </div>
                  )}
                  {e.card && (
                    <div className="rounded-lg border px-3 py-2" style={{ borderColor: "color-mix(in srgb, var(--ac-amber) 45%, transparent)" }}>
                      <p className="whitespace-pre-wrap text-[12px] text-ink-dim">{e.card.text}</p>
                      <p className="pt-1 text-[12px] font-semibold" style={{ color: e.card.state === "done" ? "var(--ac-lime)" : "var(--color-ink-faint)" }}>
                        {e.card.state === "done" ? "Done." : e.card.state ? e.card.state : "Not answered here. Fleet → Remote actions shows what ran."}
                      </p>
                    </div>
                  )}
                  {e.job && (
                    <p className="text-[12px] text-ink-faint">
                      {e.job.status === "done" ? "Finished" : ENDED.includes(e.job.status) ? "Stopped" : `${e.job.status}…`} on {e.job.machine}
                      {e.job.key && (
                        <>
                          {" · "}
                          <Link href={sessionHref(e.job.key)} className="underline">
                            open the session
                          </Link>
                        </>
                      )}
                    </p>
                  )}
                  {e.group && (
                    <div className="flex flex-col gap-1">
                      {e.group.items.map((it) => (
                        <p key={it.jobId} className="text-[12px] leading-5">
                          <b className="text-ink">{it.machine}</b> <span className="text-ink-dim">{it.text ? it.text.replace(/\s+/g, " ").slice(0, 400) : it.status}</span>
                          {it.key && (
                            <>
                              {" · "}
                              <Link href={sessionHref(it.key)} className="text-[11px] text-ink-faint underline">
                                thread
                              </Link>
                            </>
                          )}
                        </p>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button type="button" onClick={() => onContinue(e)} className="cursor-pointer rounded-lg px-3 py-1 text-[12px] font-semibold text-white" style={{ background: "var(--ac-violet)" }} title="Put this question and answer back into the conversation above, so you can follow up on it">
                      Continue from here
                    </button>
                    <button type="button" onClick={() => onAskAgain(e.q)} className="cursor-pointer rounded-lg border border-line px-3 py-1 text-[12px] text-ink-dim" title="Put the question back in the box; nothing is sent until you press Send">
                      Ask again
                    </button>
                    <button type="button" onClick={() => void forget(e)} className="cursor-pointer rounded-lg border border-line px-3 py-1 text-[12px] text-ink-faint">
                      Forget
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {short && (
        <button type="button" onClick={() => setAll(true)} className="cursor-pointer self-start text-[12px] text-ink-faint underline">
          Show {found.length - few} more
        </button>
      )}
      {!short && !more && older > 0 && !q && !way && (!from || from === "any") && (
        <button type="button" onClick={() => setMore(true)} className="cursor-pointer self-start text-[12px] text-ink-faint underline">
          Show older ({older} more)
        </button>
      )}
      {!from && !q.trim() && claude > 0 && (
        <button type="button" onClick={() => { setFind(true); setFrom("connector"); }} className="cursor-pointer self-start text-left text-[12px] text-ink-faint">
          {claude} asked through Claude {claude === 1 ? "isn’t" : "aren’t"} listed here. <span className="underline">Show {claude === 1 ? "it" : "them"}</span>
        </button>
      )}
    </div>
  );
}
