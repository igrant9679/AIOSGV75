"use client";

import HowItWorks from "@/components/ui/HowItWorks";
import FoldPanel from "@/components/ui/FoldPanel";
import { counted } from "@/lib/countWords";
import { useEffect, useState } from "react";
import { fromView, type Senders } from "@/lib/senderRules";
import FromPick from "./FromPick";
import { causeAndFix, namedApp, placeKey, readHandoff, withApp } from "@/lib/incidentRules";
import Nothing from "../ui/Nothing";
import { SmallButton } from "./SessionPanel";
import StandingWishes, { SayLink } from "./StandingWishes";
import { agentInput, agentNumber, ago, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";
import RemoveButton from "../ui/RemoveButton";

type State = "new" | "unplaced" | "elsewhere" | "investigating" | "review" | "stuck" | "shipping" | "live" | "closed" | "muted";
type App = { id: string; name: string; network: string; repo?: string; senders: string[]; words: string[]; sites: string[]; auto: boolean; mailbox?: string; markFixed?: string };
type Incident = {
  id: string;
  app?: string;
  appName: string;
  title: string;
  error: string;
  where: string;
  source: string;
  state: State;
  why?: string;
  firstAt: number;
  lastAt: number;
  count: number;
  affected: string[];
  text: string;
  url?: string;
  trusted: boolean;
  back?: number;
  fix?: { host: string; hostLabel: string; folder: string; repo: string; branch?: string; state?: string; why?: string; turns?: number; summary?: string; tests?: { text: string; status: string }[]; tries: number; startedAt: number; endedAt?: number };
  pr?: { url?: string; number?: number; state?: string };
  liveAt?: number;
  note?: { subject: string; text: string; to?: string; account?: string; draftedAt: number; inDrafts?: number; sentAt?: number };
  log: { at: number; text: string }[];
  suggest?: { repo: string; host: string; hostLabel: string }[];
};
type View = {
  error?: string;
  home?: { label: string; isThis: boolean };
  settings?: { signature: string; watchDays: number; perDay: number };
  apps?: App[];
  incidents?: Incident[];
  networks?: Record<string, string>;
  front?: string | null;
  accounts?: { id: string; label: string; provider: string }[];
  senders?: Senders;
  links?: Record<string, string | null>;
};

const STEPS: { key: string; label: string }[] = [
  { key: "gather", label: "Reported" },
  { key: "place", label: "Placed" },
  { key: "fix", label: "Fixed" },
  { key: "ship", label: "Shipped" },
  { key: "live", label: "Live" },
  { key: "tell", label: "Told" },
];
const STATE_WORDS: Record<State, string> = { new: "waiting to start", unplaced: "which project?", elsewhere: "another network's", investigating: "being fixed", review: "fix ready", stuck: "fix stopped", shipping: "pull request open", live: "live · watching", closed: "closed", muted: "muted" };
const GREEN = { color: "var(--ac-lime)" };

function stepsDone(i: Incident): number {
  if (i.state === "closed") return i.note?.sentAt || !i.affected.length ? 6 : 5;
  if (i.state === "live") return i.note?.sentAt ? 6 : 5;
  if (i.state === "shipping") return 3;
  if (i.state === "review") return 3;
  if (i.state === "investigating" || i.state === "stuck") return 2;
  if (i.state === "new" || i.state === "elsewhere") return 2;
  return 1;
}
const blankApp: App = { id: "", name: "", network: "here", repo: "", senders: [], words: [], sites: [], auto: true };

export default function IncidentsSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/incidents", 10_000, "incidents");
  const [paste, setPaste] = useState({ text: "", app: "", affected: [] as string[] });
  const [handed, setHanded] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<App | null>(null);
  const [note, setNote] = useState<Record<string, { subject: string; text: string; to: string; account: string }>>({});
  const [back, setBack] = useState<Record<string, string>>({});
  const [showClosed, setShowClosed] = useState(false);
  const [sets, setSets] = useState<{ signature: string; watchDays: number; perDay: number } | null>(null);

  // ?open=<id> from the Board or a notification; #report=… a hand-off from another network (the fragment never reaches a server)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("open");
    if (q) setOpen(q);
    const take = () => {
      const h = readHandoff(window.location.hash);
      if (!h) return;
      setPaste({ text: h.text, app: h.app, affected: h.affected });
      setHanded(true);
      history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    take();
    // a hand-off link opened while this page is already showing changes only the fragment: no new load
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
  useEffect(() => {
    if (v?.settings && !sets) setSets(v.settings);
  }, [v?.settings, sets]);

  const apps = v?.apps ?? [];
  const nets = v?.networks ?? {};
  const all = v?.incidents ?? [];
  const live = all.filter((i) => i.state !== "closed" && i.state !== "muted");
  const done = all.filter((i) => i.state === "closed" || i.state === "muted");
  const netName = (n: string) => (n === "here" ? "this network" : (nets[n] ?? n));
  const act = (key: string, body: Record<string, unknown>) => void run(key, body, (j) => String(j.said ?? "Done."));

  const card = (i: Incident) => {
    const app = apps.find((a) => a.id === i.app);
    const isOpen = open === i.id;
    const cf = causeAndFix(i.fix?.summary ?? "");
    const n = note[i.id] ?? (i.note ? { subject: i.note.subject, text: i.note.text, to: i.note.to ?? "", account: i.note.account ?? "" } : null);
    const from = v?.senders && fromView(v.senders, n?.account);
    const noBox = from?.list.length === 0;
    const goes = { ...n, account: from?.id || n?.account }; // the mailbox shown, also when another one was chosen that is gone
    const k = (s: string) => `${s}:${i.id}`;
    const tone = i.state === "stuck" || i.back ? ROSE : i.state === "review" || i.state === "unplaced" || i.state === "elsewhere" ? AMBER : i.state === "live" || i.state === "closed" ? GREEN : { color: "var(--color-ink-dim)" };
    return (
      <div key={i.id} className="panel flex flex-col p-0" style={isOpen ? { borderColor: "var(--page-accent)" } : undefined}>
        <button type="button" className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5 text-left" onClick={() => setOpen(isOpen ? null : i.id)}>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">
              {withApp(app?.name ?? namedApp(i), i.title)}
              {i.back ? <span className="ml-2 text-[11px]" style={ROSE}>came back ×{i.back}</span> : null}
            </p>
            <p className="truncate text-[12px] text-ink-faint">
              {i.error}
              {i.where ? ` · ${i.where}` : ""}
            </p>
          </div>
          <div className="flex flex-col items-end text-[12px]">
            <span style={tone}>{STATE_WORDS[i.state]}</span>
            <span className="text-ink-faint">
              {i.count}× · {ago(i.lastAt)}
            </span>
          </div>
        </button>
        {isOpen && (
          <div className="flex flex-col gap-3 px-4 py-3 text-[13px] text-ink-dim">
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              {STEPS.map((s, n2) => (
                <span key={s.key} className="rounded-full border px-2 py-0.5" style={n2 < stepsDone(i) ? { borderColor: "var(--ac-lime)", color: "var(--ac-lime)" } : { borderColor: "var(--color-line)", color: "var(--color-ink-faint)" }}>
                  {n2 < stepsDone(i) ? "✓ " : ""}
                  {s.label}
                </span>
              ))}
            </div>
            <p>
              Seen {i.count} time{i.count === 1 ? "" : "s"} between {when(i.firstAt)} and {when(i.lastAt)}
              {i.affected.length ? `, hitting ${i.affected.join(", ")}` : ""}. From {i.source === "email" ? "an email" : i.source === "site" ? "site health" : i.source === "github" ? "a GitHub issue" : "you"}
              {i.trusted ? "" : " (a sender not yet confirmed as this app's)"}.{i.why ? ` Now: ${i.why}.` : ""}
            </p>
            {i.url && (
              <a href={i.url} target="_blank" rel="noreferrer" className="text-[12px] underline">
                Open the source
              </a>
            )}

            {i.state === "unplaced" && (
              <div className="flex flex-col gap-2 rounded-md border border-line p-3">
                <p className="text-ink">
                  {namedApp(i) ? `Which project is ${namedApp(i)}?` : "Which project is this? Its alert doesn't name one."}
                  {all.filter((x) => x.state === "unplaced" && placeKey(x) === placeKey(i)).length > 1 ? " The answer is for all of its failures that wait." : ""}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(i.suggest ?? []).map((s) => (
                    <SmallButton key={s.repo} accent disabled={!!busy} onClick={() => act(k("place"), { action: "place", id: i.id, repo: s.repo })}>
                      {s.repo} on {s.hostLabel}
                    </SmallButton>
                  ))}
                  {Object.entries(nets).map(([id, name]) => (
                    <SmallButton key={id} disabled={!!busy} onClick={() => act(k("place"), { action: "place", id: i.id, network: id })}>
                      It belongs to {name}
                    </SmallButton>
                  ))}
                  <SmallButton onClick={() => setEdit({ ...blankApp, name: namedApp(i), words: namedApp(i) ? [namedApp(i).toLowerCase()] : [] })}>Set it up on the map…</SmallButton>
                </div>
              </div>
            )}

            {i.state === "elsewhere" && app && (
              <div className="flex flex-col gap-2 rounded-md border border-line p-3">
                <p>
                  {app.name} lives in <b>{netName(app.network)}</b>, so it is fixed there, by that network&apos;s own machines. The hand-off opens {netName(app.network)}&apos;s Daedalus with this alert filled in (it travels in the address&apos;s # part, which no server sees); press Save there.
                </p>
                <div className="flex flex-wrap gap-2">
                  {v?.links?.[i.id] ? (
                    <a href={v.links[i.id]!} target="_blank" rel="noreferrer" className="rounded-md border px-2 py-1 font-mono text-[10px]" style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}>
                      Hand it to {netName(app.network)}
                    </a>
                  ) : (
                    <span className="text-[12px]" style={AMBER}>
                      This machine isn&apos;t connected to the web front, so the link can&apos;t be made: copy the alert and paste it on {netName(app.network)}&apos;s Incidents page.
                    </span>
                  )}
                  <SmallButton onClick={() => void navigator.clipboard?.writeText(`${i.title}\n${i.text}`)}>Copy the alert</SmallButton>
                </div>
              </div>
            )}

            {i.fix && (
              <div className="flex flex-col gap-1 rounded-md border border-line p-3">
                <p className="text-ink">
                  The fix: Autopilot on {i.fix.hostLabel}
                  {i.fix.branch ? `, branch ${i.fix.branch}` : ""}
                  {i.fix.turns ? `, ${counted(i.fix.turns, "turn")}` : ""}
                  {i.fix.state && i.fix.state !== "running" ? ` (${i.fix.state})` : ""}
                </p>
                {cf.cause && <p>Cause: {cf.cause}</p>}
                {cf.fix && <p>Fix: {cf.fix}</p>}
                {i.fix.why && i.state === "stuck" && <p style={ROSE}>{i.fix.why}</p>}
                {!!i.fix.tests?.length && (
                  <ul className="ml-4 list-disc text-[12px]">
                    {i.fix.tests.map((t, n2) => (
                      <li key={n2} style={t.status === "passed" ? GREEN : t.status === "failed" ? ROSE : undefined}>
                        {t.status === "passed" ? "✓" : t.status === "failed" ? "✗" : "○"} {t.text}
                      </li>
                    ))}
                  </ul>
                )}
                <a className="text-[12px] underline" href={`/workbench?folder=${encodeURIComponent(i.fix.folder)}&host=${encodeURIComponent(i.fix.host)}`}>
                  Open in the Workbench
                </a>
              </div>
            )}
            {i.pr?.url && (
              <p>
                Pull request:{" "}
                <a className="underline" href={i.pr.url} target="_blank" rel="noreferrer">
                  {i.pr.number ? `#${i.pr.number}` : i.pr.url}
                </a>{" "}
                ({(i.pr.state ?? "open").toLowerCase()})
              </p>
            )}
            {i.state === "live" && app?.markFixed && (
              <p style={AMBER}>
                Mark it fixed in {app.name} too ({app.markFixed}), so a new failure is reported to you.
              </p>
            )}

            {n && (
              <div className="flex flex-col gap-2 rounded-md border border-line p-3">
                <p className="text-ink">The note to {i.affected.join(", ") || "the people it hit"}{i.note?.sentAt ? " (dealt with)" : i.note?.inDrafts ? " (in your Drafts)" : ""}</p>
                <input className={agentInput} value={n.to} placeholder="Who it goes to (email addresses)" onChange={(e) => setNote({ ...note, [i.id]: { ...n, to: e.target.value } })} />
                <input className={agentInput} value={n.subject} onChange={(e) => setNote({ ...note, [i.id]: { ...n, subject: e.target.value } })} />
                <textarea className={`${agentInput} min-h-[180px]`} value={n.text} onChange={(e) => setNote({ ...note, [i.id]: { ...n, text: e.target.value } })} />
                {/* rule 391: the app's own mailbox or the one the alert came to, as long as it is connected */}
                <FromPick from={from} onPick={(account) => setNote({ ...note, [i.id]: { ...n, account } })} disabled={!!busy} />
                <div className="flex flex-wrap gap-2">
                  <SmallButton disabled={!!busy} onClick={() => void run(k("ns"), { action: "note-save", id: i.id, ...n }, () => "Saved.")}>Save changes</SmallButton>
                  <SmallButton disabled={!!busy || noBox} onClick={() => void run(k("ns"), { action: "note-save", id: i.id, ...goes }).then((j) => j && act(k("nd"), { action: "note-drafts", id: i.id }))}>Put in my Drafts</SmallButton>
                  <SmallButton accent disabled={!!busy || noBox || !n.to.trim()} onClick={() => void run(k("ns"), { action: "note-save", id: i.id, ...goes }).then((j) => j && act(k("nsend"), { action: "note-send", id: i.id }))}>
                    Send
                  </SmallButton>
                  <SmallButton disabled={!!busy} onClick={() => act(k("nr"), { action: "note-draft", id: i.id })}>Write it again</SmallButton>
                  {!i.note?.sentAt && i.state === "live" && <SayLink draft={`note:${i.id}`} />}
                  {!i.note?.sentAt && <SmallButton onClick={() => act(k("ndone"), { action: "note-done", id: i.id })}>I sent it myself</SmallButton>}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {(i.state === "new" || i.state === "stuck" || i.state === "review") && app?.network === "here" && (
                <SmallButton accent={i.state !== "review"} disabled={!!busy} onClick={() => act(k("inv"), { action: "investigate", id: i.id, note: back[i.id] || undefined })}>
                  {i.state === "new" ? "Investigate & fix" : back[i.id] ? "Send it back with my note" : "Try again"}
                </SmallButton>
              )}
              {i.state === "review" && (
                <SmallButton accent disabled={!!busy} onClick={() => act(k("ship"), { action: "ship", id: i.id })}>
                  Ship it (pull request)
                </SmallButton>
              )}
              {(i.state === "shipping" || i.state === "review") && <SmallButton disabled={!!busy} onClick={() => act(k("live"), { action: "live", id: i.id })}>It&apos;s live now</SmallButton>}
              {i.state === "live" && !i.note && !!i.affected.length && <SmallButton disabled={!!busy} onClick={() => act(k("nr"), { action: "note-draft", id: i.id })}>Draft the note now</SmallButton>}
              {i.state !== "closed" && i.state !== "muted" && <SmallButton onClick={() => act(k("mute"), { action: "mute", id: i.id, hours: 24 })}>Mute a day</SmallButton>}
              {i.state !== "closed" ? <SmallButton onClick={() => act(k("close"), { action: "close", id: i.id })}>Close</SmallButton> : <SmallButton onClick={() => act(k("reopen"), { action: "reopen", id: i.id })}>Open again</SmallButton>}
            </div>
            {(i.state === "review" || i.state === "stuck") && (
              <input className={agentInput} value={back[i.id] ?? ""} placeholder="A note for Autopilot if you send it back (what's wrong with the fix)" onChange={(e) => setBack({ ...back, [i.id]: e.target.value })} />
            )}

            <details className="text-[12px]">
              <summary className="cursor-pointer text-ink-faint">The alert and what happened ({i.log.length})</summary>
              <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-line p-2 text-[11px]">{i.text}</pre>
              <ul className="mt-2 flex flex-col gap-0.5">
                {i.log.map((l, n2) => (
                  <li key={n2}>
                    <span className="text-ink-faint">{when(l.at)}</span> {l.text}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </div>
    );
  };

  const byHand = (
    <FoldPanel key={String(handed)} title="Report one by hand" says="paste the alert's text" start={handed}>
      <div className="flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        {handed && <p style={AMBER}>Handed over from another network: check the alert below and press Save.</p>}
        <textarea className={`${agentInput} min-h-[90px]`} value={paste.text} placeholder="Paste an alert (the email's text) to report it by hand" onChange={(e) => setPaste({ ...paste, text: e.target.value })} />
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${agentInput} max-w-xs min-w-0 flex-1 basis-60`} value={paste.app} placeholder="App (if the alert doesn't say)" onChange={(e) => setPaste({ ...paste, app: e.target.value })} />
          <SmallButton accent disabled={!!busy || paste.text.trim().length < 10} onClick={() => void run("report", { action: "report", text: paste.text, app: paste.app || undefined, affected: paste.affected.length ? paste.affected : undefined }, (j) => String(j.said ?? "Saved.")).then((j) => {
            if (j) {
              setPaste({ text: "", app: "", affected: [] });
              setHanded(false);
              if (typeof j.id === "string") setOpen(j.id);
            }
          })}>
            Save
          </SmallButton>
          {msg && <span className="text-[12px] text-ink">{msg}</span>}
        </div>
      </div>
    </FoldPanel>
  );

  return (
    <div className="flex flex-col gap-4">
      <HowItWorks fresh={Boolean(v && !v.error && !live.length && !done.length)}>
        An app&apos;s failure, followed to the end. Alerts come from your mail (an app&apos;s own &quot;is failing&quot; notices and monitoring services), from site health and from GitHub issues labelled as bugs; repeats join one incident. For an app on your project map, Autopilot fixes it on its own branch on the machine with the project (by itself only for alerts from the app&apos;s own senders; a tap otherwise), you ship it as a pull request, Daedalus notices the merge, watches for the failure coming back, and drafts a note to the people it hit for you to send. An app that lives in another network is handed over there. {v?.home && !v.home.isThis ? `It runs on ${v.home.label}.` : ""}
      </HowItWorks>
      {msg && <p role="status" className="text-[13px] text-ink">{msg}</p>}
      {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}

      {handed && byHand}
      {!v && <p className="text-[13px] text-ink-faint">Looking…</p>}
      {live.length ? live.map(card) : v && !v.error && <Nothing of={{ icon: "check", hue: "violet" }} seed="no incidents" className="text-[13px] text-ink-faint">No open incidents.</Nothing>}
      {done.length > 0 && (
        <div className="flex flex-col gap-2">
          <SmallButton onClick={() => setShowClosed(!showClosed)}>{showClosed ? "Hide" : "Show"} closed and muted ({done.length})</SmallButton>
          {showClosed && done.map(card)}
        </div>
      )}

      {!handed && byHand}

      <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <div className="flex flex-wrap items-center gap-2">
          <p className="flex-1 text-sm font-semibold text-ink">Project map</p>
          <SmallButton onClick={() => setEdit({ ...blankApp })}>+ Add an app</SmallButton>
        </div>
        <p className="text-[12px]">Which network, repository and alert senders each app has. The first alert from an app that isn&apos;t here asks you which project it is; a tap on Investigate also teaches its sender, so the next alert starts by itself.</p>
        {apps.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
            <div className="min-w-0 flex-1">
              <p className="text-ink">{a.name}</p>
              <p className="text-[12px] text-ink-faint">
                {a.network === "here" ? a.repo || "no repository yet" : `lives in ${netName(a.network)}`} · {a.senders.length ? a.senders.join(", ") : "no alert senders yet"} · {a.auto ? "starts by itself" : "waits for your tap"}
              </p>
            </div>
            <SmallButton onClick={() => setEdit({ ...a, repo: a.repo ?? "" })}>Change</SmallButton>
            <RemoveButton words verb="Remove" what={`the app ${a.name}`} onRemove={() => act(`rm:${a.id}`, { action: "app-remove", appId: a.id })} />
          </div>
        ))}
        {edit && (
          <div className="flex flex-col gap-2 rounded-md border border-line p-3">
            <label className="flex flex-col gap-1">Name<input className={agentInput} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="flex flex-col gap-1">
              Lives in
              <select className={agentInput} value={edit.network} onChange={(e) => setEdit({ ...edit, network: e.target.value })}>
                <option value="here">this network</option>
                {Object.entries(nets).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {edit.network === "here" && <label className="flex flex-col gap-1">Repository (owner/name)<input className={agentInput} value={edit.repo ?? ""} placeholder="owner/name" onChange={(e) => setEdit({ ...edit, repo: e.target.value })} /></label>}
            <label className="flex flex-col gap-1">Alert senders (addresses or @domains; only these start a fix by themselves)<input className={agentInput} value={edit.senders.join(", ")} onChange={(e) => setEdit({ ...edit, senders: e.target.value.split(",").map((x) => x.trim()) })} /></label>
            <label className="flex flex-col gap-1">Names its alerts use<input className={agentInput} value={edit.words.join(", ")} onChange={(e) => setEdit({ ...edit, words: e.target.value.split(",").map((x) => x.trim()) })} /></label>
            <label className="flex flex-col gap-1">Its websites (site health site ids or host names)<input className={agentInput} value={edit.sites.join(", ")} onChange={(e) => setEdit({ ...edit, sites: e.target.value.split(",").map((x) => x.trim()) })} /></label>
            <label className="flex flex-col gap-1">Where it is marked fixed in the app (said when the fix is live)<input className={agentInput} value={edit.markFixed ?? ""} placeholder="Settings → When a page fails" onChange={(e) => setEdit({ ...edit, markFixed: e.target.value })} /></label>
            <label className="flex items-center gap-2">
              Notes go out from
              <select className={`${agentInput} w-auto`} value={edit.mailbox ?? ""} onChange={(e) => setEdit({ ...edit, mailbox: e.target.value || undefined })}>
                <option value="">the mailbox the alert came to</option>
                {(v?.accounts ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.auto} onChange={(e) => setEdit({ ...edit, auto: e.target.checked })} />Start investigating by itself (alerts from its own senders only)</label>
            <div className="flex gap-2">
              <SmallButton accent disabled={!!busy || !edit.name.trim()} onClick={() => void run("app", { action: "app-save", app: { ...edit, id: edit.id || undefined } }, (j) => String(j.said ?? "Saved.")).then((j) => j && setEdit(null))}>Save</SmallButton>
              <SmallButton onClick={() => setEdit(null)}>Cancel</SmallButton>
            </div>
          </div>
        )}
      </div>

      {sets && (
        <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
          <p className="text-sm font-semibold text-ink">Settings</p>
          <label className="flex flex-col gap-1">The line a note to customers ends with<input className={agentInput} value={sets.signature} placeholder="Your name" onChange={(e) => setSets({ ...sets, signature: e.target.value })} /></label>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <label className="leading-9">Watch a live fix for<input className={agentNumber} type="number" min={1} max={30} value={sets.watchDays} onChange={(e) => setSets({ ...sets, watchDays: Number(e.target.value) })} />days</label>
            <label className="leading-9">At most<input className={agentNumber} type="number" min={0} max={30} value={sets.perDay} onChange={(e) => setSets({ ...sets, perDay: Number(e.target.value) })} />fixes started by themselves a day</label>
          </div>
          <div>
            <SmallButton disabled={!!busy} onClick={() => act("settings", { action: "settings", settings: sets })}>Save settings</SmallButton>
          </div>
        </div>
      )}
      <StandingWishes of="note" />
    </div>
  );
}
