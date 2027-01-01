"use client";

import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { AutopilotRun, AutopilotView } from "@/lib/autopilot";
import { pilotSaid, pilotStory } from "@/lib/autopilotViewRules";
import type { TestItem, TestStatus } from "@/lib/autopilotRules";
import { ago } from "../hub/common";
import type { Going } from "@/lib/keepGoingRules";
import { HowFar, HowLong, HowMuch, KEEP_FIRST, StaysYours } from "../hub/KeepGoing";
import { SmallButton } from "../hub/SessionPanel";
import { codeGet, codePost, type Place } from "./api";
import WriteBox, { CameBack } from "@/components/ui/WriteBox";
import FewFirst from "@/components/ui/FewFirst";
import FoldPanel from "@/components/ui/FoldPanel";
import HowItWorks from "@/components/ui/HowItWorks";
import { useWords } from "@/components/ui/useWords";

/**
 * Autopilot (rule 155): give the session a goal and it carries on by itself ("What's next?", "Make it better",
 * "Keep going", "fix the failing check") until the goal is met, it needs you, or a cap is reached; or until you stop it
 * (rule 276). Its list of things to test grows as it goes. Everything runs on the machine that has the project
 * (/api/code autopilot ops). Folded unless a run goes on or waits for the owner (rule 347).
 */

const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-xs text-ink outline-none focus:border-[var(--page-accent)]";
const STATE: Record<AutopilotRun["state"], { label: string; color: string }> = {
  running: { label: "running", color: ACCENTS.lime.base },
  held: { label: "held: fleet paused", color: ACCENTS.amber.base },
  done: { label: "done", color: ACCENTS.lime.base },
  "needs-you": { label: "needs you", color: ACCENTS.amber.base },
  stopped: { label: "stopped", color: "var(--color-ink-faint)" },
};
const TEST_LABEL: Record<TestStatus, string> = { open: "to test", passed: "passed", failed: "failed", "needs-you": "needs you" };
const TEST_COLOR: Record<TestStatus, string> = { open: "var(--color-ink-faint)", passed: ACCENTS.lime.base, failed: ACCENTS.rose.base, "needs-you": ACCENTS.amber.base };

