"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import { counted } from "@/lib/countWords";
import { useCallback, useEffect, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import type { WatchChange, WatchState, WebWatch } from "@/lib/webWatchRules";
import { WATCH_SUGGESTIONS } from "@/lib/watchSuggestions";
import { fromView, shownBox, type Senders } from "@/lib/senderRules";
import FromPick from "./FromPick";
import { SmallButton } from "./SessionPanel";
import StandingWishes, { SayLink } from "./StandingWishes";

type View = { home?: { host: string; label: string; isThis: boolean } | null; watches: (WebWatch & { state?: WatchState })[]; changes: WatchChange[]; browser: boolean; senders?: Senders; error?: string };
type Draft = Partial<WebWatch> & { actionOn?: boolean; actionKind?: "email" | "message"; actionTo?: string; actionBrief?: string; actionPolicy?: "ask" | "auto" };

const EMPTY: Draft = { name: "", url: "", every: 30, render: "fast", focus: "", notifyWhen: "", enabled: true, actionOn: false, actionKind: "email", actionTo: "", actionBrief: "", actionPolicy: "ask" };
const ago = (t?: number) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";

async function post(body: unknown) {
  const j = await readAnswer(fetch("/api/web-watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "the website watcher");
  if (typeof j.error === "string") throw new Error(j.error);
  return j as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export default function WebWatchSection() {
  const [v, setV] = useState<View | null>(null);
  const [form, setForm] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    void readAnswer(fetch("/api/web-watch"), "the website watcher").then((j) => setV({ watches: [], changes: [], browser: false, ...(j as object) } as View));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  /** rule 391: the mailbox picked for a draft */
  const [box, setBox] = useState<Record<string, string>>({});
  const run = async (key: string, body: unknown, done?: string) => {
    setBusy(key);
    setMsg(null);
    try {
      const j = await post(body);
      if (done) setMsg(done);
      else if (j.result) setMsg(j.result.error ? `Couldn't read it: ${j.result.error}` : j.result.blocked ? j.result.blocked : j.result.first ? `First read: ${counted(j.result.lines ?? 0, "line")} saved. Changes are reported from now on.` : j.result.changed ? `Changed: ${j.result.change?.summary}` : "No change since the last read.");
      load();
      return j;
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!form) return;
    const watch = {
      id: form.id,
      name: form.name,
      url: form.url,
      every: Number(form.every),
      render: form.render,
      focus: form.focus,
      notifyWhen: form.notifyWhen,
      enabled: form.enabled !== false,
      action: form.actionOn ? { kind: form.actionKind, to: form.actionTo, brief: form.actionBrief, policy: form.actionPolicy } : undefined,
    };
    const j = await run("save", { action: "save", watch }, form.id ? "Saved." : "Watch added: it is read within a minute.");
    if (j) setForm(null);
  };

  const edit = (w: WebWatch) =>
    setForm({ ...w, actionOn: !!w.action, actionKind: w.action?.kind ?? "email", actionTo: w.action?.to ?? "", actionBrief: w.action?.brief ?? "", actionPolicy: w.action?.policy ?? "ask" });

  const nameOf = (id: string) => v?.watches.find((w) => w.id === id)?.name ?? "a removed watch";

  return (
    <div className="flex flex-col gap-4">
      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton onClick={() => setForm({ ...EMPTY })}>+ Watch a page</SmallButton>
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
        {v?.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{v.error}</p>}
        <HowItWorks fresh={Boolean(v && !v.error && !v.watches.length)}>
          Name a page and say, in your own words, what you want to know (&quot;a new lot under $500&quot;, &quot;the closing date moves&quot;). It is read every few minutes; when it changes in a way that matters you get a phone notification and a Telegram message. A watch can also draft an email or message for that moment: it waits for your <b>Send</b>, unless you set that watch to send by itself. Bids, payments and robot checks are never done for you.
          {v?.home && !v.home.isThis ? ` Watches run on ${v.home.label}.` : ""}
        </HowItWorks>
      </div>

      {form && (
        <div className="panel flex flex-col gap-3 p-4">
          <p className="text-sm font-semibold text-ink">{form.id ? `Change "${form.name}"` : "Watch a page"}</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Page address
              <input className={input} value={form.url ?? ""} placeholder="https://…" onChange={(e) => setForm({ ...form, url: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Name
              <input className={input} value={form.name ?? ""} placeholder="Estate sale lots" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint md:col-span-2">
              Tell me when… (empty: any real change)
              <input className={input} value={form.notifyWhen ?? ""} placeholder="a new listing appears, or the current bid on lot 12 goes above $300" onChange={(e) => setForm({ ...form, notifyWhen: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Read every
              <select className={input} value={form.every} onChange={(e) => setForm({ ...form, every: Number(e.target.value) })}>
                {[5, 10, 15, 30, 60, 180, 360, 720, 1440].map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} minutes` : m === 60 ? "hour" : m === 1440 ? "day" : `${m / 60} hours`}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
              Reading
              <select className={input} value={form.render} onChange={(e) => setForm({ ...form, render: e.target.value as "fast" | "browser" })}>
                <option value="fast">Fast (most pages)</option>
                <option value="browser" disabled={v ? !v.browser : false}>
                  As a browser shows it (pages built by scripts){v && !v.browser ? " — no Edge or Chrome there" : ""}
                </option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-ink-faint md:col-span-2">
              Only the part after this phrase (optional)
              <input className={input} value={form.focus ?? ""} placeholder="Current lots" onChange={(e) => setForm({ ...form, focus: e.target.value })} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={!!form.actionOn} onChange={(e) => setForm({ ...form, actionOn: e.target.checked })} />
            Draft an email or message when it matters
          </label>
          {form.actionOn && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
                Kind
                <select className={input} value={form.actionKind} onChange={(e) => setForm({ ...form, actionKind: e.target.value as "email" | "message" })}>
                  <option value="email">Email (sent from your own mail account)</option>
                  <option value="message">Message through the site (you send it)</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[12px] text-ink-faint">
                To
                <input className={input} value={form.actionTo ?? ""} placeholder={form.actionKind === "email" ? "seller@example.com" : "the seller, through the site"} onChange={(e) => setForm({ ...form, actionTo: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1 text-[12px] text-ink-faint md:col-span-2">
                What it should say, in your words
                <input className={input} value={form.actionBrief ?? ""} placeholder="ask whether lot 12 can be collected on Saturday and if they ship to London" onChange={(e) => setForm({ ...form, actionBrief: e.target.value })} />
              </label>
              {form.actionKind === "email" && (
                <label className="flex flex-col gap-1 text-[12px] text-ink-faint md:col-span-2">
                  Sending
                  <select className={input} value={form.actionPolicy} onChange={(e) => setForm({ ...form, actionPolicy: e.target.value as "ask" | "auto" })}>
                    <option value="ask">Wait for my Send (recommended)</option>
                    <option value="auto">Send by itself</option>
                  </select>
                </label>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <SmallButton disabled={busy === "save"} onClick={() => void save()}>
              {form.id ? "Save" : "Add watch"}
            </SmallButton>
            <SmallButton onClick={() => setForm(null)}>Cancel</SmallButton>
          </div>
        </div>
      )}

      {v && WATCH_SUGGESTIONS.some((g) => !v.watches.some((w) => w.url === g.url)) && (
        <div className="panel flex flex-col p-0">
          <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Suggested watches</p>
          {WATCH_SUGGESTIONS.filter((g) => !v.watches.some((w) => w.url === g.url)).map((g) => (
            <div key={g.key} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-ink">{g.name}</p>
                <p className="text-[12px] text-ink-dim">{g.why}</p>
                <p className="truncate text-[11px] text-ink-faint" title={g.notifyWhen}>Tells you when: {g.notifyWhen}</p>
              </div>
              <SmallButton disabled={busy === `s-${g.key}`} onClick={() => void run(`s-${g.key}`, { action: "save", watch: { name: g.name, url: g.url, every: g.every, render: "fast", focus: g.focus, notifyWhen: g.notifyWhen, enabled: true } }, `Watching ${g.name}: first read within a minute.`)}>
                Add
              </SmallButton>
            </div>
          ))}
        </div>
      )}

      <div className="panel flex flex-col p-0">
        <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Watches</p>
        {!v ? (
          <p className="px-4 py-3 text-[13px] text-ink-faint">Loading…</p>
        ) : !v.watches.length ? (
          <p className="px-4 py-3 text-[13px] text-ink-faint">No pages watched yet.</p>
        ) : (
          v.watches.map((w) => {
            const s = w.state;
            const dot = !w.enabled ? "var(--color-ink-faint)" : s?.blocked ? "var(--ac-rose)" : s?.error ? "var(--ac-amber)" : "var(--ac-lime)";
            return (
              <div key={w.id} className="flex flex-col gap-1.5 border-b border-line px-4 py-3 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} />
                  <span className="text-[14px] font-semibold text-ink">{w.name}</span>
                  <a href={w.url} target="_blank" rel="noreferrer noopener" className="min-w-0 truncate font-mono text-[11px] text-ink-faint underline">
                    {w.url}
                  </a>
                </div>
                <p className="text-[12px] text-ink-dim">
                  {w.notifyWhen ? `Tell me when ${w.notifyWhen}` : "Any real change"} · every {w.every < 60 ? `${w.every} min` : `${Math.round(w.every / 60)} h`} · read {ago(s?.lastCheck)}
                  {s?.lastChange ? ` · last change ${ago(s.lastChange)}` : ""}
                  {w.action ? ` · drafts ${w.action.kind === "email" ? "an email" : "a message"} to ${w.action.to}${w.action.policy === "auto" ? " (sends by itself)" : ""}` : ""}
                  {!w.enabled ? " · paused" : ""}
                </p>
                {(s?.blocked || s?.error) && <p className="text-[12px]" style={{ color: s.blocked ? "var(--ac-rose)" : "var(--ac-amber)" }}>{s.blocked ? `${s.blocked} Paused: try "As a browser shows it", or remove it.` : s.error}</p>}
                <div className="flex flex-wrap gap-1.5">
                  <SmallButton disabled={busy === `c${w.id}`} onClick={() => void run(`c${w.id}`, { action: "check", id: w.id })}>
                    {busy === `c${w.id}` ? "Reading…" : "Check now"}
                  </SmallButton>
                  <SmallButton onClick={() => edit(w)}>Change</SmallButton>
                  <SmallButton onClick={() => void run(`p${w.id}`, { action: "save", watch: { ...w, enabled: !w.enabled } }, w.enabled ? "Paused." : "Resumed.")}>{w.enabled ? "Pause" : s?.blocked ? "Try again" : "Resume"}</SmallButton>
                  <SmallButton onClick={() => confirm(`Stop watching "${w.name}"?`) && void run(`r${w.id}`, { action: "remove", id: w.id }, "Removed.")}>Remove</SmallButton>
                </div>
              </div>
            );
          })
        )}
      </div>

      <StandingWishes of="watch" />
      <div className="panel flex flex-col p-0">
        <p className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">What changed</p>
        {!v?.changes.length ? (
          <p className="px-4 py-3 text-[13px] text-ink-faint">Nothing yet. The first read of a page only saves it; changes after that show here.</p>
        ) : (
          v.changes.slice(0, 40).map((c) => (
            <div key={c.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0">
              <p className="text-[13px] text-ink">
                <span className="font-semibold">{nameOf(c.watch)}</span> <span className="font-mono text-[11px] text-ink-faint">{ago(c.at)}</span>
                {!c.matters && <span className="ml-2 font-mono text-[10px] text-ink-faint">not what you asked for</span>}
              </p>
              <p className="text-[13px] text-ink-dim">{c.summary}</p>
              {c.draft && (
                <div className="mt-1 flex flex-col gap-1.5 rounded-md border border-line p-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">
                    Draft {c.draft.kind} to {c.draft.to} · {c.draft.status}
                  </p>
                  {c.draft.subject && <p className="text-[12px] font-semibold text-ink">{c.draft.subject}</p>}
                  <p className="whitespace-pre-wrap text-[13px] text-ink">{c.draft.text}</p>
                  {c.draft.error && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>{c.draft.error}</p>}
                  {c.draft.status === "waiting" && c.draft.kind === "email" && v.senders && <FromPick from={fromView(v.senders)} id={box[c.id]} onPick={(id) => setBox({ ...box, [c.id]: id })} />}
                  <div className="flex flex-wrap gap-1.5">
                    {c.draft.status === "waiting" && c.draft.kind === "email" && (
                      <SmallButton disabled={busy === `s${c.id}` || v.senders?.list.length === 0} onClick={() => void run(`s${c.id}`, { action: "draft", change: c.id, decision: "send", from: v.senders && shownBox(fromView(v.senders), box[c.id])?.id }, "Sent from your mailbox.")}>
                        Send
                      </SmallButton>
                    )}
                    <SmallButton onClick={() => void navigator.clipboard?.writeText(`${c.draft?.subject ? `${c.draft.subject}\n\n` : ""}${c.draft?.text ?? ""}`).then(() => setMsg("Copied."))}>Copy</SmallButton>
                    {c.draft.status === "waiting" && <SayLink draft={`watch:${c.id}`} />}
                    {c.draft.status === "waiting" && <SmallButton onClick={() => void run(`d${c.id}`, { action: "draft", change: c.id, decision: "dismiss" }, "Dismissed.")}>Dismiss</SmallButton>}
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
