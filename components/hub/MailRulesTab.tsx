"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cleanRuleList, doText, ruleLabel, shortWhen, type MailRule } from "@/lib/mailFilterRules";
import MailRuleForm, { EMPTY, formOf, startFrom, type RuleStart, type Tried } from "./MailRuleForm";
import MailSuggestions, { type SuggestView } from "./MailSuggestions";
import { SmallButton } from "./SessionPanel";

/** Rule 243: the owner's rules for their mail: make, try, order, switch off, use on what is already in the inbox. */

/** the email a rule is made from: its whole From line and subject, and the folder Daedalus chose for it */
export type RuleSeed = { from?: string; subject?: string; folder?: string };
export type RuleRun = { id: string; name: string; at: number; total: number; done: number; finished?: number; said?: string; error?: string } | null;
type Post = (body: unknown) => Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

const pick = "rounded-md border border-line bg-transparent px-2 py-1.5 text-[13px] text-ink";
const emails = (n: number) => `${n} email${n === 1 ? "" : "s"}`;

export default function MailRulesTab(p: { rules: unknown; accounts: { id: string; label: string; provider: string }[]; ruleRun?: RuleRun; suggest?: SuggestView; /** the machine that reads the mail can suggest (rule 328) */ able?: boolean; seed: RuleSeed | null; clearSeed: () => void; post: Post; reload: () => void; say: (s: string | null) => void }) {
  const { post, reload, say, seed, clearSeed } = p;
  const rules = useMemo(() => cleanRuleList(p.rules), [p.rules]);
  /** the form that is open, and a number that makes each opening a new one */
  const [start, setStart] = useState<(RuleStart & { n: number }) | null>(null);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const formBox = useRef<HTMLDivElement>(null);

  const able = !!p.able;
  const open = (f: RuleStart | null) => {
    setStart((was) => (f ? { ...f, n: (was?.n ?? 0) + 1 } : null));
    setError(null);
    // the form is above the list: an Edit pressed further down must bring it into view
    setTimeout(() => (f ? formBox : top).current?.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
  };
  useEffect(() => {
    if (!seed) return;
    open(startFrom(seed.from ?? "", seed.subject ?? "", seed.folder, able));
    clearSeed();
  }, [seed, clearSeed, able]);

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
  const run = p.ruleRun;
  const live = !!run && !run.finished;

  /** use a saved rule on what is in the inbox: counts first, and moves only after the owner's OK */
  const useNow = async (r: MailRule, back: number): Promise<string | null> => {
    const t = (await post({ action: "rule-try", rule: r, days: back })).tried as Tried;
    if (!t.takes) return `Nothing in the inbox from the last ${t.days} days fits this rule${t.matched ? ` (${t.matched} fit, but another rule or list comes first)` : ""}.`;
    if (!confirm(`${doText(r)}: do it now with ${emails(t.takes)} from the last ${t.days} days? Anything it moves can be put back for 30 days.`)) return null;
    return String((await post({ action: "rule-run", id: r.id, days: back })).said ?? "Started.");
  };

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

  const range = (
    <select className={pick} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="How far back">
      {[7, 30, 90].map((d) => (
        <option key={d} value={d}>{`last ${d} days`}</option>
      ))}
    </select>
  );

  return (
    <>
      <div ref={top} className={`panel flex-col gap-2 p-4 text-[13px] text-ink-dim scroll-mt-24 ${start && !live ? "hidden" : "flex"}`}>
        <p className="max-w-3xl leading-relaxed">
          Your rules decide before Daedalus does. The list is read from the top, and the <b className="text-ink">first rule that fits</b>{" "}is the one used. Mail that fits no rule is sorted as set under Mailboxes &amp; settings.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SmallButton accent onClick={() => open({ form: EMPTY })}>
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
          {error && !start && <span className="text-[12px]" style={{ color: "var(--ac-rose)" }}>{error}</span>}
        </div>
      </div>

      {start && (
        <div ref={formBox} className="panel scroll-mt-24 p-4">
          <MailRuleForm key={start.n} start={start} rules={rules} accounts={p.accounts} able={able} post={post} busy={busy} error={error} act={act} useNow={useNow} openRule={(r) => open({ form: formOf(r) })} close={() => open(null)} />
        </div>
      )}

      {/* hidden, not gone: what was ticked is still ticked after Edit first and Cancel */}
      <div hidden={!!start}>
        <MailSuggestions
          view={p.suggest}
          busy={!!busy}
          labels={boxes}
          use={(s) => void suggested("suggest-use", s.id)}
          useMany={useMany}
          no={(s) => void suggested("suggest-no", s.id)}
          look={() => void suggested("suggest-look", "")}
          back={() => void suggested("suggest-back", "")}
          edit={(s) => open({ form: { ...formOf(s.rule), id: s.change, on: true } })}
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
              <SmallButton disabled={!!busy} onClick={() => open({ form: formOf(r) })}>
                Edit
              </SmallButton>
              <SmallButton disabled={!!busy || live || !r.on} title="Use this rule now on the mail already in your inbox (you are shown how many first)" onClick={() => void act(`use-${r.id}`, () => useNow(r, days))}>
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
