"use client";

import { useEffect, useState } from "react";
import { plainPost, type OutPost, type PostSettings } from "@/lib/communityPostRules";
import FoldPanel from "../ui/FoldPanel";
import { FirstFew } from "./MailRow";
import { AMBER, ROSE, agentInput, ago } from "./useAgentApi";
import RemoveButton from "../ui/RemoveButton";

/**
 * Rule 169: Community → Posting as the AI team. The stop switch, which kinds go by themselves, the daily cap, the
 * site account (its Application Password is typed only at the agents' home's own screen), and every post Daedalus
 * made or holds, with Post / Discard for the ones that wait. Folded (rule 339): what waits for the owner stands at the
 * top of the page, and in the Inbox.
 */
export type Posting = {
  settings: PostSettings;
  account: { user: string; setAt: number; who: { login: string; name: string; steward: boolean; cap: number; today: number; at: number } | null; whoError: string | null } | null;
  canStore: boolean;
  sentToday: number;
  posts: OutPost[];
  plans: { id: string; name: string; markdown?: string; state: string; note?: string; from: { link: string; title: string; author: string }; error?: string; folder?: string; createdAt: number }[];
};

const primary = "cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-40";
const ghost = "cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim disabled:opacity-40";
const KINDS: [keyof PostSettings["auto"], string][] = [
  ["ask", "First replies and follow-ups (the moderating questions, missing bug details)"],
  ["answer", "Answers to how-do-I questions, from the product's public pages"],
  ["move", "Moving a forum bug or request into the queue, credited to its author"],
  ["status", "Status posts: being built, ready for the testing cohort, shipped"],
];
const STATE: Record<string, string> = { waiting: "waits for you", queued: "going out", sent: "posted", failed: "didn't post", discarded: "discarded" };

