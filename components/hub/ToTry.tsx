"use client";

import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { TestItem } from "@/lib/autopilotRules";
import { isOn, trySay, type PilotView } from "@/lib/autopilotViewRules";
import { Btn, post } from "../InboxParts";
import CardLink from "./CardLink";
import type { SnoozeMsg } from "./SnoozeButton";

/**
 * Rule 308: what an Autopilot session built, to be tried, on its card. The tester does it by itself once it knows where the
 * app is; whoever tries one here says whether it works, and what doesn't goes to the session with its next message.
 */
const FIRST = 4;
/** what needs somebody stands there at once, up to this many */
const TOLD = 12;
const link = "min-h-[36px] cursor-pointer text-[12px] text-ink underline disabled:cursor-default disabled:opacity-40";
const name = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** Where the tester opens it: one tap on the address the session names, or another one. */
function Where({ p, busy, onSet, onKeep }: { p: PilotView; busy: boolean; onSet: (url: string, live: boolean) => void; /** it has one already */ onKeep?: () => void }) {
  const sites = p.tests!.sites ?? [];
  const [url, setUrl] = useState("");
  const [other, setOther] = useState(!sites.length);
  const [live, setLive] = useState(true);
  return (
    <div className="mt-1 rounded-xl border border-line px-3 py-2">
      <p className="text-[13px] leading-relaxed text-ink">The tester can try these by itself{p.until?.live ? " while the session goes on" : ""}. Where does it open the app?</p>
      {!!sites.length && (
        <div className="mt-2 flex flex-wrap gap-2">
          {sites.map((s) => (
            <button key={s} type="button" disabled={busy} onClick={() => onSet(s, live)} className="min-h-[44px] flex-1 cursor-pointer rounded-xl border px-3 py-2 text-[14px] font-medium disabled:cursor-default disabled:opacity-40" style={{ borderColor: ACCENTS.violet.border, background: ACCENTS.violet.soft, color: ACCENTS.violet.base }}>
              {name(s)}
            </button>
          ))}
        </div>
      )}
      {other ? (
        <div className="mt-2 flex items-center gap-2">
          <input value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="app.example.com" aria-label="The app's address" className="min-w-0 flex-1 rounded-xl border border-line bg-transparent px-3 py-2 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]" />
          <Btn small kind="primary" disabled={busy || !url.trim()} onClick={() => onSet(url.trim(), live)}>
            Use it
          </Btn>
        </div>
      ) : (
        <button type="button" onClick={() => setOther(true)} className={link}>
          Another address
        </button>
      )}
      <label className="mt-1 flex min-h-[36px] cursor-pointer items-center gap-2 text-[12px] leading-snug text-ink-dim">
        <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> People use it for real: only look there, change nothing
      </label>
      {onKeep && (
        <button type="button" onClick={onKeep} className={link}>
          Leave it as it is
        </button>
      )}
    </div>
  );
}

