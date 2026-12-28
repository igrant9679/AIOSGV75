"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cleanRule, cleanRuleList, doText, ruleLabel, shortWhen, subjectCore, whenText, type MailRule } from "@/lib/mailFilterRules";
import MailSuggestions, { type SuggestView } from "./MailSuggestions";
import { SmallButton } from "./SessionPanel";

/** Rule 243: the owner's rules for their mail: make, try, order, switch off, use on what is already in the inbox. */

export type RuleSeed = { from?: string; subject?: string; folder?: string };
export type RuleRun = { id: string; name: string; at: number; total: number; done: number; finished?: number; said?: string; error?: string } | null;
type Tried = {
  days: number;
  scanned: number;
  partial: boolean;
  matched: number;
  takes: number;
  items: { at: number; account: string; from: string; subject: string; takenBy?: string; kept?: string }[];
  filed: { count: number; items: { at: number; from: string; subject: string; folder?: string }[] } | null;
  errors: string[];
};
type Form = { id?: string; on: boolean; name: string; accounts: string[]; /** the folder is inside the inbox */ inside: boolean; from: string; to: string; subject: string; words: string; not: string; action: MailRule["action"]; folder: string; read: boolean; tell: boolean; security: boolean };
type Post = (body: unknown) => Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

const EMPTY: Form = { on: true, name: "", accounts: [], inside: true, from: "", to: "", subject: "", words: "", not: "", action: "file", folder: "", read: false, tell: false, security: false };
const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const pick = "rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const who = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim();
const text = (l?: string[]) => (l ?? []).join(", ");
const formOf = (r: MailRule): Form => ({ id: r.id, on: r.on, name: r.name ?? "", accounts: r.accounts ?? [], inside: /^Inbox\//.test(r.folder ?? ""), from: text(r.from), to: text(r.to), subject: text(r.subject), words: text(r.words), not: text(r.not), action: r.action, folder: (r.folder ?? "").replace(/^Inbox\//, ""), read: !!r.read, tell: !!r.tell, security: !!r.security });
/** the rule a form stands for: "Inbox/Clients" is a folder inside the inbox */
const ruleOf = (f: Form) => ({ ...f, folder: f.folder.trim() && f.inside ? `Inbox/${f.folder.trim().replace(/^inbox\//i, "")}` : f.folder });
const emails = (n: number) => `${n} email${n === 1 ? "" : "s"}`;

export default function MailRulesTab(p: { rules: unknown; accounts: { id: string; label: string; provider: string }[]; ruleRun?: RuleRun; suggest?: SuggestView; seed: RuleSeed | null; clearSeed: () => void; post: Post; reload: () => void; say: (s: string | null) => void }) {
  const { post, reload, say, seed, clearSeed } = p;
  const rules = useMemo(() => cleanRuleList(p.rules), [p.rules]);
  const [form, setForm] = useState<Form | null>(null);
  const [tried, setTried] = useState<Tried | null>(null);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  /** the subject of the email a rule is being made from */
  const [made, setMade] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const formBox = useRef<HTMLDivElement>(null);

  const open = (f: Form | null, from: string | null = null) => {
    setForm(f);
    setMade(from);
    setTried(null);
    setError(null);
    // the form is above the list: an Edit pressed further down must bring it into view
    setTimeout(() => (f ? formBox : top).current?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  };
  useEffect(() => {
    if (!seed) return;
    open({ ...EMPTY, from: seed.from ?? "", subject: subjectCore(seed.subject ?? ""), inside: !seed.folder || /^Inbox\//.test(seed.folder), folder: (seed.folder ?? "").replace(/^Inbox\//, "") }, seed.subject || null);
    clearSeed();
  }, [seed, clearSeed]);
  const editing = !!form;
  useEffect(() => {
    if (editing) post({ action: "folders" }).then((j) => setFolders(Array.isArray(j.folders) ? j.folders : [])).catch(() => {});
  }, [editing, post]);

  const act = async (key: string, fn: () => Promise<string | null>) => {
    setBusy(key);
    setError(null);
    say(null);
    try {
      const s = await fn();
      if (s) say(s);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const boxes = (ids?: string[]) => ids?.map((id) => p.accounts.find((a) => a.id === id)?.label ?? "a removed mailbox");
  const draft = form ? cleanRule(ruleOf(form)) : null;
  const f = form ?? EMPTY;
  const set = (x: Partial<Form>) => {
    setForm({ ...f, ...x });
    setTried(null);
  };
  const run = p.ruleRun;
  const live = !!run && !run.finished;
  // which kinds of mailbox the rule being written covers: they differ in what "inside the inbox" can mean
  const covers = (kind: string) => p.accounts.some((a) => a.provider === kind && (!f.accounts.length || f.accounts.includes(a.id)));
  const offered = folders.filter((x) => x.startsWith("Inbox/") === f.inside).map((x) => x.replace(/^Inbox\//, ""));

  const useNow = (r: MailRule) =>
    act(`use-${r.id}`, async () => {
      const t = (await post({ action: "rule-try", rule: r, days })).tried as Tried;
      if (!t.takes) return `Nothing in the inbox from the last ${t.days} days fits this rule${t.matched ? ` (${t.matched} fit, but another rule or list comes first)` : ""}.`;
      if (!confirm(`${doText(r)}: do it now with ${emails(t.takes)} from the last ${t.days} days? Anything it moves can be put back for 30 days.`)) return null;
      return String((await post({ action: "rule-run", id: r.id, days })).said ?? "Started.");
    });

  const suggested = (key: string, id: string) => act(`${key}-${id}`, async () => String((await post({ action: key, ...(id ? { id } : {}) })).said ?? "Done."));

  /** several at once: what came of it is said in the list itself, which is far from the top of the page */
  const useMany = async (ids: string[]): Promise<{ said?: string; error?: string }> => {
    setBusy("many");
    setError(null);
    say(null);
    try {
      return { said: String((await post({ action: "suggest-use-many", ids })).said ?? "Saved.") };
    } catch (e) {
      return { error: (e as Error).message };
    } finally {
      setBusy(null);
      reload();
    }
  };

  const field = (k: "from" | "to" | "subject" | "words" | "not", label: string, hint: string) => (
    <label className="grid grid-cols-1 gap-1 text-[13px] text-ink sm:grid-cols-[170px_1fr] sm:items-center">
      <span>{label}</span>
      <input className={input} placeholder={hint} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
    </label>
  );
  const tick = (k: "read" | "tell" | "security", label: string) => (
    <label className="flex items-center gap-2 text-[13px] text-ink">
      <input type="checkbox" checked={f[k]} onChange={(e) => set({ [k]: e.target.checked })} />
      {label}
    </label>
  );
  const range = (
    <select className={pick} value={days} onChange={(e) => (setDays(Number(e.target.value)), setTried(null))} aria-label="How far back">
      {[7, 30, 90].map((d) => (
        <option key={d} value={d}>{`last ${d} days`}</option>
      ))}
    </select>
  );

  return (
    <>
      <div ref={top} className="panel flex scroll-mt-24 flex-col gap-2 p-4 text-[13px] text-ink-dim">
        <p className="max-w-3xl leading-relaxed">
          Your rules decide before Daedalus does. The list is read from the top, and the <b className="text-ink">first rule that fits</b>{" "}is the one used. Mail that fits no rule is sorted as set under Mailboxes &amp; settings.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton accent onClick={() => open({ ...EMPTY })}>
            + New rule
          </SmallButton>
          {live && (
            <span className="text-[12px] text-ink">
              {`Using "${run.name}"… ${run.done} of ${run.total || "?"}`}
            </span>
          )}
          {!live && run?.finished && Date.now() - run.finished < 3600_000 && (
            <span className="text-[12px]" style={{ color: run.error ? "var(--ac-amber)" : undefined }}>{`"${run.name}": ${run.said ?? ""} ${run.error ?? ""}`}</span>
          )}
          {error && !form && <span className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{error}</span>}
        </div>
      </div>

      {form && (
        <div ref={formBox} className="panel flex scroll-mt-24 flex-col gap-3 p-4">
          <p className="text-sm font-semibold text-ink">{form.id ? "Change this rule" : "New rule"}</p>
          <p className="text-[12px] text-ink-faint">Fill in what you need; everything you fill in has to fit. Separate choices with commas: any one of them will do.</p>
          {field("from", "From", "sam@client.com, @client.com or a name")}
          {field("to", "Sent to", "info@yourcompany.com (To, Cc or an alias)")}
          {field("subject", "Subject has", "invoice, receipt")}
          {made && <p className="-mt-1 break-words text-[12px] text-ink-faint sm:pl-[178px]">{`Its subject was "${made}". Keep the words that come back each time, or clear this for everything from this sender.`}</p>}
          {field("words", "Mentions", "words anywhere in the subject or the email")}
          {field("not", "But not", "leave the email alone if it has any of these")}
          {(p.accounts.length > 1 || f.accounts.length > 0) && (
            <div className="grid grid-cols-1 gap-1 text-[13px] text-ink sm:grid-cols-[170px_1fr] sm:items-start">
              <span>Mailbox</span>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={!f.accounts.length} onChange={() => set({ accounts: [] })} />
                  Every mailbox
                </label>
                {[...p.accounts, ...f.accounts.filter((id) => !p.accounts.some((a) => a.id === id)).map((id) => ({ id, label: "a removed mailbox" }))].map((a) => (
                  <label key={a.id} className="flex items-center gap-2">
                    <input type="checkbox" checked={f.accounts.includes(a.id)} onChange={(e) => set({ accounts: e.target.checked ? [...f.accounts, a.id] : f.accounts.filter((x) => x !== a.id) })} />
                    {a.label}
                  </label>
                ))}
              </div>
            </div>
          )}
          <p className="text-[12px] text-ink-faint">{`A word also finds longer ones that start with it: bill finds Billing. For the exact word only, put it in quotes: "bill".`}</p>

          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <div className="grid grid-cols-1 gap-1 text-[13px] text-ink sm:grid-cols-[170px_1fr] sm:items-center">
              <span>Then</span>
              <div className="flex flex-wrap items-center gap-2">
                <select className={pick} value={f.action === "file" ? (f.inside ? "in" : "out") : f.action} onChange={(e) => set(e.target.value === "in" || e.target.value === "out" ? { action: "file", inside: e.target.value === "in" } : { action: e.target.value as MailRule["action"] })} aria-label="What to do">
                  <option value="in">Move it to a folder in the Inbox</option>
                  <option value="out">Move it to a folder beside the Inbox</option>
                  <option value="trash">Move it to Trash</option>
                  <option value="leave">Keep it in the inbox</option>
                </select>
                {f.action === "file" && (
                  <>
                    <input className={`${input} max-w-xs`} list="mail-rule-folders" placeholder={f.inside ? "folder in the Inbox, e.g. Clients" : "folder, e.g. Clients/Acme"} value={f.folder} onChange={(e) => set({ folder: e.target.value })} aria-label="Folder" />
                    <datalist id="mail-rule-folders">
                      {offered.map((x) => (
                        <option key={x} value={x} />
                      ))}
                    </datalist>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1.5 sm:pl-[178px]">
              {tick("read", "Mark it as read")}
              {tick("tell", "Tell me: on my phone or Telegram, and under Important")}
              {f.action !== "leave" && tick("security", "Move sign-in codes and security alerts too (they stay in the inbox otherwise)")}
              {f.action === "file" && (
                <p className="text-[12px] text-ink-faint">
                  {`A folder that doesn't exist yet is made the first time; use / for one inside another.${f.inside && covers("gmail") ? " Gmail has labels instead of folders: there it is the label Inbox/…." : ""}${f.inside && covers("icloud") ? " Apple's mailbox has no folders inside the Inbox: there it sits beside it." : ""}`}
                </p>
              )}
            </div>
          </div>
          <label className="grid grid-cols-1 gap-1 text-[13px] text-ink sm:grid-cols-[170px_1fr] sm:items-center">
            <span>Name (optional)</span>
            <input className={input} placeholder="e.g. Client invoices" value={f.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
          </label>

          {draft?.rule && <p className="text-[13px] text-ink">{`${whenText(draft.rule, boxes(draft.rule.accounts))} → ${doText(draft.rule)}`}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <SmallButton accent disabled={!!busy || !draft?.rule} onClick={() => void act("save", async () => {
              const j = await post({ action: "rule-save", rule: ruleOf(form) });
              open(null);
              return `Saved. It is used on new mail from now on${(j.rule as MailRule)?.on === false ? " once you switch it on" : ""}.`;
            })}>
              {busy === "save" ? "Saving…" : "Save rule"}
            </SmallButton>
            <SmallButton disabled={!!busy || !draft?.rule} title="Shows which mail it would take; nothing is moved" onClick={() => void act("try", async () => {
              setTried((await post({ action: "rule-try", rule: ruleOf(form), days })).tried as Tried);
              return null;
            })}>
              {busy === "try" ? "Looking…" : "Try it first"}
            </SmallButton>
            {range}
            <SmallButton onClick={() => open(null)}>Cancel</SmallButton>
            {(error || (!draft?.rule && (f.from || f.to || f.subject || f.words || f.folder))) && (
              <span className="text-[12px]" style={{ color: error ? "var(--ac-rose)" : "var(--color-ink-faint)" }}>{error ?? draft?.error}</span>
            )}
          </div>

          {tried && (
            <div className="flex flex-col border-t border-line pt-3">
              <p className="text-[13px] text-ink">
                {`${tried.takes ? `It would take ${emails(tried.takes)}` : "It would take nothing"} of the ${tried.scanned} in your inbox from the last ${tried.days} days${tried.matched > tried.takes ? `; ${tried.matched - tried.takes} more fit but stay as they are` : ""}. Nothing was moved.`}
                {tried.partial ? " Only the newest 300 per mailbox were looked at." : ""}
              </p>
              {tried.errors.map((e) => (
                <p key={e} className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{e}</p>
              ))}
              {tried.items.slice(0, 25).map((x, i) => (
                <div key={i} className="border-t border-line py-1.5 first-of-type:mt-2">
                  <p className="truncate text-[13px] text-ink">{x.subject || "(no subject)"}</p>
                  <p className="truncate font-mono text-[11px] text-ink-faint">
                    {when(x.at)} · {who(x.from)}
                    {x.takenBy ? <span style={{ color: "var(--ac-amber)" }}>{` · used by the rule above it: ${x.takenBy}`}</span> : null}
                    {x.kept ? <span style={{ color: "var(--ac-amber)" }}>{` · stays in the inbox: ${x.kept}`}</span> : null}
                  </p>
                </div>
              ))}
              {tried.items.length > 25 && <p className="pt-1 text-[12px] text-ink-faint">{`and ${tried.matched - 25} more`}</p>}
              {tried.filed && tried.filed.count > 0 && (
                <p className="pt-2 text-[12px] text-ink-faint">
                  {`${emails(tried.filed.count)} that fit ${tried.filed.count === 1 ? "was" : "were"} already moved in that time, e.g. ${tried.filed.items.slice(0, 3).map((x) => `"${x.subject.slice(0, 60)}" (${x.folder ?? "moved"})`).join(", ")}.`}
                </p>
              )}
              {tried.filed === null && !tried.takes && <p className="pt-2 text-[12px] text-ink-faint">Mail Daedalus already moved out of the inbox isn&apos;t looked through for recipients or words.</p>}
            </div>
          )}
        </div>
      )}

      {/* hidden, not gone: what was ticked is still ticked after Edit first and Cancel */}
      <div hidden={!!form}>
        <MailSuggestions
          view={p.suggest}
          busy={!!busy}
          labels={boxes}
          use={(s) => void suggested("suggest-use", s.id)}
          useMany={useMany}
          no={(s) => void suggested("suggest-no", s.id)}
          look={() => void suggested("suggest-look", "")}
          back={() => void suggested("suggest-back", "")}
          edit={(s) => open({ ...formOf({ ...s.rule, id: "", at: 0 }), id: s.change, on: true })}
        />
      </div>

      <div className="panel flex flex-col p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <p className="min-w-0 flex-1 text-sm font-semibold text-ink">{rules.length ? `Your rules · ${rules.length}` : "Your rules"}</p>
          {rules.length > 0 && (
            <>
              <span className="text-[12px] text-ink-faint">Use on inbox:</span>
              {range}
            </>
          )}
        </div>
        {!rules.length && <p className="px-4 py-3 text-[13px] text-ink-faint">No rules yet. Make one here, press Always or Never on a suggestion, or press Make a rule on any email under What it did.</p>}
        {rules.map((r, i) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 last:border-b-0" style={r.on ? undefined : { opacity: 0.55 }}>
            <span className="w-5 font-mono text-[12px] text-ink-faint">{i + 1}</span>
            <div className="min-w-[220px] flex-1">
              <p className="break-words text-[13px] text-ink">
                <b>{r.name || shortWhen(r, boxes(r.accounts))}</b>
                {r.on ? "" : " · off"}
              </p>
              <p className="break-words text-[12px] text-ink-faint">
                {r.name ? `${shortWhen(r, boxes(r.accounts))} → ` : "→ "}
                {doText(r)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SmallButton disabled={!!busy || i === 0} title="Use it before the rule above" onClick={() => void act(`up-${r.id}`, async () => (await post({ action: "rule-move", id: r.id, dir: "up" }), null))}>
                ↑
              </SmallButton>
              <SmallButton disabled={!!busy || i === rules.length - 1} title="Use it after the rule below" onClick={() => void act(`dn-${r.id}`, async () => (await post({ action: "rule-move", id: r.id, dir: "down" }), null))}>
                ↓
              </SmallButton>
              <SmallButton disabled={!!busy} onClick={() => open(formOf(r))}>
                Edit
              </SmallButton>
              <SmallButton disabled={!!busy || live || !r.on} title="Use this rule now on the mail already in your inbox (you are shown how many first)" onClick={() => void useNow(r)}>
                {busy === `use-${r.id}` ? "Looking…" : "Use on inbox"}
              </SmallButton>
              <SmallButton disabled={!!busy} onClick={() => void act(`on-${r.id}`, async () => (await post({ action: "rule-on", id: r.id, on: !r.on }), r.on ? "Switched off." : "Switched on."))}>
                {r.on ? "Switch off" : "Switch on"}
              </SmallButton>
              <SmallButton disabled={!!busy} onClick={() => confirm(`Remove the rule "${ruleLabel(r)}"? Mail it already moved stays where it is.`) && void act(`rm-${r.id}`, async () => (await post({ action: "rule-remove", id: r.id }), "Rule removed."))}>
                Remove
              </SmallButton>
            </div>
          </div>
        ))}
        <p className="border-t border-line px-4 py-2 text-[12px] text-ink-faint">
          Senders on your Never touch and Always important lists are never moved, and Trash never takes an email that looks important. Meeting invites and your apps&apos; failure alerts stay in the inbox too. A rule never writes to anyone or deletes for good, and what it moves has Put back under What it did for 30 days.
        </p>
      </div>
    </>
  );
}
