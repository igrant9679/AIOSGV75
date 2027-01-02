"use client";

import FoldPanel from "@/components/ui/FoldPanel";
import HowItWorks from "@/components/ui/HowItWorks";
import { counted } from "@/lib/countWords";
import { timeText } from "@/lib/hourWords";
import Link from "next/link";
import { useState } from "react";
import { CONNECT_AT, fromView, NO_MAILBOX, type FromView } from "@/lib/senderRules";
import FromPick from "./FromPick";
import { sessionHref } from "@/lib/sessionAddress";
import { WhyNot } from "./DraftCard";
import { SmallButton } from "./SessionPanel";
import StandingWishes, { SayLink } from "./StandingWishes";
import { agentInput, AMBER, ROSE, useAgentApi, when } from "./useAgentApi";
import RemoveButton from "../ui/RemoveButton";

type Source = { kind: "commits" | "latest" | "since" | "help"; repo: string; branch: string; path?: string; pattern?: string };
type Stream = { id: string; name: string; app: string; target?: "teams" | "site"; forums?: string[]; area?: string; areaShown?: string | null; areaFrom?: "you" | "repository" | null; routeProblem?: string | null; chatId: string; chatName: string; sources: Source[]; schedule: { weekday: number; time: string; tz: string }; enabled: boolean; lastPostAt?: number; lastEmailAt?: number; avoid: string[]; test?: boolean; nextSlot: number; since: number; auto?: { on: boolean; quietMin: number; gapHours: number }; email?: { account?: string; people: Person[] } };
type Person = { address: string; name?: string; on: boolean };
type Run = {
  id: string; stream: string; streamName: string; chatName: string; target?: "teams" | "site"; kind?: "update" | "question"; via?: "email"; gist?: string; by: "schedule" | "you" | "session" | "work"; scheduledFor?: number; ranAt: number; since: number;
  state: "drafting" | "nothing" | "drafted" | "approved" | "posting" | "posted" | "failed" | "declined"; afterSession?: string;
  emailTo?: string[]; emailed?: { to: string; ok: boolean; error?: string; at: number }[];
  commits: { sha: string; title: string; date: number }[]; /** more than are sent here (a finished run's) */ moreCommits?: number; docs?: string[]; text?: string; html?: string; hash?: string; problems?: string[]; dropped?: string[]; why?: string; edited?: boolean; newerAt?: number;
  approvedBy?: string; approvedAt?: number; declinedBy?: string; reason?: string; skipped?: boolean; route?: string; postedAt?: number; link?: string; sessionId?: string; error?: string; tries?: number; finishedAt?: number;
  posts?: { forum: string; url?: string; already?: boolean; held?: boolean; error?: string }[];
  answers?: { at: number; count: number; text: string }; answersAsked?: boolean; seenReplies?: number;
  replyCount?: number; replies?: { link: string; author: string; title: string; text: string; at: number }[];
};
type Flag = { id: string; kind: "draft" | "stale" | "failed" | "replies"; title: string; detail?: string; at: number; runId: string };
type Watch = { id: string; stream: string; key: string; env?: string; machine?: string; title?: string; quietMin: number; armedAt: number; state: "watching" | "drafted" | "done" | "expired" | "cancelled"; runId?: string; line: string; endedAt?: number };
type LiveRow = { key: string; machine: string; title: string; project: string; status: string; lastActivity?: number };
type View = { error?: string; home?: { label: string; isThis: boolean }; routes?: Record<string, "teams" | "site">; areas?: string[]; streams?: Stream[]; runs?: Run[]; flags?: Flag[]; asked?: string[]; questions?: { id: string; stream: string; gist: string; at: number }[]; watches?: Watch[]; networks?: { id: string; name: string }[]; mailboxes?: { id: string; label: string; address: string }[]; usualSender?: string };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const STATE: Record<Run["state"], string> = { drafting: "drafting…", nothing: "nothing to post", drafted: "drafted: waiting for your Yes", approved: "approved: posting soon", posting: "posting…", posted: "posted", failed: "failed", declined: "declined" };
const preview = "text-[13px] leading-relaxed text-ink [&_b]:font-semibold [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1.5 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-6";
const isSite = (x: { target?: string }) => x.target === "site";
const fromOf = (v: View | null, s?: Stream): FromView | undefined => (v?.mailboxes ? fromView({ list: v.mailboxes, usual: v.usualSender ?? "" }, s?.email?.account, true) : undefined);
/** rule 198: an email-only update (sent to the ticked people on the Yes, posted nowhere) */
const byEmail = (x: { via?: string }) => x.via === "email";
/** a run's state in words: an email-only update is emailed, not posted */
const stateText = (r: Run) => (!byEmail(r) ? STATE[r.state] : ({ approved: "approved: emailing soon", posting: "emailing…", posted: "emailed" } as Partial<Record<Run["state"], string>>)[r.state] ?? STATE[r.state]);
/** rule 198: Draft now's recap choices (RECAP_DAYS in lib/teamsUpdatesRules.ts) */
const RECAP = [7, 14, 30];
/** where a post goes, in words */
const dest = (x: { target?: string; chatName: string }) => (isSite(x) ? `a new topic in the MeYouSocial forums (${x.chatName.replace(/^MeYouSocial:\s*/, "")}), as the AI team` : `the Teams chat \u201c${x.chatName}\u201d`);
const srcText = (s: Source) => (s.kind === "commits" ? `what went live on ${s.repo} (${s.branch})` : s.kind === "latest" ? `the newest ${s.pattern} on ${s.branch}` : s.kind === "since" ? `${s.path}: the parts dated since the last post` : `${s.path}: the app's help text`);