function One({ t, busy, onSaid }: { t: TestItem; busy: boolean; onSaid: (status: "passed" | "failed" | "open", note?: string) => Promise<boolean> }) {
  const [what, setWhat] = useState<string | null>(null);
  if (t.status === "passed")
    return (
      <li className="border-l-2 border-line pl-3">
        <p className="break-words text-[13px] leading-snug text-ink-dim">
          <span style={{ color: ACCENTS.lime.base }}>✓</span> {t.text}
          {t.by === "session" && <span className="text-[11px] text-ink-faint"> The session saw it work.</span>}
        </p>
        <button type="button" disabled={busy} onClick={() => void onSaid("open")} className={link}>
          Put it back on the list
        </button>
      </li>
    );
  const tone = t.status === "failed" ? ACCENTS.rose.base : t.status === "needs-you" ? ACCENTS.amber.base : undefined;
  return (
    <li className="border-l-2 pl-3" style={{ borderColor: tone ?? "var(--color-line)" }}>
      <p className="break-words text-[13px] leading-snug text-ink">{t.text}</p>
      {t.status !== "open" && (
        <p className="break-words pt-0.5 text-[12px] leading-snug" style={{ color: tone }}>
          {t.status === "failed" ? "Didn’t work" : "Needs a person"}
          {t.note ? `: ${t.note}` : ""}
          {t.status === "failed" && <span className="text-ink-faint">{t.sentAt ? " The session has been told." : " The session is told with its next message."}</span>}
        </p>
      )}
      {what !== null ? (
        <div className="mt-1.5 flex flex-col gap-2">
          <textarea value={what} onChange={(e) => setWhat(e.target.value)} rows={2} placeholder="What happened instead?" aria-label="What happened instead?" className="w-full resize-y rounded-xl border border-line bg-transparent px-3 py-2 text-[16px] text-ink outline-none focus:border-[var(--page-accent)]" />
          <div className="flex items-center gap-3">
            <Btn small kind="primary" disabled={busy || !what.trim()} onClick={() => void onSaid("failed", what.trim()).then((ok) => ok && setWhat(null))}>
              Tell the session
            </Btn>
            <button type="button" onClick={() => setWhat(null)} className={link}>
              Not now
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-5">
          <button type="button" disabled={busy} onClick={() => void onSaid("passed")} className={link}>
            It works
          </button>
          {t.status !== "failed" && (
            <button type="button" disabled={busy} onClick={() => setWhat("")} className={link}>
              It doesn’t
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function ToTry({ p, onDone }: { p: PilotView; onDone: (m: SnoozeMsg) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<TestItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [move, setMove] = useState(false);
  const t = p.tests;
  const sig = t ? `${t.open}/${t.worked}/${t.failed}/${t.person}` : "";
  const load = useCallback(async () => {
    const r = (await fetch(`/api/autopilot?tests=${p.id}&host=${encodeURIComponent(p.host)}`).then((x) => x.json()).catch(() => null)) as { tests?: TestItem[]; error?: string } | null;
    if (r?.tests) setList(r.tests);
    setErr(r?.tests ? null : (r?.error ?? "The list can't be read right now."));
  }, [p.id, p.host]);
  useEffect(() => {
    if (open) void load();
  }, [open, sig, load]);
  if (!t || !(t.open + t.failed + t.person + t.worked)) return null;
  const tell = async (k: string, body: Record<string, unknown>, said?: string) => {
    setBusy(k);
    const r = await post("/api/autopilot", { host: p.host, id: p.id, ...body });
    setBusy(null);
    if (!r.error) await load();
    onDone({ text: r.error ?? said ?? r.said ?? "Saved.", stay: true, ...(r.error ? { bad: true } : {}) });
    return !r.error;
  };
  // rule 326: what only a person can do first, then what doesn't work; what worked comes last, and only when the whole list is asked for
  const sorted = ["needs-you", "failed", "open", "passed"].flatMap((s) => (list ?? []).filter((x) => x.status === s));
  const first = sorted.filter((x) => x.status === "needs-you" || x.status === "failed").length;
  const shown = all ? sorted : sorted.slice(0, Math.max(FIRST, Math.min(first, TOLD)));
  const canSet = isOn(p) && Boolean(p.until) && t.sites !== undefined;
  return (
    <details className="mt-1" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="min-h-[32px] cursor-pointer py-1.5 text-[12px] text-ink-dim">
        What to try ({trySay(t)}){canSet && !!t.open && <span style={{ color: ACCENTS.amber.base }}> · say where, and the tester does it</span>}
      </summary>
      {t.app && !move && (
        <p className="break-words text-[12px] leading-relaxed text-ink-dim">
          {t.trying ? `The tester is trying ${t.trying} of them now, at ${name(t.app.url)}.` : t.app.after ? `The tester opens ${name(t.app.url)} and tries them when Autopilot stops: until then the work stays on its PC.` : `The tester opens ${name(t.app.url)} and tries them while the session goes on.`}
          {t.app.live ? " It only looks there, and changes nothing." : ""}
          {!!t.person && !t.app.login && (
            <>
              {" "}
              With a test account it can do more:{" "}
              <CardLink href="/tester" className="text-ink underline">
                type one in at {p.label}
              </CardLink>
              .
            </>
          )}{" "}
          <button type="button" onClick={() => setMove(true)} className="cursor-pointer py-1 text-ink underline">
            Another address
          </button>
        </p>
      )}
      {(canSet || move) && (
        <Where
          p={p}
          busy={busy !== null}
          onSet={(url, live) => {
            setMove(false);
            void tell("app", { action: "app", url, live });
          }}
          {...(move ? { onKeep: () => setMove(false) } : {})}
        />
      )}
      {err && (
        <p role="alert" className="pt-1 text-[12px]" style={{ color: ACCENTS.rose.base }}>
          {err}
        </p>
      )}
      {open && !list && !err && <p className="pt-1 text-[12px] text-ink-faint">Reading the list…</p>}
      <ul className="flex flex-col gap-3 pt-2 pb-1">
        {shown.map((x) => (
          <One key={x.id} t={x} busy={busy !== null} onSaid={(status, note) => tell(x.id, { action: "tried", item: x.id, status, ...(note ? { note } : {}) }, status === "passed" ? "Good. It is off the list." : status === "open" ? "It is back on the list." : isOn(p) ? "The session is told with its next message." : "Noted.")} />
        ))}
      </ul>
      {sorted.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className={link}>
          Show all {sorted.length}
        </button>
      )}
    </details>
  );
}
