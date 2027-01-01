"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { addressOf } from "@/lib/mailRules";
import { cleanRule, doText, firstRule, ruleLabel, shortWhen, subjectCore, whenText, type MailRule } from "@/lib/mailFilterRules";
import type { NewRule } from "@/lib/mailHabitRules";
import { coveredBy, fieldIdeas, folderIdeas, nameOf, readyRules, ruleName, senderOf, shown, starters, taken, withChip, type Chip, type Field, type IdeaWorld, type WordIdea } from "@/lib/mailIdeaRules";
import { IconFolder, IconInbox, IconTrash } from "../icons";
import FolderPicker, { useMailFolders } from "./FolderPicker";
import { Chips, Face, FitList, FolderTiles, IdeaCards, OwnWords, RulePicture, SenderStrip, type Card, type Fit } from "./MailIdeas";
import { SmallButton } from "./SessionPanel";
import { senderIn, useRuleIdeas } from "./useRuleIdeas";

/**
 * Rule 243: one rule of the owner's, made or changed. Rule 328: it suggests as it goes: whole rules to start from, what to
 * put in each field, which folder (theirs, or a new one named the way they name theirs), and shows what it would take.
 */
export type Tried = {
  days: number;
  scanned: number;
  partial: boolean;
  matched: number;
  takes: number;
  items: { at: number; account: string; from: string; subject: string; takenBy?: string; kept?: string }[];
  filed: { count: number; items: { at: number; from: string; subject: string; folder?: string }[] } | null;
  errors: string[];
};
export type Form = { id?: string; on: boolean; name: string; accounts: string[]; /** the folder is inside the inbox */ inside: boolean; from: string; to: string; subject: string; words: string; not: string; action: MailRule["action"]; folder: string; read: boolean; tell: boolean; security: boolean };
/** what a form starts with; `from` and `subject` are of the email it is made from */
export type RuleStart = { form: Form; from?: string; subject?: string; folder?: string };
type Post = (body: unknown) => Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const EMPTY: Form = { on: true, name: "", accounts: [], inside: true, from: "", to: "", subject: "", words: "", not: "", action: "file", folder: "", read: false, tell: false, security: false };
const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const who = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim();
const text = (l?: string[]) => (l ?? []).join(", ");
const emails = (n: number) => `${n} email${n === 1 ? "" : "s"}`;
export const formOf = (r: NewRule & { id?: string }): Form => ({ id: r.id || undefined, on: r.on, name: r.name ?? "", accounts: r.accounts ?? [], inside: !r.folder || /^Inbox\//.test(r.folder), from: text(r.from), to: text(r.to), subject: text(r.subject), words: text(r.words), not: text(r.not), action: r.action, folder: (r.folder ?? "").replace(/^Inbox\//, ""), read: !!r.read, tell: !!r.tell, security: !!r.security });
/** the folder a form means: "Inbox/Clients" is one inside the inbox */
const pathOf = (f: Form) => (f.folder.trim() && f.inside ? `Inbox/${f.folder.trim().replace(/^inbox\//i, "")}` : f.folder.trim());
const ruleOf = (f: Form) => ({ ...f, folder: pathOf(f) });
/** two rules that look for the same and do the same, whatever they are called */
const gist = (r?: Partial<MailRule>) => JSON.stringify([r?.from, r?.to, r?.subject, r?.words, r?.not].map((l) => [...(l ?? [])].map((x) => x.toLowerCase()).sort()).concat([[r?.action ?? "", (r?.action === "file" ? r.folder : "")?.toLowerCase() ?? ""]]));

/** how long the page waits for the mailboxes before it suggests from the names and folders alone */
const PATIENCE = 7_000;

export default function MailRuleForm(p: {
  start: RuleStart;
  rules: MailRule[];
  accounts: { id: string; label: string; provider: string }[];
  /** the machine that reads the mail can count suggestions from it (rule 328) */
  able: boolean;
  post: Post;
  busy: string | null;
  error: string | null;
  act: (key: string, fn: () => Promise<string | null>) => Promise<void>;
  useNow: (r: MailRule, days: number) => Promise<string | null>;
  openRule: (r: MailRule) => void;
  close: () => void;
}) {
  const { start, rules, post, act, busy, able } = p;
  const editing = !!start.form.id;
  const [f, setForm] = useState<Form>(start.form);
  /** the email it is made from, or the sender that was picked to start from */
  const [src, setSrc] = useState<Pick<RuleStart, "from" | "subject" | "folder">>(start);
  /** their whole From line: it has the name, the field has only the address */
  const line = src.from ?? "";
  const [tried, setTried] = useState<Tried | null>(null);
  const [days, setDays] = useState(30);
  /** filled in by the page, not by the owner */
  const [filled, setFilled] = useState<string | null>(null);
  const touched = useRef(false);
  const lists = useMailFolders(post, true);

  const sender = senderIn(f.from) || (f.from.trim() ? "" : addressOf(line).includes("@") ? addressOf(line) : "");
  const { ideas, fits, looking, error: noIdeas } = useRuleIdeas(post, able, sender);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), PATIENCE);
    return () => clearTimeout(t);
  }, []);
  const settling = (looking || (lists.loading && !lists.boxes.length)) && !waited;

  const set = (x: Partial<Form>) => {
    touched.current = true;
    setFilled(null);
    setForm((g) => ({ ...g, ...x }));
    setTried(null);
  };
  const fill = (rule: NewRule, change?: string) => {
    touched.current = true;
    setFilled(null);
    setForm((g) => ({ ...formOf(rule), id: change ?? (editing ? g.id : undefined), accounts: rule.accounts ?? g.accounts, name: rule.name ?? "" }));
    setTried(null);
  };

  // ── what is known ──
  const from = useMemo(() => {
    if (!sender || addressOf(line) === sender) return sender ? line : "";
    return [...(ideas?.mails ?? []), ...(ideas?.recent ?? [])].find((m) => addressOf(m.from) === sender && nameOf(m.from))?.from ?? sender;
  }, [sender, line, ideas]);
  const isTheirs = !!line && addressOf(line) === sender;
  const mails = useMemo(() => (fits && sender ? (ideas?.mails ?? []) : []), [fits, sender, ideas]);
  // a folder is no use in a mailbox this mail never reaches: the ones it arrives in, or the ones ticked
  const folders = useMemo(() => {
    const reach = new Set(f.accounts.length ? f.accounts : mails.filter((m) => sender.startsWith("@") || addressOf(m.from) === sender).map((m) => m.account));
    const some = lists.boxes.filter((b) => reach.has(b.id));
    return [...new Set((some.length ? some : lists.boxes).flatMap((b) => b.folders))];
  }, [lists.boxes, f.accounts, mails, sender]);
  const world: IdeaWorld = useMemo(
    () => ({ from, subject: isTheirs ? src.subject : undefined, mails, recent: ideas?.recent ?? [], folders, rules, own: ideas?.own ?? [], wrote: ideas?.wrote ?? [], ...(isTheirs && src.folder ? { hint: src.folder } : {}) }),
    [from, isTheirs, src.subject, src.folder, mails, ideas, folders, rules],
  );
  const s = useMemo(() => senderOf(world), [world]);
  const typed = useDeferredValue(f);
  const term = typed.subject.split(",")[0].replace(/"/g, "").trim();
  const places = useMemo(() => (settling ? [] : folderIdeas(term ? { ...world, subject: term } : world, s)), [world, s, term, settling]);
  const ready = useMemo(() => (editing || !sender || settling ? [] : readyRules(world, folderIdeas(world, s), s)), [editing, sender, settling, world, s]);
  const chips = useMemo(() => fieldIdeas(world, typed, s), [world, typed, s]);
  const often = useMemo(() => (editing || sender || !ideas ? [] : starters(ideas ? { recent: ideas.recent, rules, own: ideas.own } : { recent: [], rules, own: [] })), [editing, sender, ideas, rules]);
  const cover = useMemo(() => (editing || !isTheirs || settling ? null : coveredBy(world)), [editing, isTheirs, settling, world]);

  // made from an email and not touched yet: the likeliest rule stands in the form, and the page says so
  useEffect(() => {
    if (touched.current || editing || !isTheirs || settling) return;
    const r = ready.find((x) => !x.change && x.rule.action === "file");
    if (!r) return;
    touched.current = true;
    setForm((g) => ({ ...formOf(r.rule), accounts: g.accounts }));
    setFilled(s.theirs.length ? `Filled in from ${emails(s.theirs.length)} of theirs. Change anything, or press another suggestion.` : "Filled in from the sender and your folders. Change anything, or press another suggestion.");
  }, [ready, settling, editing, isTheirs, s.theirs.length]);

  // Claude's own ideas for that email, once: a few more, and quietly none when it can't
  const [more, setMore] = useState<WordIdea[] | null>(null);
  const askedFor = useRef("");
  useEffect(() => {
    if (!able || editing || !src.from || askedFor.current === src.from || looking) return;
    const mine = (askedFor.current = src.from);
    const put = (l: WordIdea[]) => mine === askedFor.current && setMore(l);
    post({ action: "rule-words", from: src.from, ...(src.subject ? { subject: src.subject } : {}) })
      .then((j) => put(Array.isArray(j.ideas) ? (j.ideas as WordIdea[]) : []))
      .catch(() => put([]));
  }, [able, editing, looking, post, src]);

  // the way to Save, always at hand on a narrow page: until the real one is in sight
  const side = useRef<HTMLElement>(null);
  const [inSight, setInSight] = useState(false);
  useEffect(() => {
    const el = side.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const o = new IntersectionObserver(([e]) => setInSight(e.isIntersecting));
    o.observe(el);
    return () => o.disconnect();
  }, []);

  const draft = cleanRule(ruleOf(f));
  const now = gist(draft.rule);
  const known = new Set(ready.map((r) => gist(cleanRule(r.rule).rule)));
  const others = (isTheirs ? (more ?? []) : []).filter((i) => !known.has(gist(i.rule)));
  const newFolder = (path: string) => !!path && lists.boxes.length > 0 && !lists.boxes.some((b) => b.folders.some((x) => x.toLowerCase() === path.toLowerCase())) && !lists.extra.some((x) => x.toLowerCase() === path.toLowerCase());
  const cards: Card[] = [
    ...ready.map((r) => ({ id: r.id, title: r.title, why: r.why, rule: r.rule, count: r.count ? String(r.count) : undefined, isNew: newFolder(r.rule.folder ?? "") })),
    ...others.map((i, n) => ({ id: `claude-${n}`, title: i.title, why: i.rule.action === "file" ? `to ${shown(i.rule.folder ?? "")}` : i.why, rule: i.rule, isNew: i.isNew, byClaude: true })),
  ];
  const ruleFor = (id: string) => (id.startsWith("claude-") ? others[Number(id.slice(7))]?.rule : ready.find((r) => r.id === id)?.rule);

  const draftRule = draft.rule;
  const fit: Fit | null = useMemo(() => {
    if (!ideas || !draftRule) return null;
    const above = rules.slice(0, Math.max(0, rules.findIndex((r) => r.id === f.id))).filter((r) => !r.words?.length);
    const before = new Map<unknown, string>();
    const hit = taken(draftRule, ideas.recent);
    for (const m of hit) {
      const r = firstRule(above, { account: m.account, from: m.from, to: m.to, subject: m.subject, text: "" });
      if (r) before.set(m, ruleLabel(r));
    }
    return { took: hit.filter((m) => !before.has(m)), of: ideas.recent.length, days: ideas.recentDays, before: hit.filter((m) => before.has(m)).map((mail) => ({ mail, rule: before.get(mail)! })) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the rule as it reads, not the object made anew each time
  }, [ideas, now, draftRule?.accounts?.join(), draftRule?.security, rules, f.id]);

  const boxes = (ids?: string[]) => ids?.map((id) => p.accounts.find((a) => a.id === id)?.label ?? "a removed mailbox");
  // which kinds of mailbox the rule being written covers: they differ in what "inside the inbox" can mean
  const covers = (kind: string) => p.accounts.some((a) => a.provider === kind && (!f.accounts.length || f.accounts.includes(a.id)));
  const perBox = (id: string) => s.theirs.filter((m) => m.account === id).length;
  const path = pathOf(f);
  const isNew = newFolder(path);
  const called = f.name ? "" : ruleName(typed, s);

  const take = (k: Field, c: Chip) => {
    let l = f[k];
    if (k === "from") {
      // "@acme.com" holds sam@acme.com already, and the other way round the one address is meant
      const part = l.split(",").map((x) => x.trim()).filter(Boolean);
      const at = (x: string) => x.slice(x.indexOf("@") + 1).toLowerCase();
      const under = (x: string, d: string) => at(x) === d || at(x).endsWith(`.${d}`);
      l = part.filter((x) => (c.value.startsWith("@") ? !(x.includes("@") && under(x, at(c.value))) : !(x.startsWith("@") && under(c.value, at(x))))).join(", ");
    }
    set({ [k]: withChip(l, c.value, c.label) });
  };
  const field = (k: Field, label: string, hint: string) => (
    <div className="idea-field">
      <label className="contents">
        <span className="idea-label">{label}</span>
        <input className={input} placeholder={hint} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
      </label>
      <Chips list={chips[k]} pick={(c) => take(k, c)} label={`Suggested for ${label}`} />
    </div>
  );
  const tick = (k: "read" | "tell" | "security", label: string) => (
    <label className="flex items-start gap-2 text-[13px] text-ink">
      <input type="checkbox" className="mt-[3px] shrink-0" checked={f[k]} onChange={(e) => set({ [k]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );
  const does = (a: MailRule["action"], label: string, Icon: typeof IconFolder) => (
    <button type="button" aria-pressed={f.action === a} onClick={() => set({ action: a })}>
      <Icon width={17} height={17} />
      {label}
    </button>
  );
  const save = (also: boolean) =>
    act(also ? "save-use" : "save", async () => {
      const r = (await post({ action: "rule-save", rule: ruleOf(f) })).rule as MailRule | undefined;
      p.close();
      const said = `Saved. It is used on new mail from now on${r?.on === false ? " once you switch it on" : ""}.`;
      return also && r ? `${said} ${(await p.useNow(r, 30)) ?? "The mail in the inbox stays where it is."}` : said;
    });
  const verb = f.action === "trash" ? "move" : f.action === "file" ? "move" : "";

  return (
    <div className="rule-form">
      <div className="flex items-center gap-3">
        <h2 className="min-w-0 flex-1 text-[17px] font-semibold text-ink">{f.id ? "Change this rule" : "New rule"}</h2>
        <SmallButton onClick={p.close}>Cancel</SmallButton>
      </div>

      {sender && <SenderStrip s={s} looking={looking} known={fits && !ideas?.errors.length} months={Math.round((ideas?.days ?? 180) / 30)} about={isTheirs ? src.subject : null} />}
      {noIdeas && <p className="text-[12px] text-ink-dim">{`The suggestions couldn't be counted from your mail: ${noIdeas}`}</p>}
      {!!ideas?.errors.length && <p className="text-[12px] text-ink-dim">{`Not every mailbox could be looked at. ${ideas.errors.join("; ")}`}</p>}
      {cover && (
        <p className="idea-note">
          {`Your rule “${ruleLabel(cover)}” takes this email already (${doText(cover)}). A new rule goes above it.`}{" "}
          <button type="button" className="cursor-pointer underline" onClick={() => p.openRule(cover)}>
            Change that one instead
          </button>
        </p>
      )}

      {often.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[13px] font-medium text-ink">Start from someone who writes often</p>
          <div className="idea-often">
            {often.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => {
                  set({ from: addressOf(c.value) });
                  // as if "Make a rule" had been pressed on an email of theirs
                  touched.current = false;
                  setMore(null);
                  setSrc({ from: c.value });
                }}
              >
                <Face who={c.label} size="sm" />
                <span className="truncate">{c.label}</span>
                <em>{c.count}</em>
              </button>
            ))}
          </div>
          <p className="text-[12px] text-ink-faint">{`From your inbox, the last ${ideas?.recentDays ?? 30} days. No rule of yours is about them yet.`}</p>
        </div>
      )}

      {!editing && sender && (cards.length > 0 || settling) && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[13px] font-medium text-ink">Ready to use</p>
          <IdeaCards
            cards={cards}
            pressed={(id) => now === gist(cleanRule(ruleFor(id)).rule) && !!draft.rule}
            pick={(id) => {
              const r = ruleFor(id);
              if (r) fill(r, ready.find((x) => x.id === id)?.change);
            }}
            more={
              settling ? (
                [0, 1].map((i) => <span key={i} aria-hidden className="idea-card idea-wait" />)
              ) : able && isTheirs && more === null ? (
                <p className="self-center px-1 text-[12px] text-ink-faint">Claude is thinking of a few more…</p>
              ) : undefined
            }
          />
          {filled && <p className="text-[12px] text-ink-dim">{filled}</p>}
          {f.id && !editing && <p className="text-[12px] text-ink-dim">{`This adds ${s.who} to a rule you have; what else it does stays as it was.`}</p>}
        </div>
      )}

      {able && <OwnWords ask={async (asked) => (await post({ action: "rule-words", asked })) as { ideas: WordIdea[]; say: string }} fill={(i) => fill(i.rule)} disabled={!!busy} />}

      <div className="rule-form-grid">
        <div className="flex min-w-0 flex-col gap-3">
          <div>
            <p className="idea-step">Which emails</p>
            <p className="text-[12px] text-ink-faint">{`Everything you fill in has to fit. Separate choices with commas: any one of them will do. A word also finds longer ones that start with it (bill finds Billing); in quotes, "bill" is only that word.`}</p>
          </div>
          {field("from", "From", "sam@client.com, @client.com or a name")}
          {field("subject", "Subject has", "invoice, receipt")}
          {field("to", "Sent to", "info@yourcompany.com (To, Cc or an alias)")}
          {field("words", "Mentions", "words anywhere in the subject or the email")}
          {field("not", "But not", "leave the email alone if it has any of these")}
          {(p.accounts.length > 1 || f.accounts.length > 0) && (
            <div className="idea-field">
              <span className="idea-label">Mailbox</span>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-ink">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={!f.accounts.length} onChange={() => set({ accounts: [] })} />
                  Every mailbox
                </label>
                {[...p.accounts, ...f.accounts.filter((id) => !p.accounts.some((a) => a.id === id)).map((id) => ({ id, label: "a removed mailbox" }))].map((a) => (
                  <label key={a.id} className="flex items-center gap-2">
                    <input type="checkbox" checked={f.accounts.includes(a.id)} onChange={(e) => set({ accounts: e.target.checked ? [...f.accounts, a.id] : f.accounts.filter((x) => x !== a.id) })} />
                    {a.label}
                    {perBox(a.id) > 0 && <span className="text-[11px] text-ink-faint" title={`${emails(perBox(a.id))} from them came here`}>{perBox(a.id)}</span>}
                  </label>
                ))}
              </div>
            </div>
          )}

          <p className="idea-step border-t border-line pt-3">What to do with them</p>
          <div className="idea-does" role="group" aria-label="What to do">
            {does("file", "Move to a folder", IconFolder)}
            {does("leave", "Keep in inbox", IconInbox)}
            {does("trash", "Move to Trash", IconTrash)}
          </div>
          {f.action === "file" && (
            <>
              <FolderTiles list={places} value={path} looking={settling} pick={(x) => set({ inside: x.startsWith("Inbox/"), folder: x.replace(/^Inbox\//, "") })} />
              <div className="flex flex-col gap-1.5">
                <p className="text-[12px] text-ink-faint">{places.length ? "Or pick any folder, or type a new name" : "Pick a folder, or type a new name"}</p>
                <div className="flex flex-wrap items-start gap-2">
                  <FolderPicker
                    value={f.folder}
                    onChange={(folder) => set({ folder })}
                    place={f.inside ? "in" : "out"}
                    accounts={f.accounts}
                    lists={lists}
                    placeholder={f.inside ? "a folder in the Inbox" : "a folder beside the Inbox"}
                    onSwitch={() => set({ inside: !f.inside })}
                  />
                  <div className="idea-seg" role="group" aria-label="Where the folder is">
                    <button type="button" aria-pressed={f.inside} onClick={() => set({ inside: true })}>In the Inbox</button>
                    <button type="button" aria-pressed={!f.inside} onClick={() => set({ inside: false })}>Beside it</button>
                  </div>
                </div>
                <p className="text-[12px] text-ink-faint">
                  {`A new folder is made the first time an email goes there; use / for one inside another.${f.inside && covers("gmail") ? " Gmail has labels instead of folders: there it is the label Inbox/…." : ""}${f.inside && covers("icloud") ? " Apple's mailbox has no folders inside the Inbox: there it sits beside it." : ""}`}
                </p>
              </div>
            </>
          )}
          <div className="flex flex-col gap-1.5">
            {tick("read", "Mark it as read")}
            {tick("tell", "Tell me: on my phone or Telegram, and under Important")}
            {f.action !== "leave" && tick("security", "Move sign-in codes and security alerts too (they stay in the inbox otherwise)")}
          </div>
          <div className="idea-field border-t border-line pt-3">
            <label className="contents">
              <span className="idea-label">Name (optional)</span>
              <input className={input} placeholder="what it is called in your list" value={f.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <Chips list={called ? [{ value: called, label: called, count: 0 }] : []} pick={(c) => set({ name: c.value })} label="Suggested name" />
          </div>
        </div>

        <aside ref={side} className="rule-form-side" aria-label="What this rule does">
          <RulePicture from={s.who || (draft.rule ? shortWhen(draft.rule) : "")} to={f.action === "trash" ? "Trash" : f.action === "leave" ? "stays in the inbox" : path ? shown(path) : ""} action={f.action} isNew={f.action === "file" && isNew} />
          {draft.rule ? <p className="text-[13px] leading-5 text-ink">{`${whenText(draft.rule, boxes(draft.rule.accounts))} → ${doText(draft.rule)}`}</p> : <p className="text-[12px] text-ink-faint">{draft.error ?? "Say which emails, and where they should go."}</p>}
          {!tried && fit && draft.rule && <FitList fit={fit} rule={draft.rule} />}
          {!tried && able && !ideas && !noIdeas && <p className="text-[12px] text-ink-faint">Looking at your inbox…</p>}

          <div className="flex flex-col gap-2">
            <button type="button" className="idea-save" disabled={!!busy || !draft.rule} onClick={() => void save(false)}>
              {busy === "save" ? "Saving…" : "Save rule"}
            </button>
            {verb && !!fit?.took.length && f.on && (
              <button type="button" className="idea-save-too" disabled={!!busy || !draft.rule} title="Saves the rule, then asks you before it moves anything that is in the inbox already" onClick={() => void save(true)}>
                {busy === "save-use" ? "Saving…" : `Save, and move the ${fit.took.length === 1 ? "one" : fit.took.length.toLocaleString("en-US")} in the inbox`}
              </button>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <SmallButton disabled={!!busy || !draft.rule} title="Reads the emails too and shows which it would take; nothing is moved" onClick={() => void act("try", async () => {
                setTried((await post({ action: "rule-try", rule: ruleOf(f), days })).tried as Tried);
                return null;
              })}>
                {busy === "try" ? "Looking…" : "Try it first"}
              </SmallButton>
              <select className="rounded-md border border-line bg-transparent px-2 py-1 text-[12px] text-ink" value={days} onChange={(e) => (setDays(Number(e.target.value)), setTried(null))} aria-label="How far back">
                {[7, 30, 90].map((d) => (
                  <option key={d} value={d}>{`last ${d} days`}</option>
                ))}
              </select>
            </div>
            {p.error && <p className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{p.error}</p>}
          </div>
          {tried && <TriedList tried={tried} />}
        </aside>
      </div>

      {draft.rule && !inSight && (
        <div className="rule-form-quick">
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[13px] text-ink">{doText(draft.rule)}</b>
            <span className="block truncate text-[11.5px] text-ink-dim">{fit ? `${s.who || shortWhen(draft.rule)} · ${fit.took.length} in the inbox` : s.who || shortWhen(draft.rule)}</span>
          </span>
          <button type="button" className="idea-save" disabled={!!busy} onClick={() => void save(false)}>
            {busy === "save" ? "Saving…" : "Save rule"}
          </button>
        </div>
      )}
    </div>
  );
}

function TriedList({ tried }: { tried: Tried }) {
  return (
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
  );
}

/** the form for an email: who it is from stands there at once, the rest comes from what is found about them */
export const startFrom = (from: string, subject: string, folder: string | undefined, able: boolean): RuleStart => ({
  form: { ...EMPTY, from: who(from), subject: able ? "" : subjectCore(subject), inside: !folder || /^Inbox\//.test(folder), folder: (folder ?? "").replace(/^Inbox\//, "") },
  from,
  subject,
  folder,
});