function Approval({ r, busy, run, people, from }: { r: Run; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"]; people: Person[]; /** rule 391: the mailbox of its stream; none = an older home doesn't say */ from?: FromView }) {
  const to = r.emailTo ?? [];
  const tick = (address: string, on: boolean) => void run(`et${r.id}`, { action: "email-to", id: r.id, to: on ? [...to, address] : to.filter((a) => a !== address) }, (j) => String(j.said ?? "Saved."));
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(r.text ?? "");
  const [showCommits, setShowCommits] = useState(false);
  const [no, setNo] = useState(false);
  const held = !!r.problems?.length;
  const site = isSite(r);
  const email = byEmail(r);
  return (
    <div className="panel flex flex-col p-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <div className="min-w-[14rem] flex-1">
          <p className="text-sm font-semibold text-ink">{r.streamName} <span className="text-[12px] font-normal text-ink-faint">· drafted {when(r.ranAt)}{r.by === "schedule" ? " by the schedule" : r.by === "work" ? " when new work landed" : r.by === "session" ? ` when \u201c${r.afterSession ?? "a session"}\u201d finished` : ""}{r.edited ? " · edited" : ""}</span></p>
          <p className="text-[13px] text-ink-dim">To <b className="text-ink">{email ? "email only" : dest(r)}</b>{email ? " (nothing is posted)" : ""}{r.kind === "question" ? " · a question for members" : ` · covers ${r.commits.length} commit${r.commits.length === 1 ? "" : "s"} since ${when(r.since)}${r.docs?.length ? ` and ${r.docs.join(", ")}` : ""}`}</p>
          {r.gist && <p className="text-[12px] text-ink-faint">You asked: {r.gist}</p>}
        </div>
        {r.kind !== "question" && <SmallButton onClick={() => setShowCommits(!showCommits)}>{showCommits ? "Hide commits" : "Commits"}</SmallButton>}
        <SayLink draft={`update:${r.id}`} />
        <SmallButton onClick={() => { setText(r.text ?? ""); setEditing(!editing); }}>{editing ? "Cancel edit" : "Edit"}</SmallButton>
      </div>
      {held && <p className="px-4 pt-3 text-[13px]" style={ROSE}>Held: {r.problems!.join("; ")}. Edit the text to take it out; Yes works once the check passes.</p>}
      {!!r.newerAt && <p className="px-4 pt-2 text-[12px] text-ink-faint">{`More work landed ${when(r.newerAt)}. You changed these words, so they stay; the newer work comes in the next update.`}</p>}
      {!!r.dropped?.length && <p className="px-4 pt-2 text-[12px] text-ink-faint">Left out because they didn&apos;t trace to a commit in the period: {r.dropped.join("; ")}</p>}
      {showCommits && (
        <ul className="mx-4 mt-3 max-h-56 overflow-auto rounded-md border border-line p-2 text-[12px] text-ink-dim">
          {r.commits.map((c) => <li key={c.sha}><code className="text-ink-faint">{c.sha.slice(0, 7)}</code> {new Date(c.date).toLocaleDateString()} · {c.title}</li>)}
        </ul>
      )}
      {editing ? (
        <div className="flex flex-col gap-2 px-4 py-3">
          <p className="text-[12px] text-ink-faint">A blank line ends a block; &quot;- &quot; is a bullet, &quot;1. &quot; a numbered section, an indented &quot;- &quot; a bullet inside it, **text** bold.</p>
          <textarea className={`${agentInput} min-h-80 font-mono`} value={text} onChange={(e) => setText(e.target.value)} />
          <div><SmallButton accent disabled={!!busy} onClick={() => void run(`ed${r.id}`, { action: "edit", id: r.id, text }, (j) => String(j.said ?? "Saved.")).then((j) => j && setEditing(false))}>Save</SmallButton></div>
        </div>
      ) : (
        <div className="mx-4 my-3 rounded-md border border-line px-4 py-2">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-ink-faint">{email ? "As it will look in the email (the first line is the subject)" : site ? "As it will look on MeYouSocial (the first line is the topic's title)" : "As it will look in Teams"}</p>
          {/* our own HTML: every character of the text is escaped by textToHtml before **bold** and lists are added */}
          <div className={preview} dangerouslySetInnerHTML={{ __html: r.html ?? "" }} />
        </div>
      )}
      {email && !people.length && <p className="border-t border-line px-4 py-2 text-[12px]" style={AMBER}>Nobody is on this stream&apos;s email list any more: add people under Email each post to on its card, or press No.</p>}
      {people.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-[12px] text-ink-dim">
          <span className="text-ink-faint">{email ? "Email it to:" : "Also email it to:"}</span>
          {people.map((p) => (
            <label key={p.address} className="flex items-center gap-1.5">
              <input type="checkbox" disabled={!!busy} checked={to.includes(p.address)} onChange={(e) => tick(p.address, e.target.checked)} />
              {p.name ? `${p.name} (${p.address})` : p.address}
            </label>
          ))}
          {(email || !!to.length) && <FromPick from={from} look="basis-full text-[12px]" />}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
        {email ? (
          <SmallButton accent disabled={!!busy || held || editing || !to.length || from?.list.length === 0 || from?.lost} onClick={() => { if (confirm(`Email this to ${to.length} ${to.length === 1 ? "person" : "people"} now? Nothing is posted to Teams or the forums.`)) void run(`ok${r.id}`, { action: "approve", id: r.id, hash: r.hash, to }, (j) => String(j.said ?? "Approved.")); }}>Yes, email it</SmallButton>
        ) : (
          <SmallButton accent disabled={!!busy || held || editing} onClick={() => { if (confirm(`Post this as ${dest(r)} now?${to.length ? ` It will also be emailed to ${to.length} ${to.length === 1 ? "person" : "people"}.` : ""}`)) void run(`ok${r.id}`, { action: "approve", id: r.id, hash: r.hash, to }, (j) => String(j.said ?? "Approved.")); }}>{to.length ? "Yes, post and email it" : "Yes, post it"}</SmallButton>
        )}
        <SmallButton disabled={!!busy} onClick={() => setNo(!no)}>No</SmallButton>
        <span className="text-[12px] text-ink-faint">{email ? (to.length ? "Nothing is sent until you press Yes." : "Tick who gets it, then Yes.") : "Nothing is posted until you press Yes."}</span>
      </div>
      {no && (
        <div className="max-w-xl px-4 pb-3">
          <WhyNot ask={r.kind === "question" ? "reason" : "update"} busy={!!busy} onBack={() => setNo(false)} onNo={(reason, skip) => void run(`no${r.id}`, { action: "decline", id: r.id, reason, ...(skip ? { skip: true } : {}) }, (j) => String(j.said ?? "Declined."))} />
        </div>
      )}
    </div>
  );
}

function Routes({ v, busy, run }: { v: View | null; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"] }) {
  const routes = v?.routes ?? {};
  const names = [...new Set([...(v?.areas ?? []), ...Object.keys(routes)])];
  const set = (area: string, to: string) => {
    const next: Record<string, string> = { ...routes };
    if (to) next[area] = to;
    else delete next[area];
    void run(`ro${area}`, { action: "routes", routes: next }, () => "Saved.");
  };
  return (
    <div className="flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
      <p className="text-[12px] text-ink-faint">A stream belongs to an area (set on its card, or taken from its repository&apos;s area in Work). A stream on the wrong side of this rule can&apos;t be added, drafted or approved.</p>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {names.map((a) => (
          <label key={a} className="flex items-center gap-2">{a}
            <select className={`${agentInput} w-auto`} disabled={!!busy} value={routes[a] ?? ""} onChange={(e) => set(a, e.target.value)}>
              <option value="">either</option>
              <option value="teams">Teams chats</option>
              <option value="site">MeYouSocial forums</option>
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}

type Api = ReturnType<typeof useAgentApi<View>>["run"];

/** Add a stream, or change where one posts, its name and its repositories (the owner's ask, 2026-12-18). */
function StreamForm({ s, v, busy, run, done }: { s?: Stream; v: View | null; busy: string | null; run: Api; done: () => void }) {
  const routes = v?.routes ?? {};
  const [name, setName] = useState(s?.name ?? "");
  const [area, setArea] = useState(s?.area ?? "");
  const [target, setTarget] = useState<"teams" | "site">(s ? (isSite(s) ? "site" : "teams") : "teams");
  const [chat, setChat] = useState(s && !isSite(s) ? s.chatId : "");
  const [chatName, setChatName] = useState(s && !isSite(s) ? s.chatName : "");
  const [forums, setForums] = useState((s?.forums ?? []).join(", "));
  const [repos, setRepos] = useState(s ? s.sources.filter((x) => x.kind === "commits").map((x) => (x.branch === "main" ? x.repo : `${x.repo}@${x.branch}`)).join("\n") : "");
  const pickArea = (a: string) => {
    setArea(a);
    const to = routes[a];
    if (to) setTarget(to);
  };
  const rule = area && routes[area];
  const forumList = forums.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const save = () => {
    const where = target === "site" ? { forums: forumList } : { chat, chatName };
    const body = s
      ? { action: "stream", stream: s.id, name, target, repos, ...where }
      : { action: "add", stream: { name, app: name, target, repos, ...(area ? { area } : {}), ...where } };
    void run(s ? `sf${s.id}` : "sfnew", body, (j) => String(j.said ?? "Saved.")).then((j) => j && done());
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3 text-[12px]">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1">Name
          <input className={`${agentInput} w-full`} value={name} placeholder="e.g. Our app, for members" onChange={(e) => setName(e.target.value)} />
        </label>
        {!s && (
          <label className="flex flex-col gap-1">Area
            <select className={`${agentInput} w-auto`} value={area} onChange={(e) => pickArea(e.target.value)}>
              <option value="">not set</option>
              {(v?.areas ?? []).map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1">Posts to
          <select className={`${agentInput} w-auto`} value={target} onChange={(e) => setTarget(e.target.value === "site" ? "site" : "teams")}>
            <option value="teams">a Teams chat</option>
            <option value="site">MeYouSocial forums</option>
          </select>
        </label>
      </div>
      {rule && rule !== target && <p style={ROSE}>{`${area} posts go to ${rule === "site" ? "the MeYouSocial forums" : "Teams chats"} (your rule), so this won\u2019t save.`}</p>}
      {target === "teams" ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-0 flex-1 basis-72 flex-col gap-1">{"The chat\u2019s link or id (in Teams: \u22ef next to the chat \u2192 Copy link)"}
            <input className={`${agentInput} w-full`} value={chat} placeholder="https://teams.microsoft.com/l/chat/19:…" onChange={(e) => setChat(e.target.value)} />
          </label>
          <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1">{"The chat\u2019s name, as Teams shows it"}
            <input className={`${agentInput} w-full`} value={chatName} onChange={(e) => setChatName(e.target.value)} />
          </label>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 basis-72 flex-col gap-1">Forums (up to 20, their slugs, comma-separated)
            <input className={`${agentInput} w-full`} value={forums} placeholder="velocity, announcements" onChange={(e) => setForums(e.target.value)} />
          </label>
          <SmallButton disabled={!!busy} onClick={() => void run("flform", { action: "forums" }, (j) => { const f = (j.forums ?? []) as { slug: string; title: string }[]; return f.length ? `Forums the AI team may post in: ${f.map((x) => `${x.slug} (${x.title})`).join(", ")}` : String(j.error ?? "The site lists no forums the AI team may post in."); })}>{"Show the site\u2019s forums"}</SmallButton>
        </div>
      )}
      <label className="flex flex-col gap-1">{target === "teams" ? "Repositories it reports on (owner/name, or owner/name@branch; one a line)" : "Repositories it reports on (optional: leave empty for questions only)"}
        <textarea className={`${agentInput} min-h-14 w-full`} value={repos} placeholder="owner/repository" onChange={(e) => setRepos(e.target.value)} />
      </label>
      {s && s.sources.some((x) => x.kind !== "commits") && <p className="text-ink-faint">Its write-up and help-text sources stay while their repository is listed.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <SmallButton accent disabled={!!busy || name.trim().length < 2 || (target === "teams" ? !chat.trim() : !forumList.length)} onClick={save}>{s ? "Save" : "Add the stream"}</SmallButton>
        <SmallButton onClick={done}>Cancel</SmallButton>
        {!s && <span className="text-ink-faint">It starts with scheduled drafts off (Friday 3 PM): switch them on from its card.</span>}
      </div>
    </div>
  );
}

/** Rule 193: draft by itself when new work has landed and gone quiet; the Yes still posts it. */
function AutoBox({ s, busy, save }: { s: Stream; busy: string | null; save: (key: string, body: Record<string, unknown>) => void }) {
  const a = s.auto ?? { on: false, quietMin: 60, gapHours: 24 };
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-2 text-[12px]">
      <label className="flex items-center gap-2"><input type="checkbox" disabled={!!busy} checked={a.on} onChange={(e) => save("au", { auto: { on: e.target.checked } })} />Draft by itself when new work lands</label>
      <label className="flex items-center gap-2 whitespace-nowrap">quiet for
        <input type="number" min={15} max={1440} className={`${agentInput} !w-20`} defaultValue={a.quietMin} onBlur={(e) => { const n = Number(e.target.value); if (n && n !== a.quietMin) save("aq", { auto: { quietMin: n } }); }} />min,
      </label>
      <label className="flex items-center gap-2 whitespace-nowrap">at most every
        <input type="number" min={1} max={168} className={`${agentInput} !w-20`} defaultValue={a.gapHours} onBlur={(e) => { const n = Number(e.target.value); if (n && n !== a.gapHours) save("ag", { auto: { gapHours: n } }); }} />hours
      </label>
      <span className="basis-full text-ink-faint">{a.on ? "A draft waiting for your Yes is replaced when more work lands." : "Off: only the weekly day, Draft now, or a session you pick."}</span>
    </div>
  );
}

/** Rule 193: who gets each post by email on the Yes (ticked = by default; each draft's ticks can be changed). */
function EmailBox({ s, v, busy, save }: { s: Stream; v: View | null; busy: string | null; save: (key: string, body: Record<string, unknown>) => void }) {
  const people = s.email?.people ?? [];
  const [add, setAdd] = useState("");
  const put = (next: Person[], account = s.email?.account) => save("em", { email: { account: account ?? "", people: next } });
  const boxes = v?.mailboxes ?? [];
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-ink-faint">Email each post to (on your Yes, one email each, from your mailbox):</span>
        <label className="flex items-center gap-2">From
          <select className={`${agentInput} w-auto`} disabled={!!busy || !boxes.length} value={s.email?.account ?? ""} onChange={(e) => put(people, e.target.value)}>
            <option value="">{boxes.length ? `${(boxes.find((b) => b.id === v?.usualSender) ?? boxes[0]).label} (your usual sender)` : "no mailbox connected"}</option>
            {boxes.map((b) => <option key={b.id} value={b.id}>{`${b.label} (${b.address})`}</option>)}
          </select>
        </label>
      </div>
      {/* rule 391: said where it is looked for, with the way there; an older home says nothing about its mailboxes */}
      {v?.mailboxes && !boxes.length && <p style={AMBER}>{NO_MAILBOX} <Link href={CONNECT_AT} className="inline-block min-h-[28px] underline">Connect one</Link></p>}
      {s.email?.account && !!boxes.length && !boxes.some((b) => b.id === s.email!.account) && <p style={AMBER}>The mailbox chosen here isn&apos;t connected now, so its emails wait. Choose another one, or see <Link href={CONNECT_AT} className="underline">your mailboxes</Link>.</p>}
      {people.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {people.map((p) => (
            <span key={p.address} className="flex items-center gap-1.5">
              <input type="checkbox" disabled={!!busy} checked={p.on} onChange={(e) => put(people.map((x) => (x.address === p.address ? { ...x, on: e.target.checked } : x)))} />
              {p.name ? `${p.name} (${p.address})` : p.address}
              <RemoveButton always size={12} verb="Remove" what={p.name || p.address} disabled={!!busy} onRemove={() => put(people.filter((x) => x.address !== p.address))} />
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${agentInput} min-w-0 flex-1 basis-64`} placeholder="Add: Name <name@company.com>, or just the address (several: one per comma)" value={add} onChange={(e) => setAdd(e.target.value)} />
        <SmallButton disabled={!!busy || !add.trim()} onClick={() => { put([...people, ...add.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean) as unknown as Person[]]); setAdd(""); }}>Add</SmallButton>
      </div>
    </div>
  );
}

/** "Draft when a session finishes" (rule 192): pick a session open now on one of your networks; the draft still waits for your Yes. */
function WatchBox({ s, v, busy, run }: { s: Stream; v: View | null; busy: string | null; run: Api }) {
  const open = (v?.watches ?? []).find((w) => w.stream === s.id && (w.state === "watching" || w.state === "drafted"));
  const last = (v?.watches ?? []).find((w) => w.stream === s.id && !(w.state === "watching" || w.state === "drafted") && w.endedAt && Date.now() - w.endedAt < 86_400_000);
  const [picking, setPicking] = useState(false);
  const [env, setEnv] = useState("home");
  const [list, setList] = useState<LiveRow[] | null>(null);
  const [key, setKey] = useState("");
  const [quiet, setQuiet] = useState(30);
  const load = (e: string) => {
    setEnv(e);
    setList(null);
    setKey("");
    void run(`lv${s.id}`, { action: "live", env: e }, (j) => `${((j.sessions ?? []) as LiveRow[]).length} open session(s).`).then((j) => j && setList((j.sessions ?? []) as LiveRow[]));
  };
  const pick = list?.find((x) => x.key === key);
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2 text-[12px]">
      {open ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1" style={open.state === "drafted" ? AMBER : undefined}>{open.line}</span>
          <SmallButton disabled={!!busy} onClick={() => void run(`uw${open.id}`, { action: "unwatch", id: open.id }, (j) => String(j.said ?? "Stopped."))}>Stop watching</SmallButton>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-ink-faint">{last ? last.line : "Draft this stream’s update when a coding session finishes its work, with what that session says it did."}</span>
          <SmallButton disabled={!!busy || s.sources.length === 0} onClick={() => { setPicking(!picking); if (!picking) load(env); }}>{picking ? "Close" : "Draft when a session finishes"}</SmallButton>
        </div>
      )}
      {picking && !open && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">Network
            <select className={`${agentInput} w-auto`} value={env} disabled={!!busy} onChange={(e) => load(e.target.value)}>
              {(v?.networks ?? [{ id: "home", name: "This network" }]).map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-1 basis-72 flex-col gap-1">Session (open now)
            <select className={`${agentInput} w-full`} value={key} disabled={!list?.length} onChange={(e) => setKey(e.target.value)}>
              <option value="">{list === null ? "Reading…" : list.length ? "Pick one" : "No session is open there now"}</option>
              {(list ?? []).map((x) => <option key={x.key} value={x.key}>{`${x.machine} · ${x.title || x.project} (${x.status})`}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">Quiet for (minutes)
            <input type="number" min={10} max={240} className={`${agentInput} !w-24`} value={quiet} onChange={(e) => setQuiet(Number(e.target.value) || 30)} />
          </label>
          <SmallButton disabled={!!busy || !pick} onClick={() => void run(`wa${s.id}`, { action: "watch", stream: s.id, key, env, quietMin: quiet, machine: pick?.machine, title: pick?.title || pick?.project }, (j) => String(j.said ?? "Watching.")).then((j) => j && setPicking(false))}>Watch it</SmallButton>
        </div>
      )}
    </div>
  );
}

/** Rule 198: Draft now with choices: what it covers (since the last post, or a recap of the last days) and where it goes. */
function DraftNow({ s, busy, run, done }: { s: Stream; busy: string | null; run: Api; done: () => void }) {
  const [days, setDays] = useState(0);
  const [via, setVia] = useState<"post" | "email">("post");
  const people = s.email?.people ?? [];
  const ticked = people.filter((p) => p.on).length;
  const where = isSite(s) ? "the forums" : "the Teams chat";
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-md border border-line p-3 text-[12px]">
      <label className="flex flex-col gap-1">Covering
        <select className={`${agentInput} w-auto`} value={days} disabled={!!busy} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={0}>{via === "email" ? "since the last update" : "since the last post"}</option>
          {RECAP.map((d) => <option key={d} value={d}>{`the last ${d} days`}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">Send it to
        <select className={`${agentInput} w-auto`} value={via} disabled={!!busy} onChange={(e) => setVia(e.target.value === "email" ? "email" : "post")}>
          <option value="post">{ticked ? `${where}, and email (${ticked} ticked)` : where}</option>
          <option value="email" disabled={!people.length}>{people.length ? "email only (nothing posted)" : "email only: add people below first"}</option>
        </select>
      </label>
      <SmallButton accent disabled={!!busy} onClick={() => void run(`d${s.id}`, { action: "draft", stream: s.id, ...(days ? { days } : {}), ...(via === "email" ? { via } : {}) }, (j) => String(j.said ?? "Drafting.")).then((j) => j && done())}>Draft it</SmallButton>
      <span className="basis-full text-ink-faint">{`The draft shows at the top of this page in a minute or two, and on your phone. Nothing is ${via === "email" ? "emailed" : "posted"} until you press Yes on it${via === "email" ? ", and only to the people you tick there" : ""}.`}</span>
    </div>
  );
}

function StreamCard({ s, v, busy, run, asked, asking, areas }: { s: Stream; v: View | null; busy: string | null; run: Api; asked: boolean; asking: number; areas: string[] }) {
  const save = (key: string, body: Record<string, unknown>) => void run(`${key}${s.id}`, { action: "stream", stream: s.id, ...body }, () => "Saved.");
  const [gist, setGist] = useState("");
  const [editing, setEditing] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [set, setSet] = useState(false);
  const site = isSite(s);
  // how it stands, in a line: the rest is set up once (rule 344)
  const ticked = (s.email?.people ?? []).filter((p) => p.on).length;
  const drafts = [s.auto?.on && "when new work lands", s.enabled && `every ${DAYS[s.schedule.weekday]} at ${timeText(s.schedule.time)}`].filter(Boolean).join(" and ") || "only when you ask";
  const watched = (v?.watches ?? []).some((w) => w.stream === s.id && (w.state === "watching" || w.state === "drafted"));
  return (
    <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm font-semibold text-ink">{s.name}{s.test ? <span className="ml-2 text-[11px] font-normal" style={AMBER}>test</span> : null} <span className="text-[12px] font-normal text-ink-faint">→ {site ? `MeYouSocial forums: ${(s.forums ?? []).join(", ")}` : `Teams chat \u201c${s.chatName}\u201d`}</span></p>
        {s.sources.length > 0 && <SmallButton disabled={!!busy || asked} onClick={() => setDrafting(!drafting)}>{asked ? "Drafting soon…" : drafting ? "Close" : "Draft now"}</SmallButton>}
        <button type="button" aria-expanded={set} onClick={() => (setSet(!set), setEditing(false))} className="small-btn cursor-pointer rounded-md border border-line px-2 py-1 font-mono text-[10px] text-ink-dim transition-colors hover:bg-white/[0.06]">{set ? "Close settings" : site ? "Settings and questions" : "Settings"}</button>
      </div>
      <p className="text-[12px] text-ink-faint">Drafts {drafts} · last post {s.lastPostAt ? when(s.lastPostAt) : "none yet"}{ticked ? ` · emailed to ${counted(ticked, "person", "people")}` : ""}</p>
      {s.routeProblem && <p className="text-[12px]" style={ROSE}>{s.routeProblem}: it won&apos;t draft or post until that&apos;s put right.</p>}
      {drafting && !asked && <DraftNow s={s} busy={busy} run={run} done={() => setDrafting(false)} />}
      {!set && watched && <WatchBox s={s} v={v} busy={busy} run={run} />}
      {!set && asking > 0 && <p className="text-[12px]" style={AMBER}>{counted(asking, "question")} being drafted…</p>}
      {set && (
        <>
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-2">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.enabled} onChange={(e) => save("en", { enabled: e.target.checked })} />Scheduled drafts on</label>
            <SmallButton onClick={() => setEditing(!editing)}>{editing ? "Close" : "Change where it posts"}</SmallButton>
          </div>
          {editing && (
            <>
              <StreamForm s={s} v={v} busy={busy} run={run} done={() => setEditing(false)} />
              <div><SmallButton disabled={!!busy} onClick={() => { if (confirm(`Remove the stream \u201c${s.name}\u201d? Its past posts stay in the register; nothing is deleted from Teams or the site.`)) void run(`rm${s.id}`, { action: "remove-stream", stream: s.id }, (j) => String(j.said ?? "Removed.")); }}>Remove this stream</SmallButton></div>
            </>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">Every
              <select className={`${agentInput} w-auto`} value={s.schedule.weekday} onChange={(e) => save("wd", { schedule: { weekday: Number(e.target.value) } })}>
                {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2">at
              <input type="time" className={`${agentInput} w-auto`} defaultValue={s.schedule.time} onBlur={(e) => { if (e.target.value && e.target.value !== s.schedule.time) save("tm", { schedule: { time: e.target.value } }); }} />
            </label>
            <span className="text-[12px] text-ink-faint">{s.schedule.tz.replace("America/New_York", "Eastern")} · next {s.enabled ? when(s.nextSlot) : "— (off)"} · last post {s.lastPostAt ? when(s.lastPostAt) : "none yet"} · the next run reads from {when(s.since)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <label className="flex items-center gap-2">Area
              <select className={`${agentInput} w-auto`} disabled={!!busy} value={s.area ?? ""} onChange={(e) => save("ar", { area: e.target.value })}>
                <option value="">{s.areaFrom === "repository" && s.areaShown ? `${s.areaShown} (from its repository)` : "not set"}</option>
                {areas.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
          </div>
          <p className="text-[12px] text-ink-faint">Reads: {s.sources.length ? s.sources.map(srcText).join(" · ") : "no repository (questions only)"}</p>
          {site && (
            <div className="flex flex-wrap items-end gap-2 text-[12px]">
              <label className="flex min-w-0 flex-1 basis-72 flex-col gap-1">Forums (up to 20, their slugs, comma-separated; each post starts a topic in every one)
                <input className={`${agentInput} w-full`} defaultValue={(s.forums ?? []).join(", ")} onBlur={(e) => { const v = e.target.value.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean); if (v.length && v.join(",") !== (s.forums ?? []).join(",")) save("fo", { forums: v }); }} />
              </label>
              <SmallButton disabled={!!busy} onClick={() => void run(`fl${s.id}`, { action: "forums" }, (j) => { const f = (j.forums ?? []) as { slug: string; title: string }[]; return f.length ? `Forums the AI team may post in: ${f.map((x) => `${x.slug} (${x.title})`).join(", ")}` : String(j.error ?? "The site lists no forums the AI team may post in."); })}>{"Show the site\u2019s forums"}</SmallButton>
            </div>
          )}
          {site && (
            <div className="flex flex-col gap-1.5 border-t border-line pt-2">
              <p className="text-[12px] text-ink-faint">Ask members something: say what you want to learn, and Daedalus drafts the question post for your Yes. Their replies are read from the topic, and you can have them summed up.</p>
              <textarea className={`${agentInput} min-h-16`} placeholder="e.g. Ask the app’s users whether a weekly summary email would help, and what they'd want in it" value={gist} onChange={(e) => setGist(e.target.value)} />
              <div className="flex flex-wrap items-center gap-2">
                <SmallButton disabled={!!busy || gist.trim().length < 10} onClick={() => void run(`q${s.id}`, { action: "question", stream: s.id, gist }, (j) => String(j.said ?? "Drafting.")).then((j) => j && setGist(""))}>Draft the question</SmallButton>
                {asking > 0 && <span className="text-[12px]" style={AMBER}>{asking} question{asking === 1 ? "" : "s"} being drafted…</span>}
              </div>
            </div>
          )}
          {s.sources.length > 0 && <AutoBox s={s} busy={busy} save={save} />}
          {s.sources.length > 0 && <WatchBox s={s} v={v} busy={busy} run={run} />}
          <EmailBox s={s} v={v} busy={busy} save={save} />
          <label className="flex flex-col gap-1 text-[12px]">Never mention (partners, clients; comma-separated)
            <input className={`${agentInput} w-full max-w-xl`} defaultValue={s.avoid.join(", ")} onBlur={(e) => { const v = e.target.value.split(",").map((x) => x.trim()).filter(Boolean); if (v.join(",") !== s.avoid.join(",")) save("av", { avoid: v }); }} />
          </label>
        </>
      )}
    </div>
  );
}

function Answers({ r, busy, run }: { r: Run; busy: string | null; run: ReturnType<typeof useAgentApi<View>>["run"] }) {
  const n = r.replyCount ?? 0;
  return (
    <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold text-ink">{r.streamName}: {(r.text ?? "").split("\n")[0].replace(/\*\*/g, "")} <span className="text-[12px] font-normal text-ink-faint">· {n} repl{n === 1 ? "y" : "ies"}{n > (r.seenReplies ?? 0) ? `, ${n - (r.seenReplies ?? 0)} new` : ""}</span></p>
        <SmallButton disabled={!!busy || r.answersAsked} onClick={() => void run(`an${r.id}`, { action: "answers", id: r.id }, (j) => String(j.said ?? "Summing up."))}>{r.answersAsked ? "Summing up…" : r.answers ? "Sum up again" : "Sum up the answers"}</SmallButton>
        {n > (r.seenReplies ?? 0) && <SmallButton disabled={!!busy} onClick={() => void run(`se${r.id}`, { action: "seen", id: r.id }, () => "Marked as read.")}>Mark read</SmallButton>}
        {(r.posts ?? []).filter((p) => p.url).map((p) => <a key={p.forum} href={p.url} target="_blank" rel="noopener noreferrer" className="text-[12px] underline">{p.forum} ↗</a>)}
      </div>
      {r.answers && <p className="whitespace-pre-wrap rounded-md border border-line px-3 py-2 text-[13px] text-ink">{r.answers.text}<span className="mt-1 block text-[11px] text-ink-faint">Summed up {when(r.answers.at)} from {r.answers.count} repl{r.answers.count === 1 ? "y" : "ies"}</span></p>}
      {!!r.replies?.length && (
        <ul className="max-h-72 overflow-auto rounded-md border border-line p-2 text-[12px]">
          {r.replies.map((x) => <li key={x.link} className="border-b border-line/50 py-1.5 last:border-0"><b className="text-ink">{x.author}</b> <span className="text-ink-faint">{when(x.at)}</span> <a href={x.link} target="_blank" rel="noopener noreferrer" className="underline">open</a><p className="whitespace-pre-wrap">{x.text.slice(0, 600)}</p></li>)}
        </ul>
      )}
    </div>
  );
}

export default function TeamsUpdatesSection() {
  const { v, msg, busy, run } = useAgentApi<View>("/api/teams-updates", 15_000, "Teams & site updates", "page=1");
  const runs = v?.runs ?? [];
  const drafts = runs.filter((r) => r.state === "drafted");
  const flags = (v?.flags ?? []).filter((f) => f.kind !== "draft");
  const questions = runs.filter((r) => r.kind === "question" && r.state === "posted").slice(0, 6);
  const [adding, setAdding] = useState(false);
  // posted, but not everybody had the email: the Register below is folded, and nothing else says it
  const unsent = runs.filter((r) => r.state === "posted" && r.emailed?.some((e) => !e.ok && Date.now() - e.at < 7 * 86_400_000));
  return (
    <div className="flex flex-col gap-4">
      <HowItWorks fresh={Boolean(v && !v.error && !runs.length && !v.streams?.length)}>
        {`Updates post \u201cWhat\u2019s new\u201d and \u201cHow to use it\u201d to your Teams group chats and to the MeYouSocial forums. On each stream\u2019s day (or when you press Draft now) Daedalus reads what went live since that stream\u2019s last post, and Claude drafts the post from the commits, the write-up and the app\u2019s own help text: every item traces to a commit, with no partner or client names, prices, pay, keys or links (and, on the public forums, nothing private at all). A site stream can also ask members a question you describe. A draft waits here for your Yes; nothing is posted without it. Teams posts use the Microsoft 365 connector when it may send, otherwise Chrome with your Teams sign-in on ${v?.home?.label ?? "the Work home"}; site posts start a topic as the MeYouSocial AI team account. Members\u2019 replies come back here, and to the Community agent. The drafts stay on that machine.`}
      </HowItWorks>
      {(flags.length > 0 || unsent.length > 0 || msg || v?.error) && (
        <div className="panel flex flex-col gap-2 p-4 text-[13px] text-ink-dim">
          {flags.map((f) => <p key={f.id} className="text-[12px]" style={f.kind === "failed" ? ROSE : AMBER}>{f.title}{f.detail ? `: ${f.detail}` : ""}</p>)}
          {unsent.map((r) => {
            const bad = (r.emailed ?? []).filter((e) => !e.ok);
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                <p className="min-w-0 flex-1" style={ROSE}>
                  {r.streamName}: {byEmail(r) ? "" : "it is posted, but "}{bad.length} of {counted(r.emailed!.length, "email")} didn&apos;t go{bad[0].error ? `: ${bad[0].error}` : "."}
                </p>
                <SmallButton disabled={!!busy} onClick={() => void run(`er${r.id}`, { action: "email-retry", id: r.id }, (j) => String(j.said ?? "Sent."))}>Send {bad.length === 1 ? "it" : "them"} again</SmallButton>
              </div>
            );
          })}
          {msg && <p className="text-[12px] text-ink">{msg}</p>}
          {v?.error && <p className="text-[12px]" style={ROSE}>{v.error}</p>}
        </div>
      )}

      {drafts.length > 0 && <p className="text-sm font-semibold text-ink">Waiting for your Yes</p>}
      {drafts.map((r) => <Approval key={`${r.id}${r.hash}`} r={r} busy={busy} run={run} people={(v?.streams ?? []).find((s) => s.id === r.stream)?.email?.people ?? []} from={fromOf(v, (v?.streams ?? []).find((s) => s.id === r.stream))} />)}

      <StandingWishes of="update question" />
      {questions.length > 0 && <p className="text-sm font-semibold text-ink">Questions for members</p>}
      {questions.map((r) => <Answers key={r.id} r={r} busy={busy} run={run} />)}

      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-semibold text-ink">Streams</p>
        <SmallButton onClick={() => setAdding(!adding)}>{adding ? "Close" : "+ Add a stream"}</SmallButton>
      </div>
      {adding && <StreamForm v={v} busy={busy} run={run} done={() => setAdding(false)} />}
      {!v?.streams?.length && !adding && <p className="text-[12px] text-ink-faint">No streams yet. Add one: a Teams chat or MeYouSocial forums, and the repositories it reports on.</p>}
      {(v?.streams ?? []).map((s) => <StreamCard key={s.id} s={s} v={v} busy={busy} run={run} asked={!!v?.asked?.includes(s.id) || runs.some((r) => r.stream === s.id && r.state === "drafting" && r.kind !== "question")} asking={(v?.questions ?? []).filter((q) => q.stream === s.id).length + runs.filter((r) => r.stream === s.id && r.state === "drafting" && r.kind === "question").length} areas={v?.areas ?? []} />)}

      <FoldPanel title="Where each area's posts go" says="Teams chats or forums">
        <Routes v={v} busy={busy} run={run} />
      </FoldPanel>

      <FoldPanel title="Register" says={runs.length ? `${counted(runs.length, "draft")}, and what became of ${runs.length === 1 ? "it" : "them"}` : "nothing yet"}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px] text-ink-dim">
            <thead className="border-b border-line text-ink-faint">
              <tr><th className="px-3 py-2">Stream</th><th className="px-3 py-2">Scheduled</th><th className="px-3 py-2">Ran</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Approved by</th><th className="px-3 py-2">Commits</th><th className="px-3 py-2">Post</th><th className="px-3 py-2">Note</th></tr>
            </thead>
            <tbody>
              {!runs.length && <tr><td className="px-3 py-3" colSpan={8}>No runs yet.</td></tr>}
              {runs.map((r) => (
                <tr key={r.id} className="border-b border-line/60 align-top">
                  <td className="px-3 py-2 text-ink">{r.streamName}{r.kind === "question" ? <span className="ml-1 text-ink-faint">(question)</span> : null}</td>
                  <td className="px-3 py-2">{r.scheduledFor ? when(r.scheduledFor) : r.by === "session" ? `When \u201c${r.afterSession ?? "a session"}\u201d finished` : r.by === "work" ? "When new work landed" : byEmail(r) ? "Draft now (email only)" : "Draft now"}</td>
                  <td className="px-3 py-2">{when(r.ranAt)}</td>
                  <td className="px-3 py-2" style={r.state === "failed" ? ROSE : r.state === "drafted" || r.state === "approved" || r.state === "posting" ? AMBER : undefined}>{stateText(r)}{r.route && r.route !== "email" ? ` (${r.route === "chrome" ? "Chrome" : r.route === "site" ? "MeYouSocial" : "connector"})` : ""}</td>
                  <td className="px-3 py-2">{r.approvedBy ? `${r.approvedBy}, ${when(r.approvedAt!)}` : r.declinedBy ? `declined by ${r.declinedBy}${r.skipped ? " (its changes won\u2019t come back)" : ""}` : ""}</td>
                  <td className="px-3 py-2" title={[...r.commits.map((c) => `${c.sha.slice(0, 7)} ${c.title}`), ...(r.moreCommits ? [`and ${r.moreCommits} more`] : [])].join("\n")}>{r.kind === "question" ? "" : r.commits.length + (r.moreCommits ?? 0)}</td>
                  <td className="px-3 py-2">{isSite(r) ? (r.posts ?? []).filter((p) => p.url).map((p, i) => <span key={p.forum}>{i ? " · " : ""}<a href={p.url} target="_blank" rel="noopener noreferrer" className="underline">{p.forum}</a></span>) : r.link ? <a href={r.link} target="_blank" rel="noopener noreferrer" className="underline">Open in Teams</a> : r.postedAt ? when(r.postedAt) : ""}{isSite(r) && (r.replyCount ?? 0) > 0 ? ` · ${r.replyCount} repl${r.replyCount === 1 ? "y" : "ies"}` : ""}{r.sessionId ? <> · <a className="underline" href={sessionHref(`claude:${r.sessionId}`)}>poster&apos;s session</a></> : null}{r.emailed?.length ? ` · emailed ${r.emailed.filter((e) => e.ok).length} of ${r.emailed.length}` : ""}{r.emailed?.some((e) => !e.ok) && <span className="ml-2"><SmallButton disabled={!!busy} onClick={() => void run(`er${r.id}`, { action: "email-retry", id: r.id }, (j) => String(j.said ?? "Sent."))}>Send the emails again</SmallButton></span>}</td>
                  <td className="px-3 py-2">
                    {r.error ?? r.reason ?? r.why ?? ""}
                    {r.state === "failed" && r.approvedAt && <span className="ml-2"><SmallButton disabled={!!busy} onClick={() => void run(`rt${r.id}`, { action: "retry", id: r.id }, (j) => String(j.said ?? "Trying again."))}>Try again</SmallButton></span>}
                    {r.state === "failed" && !r.approvedAt && runs.find((x) => x.stream === r.stream)?.id === r.id && <span className="ml-2"><SmallButton disabled={!!busy} onClick={() => void run(`rd${r.id}`, { action: "redraft", id: r.id }, (j) => String(j.said ?? "Drafting again."))}>Draft it again</SmallButton></span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FoldPanel>
    </div>
  );
}
