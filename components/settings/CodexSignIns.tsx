"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { CODEX_SIGNED_IN_RE, CODEX_SIGNIN_MINUTES, codexFromHash, codexPage, type CodexLogin, type CodexPage } from "@/lib/codexSignInRules";
import type { ControlMachine } from "@/lib/controls";
import { codexSays } from "@/lib/settingsSaysRules";
import { howLong } from "@/lib/signInRules";
import { SmallButton } from "../hub/SessionPanel";
import { SetRow } from "./SetRow";

/**
 * Rule 267, Settings → Models & settings → Claude & Codex: how each machine's Codex sign-in stands, and "Sign in again".
 * That machine's Codex gives a short code; the owner enters it on OpenAI's page in the browser they are in (a phone too).
 * Nothing has to come back here: Codex hears it from OpenAI, and this page follows.
 */
interface Job {
  id: string;
  host: string;
  action: string;
  status: string;
  reply?: string;
  error?: string;
  at: number;
}
const isActive = (j: Job) => ["queued", "running", "sent", "waiting"].includes(j.status) && Date.now() - j.at < (CODEX_SIGNIN_MINUTES + 3) * 60_000;
const post = async (body: object) => (await readAnswer(fetch("/api/controls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "The sign-in")) as { error?: string; enter?: unknown };

export default function CodexSignIns({ machines, jobs, reload }: { machines: ControlMachine[]; jobs: Job[]; reload: () => Promise<void> }) {
  const mine = jobs.filter((j) => j.action === "codex-signin");
  // null = nothing chosen yet: a sign-in that waits is then open by itself (a phone may load this page anew after OpenAI's)
  const [open, setOpen] = useState<string | null>(null);
  const pending = mine.find(isActive)?.host.toLowerCase();
  useEffect(() => {
    const read = () => {
      const h = codexFromHash(window.location.hash);
      if (h) setOpen(h.toLowerCase());
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const has = (m: ControlMachine) => m.codex?.state !== "none" && (!!m.clis.codex || (!!m.codex && m.codex.state !== "unknown"));
  const without = machines.filter((m) => !has(m)).map((m) => m.label);
  const says = codexSays(machines);
  return (
    <SetRow bare name="Codex's sign-in on each machine" says={says.text} tone={says.bad ? "warn" : undefined} start={Boolean(says.bad || open || pending)}>
      <div className="divide-y divide-line">
        <p className="px-3 py-2 text-[11px] leading-4 text-ink-faint">Codex renews it while it is used. Daedalus tries it twice a day, which uses nothing of your plan, and puts a card in your Inbox when one stops working. Its work goes to other tools until you sign in again.</p>
        {machines.filter(has).map((m) => (
          <Row key={m.host} m={m} jobs={mine.filter((j) => j.host === m.host)} reload={reload} open={(open ?? pending) === m.host.toLowerCase()} setOpen={(on) => setOpen(on ? m.host.toLowerCase() : "")} />
        ))}
        {without.length > 0 && <p className="px-3 py-2.5 text-[12px] text-ink-faint">{`${without.length === machines.length ? "Codex wasn't found on any machine" : `Not installed on ${without.join(", ")}`}.`}</p>}
      </div>
    </SetRow>
  );
}

function stateLine(c: CodexLogin | undefined): { text: string; tone: string; now: boolean } {
  const now = Date.now();
  const since = c?.since ? ` ${howLong(c.since, now)} ago` : "";
  const plan = c?.plan ? ` ${c.plan}.` : "";
  switch (c?.state) {
    case "out":
      return { text: `Signed out${since}.`, tone: "text-neon-rose", now: true };
    case "failing":
      return { text: `Its sign-in stopped working${since}${c.error ? `: ${c.error}` : ""}.`, tone: "text-neon-rose", now: true };
    case "never":
      return { text: "Never signed in there.", tone: "text-ink-faint", now: false };
    case "api":
      return { text: "Signed in with an API key: every run there is billed. Sign in to use your ChatGPT plan instead.", tone: "text-neon-amber", now: true };
    case "ok":
      return { text: c.tried ? `Works, tried ${howLong(c.tried, now)} ago.${plan}` : "Says it is signed in. Not tried yet.", tone: "text-ink-dim", now: false };
    default:
      return { text: "Not checked in the last hours.", tone: "text-ink-faint", now: false };
  }
}

function Row({ m, jobs, reload, open, setOpen }: { m: ControlMachine; jobs: Job[]; reload: () => Promise<void>; open: boolean; setOpen: (on: boolean) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const line = stateLine(m.codex);
  const can = m.can && !!m.codexSignIn;
  const why = m.why ?? `${m.label} runs an older version that can't be signed in from here yet: update it in Fleet → Versions.`;
  const first = m.codex?.state === "never" ? "Sign in" : "Sign in again";
  useEffect(() => {
    if (!open || codexFromHash(window.location.hash)?.toLowerCase() !== m.host.toLowerCase()) return;
    // again while the panels above fill in and push it down, until the owner scrolls or presses something
    const again = [100, 800, 1600, 3000].map((ms) => setTimeout(() => row.current?.scrollIntoView({ block: "center" }), ms));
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
          {m.codex?.account && line.now && <span className="block text-[11px] text-ink-faint">{`Its account: ${m.codex.account}`}</span>}
        </span>
        <SmallButton accent={line.now} disabled={!can} onClick={() => setOpen(!open)} title={can ? "You get a code to enter on OpenAI's page, in this browser." : why}>
          {open ? "Close" : jobs.some(isActive) ? "Sign-in waiting…" : first}
        </SmallButton>
      </div>
      {open && !can && <p className="text-[12px] text-ink-dim">{why}</p>}
      {open && can && <SignIn m={m} jobs={jobs} reload={reload} stay={() => setOpen(true)} />}
    </div>
  );
}

function SignIn({ m, jobs, reload, stay }: { m: ControlMachine; jobs: Job[]; reload: () => Promise<void>; stay: () => void }) {
  const [doing, setDoing] = useState<"" | "start" | "stop">("");
  const [err, setErr] = useState("");
  const [page, setPage] = useState<CodexPage | null>(null);
  const [copied, setCopied] = useState(false);
  const [since, setSince] = useState(0);
  // the sign-in started from this box, else one still waiting there (this page was closed or loaded again meanwhile)
  const job = jobs.find((j) => (since ? j.at >= since - 2000 : isActive(j)));
  const waiting = job ? isActive(job) : false;

  const start = async () => {
    setDoing("start");
    setErr("");
    setPage(null);
    setCopied(false);
    setSince(Date.now());
    stay();
    const r = await post({ action: "codex-signin", host: m.host });
    const p = codexPage(r.enter);
    if (r.error || !p) setErr(r.error ?? "That wasn't OpenAI's own page and a code, so they aren't shown.");
    else setPage(p);
    await reload();
    setDoing("");
  };
  // this page was loaded again while a code waits: show it again
  const jobAt = waiting && !page && !doing ? job!.at : 0;
  const asked = useRef(0);
  const again = useCallback(
    async (at: number) => {
      asked.current = at;
      const p = codexPage((await post({ action: "codex-signin-page", host: m.host })).enter);
      if (p) setPage(p);
    },
    [m.host],
  );
  useEffect(() => {
    if (!jobAt || since || asked.current === jobAt) return;
    stay();
    setSince(jobAt);
    void again(jobAt);
  }, [jobAt, since, again, stay]);
  const stop = async () => {
    setDoing("stop");
    const r = await post({ action: "codex-signin-stop", host: m.host });
    setErr(r.error ?? "");
    setPage(null);
    await reload();
    setDoing("");
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(page!.code);
      setCopied(true);
    } catch {
      setCopied(false); // the code stands there to be read
    }
  };
  const account = m.codex?.account;
  const show = page && (waiting || doing === "start" || !job);
  // it worked: only that is left to say (Close and open again for another account)
  const signedIn = since > 0 && !waiting && !doing && job?.status === "done" && CODEX_SIGNED_IN_RE.test(job.reply ?? "");
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-line px-3 py-2.5">
      {!waiting && !show && !signedIn && (
        <>
          <p className="text-[12px] leading-5 text-ink-dim">{`You get a code from Codex on ${m.label} and enter it on OpenAI's page, in this browser. Use ${account ? `the ChatGPT account it had (${account})` : "the ChatGPT account this machine should work with"}. Its old sign-in stays as it is until you have approved.`}</p>
          <div>
            <SmallButton accent disabled={!!doing} onClick={() => void start()}>{doing === "start" ? `Asking ${m.label}…` : err || job ? "Get a new code" : "Get a code"}</SmallButton>
          </div>
        </>
      )}
      {show && (
        <ol className="flex flex-col gap-2.5 text-[12px] leading-5 text-ink-dim">
          <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="basis-full sm:basis-auto">1. Copy this code.</span>
            <span className="select-all font-mono text-[20px] font-semibold tracking-widest text-ink" aria-label={`The code: ${page.code.split("").join(" ")}`}>{page.code}</span>
            <SmallButton onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</SmallButton>
          </li>
          <li className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="basis-full sm:basis-auto">2. Enter it on OpenAI&apos;s page and approve.</span>
            <a href={page.url} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center rounded-lg border px-3 text-[13px] font-medium" style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}>Open OpenAI&apos;s page</a>
          </li>
          <li className="text-[11px] leading-4 text-ink-faint">If OpenAI says device codes are switched off: in ChatGPT, open Settings → Security, switch on device code login, and enter the code again.</li>
        </ol>
      )}
      {waiting && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="min-w-0 flex-1 basis-56 text-[12px] leading-5 text-ink">{job?.reply ?? `Sent to ${m.label}…`}</span>
          <SmallButton disabled={!!doing} onClick={() => void stop()}>Cancel</SmallButton>
        </div>
      )}
      {err && <p role="alert" className="text-[12px] leading-5 text-neon-rose">{err}</p>}
      {!err && !waiting && job && since > 0 && !doing && (
        <p role="status" className={`text-[12px] leading-5 ${job.status === "error" ? "text-neon-rose" : "text-ink"}`}>{job.status === "error" ? (job.error ?? "It didn't work.") : (job.reply ?? "Done.")}</p>
      )}
    </div>
  );
}
