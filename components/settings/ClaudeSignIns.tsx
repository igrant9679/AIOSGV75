"use client";

import { useEffect, useRef, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { CLAUDE_SIGNIN_MINUTES, claudeFromHash, claudePageOk } from "@/lib/claudeSignInRules";
import type { ControlMachine } from "@/lib/controls";
import { KEEPS_SIGNIN, SAYS_END, SETTLED, endWords, howLong, olderThan } from "@/lib/signInRules";
import { SmallButton } from "../hub/SessionPanel";

/**
 * Rule 256, Settings → Models & settings → Claude & Codex: how each machine's Claude sign-in stands, when it ends, and
 * "Sign in again". Claude's page opens in the browser the owner is in (a phone too); the code it shows is pasted here
 * and goes to the Claude Code that waits on that machine. The approval is the owner's, at Claude.
 */
interface Job {
  id: string;
  host: string;
  action: string;
  target: string;
  status: string;
  reply?: string;
  error?: string;
  at: number;
  finishedAt?: number;
}
type Send = (body: object, what: string) => Promise<boolean>;
const isActive = (j: Job) => ["queued", "running", "sent", "waiting"].includes(j.status) && Date.now() - j.at < (CLAUDE_SIGNIN_MINUTES + 3) * 60_000;

const post = async (body: object) => (await readAnswer(fetch("/api/controls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "The sign-in")) as { error?: string; open?: string; say?: string };

export default function ClaudeSignIns({ machines, jobs, send, busy, reload }: { machines: ControlMachine[]; jobs: Job[]; send: Send; busy: string | null; reload: () => Promise<void> }) {
  // null = nothing chosen yet: a sign-in that waits for its code is then open by itself (a phone may load this page anew
  // after the owner was away at Claude's)
  const [open, setOpen] = useState<string | null>(null);
  const pending = jobs.find((j) => j.action === "claude-signin" && j.target === "claude/code" && isActive(j))?.host.toLowerCase();
  // a card's "Sign in again" leads here, naming the machine after the #
  useEffect(() => {
    const read = () => {
      const h = claudeFromHash(window.location.hash);
      if (h) setOpen(h.toLowerCase());
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return (
    <section className="rounded-xl border border-line">
      <header className="border-b border-line px-3 py-2">
        <h3 className="text-[13px] font-semibold text-ink">Claude&apos;s sign-in on each machine</h3>
        <p className="text-[11px] leading-4 text-ink-faint">It lasts 30 days at most and isn&apos;t renewed by using it. You get a card in your Inbox three days before one ends. While a machine is signed out, no Claude work is sent to it. What Daedalus writes by itself there is written by another machine with the same sign-in.</p>
      </header>
      <div className="divide-y divide-line">
        {machines.map((m) => (
          <Row key={m.host} m={m} jobs={jobs.filter((j) => j.host === m.host)} send={send} busy={busy} reload={reload} open={(open ?? pending) === m.host.toLowerCase()} setOpen={(on) => setOpen(on ? m.host.toLowerCase() : "")} />
        ))}
      </div>
    </section>
  );
}

function stateLine(m: ControlMachine): { text: string; tone: string; now: boolean } {
  const c = m.claude;
  const v = c?.version ?? m.clis.claude;
  const now = Date.now();
  // rule 261: who writes Daedalus's own texts meanwhile; and an end nobody told us, only the latest day it can be
  const meanwhile = c?.standIn ? ` Meanwhile ${c.standIn} writes Daedalus's own texts for it.` : "";
  const latest = c?.latest ? " at the latest" : "";
  if (!m.clis.claude && (!c || c.state === "unknown")) return { text: "Claude Code wasn't found there.", tone: "text-ink-faint", now: false };
  if (c?.state === "out") return { text: `Signed out${c.since ? ` ${howLong(c.since, now)} ago` : ""}: every Claude task there fails.${meanwhile}`, tone: "text-neon-rose", now: true };
  if (c?.state === "failing") return { text: `Says it is signed in, but its tasks have been failing to sign in${c.since ? ` for ${howLong(c.since, now)}` : ""}.${meanwhile}`, tone: "text-neon-rose", now: true };
  if (c?.state === "soon") return { text: `Signed in, but it ends ${endWords(c, now)}${latest}.`, tone: "text-neon-amber", now: true };
  if (c?.state === "ok" && c.text === SETTLED) return { text: "Signed in again. When it ends shows after its next check.", tone: "text-ink-dim", now: false };
  if (c?.state === "ok") return { text: c.endsAt ? `Signed in. It ends ${endWords(c, now)}${latest}.` : olderThan(v, SAYS_END) ? `Signed in. Its Claude Code (${v}) can't say when it ends; newer ones can.` : "Signed in. Claude Code doesn't say when it ends.", tone: "text-ink-dim", now: false };
  return { text: "Not checked in the last hours.", tone: "text-ink-faint", now: false };
}

function Row({ m, jobs, send, busy, reload, open, setOpen }: { m: ControlMachine; jobs: Job[]; send: Send; busy: string | null; reload: () => Promise<void>; open: boolean; setOpen: (on: boolean) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const line = stateLine(m);
  const old = olderThan(m.claude?.version ?? m.clis.claude, KEEPS_SIGNIN);
  const can = m.can && !!m.claudeSignIn;
  const active = jobs.some((j) => j.action === "claude-signin" && isActive(j));
  useEffect(() => {
    if (!open || claudeFromHash(window.location.hash)?.toLowerCase() !== m.host.toLowerCase()) return;
    // again while the panels above fill in and push it down, until the owner scrolls or presses something
    const go = () => row.current?.scrollIntoView({ block: "center" });
    const again = [100, 800, 1600, 3000].map((ms) => setTimeout(go, ms));
    const stop = () => again.forEach(clearTimeout);
    const how = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    how.forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
    return () => {
      stop();
      how.forEach((e) => window.removeEventListener(e, stop));
    };
  }, [open, m.host]);
  return (
    <div ref={row} className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-56">
          <span className="block text-[13px] text-ink">
            {m.label}
            {!m.online && <span className="text-ink-faint"> (off)</span>}
          </span>
          <span className={`block break-words text-[12px] ${line.tone}`}>{line.text}</span>
          {m.claude?.account && line.now && <span className="block text-[11px] text-ink-faint">{`Its account: ${m.claude.account}`}</span>}
          {old && <span className="block text-[11px] text-neon-amber">{`Claude Code ${m.claude?.version ?? m.clis.claude}: versions before ${KEEPS_SIGNIN} could lose their sign-in when the computer woke from sleep.`}</span>}
        </span>
        <SmallButton accent={line.now} disabled={!can} onClick={() => setOpen(!open)} title={can ? "Approve on Claude's page in this browser; the code it shows goes to that machine." : (m.why ?? `${m.label} runs an older version that can't do this yet: update it in Fleet → Versions.`)}>
          {open ? "Close" : active ? "Sign-in waiting…" : "Sign in again"}
        </SmallButton>
      </div>
      {open && !can && <p className="text-[12px] text-ink-dim">{m.why ?? `${m.label} runs an older version that can't be signed in from here yet: update it in Fleet → Versions.`}</p>}
      {open && can && <SignIn m={m} jobs={jobs} old={old} send={send} busy={busy} reload={reload} stay={() => setOpen(true)} />}
    </div>
  );
}

/** A phone or an app on the home screen: a tab opened ahead of time goes astray there, so the page is a link to tap. */
const tapsLink = () => window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(display-mode: standalone)").matches;

/** Is this browser on the machine being signed in? Then Claude's page can open right here, with no code to copy. */
const atMachine = (m: ControlMachine) => m.self && ["localhost", "127.0.0.1"].includes(window.location.hostname) && document.documentElement.dataset.where !== "front";

function SignIn({ m, jobs, old, send, busy, reload, stay }: { m: ControlMachine; jobs: Job[]; old: boolean; send: Send; busy: string | null; reload: () => Promise<void>; stay: () => void }) {
  const [doing, setDoing] = useState<"" | "page" | "screen" | "code" | "stop">("");
  const [err, setErr] = useState("");
  const [page, setPage] = useState("");
  const [code, setCode] = useState("");
  const [since, setSince] = useState(0);
  const signIns = jobs.filter((j) => j.action === "claude-signin");
  // the sign-in started from this box, else one still waiting there (this page was closed or loaded again meanwhile)
  const job = signIns.find((j) => (since ? j.at >= since - 2000 : isActive(j)));
  const waiting = job ? isActive(job) : false;
  const byCode = waiting && job?.target === "claude/code";
  const updating = jobs.some((j) => j.action === "cli-update" && j.target.split("/")[0] === "claude" && isActive(j));

  const start = async (screen: boolean) => {
    // a tab may only be opened by the press itself, before anything is waited for
    const tab = !screen && !tapsLink() ? window.open("", "_blank") : null;
    if (tab) {
      tab.opener = null;
      tab.document.title = "Claude sign-in";
      tab.document.body.textContent = `Asking Claude Code on ${m.label} for Claude's page…`;
    }
    setDoing(screen ? "screen" : "page");
    setErr("");
    setPage("");
    setCode("");
    setSince(Date.now());
    const r = await post({ action: "claude-signin", host: m.host, ...(screen ? { screen: true } : {}) });
    const url = claudePageOk(r.open);
    if (r.error || (!screen && !url)) {
      tab?.close();
      setErr(r.error ?? "That wasn't Claude's own page, so it wasn't opened.");
    } else if (url) {
      setPage(url);
      if (tab && !tab.closed) tab.location.href = url;
    }
    await reload();
    setDoing("");
  };
  // a box that opened by itself for a waiting sign-in stays, so how that one ends is read here
  const follow = () => {
    stay();
    if (!since && job) setSince(job.at);
  };
  const again = async () => {
    follow();
    setDoing("page");
    const r = await post({ action: "claude-signin-page", host: m.host });
    setErr(r.error ?? "");
    setPage(claudePageOk(r.open) ?? "");
    setDoing("");
  };
  const finish = async () => {
    follow();
    setDoing("code");
    setErr("");
    const r = await post({ action: "claude-signin-code", host: m.host, code });
    if (r.error) setErr(r.error);
    setCode("");
    setPage("");
    await reload();
    setDoing("");
  };
  const stop = async () => {
    follow();
    setDoing("stop");
    const r = await post({ action: "claude-signin-stop", host: m.host });
    setErr(r.error ?? "");
    setPage("");
    await reload();
    setDoing("");
  };

  const account = m.claude?.account;
  const here = atMachine(m);
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-line px-3 py-2.5">
      {old && !waiting && !page && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-ink-dim">
          <span className="min-w-0 flex-1 basis-56">First bring Claude Code up to date there, so the new sign-in stays.</span>
          <SmallButton accent disabled={!!busy || updating} onClick={() => void send({ action: "cli-update", host: m.host, tool: "claude" }, `${m.host} claude`)}>{updating ? "Updating…" : "Update Claude Code"}</SmallButton>
        </div>
      )}
      {!waiting && !page && (
        <>
          <p className="text-[12px] leading-5 text-ink-dim">
            {`Claude's page opens ${here ? "on this computer" : "in this browser"}. Sign in with ${account ? `the account this machine had (${account})` : "the account this machine had"}${here ? " and approve" : ", approve, and paste the code it shows here"}. ${m.label} is then signed in for 30 more days.`}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <SmallButton accent={!old} disabled={!!doing || updating} onClick={() => void start(here)}>{doing === (here ? "screen" : "page") ? `Asking ${m.label}…` : "Open Claude's page"}</SmallButton>
            <SmallButton disabled={!!doing || updating} onClick={() => void start(!here)}>{doing === (here ? "page" : "screen") ? `Asking ${m.label}…` : here ? "Use a code instead" : `Open it on ${m.label}'s screen`}</SmallButton>
          </div>
        </>
      )}
      {(byCode || page) && doing !== "code" && (
        <ol className="flex flex-col gap-2.5 text-[12px] leading-5 text-ink-dim">
          <li className="flex flex-wrap items-center gap-2">
            <span>1. Approve on Claude&apos;s page.</span>
            {page ? (
              <a href={page} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center rounded-lg border px-3 text-[13px] font-medium" style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}>Open Claude&apos;s page</a>
            ) : (
              <SmallButton disabled={!!doing} onClick={() => void again()}>Show Claude&apos;s page again</SmallButton>
            )}
          </li>
          <li>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.trim()) void finish();
              }}
            >
              <label htmlFor={`claude-code-${m.host}`} className="basis-full">2. Copy the code it shows and paste it here.</label>
              <input id={`claude-code-${m.host}`} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Claude's code" className="h-9 min-w-0 flex-1 basis-48 rounded-lg border border-line bg-panel-2 px-3 font-mono text-[12px] text-ink outline-none placeholder:text-ink-faint focus:border-[var(--page-accent)]" />
              <button type="submit" disabled={!!doing || !code.trim()} className="min-h-[36px] cursor-pointer rounded-lg px-4 text-[13px] font-semibold text-white disabled:cursor-default disabled:opacity-40" style={{ background: "var(--page-accent)" }}>Finish</button>
            </form>
          </li>
        </ol>
      )}
      {waiting && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="min-w-0 flex-1 basis-56 text-[12px] leading-5 text-ink">{doing === "code" ? "Claude Code is checking the code…" : (job?.reply ?? `Sent to ${m.label}…`)}</span>
          <SmallButton disabled={!!doing} onClick={() => void stop()}>Cancel</SmallButton>
        </div>
      )}
      {err && <p role="alert" className="text-[12px] leading-5 text-neon-rose">{err}</p>}
      {!err && !waiting && job && since > 0 && !page && (
        <p role="status" className={`text-[12px] leading-5 ${job.status === "error" ? "text-neon-rose" : "text-ink"}`}>{job.status === "error" ? (job.error ?? "It didn't work.") : (job.reply ?? "Done.")}</p>
      )}
    </div>
  );
}
