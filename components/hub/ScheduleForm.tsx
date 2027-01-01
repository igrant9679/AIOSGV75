"use client";

import { useState } from "react";
import { changed, DAYS, FREQS, whenWords, type Freq, type ScheduleChange } from "@/lib/scheduleChangeRules";
import type { Delivery } from "@/lib/schedules";
import Choices from "../ui/Choices";
import WriteBox from "../ui/WriteBox";

/** What can be changed of a schedule. `cut`: its text is longer than another machine is shown. */
export interface Changeable { title: string; freq: Freq; time: string; weekday?: number; deliver: Delivery; prompt: string; cut?: boolean }

const field = "hub-field min-h-[40px] rounded-lg border border-line bg-panel-2 px-3 text-[13px] text-ink outline-none focus:border-line-bright";

/** Rule 359: a schedule's time, its day, where its result goes and what it does, changed where it stands. */
export default function ScheduleForm({ s: now, clock, save, close }: { s: Changeable; /** "New York time", when that isn't the reader's */ clock?: string | null; /** null once it is saved, else why not */ save: (c: ScheduleChange) => Promise<string | null>; close: () => void }) {
  const [s] = useState(now); // as it was when this opened: what somebody else changes meanwhile isn't taken for a change of mine
  const [freq, setFreq] = useState<Freq>(s.freq);
  const [time, setTime] = useState(s.time);
  const [weekday, setWeekday] = useState(s.weekday ?? 1);
  const [deliver, setDeliver] = useState<Delivery>(s.deliver);
  const [prompt, setPrompt] = useState(s.prompt);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const c = changed(s, { freq, time, weekday, deliver, prompt });
  const ready = !busy && Object.keys(c).length > 0 && (freq === "hourly" || !!time) && !!prompt.trim();
  const send = async () => {
    if (!ready) return;
    setBusy(true);
    const why = await save(c);
    setBusy(false);
    if (why) setErr(why);
  };
  return (
    <form
      aria-label={`Change ${s.title}`}
      className="mt-3 flex flex-col gap-3 border-t border-line pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <div className="flex flex-wrap items-center gap-2">
        <select autoFocus value={freq} onChange={(e) => setFreq(e.target.value as Freq)} aria-label="How often" className={`${field} cursor-pointer`}>
          {FREQS.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
        </select>
        {freq === "weekly" && (
          <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} aria-label="Day" className={`${field} cursor-pointer`}>
            {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        )}
        {freq !== "hourly" && <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" className={field} />}
        <Choices label="Where its result goes" value={deliver} onPick={setDeliver} options={[{ v: "telegram", l: "To Telegram", title: "It is kept in the vault as well" }, { v: "vault", l: "Only to the vault" }]} />
      </div>
      {s.cut ? (
        <p className="text-[12px] text-ink-faint">What it does is too long to be changed from here: open this page on the machine that runs it.</p>
      ) : (
        <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
          What it does
          <WriteBox value={prompt} onText={setPrompt} rows={4} className="hub-field w-full resize-y rounded-lg border border-line bg-panel-2 px-3 py-2 text-[13px] leading-5 text-ink outline-none focus:border-line-bright" />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="submit" disabled={!ready} className="min-h-[40px] cursor-pointer rounded-lg px-4 text-[13px] font-semibold text-white disabled:cursor-default disabled:opacity-40" style={{ background: "var(--ac-violet)" }}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={close} className="min-h-[40px] cursor-pointer rounded-lg border border-line px-4 text-[13px] text-ink-dim hover:bg-white/[0.06]">Cancel</button>
        <span className="text-[12px] text-ink-faint">{freq !== "hourly" && !time ? "Give it a time." : `${whenWords({ freq, time, weekday })}${clock && freq !== "hourly" ? `, ${clock}` : ""}.`}</span>
      </div>
      {err && <p role="alert" className="text-[12px] text-neon-rose">{err}</p>}
    </form>
  );
}