export function AutopilotPanel({ place, sessionKey, sessionTitle, canChange, whyNot, refreshKey }: { place: Place; sessionKey?: string; sessionTitle?: string; canChange: boolean; whyNot?: string; refreshKey?: string }) {
  const [v, setV] = useState<AutopilotView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [goal, setGoal, cameBack] = useWords(`autopilot-goal:${place.host ?? ""}|${place.folder}`);
  const [done, setDone] = useState("");
  const [turns, setTurns] = useState(30);
  const [hours, setHours] = useState(4);
  const [until, setUntil] = useState(false);
  const [level, setLevel] = useState<Going>("pc");
  const [keep, setKeep] = useState(KEEP_FIRST);
  const [auto, setAuto] = useState(true);
  const [branch, setBranch] = useState(true);
  const [useOpen, setUseOpen] = useState(true);
  const [newTest, setNewTest] = useState("");
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");

  const load = useCallback(async () => {
    try {
      setV(await codeGet<AutopilotView>("autopilot", place));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [place]);
  useEffect(() => {
    setV(null);
    setMsg(null);
  }, [load]);
  // the files changed: a turn may have ended. What it says stays until the new answer is there
  useEffect(() => void load(), [load, refreshKey]);
  const liveRun = v?.run && (v.run.state === "running" || v.run.state === "held") ? v.run : null;
  useEffect(() => {
    if (!liveRun) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [liveRun, load]);

  const post = async (k: string, op: string, body: Record<string, unknown>) => {
    setBusy(k);
    setMsg(null);
    try {
      const r = await codePost<{ reply?: string }>(op, place, body);
      setMsg({ ok: true, text: r.reply ?? "Done." });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setBusy(null);
      void load();
    }
  };

  if (err || !v)
    return (
      <FoldPanel key="off" title="Autopilot" says={err ? "couldn't be read" : "…"} always>
        <p className="px-4 py-3 text-xs" style={err ? { color: ACCENTS.rose.base } : undefined}>
          {!err ? "Reading Autopilot…" : /unknown (op|action)|older version/i.test(err) ? `${place.label} runs an older version without Autopilot. Update it first (Fleet → Versions).` : err}
        </p>
      </FoldPanel>
    );
  const run = v.run;
  const stands = run && (liveRun || run.state === "needs-you");
  const forever = until && Boolean(v.can?.includes("until")); // an older machine would take it for thirty turns
  const kept = (run?.forMe ?? []).filter((x) => !x.done);

  const testRow = (t: TestItem) => (
    <li key={t.id} className="flex flex-col gap-1 border-t border-line py-1.5 first:border-t-0">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 font-mono text-[9px] uppercase" style={{ color: TEST_COLOR[t.status] }}>{TEST_LABEL[t.status]}</span>
        <span className="min-w-0 flex-1 text-[11px] leading-4 text-ink">{t.text}</span>
      </div>
      {t.note && <p className="pl-12 text-[10px] text-ink-faint">{t.by ? `${t.by}: ` : ""}{t.note}</p>}
      {canChange && (
        <div className="flex flex-wrap gap-1 pl-12">
          {t.status !== "passed" && <SmallButton onClick={() => void post(`t:${t.id}`, "autopilot-test", { id: t.id, status: "passed" })}>Passed</SmallButton>}
          {t.status !== "failed" && <SmallButton onClick={() => { setNoteFor(t.id); setNoteText(""); }}>Failed…</SmallButton>}
          {t.status !== "open" && <SmallButton onClick={() => void post(`t:${t.id}`, "autopilot-test", { id: t.id, status: "open" })}>Reopen</SmallButton>}
        </div>
      )}
      {noteFor === t.id && (
        <div className="flex gap-1 pl-12">
          <input value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="What went wrong (sent to the session to fix)" aria-label="What went wrong" className={input} />
          <SmallButton accent onClick={() => void post(`t:${t.id}`, "autopilot-test", { id: t.id, status: "failed", note: noteText }).then(() => setNoteFor(null))}>Save</SmallButton>
        </div>
      )}
    </li>
  );

  const tests = run?.tests ?? [];
  const got = run ? pilotStory({ did: run.did ?? [], log: [], sofar: liveRun ? v.sofar : undefined }) : [];
  const open = tests.filter((t) => t.status === "open" || t.status === "failed" || t.status === "needs-you");
  const closed = tests.filter((t) => t.status === "passed");

  return (
    <FoldPanel key={stands ? "on" : "off"} title="Autopilot" says={liveRun ? `on, turn ${liveRun.turns}` : run?.state === "needs-you" ? "needs you" : "off"} always start={Boolean(stands)}>
    <div className="flex flex-col gap-2 px-4 py-3">
      {run && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-line px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase" style={{ color: STATE[run.state].color }}>{run.state === "held" && run.rest ? (run.rest.kind === "you" ? "waits for you" : "resting") : STATE[run.state].label}</span>
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink" title={run.goal}>{run.goal || "Carrying on with this session's work"}</span>
          </div>
          <p className="font-mono text-[10px] text-ink-faint">
            {[run.until ? `turn ${run.turns}` : `turn ${run.turns} of ${run.maxTurns}`, `started ${ago(run.startedAt)} ago`, run.until ? `until you stop it, ${run.until.live ? "live too" : "on its PC"}${run.until.keep ? `, leaves you ${run.until.keep}% of the plan` : ""}` : `stops by ${run.maxHours} h`, run.branch ? `branch ${run.branch}` : "", run.permitAuto ? "runs commands" : "edits only"].filter(Boolean).join(" · ")}
          </p>
          {v.now && liveRun && <p className="text-[11px] text-ink-dim">{v.now}</p>}
          {liveRun && v.sofar && <p className="break-words text-[11px] leading-4 text-ink">{pilotSaid({ state: liveRun.state, sofar: v.sofar }, Date.now())}</p>}
          {liveRun?.rest && <p className="text-[11px]" style={{ color: liveRun.rest.kind === "you" ? ACCENTS.amber.base : "var(--color-ink-dim)" }}>{liveRun.rest.why}</p>}
          {liveRun && kept.length > 0 && (
            <p className="text-[12px]" style={{ color: ACCENTS.amber.base }}>
              It keeps {counted(kept.length, "question")} for you: <a href="/inbox" className="underline">answer in the Inbox</a>
            </p>
          )}
          {run.why && !liveRun && <p className="text-[11px]" style={{ color: run.state === "needs-you" ? ACCENTS.amber.base : "var(--color-ink-dim)" }}>{run.why}</p>}
          {got.length > 0 && (
            <details open={!liveRun}>
              <summary className="cursor-pointer text-[10px] text-ink-faint">What it got done ({got.length})</summary>
              <ul className="mt-1 flex flex-col gap-1">
                {got.map((l, i) => (
                  <li key={i} className="break-words text-[11px] leading-4 text-ink">
                    <span className="text-ink-faint">{ago(l.at)}</span> {l.text}
                    {l.steps?.map((s, j) => (
                      <span key={j} className="block pl-3 text-ink-dim">· {s}</span>
                    ))}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {run.log.length > 0 && (
            <details>
              <summary className="cursor-pointer text-[10px] text-ink-faint">Its log ({run.log.length})</summary>
              <ul className="mt-1 flex flex-col gap-0.5">
                {run.log.slice(-12).reverse().map((l, i) => (
                  <li key={i} className="font-mono text-[10px] text-ink-dim">{ago(l.at)} · {l.text}</li>
                ))}
              </ul>
            </details>
          )}
          {liveRun && canChange && (
            <div className="flex flex-wrap gap-1.5">
              <SmallButton onClick={() => void post("stop", "autopilot-stop", {})} title="The turn already running finishes; nothing new is sent">{busy === "stop" ? "Stopping…" : "Stop after this turn"}</SmallButton>
              <SmallButton onClick={() => void post("stopnow", "autopilot-stop", { now: true })}>Stop now</SmallButton>
            </div>
          )}
        </div>
      )}

      {run && (
        <div className="flex flex-col gap-1">
          <p className="text-[11px] font-semibold text-ink">
            To test <span className="font-normal text-ink-faint">{open.length ? `${open.length} open` : "nothing open"}{closed.length ? ` · ${closed.length} passed` : ""}</span>{" "}
            <a href="/tester" className="font-normal text-ink-faint underline">the tester checks these when Autopilot stops</a>
          </p>
          {open.length > 0 && (
            <ul key={place.folder} className="flex flex-col">
              <FewFirst of={open} few={3} draw={testRow} />
            </ul>
          )}
          {closed.length > 0 && (
            <details>
              <summary className="cursor-pointer text-[10px] text-ink-faint">Passed ({closed.length})</summary>
              <ul className="flex flex-col">
                <FewFirst of={closed} few={8} draw={testRow} />
              </ul>
            </details>
          )}
          {canChange && (
            <div className="wb-row">
              <input value={newTest} onChange={(e) => setNewTest(e.target.value)} placeholder="Add something to test" aria-label="Add something to test" className={input} />
              <SmallButton onClick={() => newTest.trim() && void post("addtest", "autopilot-test", { text: newTest }).then((ok) => ok && setNewTest(""))}>Add</SmallButton>
            </div>
          )}
        </div>
      )}

      {!liveRun && canChange && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-line px-3 py-2">
          <p className="text-[12px] leading-5 text-ink-dim">Give a session a goal and it keeps going by itself.</p>
          <HowItWorks>It asks &quot;what&apos;s next?&quot;, improves its work, fixes failing checks and lists what to test. It stops when the goal is met, it needs you, or it reaches its limits, and tells you on the Board and your phone. It never pushes, deploys or merges, unless you let it go on until you stop it and choose Live too.</HowItWorks>
          <WriteBox value={goal} onText={setGoal} rows={3} placeholder="The goal, e.g. Add CSV export to the reports page, with tests" aria-label="Autopilot goal" className={input} />
          <CameBack at={cameBack} clear={() => setGoal("")} />
          <input value={done} onChange={(e) => setDone(e.target.value)} placeholder="Done means… (optional), e.g. all tests pass and the button works on mobile" aria-label="Definition of done" className={input} />
          {v.can?.includes("until") && <HowLong until={until} onPick={setUntil} goal />}
          {forever && <HowFar now={level} onPick={(l) => { setLevel(l); setBranch(l !== "live"); /* what goes live is the main line */ }} />}
          {forever && v.can?.includes("keep") && <HowMuch sessionKey={useOpen ? sessionKey : undefined} tool={useOpen && sessionKey ? undefined : "claude"} keep={keep} onPick={setKeep} />}
          {forever && <StaysYours level={level} until />}
          {!forever && <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-dim">
            <label className="flex items-center gap-1">
              at most <input type="number" min={1} max={90} value={turns} onChange={(e) => setTurns(Number(e.target.value))} className="w-14 rounded-md border border-line bg-transparent px-1 py-0.5 text-xs text-ink" aria-label="Most turns" /> turns
            </label>
            <label className="flex items-center gap-1">
              or <input type="number" min={0.25} max={24} step={0.25} value={hours} onChange={(e) => setHours(Number(e.target.value))} className="w-14 rounded-md border border-line bg-transparent px-1 py-0.5 text-xs text-ink" aria-label="Most hours" /> hours
            </label>
          </div>}
          {sessionKey && (
            <label className="flex items-center gap-1.5 text-[11px] text-ink-dim">
              <input type="checkbox" checked={useOpen} onChange={(e) => setUseOpen(e.target.checked)} /> Continue {sessionTitle ? `“${sessionTitle.slice(0, 50)}”` : "the open session"} (untick for a new session)
            </label>
          )}
          <label className="flex items-center gap-1.5 text-[11px] text-ink-dim">
            <input type="checkbox" checked={branch} onChange={(e) => setBranch(e.target.checked)} /> Work on its own branch (from the main line, it starts autopilot/…)
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-ink-dim" title={v.canAuto ? "Claude's auto mode: its own safety check judges each command" : "This machine doesn't let sessions run commands by themselves (Fleet → Sharing → Coding sessions)"}>
            <input type="checkbox" checked={auto && v.canAuto} disabled={!v.canAuto} onChange={(e) => setAuto(e.target.checked)} /> Let it run commands by itself (tests, builds){v.canAuto ? "" : ": off on this machine"}
          </label>
          <div>
            <SmallButton accent disabled={goal.trim().length < 8 || busy === "start"} onClick={() => void post("start", "autopilot-start", { goal, done, ...(forever ? { until: true, live: level === "live", ...(v.can?.includes("keep") && !(useOpen && sessionKey?.startsWith("glm:")) ? { keep } : {}) } : { maxTurns: turns, maxHours: hours }), permitAuto: auto && v.canAuto, branch, ...(sessionKey && useOpen ? { key: sessionKey } : {}) }).then((ok) => ok && setGoal(""))}>
              {busy === "start" ? "Starting…" : "Start Autopilot"}
            </SmallButton>
          </div>
        </div>
      )}
      {!canChange && whyNot && <p className="text-[11px] text-ink-faint">{whyNot}</p>}
      {msg && <p className="text-xs" style={{ color: msg.ok ? "var(--color-ink-dim)" : ACCENTS.rose.base }}>{msg.text}</p>}
      {v.earlier.length > 0 && (
        <details>
          <summary className="cursor-pointer text-[10px] text-ink-faint">Earlier runs ({v.earlier.length})</summary>
          <ul className="mt-1 flex flex-col gap-0.5">
            {v.earlier.map((r) => (
              <li key={r.id} className="text-[10px] text-ink-dim">
                <span style={{ color: STATE[r.state].color }}>{STATE[r.state].label}</span> · {counted(r.turns, "turn")} · {ago(r.startedAt)} ago · {r.goal.slice(0, 80) || "a session's own work"}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
    </FoldPanel>
  );
}