export default function CommunityPosting({ p, home, busy, run }: { p: Posting; home?: { label: string; isThis: boolean }; busy: string | null; run: (key: string, body: Record<string, unknown>, said: (j: Record<string, unknown>) => string) => Promise<unknown> }) {
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [onFront, setOnFront] = useState(false);
  useEffect(() => setOnFront(document.documentElement.dataset.where === "front"), []);
  const s = p.settings;
  const a = p.account;
  const atHome = Boolean(home?.isThis) && !onFront;
  const save = (settings: Record<string, unknown>) => void run("posting", { action: "posting", settings }, () => "Saved.");

  return (
    <FoldPanel title="Posting as the AI team" always start={!a} says={<span style={s.on && a ? { color: "var(--ac-lime)" } : AMBER}>{!a ? "no account yet" : s.on ? `on, ${p.sentToday} today` : "switched off"}</span>}>
      <div className="flex flex-col gap-3 p-4 text-[12px] text-ink-dim">
        <p className="leading-5">Daedalus replies in the queue and the forums as the site&apos;s AI team account. Every post is checked first: nothing private (machines, repositories, paths, addresses, emails, keys) is ever posted, and a post that reads like a decision or a promise, or links off the site, waits for your yes. Decisions stay with the stewards.</p>

        <label className="flex items-center gap-2 text-ink">
          <input type="checkbox" checked={s.on} disabled={!a || busy === "posting"} onChange={(e) => save({ on: e.target.checked })} />
          <span className="font-semibold">Post by itself</span> <span className="text-ink-faint">(the stop switch: off holds everything, nothing is drafted)</span>
        </label>
        <div className="flex flex-col gap-1 pl-5">
          {KINDS.map(([k, label]) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={s.auto[k]} disabled={busy === "posting"} onChange={(e) => save({ auto: { [k]: e.target.checked } })} /> {label}</label>
          ))}
          <p className="text-[11px] text-ink-faint">A kind that is unticked is still drafted and waits on the Board for your yes.</p>
          <label className="flex items-center gap-2">At most <input type="number" min={1} max={200} className={agentInput} style={{ width: "5rem" }} defaultValue={s.dailyCap} onBlur={(e) => Number(e.target.value) !== s.dailyCap && save({ dailyCap: Number(e.target.value) })} aria-label="Posts a day" /> posts a day</label>
        </div>

        <div className="flex flex-col gap-1 border-t border-line pt-2">
          <p className="font-semibold text-ink">The account</p>
          {a ? (
            <>
              <p>
                {a.who ? `${a.who.name} (${a.who.login})${a.who.steward ? ", a steward" : ""} · the site allows ${a.who.cap} posts a day · checked ${ago(a.who.at)}` : `User ${a.user}, saved ${ago(a.setAt)}`}
              </p>
              {a.whoError && <p style={ROSE}>{a.whoError}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ghost} disabled={busy === "check"} onClick={() => void run("check", { action: "account-check" }, (j) => String(j.said ?? "Checked."))}>{busy === "check" ? "Asking the site…" : "Check with the site"}</button>
                <button type="button" className={ghost} disabled={busy === "forget"} onClick={() => confirm("Forget the AI team account on this machine? Posting stops until it is saved again.") && void run("forget", { action: "account-remove" }, (j) => String(j.said ?? "Forgotten."))}>Forget it</button>
              </div>
            </>
          ) : (
            <ol className="list-decimal pl-5 leading-5">
              <li>On the site, make a user for the AI team (a display name such as &quot;Daedalus (AI team)&quot;), give it the Steward role if stewards may reply without a hold, and in Community Queue → Settings name it the AI team account (plugin 0.9.0).</li>
              <li>In that user&apos;s profile, make an Application Password named &quot;Daedalus&quot;.</li>
              <li>Type the user name and that Application Password below, at {home?.label ?? "the agents' home"}&apos;s own screen. It is encrypted at once with Windows and never leaves that machine.</li>
            </ol>
          )}
          {atHome && p.canStore ? (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => {
              e.preventDefault();
              void run("account", { action: "account-save", user, password: pass }, (j) => String(j.said ?? "Saved.")).then(() => setPass(""));
            }}>
              <input className={agentInput} style={{ width: "13rem", maxWidth: "100%" }} placeholder="User name on the site" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" aria-label="User name" />
              <input className={agentInput} style={{ width: "17rem", maxWidth: "100%" }} type="password" placeholder="Application Password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" aria-label="Application Password" />
              <button type="submit" className={primary} style={{ background: "var(--ac-violet)" }} disabled={!user || !pass || busy === "account"}>{busy === "account" ? "Saving…" : a ? "Replace" : "Save"}</button>
            </form>
          ) : (
            <p className="text-[11px] text-ink-faint">{a ? "To replace it" : "To add it"}, open Community on {home?.label ?? "the agents' home"} itself (not through the web front or another machine).</p>
          )}
        </div>

        {p.plans.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-line pt-2">
            <p className="font-semibold text-ink">New product plans</p>
            {p.plans.map((x) => (
              <details key={x.id}>
                <summary className="cursor-pointer">
                  <span className="font-mono text-[10px] uppercase text-ink-faint">{x.state}</span> {x.name}: from <a className="underline" href={x.from.link} target="_blank" rel="noreferrer">{x.from.title}</a> by {x.from.author}
                  {x.note ? ` · vault: Product Plans/${x.note}` : ""}{x.folder ? ` · ${x.folder.split(/[\\/]/).pop()}` : ""}{x.error ? ` · ${x.error}` : ""}
                </summary>
                <div className="mt-1 whitespace-pre-wrap rounded-lg border border-line px-3 py-2 text-ink-dim">{x.markdown}</div>
              </details>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-1 border-t border-line pt-2">
          <p className="font-semibold text-ink">Posts ({p.posts.length})</p>
          {!p.posts.length && <p className="text-ink-faint">None yet.</p>}
          <FirstFew list={p.posts} first={5} row={(x) => (
            <div key={x.id} className="flex flex-col gap-0.5 border-t border-line pt-1.5 first:border-t-0">
              <p className="text-[11px] text-ink-faint">
                <span style={x.state === "failed" ? ROSE : x.state === "waiting" ? AMBER : undefined}>{STATE[x.state]}</span> · {x.kind} · {x.queue ? `queue thread ${x.queue}` : "forums"} · <a className="underline" href={x.made?.url ?? x.link} target="_blank" rel="noreferrer">{x.title.replace(/^Reply To:\s*/i, "").slice(0, 80)}</a> · {ago(x.sentAt ?? x.createdAt)}{x.by !== "daedalus" ? ` · by ${x.by}` : ""}
              </p>
              <p className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{plainPost(x.body)}</p>
              {(x.why || x.error) && x.state !== "sent" && <p className="text-[11px]" style={x.error ? ROSE : AMBER}>{x.error ?? x.why}</p>}
              {(x.state === "waiting" || x.state === "failed") && (
                <div className="flex gap-2">
                  <button type="button" className={primary} style={{ background: "var(--ac-violet)" }} disabled={busy === `s${x.id}`} onClick={() => void run(`s${x.id}`, { action: "post-send", id: x.id }, (j) => String(j.said ?? "Posted."))}>{busy === `s${x.id}` ? "Posting…" : x.state === "failed" ? "Try again" : "Post it"}</button>
                  <RemoveButton words look={ghost} verb="Discard" what="this post" onRemove={() => run(`d${x.id}`, { action: "post-discard", id: x.id }, (j) => String(j.said ?? "Discarded."))} />
                </div>
              )}
            </div>
          )} />
        </div>
      </div>
    </FoldPanel>
  );
}
