"use client";

// Reports → Project reports (rule 183): a Word "What changed" report per project, written on demand or by schedule.
import { useCallback, useEffect, useState } from "react";
import { counted } from "@/lib/countWords";
import { hourText } from "@/lib/hourWords";
import Panel from "./ui/Panel";
import HowItWorks from "./ui/HowItWorks";
import { Adder } from "./settings/SetRow";
import Markdown from "./Markdown";
import { ofNet } from "@/lib/pageNet";

interface ProjectInfo { key: string; name: string; alias?: string; repo?: string; client?: string; lastActive?: number; sessions90: number; leftOut?: string }
interface Entry { id: string; key: string; project: string; kind: string; label: string; at: number; state: "running" | "done" | "failed" | "empty" | "same" | "small"; note?: string; by: "schedule" | "you"; where?: string; file?: string; commits?: number; sessions?: number; error?: string; host?: string; hostLabel?: string; emailedAt?: number; emailError?: string; emailTries?: number }
interface Settings { kinds: { daily: boolean; weekly: boolean; monthly: boolean }; hour: number; skip: string[]; perDay: number; once?: boolean; email: { on: boolean; extra: string[]; mode: "digest" | "each" } }

type Kind = "daily" | "weekly" | "monthly" | "custom";
const KIND_LABEL: Record<Kind, string> = { daily: "Yesterday", weekly: "Last week", monthly: "Last month", custom: "Dates" };
const SCHEDULE_LABEL: Record<"daily" | "weekly" | "monthly", string> = { daily: "Daily (yesterday)", weekly: "Weekly (Monday to Sunday)", monthly: "Monthly" };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The address of a report's file: on another machine (the Work home writes the scheduled ones), through this one. */
const fileUrl = (e: { id: string; host?: string }, fmt: "docx" | "md") => ofNet(`/api/project-reports?file=${encodeURIComponent(e.id)}&fmt=${fmt}${e.host ? `&host=${encodeURIComponent(e.host)}` : ""}`);
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** "the nightly copy of the notes, 10 test folders" (their names are in the line's tooltip and the Project list). */
function leftOutLine(projects: ProjectInfo[]): string {
  const tests = projects.filter((p) => p.leftOut === "a test folder").length;
  const others = [...new Set(projects.map((p) => p.leftOut).filter((w): w is string => !!w && w !== "a test folder"))];
  return [...others, ...(tests ? [tests === 1 ? "a test folder" : `${tests} test folders`] : [])].join(", ");
}

/** how many reports stand there before "Show older", and how many come with each press (rule 357: eight were two phone screens) */
const FEW = 4;
const MORE = 12;

export default function ProjectReportsPanel() {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [recent, setRecent] = useState<Entry[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [project, setProject] = useState("");
  const [kind, setKind] = useState<Kind>("weekly");
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 6 * 86_400_000)));
  const [to, setTo] = useState(() => ymd(new Date()));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [refused, setRefused] = useState(""); // said beside the button that was pressed
  const [reading, setReading] = useState<{ id: string; text: string } | null>(null);
  const [extraText, setExtraText] = useState<string | null>(null);
  const [mailing, setMailing] = useState("");
  const [digest, setDigest] = useState<{ day?: string; sentAt?: number; error?: string; count?: number } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [upTo, setUpTo] = useState(FEW);
  const [asked, setAsked] = useState(0); // how many were asked for here: the form closes again

  const load = useCallback(async () => {
    try {
      const j = (await (await fetch("/api/project-reports")).json()) as { projects?: ProjectInfo[]; recent?: Entry[]; settings?: Settings };
      setProjects(j.projects ?? []);
      setRecent(j.recent ?? []);
      if (j.settings) setSettings(j.settings);
      setDigest((j as { digest?: { day?: string; sentAt?: number; error?: string; count?: number } }).digest ?? null);
      setProject((p) => p || j.projects?.[0]?.key || "");
    } catch {
      /* shown as an empty list */
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // a link from the Board or the Inbox: /reports?report=<id>[&host=<machine>] opens that report
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("report");
    if (!id) return;
    const host = q.get("host") ?? undefined;
    void read({ id, host });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While a report is being written, look again every 10 seconds.
  const emailIt = async (e: Entry) => {
    setMailing(e.id);
    try {
      const j = (await (await fetch("/api/project-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "email", id: e.id }) })).json()) as { ok?: boolean; error?: string };
      setMsg(j.ok ? `Emailed: ${e.project}, ${e.label}.` : j.error ?? "Not sent.");
      await load();
    } finally {
      setMailing("");
    }
  };
  const running = recent.some((e) => e.state === "running");
  // rule 268: a period with nothing to tell, or nothing new, is one folded line instead of a row of its own
  const without = (e: Entry) => e.by === "schedule" && (e.state === "empty" || e.state === "same" || e.state === "small");
  const every = recent.filter((e) => !without(e));
  // rule 289: the newest few, and always the one that is being read
  const listed = every.length <= upTo + 1 ? every : every.filter((e, i) => i < upTo || e.id === reading?.id || e.state === "running");
  const older = every.length - listed.length;
  const left = recent.filter(without);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [running, load]);

  const run = async () => {
    if (!project) return;
    setBusy(true);
    setMsg("");
    setRefused("");
    try {
      const body = { action: "run", project, kind, ...(kind === "custom" ? { from, to } : {}) };
      const res = await fetch("/api/project-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = (await res.json()) as { id?: string; error?: string };
      if (j.id) {
        setMsg("Writing it now. It takes a minute or two and appears here.");
        setAsked((n) => n + 1);
      } else setRefused(j.error ?? "It couldn't start.");
      await load();
    } catch (e) {
      setRefused((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async (patch: Partial<Settings>) => {
    if (!settings) return;
    setSettings({ ...settings, ...patch });
    try {
      const j = (await (await fetch("/api/project-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "settings", ...patch }) })).json()) as { settings?: Settings };
      if (j.settings) setSettings(j.settings);
    } catch {
      void load();
    }
  };

  const read = async (e: { id: string; host?: string }) => {
    if (reading?.id === e.id) return setReading(null);
    try {
      const res = await fetch(fileUrl(e, "md"));
      if (!res.ok) throw new Error("That report couldn't be read from its machine just now.");
      setReading({ id: e.id, text: await res.text() });
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const shown = (p: ProjectInfo) => `${p.alias && p.alias !== p.name ? `${p.alias} (${p.name})` : p.name}${p.client ? ` · ${p.client}` : ""}`;

  return (
    <Panel title="Project reports">
      <div className="flex flex-col gap-4 p-4">
        {msg && <p className="text-xs text-ink-dim">{msg}</p>}

        {reading && loaded && !recent.some((e) => e.id === reading.id) && (
          <div className="max-h-[70vh] overflow-auto rounded-md border border-line p-3 text-sm">
            <Markdown>{reading.text}</Markdown>
          </div>
        )}

        <div>
          {!listed.length ? (
            <p className="text-xs text-ink-faint">{loaded ? "None yet. Write one below, or let the schedule make them." : "Loading…"}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
              {listed.map((e) => (
                <li key={e.id} className="flex flex-col gap-1 px-3 py-2">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 flex-1 text-sm text-ink [overflow-wrap:anywhere]">
                      <span className="font-semibold">{e.project}</span> <span className="text-ink-dim">{e.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[11px]">
                      {e.state === "done" && (
                        <>
                          <a href={fileUrl(e, "docx")} className="rounded-md border border-line px-2 py-0.5 hover:bg-white/[0.06]" style={{ color: "var(--page-accent, var(--ac-violet))" }}>
                            Word
                          </a>
                          <button type="button" onClick={() => void read(e)} className="cursor-pointer rounded-md border border-line px-2 py-0.5 text-ink-dim hover:bg-white/[0.06]">
                            {reading?.id === e.id ? "Close" : "Read"}
                          </button>
                        </>
                      )}
                      {e.state === "running" && <span className="text-ink-dim">Writing…</span>}
                      {e.state === "failed" && <span style={{ color: "var(--ac-rose)" }}>Didn&apos;t finish</span>}
                    </span>
                  </div>
                  <span className="text-[11px] leading-4 text-ink-faint" title={[e.where && `In Project outputs: ${e.where}`, e.hostLabel && `written on ${e.hostLabel}`].filter(Boolean).join(", ") || undefined}>
                    {[
                      when(e.at),
                      e.by === "you" && "you asked for it",
                      e.state === "empty" && "nothing happened in this period",
                      e.commits ? counted(e.commits, "commit") : "",
                      e.sessions ? counted(e.sessions, "session") : "",
                      e.state === "failed" && e.error,
                      e.emailedAt ? `emailed ${when(e.emailedAt)}` : e.state === "done" && e.emailError ? `not emailed yet: ${e.emailError}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {e.state === "done" && !e.host && settings?.email.on && (
                      <>
                        {" · "}
                        <button type="button" disabled={mailing === e.id} onClick={() => void emailIt(e)} className="cursor-pointer underline hover:text-ink disabled:opacity-50">
                          {mailing === e.id ? "sending…" : e.emailedAt ? "email it again" : "email it"}
                        </button>
                      </>
                    )}
                  </span>
                  {reading?.id === e.id && (
                    <div className="mt-2 max-h-[70vh] overflow-auto rounded-md border border-line p-3 text-sm">
                      <Markdown>{reading.text}</Markdown>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {older > 0 && (
            <button type="button" onClick={() => setUpTo((n) => (older > MORE + 1 ? n + MORE : Infinity))} className="mt-1 min-h-[32px] cursor-pointer text-[12px] text-ink-faint underline hover:text-ink">
              Show {older > MORE + 1 ? `${MORE} older of ${older}` : `${older} older`}
            </button>
          )}
          {left.length > 0 && (
            <details className="mt-2 rounded-lg border border-line px-3 py-2">
              <summary className="cursor-pointer text-xs text-ink-dim">
                {left.length} without a report of {left.length === 1 ? "its" : "their"} own: {[["same", "already told"], ["small", "only notes or setup"], ["empty", "no work"]].map(([s, say]) => [left.filter((e) => e.state === s).length, say] as const).filter(([n]) => n > 0).map(([n, say]) => `${n} ${say}`).join(", ")}
              </summary>
              <ul className="mt-2 flex flex-col gap-1.5 text-xs leading-5 text-ink-dim">
                {left.map((e) => (
                  <li key={e.id}>
                    <span className="font-semibold text-ink">{e.project}</span> · {e.label}: {e.state === "empty" ? "nothing happened." : e.note}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-ink-faint">You can still write any of them below.</p>
            </details>
          )}
        </div>

        <Adder label="Write a report now" done={asked}>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-0 flex-col gap-1 text-[11px] text-ink-faint">
              Project
              <select value={project} onChange={(e) => setProject(e.target.value)} className="max-w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-sm text-ink" disabled={!projects.length}>
                {!projects.length && <option value="">{loaded ? "No projects found" : "Loading…"}</option>}
                {projects.map((p) => (
                  <option key={p.key} value={p.key}>
                    {shown(p)}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex min-w-0 flex-col gap-1 text-[11px] text-ink-faint">
              Period
              <span className="seg-row">
                <span className="studio-seg" role="group" aria-label="Period">
                  {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                    <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                      {KIND_LABEL[k]}
                    </button>
                  ))}
                </span>
              </span>
            </div>
            {kind === "custom" && (
              <span className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-ink-faint">
                  From
                  <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink" />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-ink-faint">
                  To
                  <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink" />
                </label>
              </span>
            )}
            <button
              type="button"
              onClick={run}
              disabled={busy || !project}
              className="cursor-pointer rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors hover:bg-white/[0.06] disabled:opacity-40"
              style={{ borderColor: "var(--page-accent, var(--ac-violet))", color: "var(--page-accent, var(--ac-violet))" }}
            >
              {busy ? "Starting…" : "Write report"}
            </button>
          </div>
          {refused && (
            <p role="alert" className="mt-2 text-[12.5px] text-neon-rose">
              {refused}
            </p>
          )}
        </Adder>

        {settings && (
          <details className="rounded-lg border border-line px-3 py-2">
            <summary className="cursor-pointer text-xs font-semibold text-ink">Schedule</summary>
            <div className="mt-3 flex flex-col gap-3 text-xs text-ink-dim">
              <p>
                One machine writes the scheduled reports: the Work home (else the master), after the hour below, for every project that had work in the period. The fleet pause holds them. At most {settings.perDay} a day.
              </p>
              <div className="flex flex-wrap gap-4">
                {(Object.keys(SCHEDULE_LABEL) as ("daily" | "weekly" | "monthly")[]).map((k) => (
                  <label key={k} className="flex items-center gap-2">
                    <input type="checkbox" checked={settings.kinds[k]} onChange={(e) => void save({ kinds: { ...settings.kinds, [k]: e.target.checked } })} />
                    {SCHEDULE_LABEL[k]}
                  </label>
                ))}
              </div>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5" checked={settings.once !== false} onChange={(e) => void save({ once: e.target.checked })} />
                <span className="min-w-0">
                  One change, one report. Copies of the same code, a few changed notes or setup files, and a week that one daily report already told get a line in the email instead of a report of their own.
                </span>
              </label>
              <label className="flex items-center gap-2">
                Write them after
                <select value={settings.hour} onChange={(e) => void save({ hour: Number(e.target.value) })} className="rounded-md border border-line bg-transparent px-2 py-1 text-ink">
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourText(h)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-col gap-2 rounded-md border border-line p-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={settings.email.on} onChange={(e) => void save({ email: { ...settings.email, on: e.target.checked } })} />
                  Email the reports
                </label>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="mailmode" checked={settings.email.mode === "digest"} onChange={() => void save({ email: { ...settings.email, mode: "digest" } })} />
                    One email a day: a summary of each report, every Word file attached
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="mailmode" checked={settings.email.mode === "each"} onChange={() => void save({ email: { ...settings.email, mode: "each" } })} />
                    One email per report, formatted, its Word file attached
                  </label>
                </div>
                <p>
                  It goes from your usual sender (Email &rarr; Mailboxes &amp; settings) to that same mailbox, and to the addresses below. The daily email goes once the day&apos;s scheduled reports are written (by 18:00 at the latest). With no mailbox connected yet, reports wait for up to 3 days and go out once one is.
                  {digest?.sentAt ? ` Last daily email: ${when(digest.sentAt)}, ${digest.count ?? 0} report${digest.count === 1 ? "" : "s"}.` : ""}
                  {digest?.error ? ` Last try: ${digest.error}` : ""}
                </p>
                {settings.email.mode === "digest" && (
                  <div>
                    <button
                      type="button"
                      disabled={mailing === "digest"}
                      onClick={async () => {
                        setMailing("digest");
                        try {
                          const j = (await (await fetch("/api/project-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "digest" }) })).json()) as { ok?: boolean; count?: number; error?: string };
                          setMsg(j.ok ? (j.count ? `Sent: ${j.count} report${j.count === 1 ? "" : "s"} in one email.` : "Nothing waiting to send.") : j.error ?? "Not sent.");
                          await load();
                        } finally {
                          setMailing("");
                        }
                      }}
                      className="cursor-pointer rounded-md border border-line px-2 py-1 text-ink hover:bg-white/[0.06] disabled:opacity-50"
                    >
                      {mailing === "digest" ? "Sending…" : "Send what's waiting now"}
                    </button>
                  </div>
                )}
                <label className="flex flex-col gap-1">
                  Also send to (up to 10 addresses, separated by commas)
                  <span className="flex flex-wrap gap-2">
                    <input
                      value={extraText ?? settings.email.extra.join(", ")}
                      onChange={(e) => setExtraText(e.target.value)}
                      className="min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 py-1 text-ink"
                      placeholder="name@example.com"
                    />
                    {extraText !== null && (
                      <button
                        type="button"
                        onClick={() => {
                          void save({ email: { ...settings.email, extra: extraText.split(/[\s,;]+/).filter(Boolean) } });
                          setExtraText(null);
                        }}
                        className="cursor-pointer rounded-md border border-line px-2 py-1 text-ink hover:bg-white/[0.06]"
                      >
                        Save
                      </button>
                    )}
                  </span>
                </label>
              </div>
              {!!projects.length && (
                <div>
                  <p className="mb-1">Projects the schedule reports on (untick to leave one out):</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {projects.filter((p) => !p.leftOut).map((p) => (
                      <label key={p.key} className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={!settings.skip.includes(p.key)}
                          onChange={(e) => void save({ skip: e.target.checked ? settings.skip.filter((s) => s !== p.key) : [...settings.skip, p.key] })}
                        />
                        <span className="truncate">{shown(p)}</span>
                      </label>
                    ))}
                  </div>
                  {projects.some((p) => p.leftOut) && (
                    <p className="mt-2 text-ink-faint" title={projects.filter((p) => p.leftOut).map((p) => p.name).join(", ")}>
                      Left out by themselves: {leftOutLine(projects)}. You can still write one here.
                    </p>
                  )}
                </div>
              )}
            </div>
          </details>
        )}
        <HowItWorks fresh={loaded && !every.length}>
          <p className="text-xs leading-5 text-ink-dim">
            A Word report of what changed in one project: the changes in plain words, what you will notice, what waits on you, and the commits and sessions behind them. Written from the project&apos;s commits on GitHub, its session notes and its Work tasks, and saved in Project outputs under the client.
          </p>
        </HowItWorks>
      </div>
    </Panel>
  );
}
