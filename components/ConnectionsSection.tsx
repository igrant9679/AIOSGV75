"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { byState, cellSay, endsSay, keySay, lentSay, listed, planSay, shortModel, type Cell, type KeyMachine, type KeyRow, type Mark, type Plan, type Renewal } from "@/lib/connectionRules";
import { counted } from "@/lib/countWords";
import { untilSay } from "@/lib/snoozeRules";
import PlanCosts from "./hub/PlanCosts";
import HowItWorks from "./ui/HowItWorks";
import Panel from "./ui/Panel";

/**
 * /connections (rules 51 and 346): first the sign-ins that need the owner (the Inbox's own cards), then every sign-in, login,
 * shared key, service, model and subscription. On a phone a tool's machines stand by how they are: a table of six machines
 * showed three.
 */
type TestResult = { ok: boolean; detail: string; ms: number };
interface Account { key: string; tool: string; name: string; plan?: string; machines: string[]; limited: string[]; usedPercent?: number; resetsAt?: string }
interface View {
  at: number;
  signins: { tool: string; machines: Cell[] }[];
  renewals?: Renewal[] | null;
  /** the list of sign-ins that need the owner isn't made yet, or a newer one is on its way */
  checking?: boolean;
  models: { id: string; name: string; provider: string; model: string; local: boolean; ready: boolean; autoRoute: boolean }[];
  services: { id: string; name: string; ok: boolean; detail: string; manage: string }[];
  machines: { label: string; localModel?: string }[];
  subscriptions?: Plan[];
  keys?: { primary?: { label: string; as?: string } | null; seenFrom?: string; machines: KeyMachine[]; rows: KeyRow[] } | null;
  accounts?: Account[];
  notReached?: string[];
}
const TOOL: Record<string, string> = { claude: "Claude", codex: "ChatGPT / Codex", gemini: "Gemini", abacus: "Abacus AI", hermes: "Hermes", kimi: "Kimi", glm: "GLM" };
const COLOUR: Record<Mark, string> = { ok: "var(--ac-lime)", wait: "var(--ac-amber)", none: "var(--color-ink-faint)" };
const Dot = ({ mark }: { mark: Mark }) => <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: COLOUR[mark] }} />;
const btn = "small-btn shrink-0 cursor-pointer rounded-md border border-line px-2 py-1 text-[11px] text-ink-dim hover:text-ink disabled:opacity-60";
const link = "shrink-0 text-[12px] text-ink-faint underline hover:text-ink";

/** A sign-in that needs the owner: what it is stands a tap away, the button leads to where it is done. */
const Row = ({ r, now }: { r: Renewal; now: number }) => (
  <li className="flex items-start gap-3 border-t border-line py-2.5 first:border-t-0">
    <span className="pt-1"><Dot mark="wait" /></span>
    <div className="min-w-0 flex-1">
      <p className="text-[13px] font-semibold text-ink">{r.title}</p>
      {r.ends ? <p className="text-[12px] text-ink-faint">{r.ends > now ? (r.endsFirst ? `Works until ${untilSay(r.ends, now)} at least.` : `Ends by ${untilSay(r.ends, now)}.`) : `Ends ${endsSay(r, now)}.`}</p> : null}
      {r.detail && (
        <details className="text-[12px]">
          <summary className="flex min-h-[28px] w-fit cursor-pointer list-none items-center text-ink-faint underline hover:text-ink">What this is</summary>
          <p className="pb-1 leading-relaxed text-ink-dim">{r.detail}</p>
        </details>
      )}
    </div>
    {r.href && <Link href={r.href} className={btn}>{r.label ?? "Open"}</Link>}
  </li>
);

export default function ConnectionsSection() {
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [checking, setChecking] = useState(false);
  const load = useCallback(async () => {
    setChecking(true);
    try {
      const j = await (await fetch("/api/connections")).json();
      if (j.error) setMsg({ text: j.error, bad: true });
      else setV(j);
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
    }
    setChecking(false);
  }, []);
  useEffect(() => void load(), [load]);
  // the sign-ins that need the owner come from the Inbox's list, which takes its time just after a start: asked again, not for ever
  const [looks, setLooks] = useState(0);
  const again = Boolean(v?.checking) && looks < 12;
  useEffect(() => {
    if (!again || checking) return;
    const t = setTimeout(() => {
      setLooks((n) => n + 1);
      void load();
    }, 10_000);
    return () => clearTimeout(t);
  }, [again, checking, load]);
  const [tests, setTests] = useState<Record<string, TestResult | "…">>({});
  const test = async (id: string) => {
    setTests((x) => ({ ...x, [id]: "…" }));
    try {
      const r = await (await fetch("/api/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "test", id }) })).json();
      setTests((x) => ({ ...x, [id]: r.test ?? { ok: false, detail: r.error ?? "no answer", ms: 0 } }));
    } catch (e) {
      setTests((x) => ({ ...x, [id]: { ok: false, detail: (e as Error).message, ms: 0 } }));
    }
  };
  const post = async (body: object, ok: string): Promise<boolean> => {
    try {
      const r = await (await fetch("/api/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      setMsg(r.error ? { text: r.error, bad: true } : { text: ok });
      if (r.subscriptions) setV((x) => (x ? { ...x, subscriptions: r.subscriptions } : x));
      return !r.error;
    } catch (e) {
      setMsg({ text: (e as Error).message, bad: true });
      return false;
    }
  };
  if (!v) return <p className="text-[13px]" style={{ color: msg?.bad ? "var(--ac-rose)" : "var(--color-ink-faint)" }}>{msg?.text ?? "Looking at every sign-in, key and service…"}</p>;

  const now = v.at;
  const accounts = v.accounts ?? [];
  const usage = (tool?: string) => {
    const mine = accounts.filter((a) => a.tool === tool);
    if (!mine.length) return null;
    const limited = mine.flatMap((a) => a.limited);
    const top = Math.max(...mine.map((a) => a.usedPercent ?? -1));
    return { text: limited.length ? `at its limit on ${listed(limited)}` : top >= 0 ? `${top}% of the plan used` : `signed in on ${counted(mine.reduce((n, a) => n + a.machines.length, 0), "machine")}`, bad: limited.length > 0 };
  };
  const lent = lentSay(v.machines);
  const waits = (v.renewals ?? []).filter((r) => !r.until), off = (v.renewals ?? []).filter((r) => r.until);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <HowItWorks>
            <p>Your AI tools run on their subscriptions, signed in on each machine. Keys are only for extra models and services.</p>
            <p className="pt-2"><b className="text-ink">Logins</b>: you can mix several of the same tool. Each has its own limit; name them, and pick one for a job in the Hub or for an agent.</p>
            <p className="pt-2"><b className="text-ink">Shared keys</b>: one machine, the primary, hands them out over your home network. They are compared by fingerprint only, a key&apos;s value is never shown, and Anthropic and OpenAI keys are never shared. <i>None yet</i>: the primary gives it the key on its next pass (within 10 minutes) if that machine allows changes from your other machines; one that is <i>away</i> can&apos;t be reached on your home network and gets it when it can. <i>A different one</i> is kept on purpose until you change that key on any machine; then the new one goes everywhere. <i>Not reported</i>: an older version, or no news from it yet.</p>
          </HowItWorks>
        </div>
        <button type="button" className={btn} onClick={() => { setLooks(0); void load(); }} disabled={checking}>{checking ? "Checking…" : "Check all"}</button>
      </div>
      {msg && <p className="text-[12px]" style={{ color: msg.bad ? "var(--ac-rose)" : "var(--ac-lime)" }}>{msg.text}</p>}
      {v.notReached?.length ? <p className="text-[12px] text-ink-faint">Couldn&apos;t reach {listed(v.notReached)}: what stands here is the last {v.notReached.length === 1 ? "it" : "they"} said.</p> : null}

      {v.renewals?.length ? (
        <Panel title="Sign in again" right={<Link href="/inbox" className={link}>In your Inbox</Link>}>
          <div className="px-5 py-2">
            <ul className="flex flex-col">{waits.map((r) => <Row key={r.id} r={r} now={now} />)}</ul>
            {off.length > 0 && (
              <details className={`group text-[13px] ${waits.length ? "border-t border-line" : ""}`}>
                <summary className="flex min-h-[40px] cursor-pointer list-none items-center gap-2 text-ink-dim hover:text-ink">
                  <span aria-hidden className="inline-block transition-transform group-open:rotate-90">›</span>
                  <span className="min-w-0">{off.length} you put off, {off.length === 1 ? "" : "the first "}back {untilSay(off[0].until!, now)}</span>
                </summary>
                <ul className="flex flex-col border-t border-line">{off.map((r) => <Row key={r.id} r={r} now={now} />)}</ul>
              </details>
            )}
          </div>
        </Panel>
      ) : v.renewals ? (
        <p className="flex items-center gap-2 text-[13px] text-ink-dim"><Dot mark="ok" /> No sign-in needs you.</p>
      ) : (
        <p className="flex items-center gap-2 text-[13px] text-ink-dim"><Dot mark="none" /> {again ? "Still checking which sign-ins need you…" : <span>Couldn&apos;t check which sign-ins need you: <Link href="/inbox" className="underline hover:text-ink">your Inbox</Link> has them.</span>}</p>
      )}

      <Panel title="AI sign-ins, by machine" right={<Link href="/fleet" className={link}>Manage in Fleet</Link>}>
        <ul className="flex flex-col px-5 py-2 md:hidden">
          {v.signins.map((t) => (
            <li key={t.tool} className="border-t border-line py-2.5 first:border-t-0">
              <p className="text-[13px] font-semibold text-ink">{TOOL[t.tool] ?? t.tool}</p>
              {byState(t.machines, now).map((g) => (
                <p key={g.say} className="flex items-baseline gap-2 pt-0.5 text-[12px]">
                  <Dot mark={g.mark} />
                  <span className="min-w-0"><span className={g.mark === "none" ? "text-ink-faint" : "text-ink"}>{g.say}</span> <span className="text-ink-faint">{listed(g.machines)}</span></span>
                </p>
              ))}
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto px-5 py-3 md:block">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="text-ink-faint">
                <th className="py-1.5 pr-3 font-medium">Tool</th>
                {(v.signins[0]?.machines ?? []).map((m) => (
                  <th key={m.machine} className="px-2 py-1.5 font-medium">{m.machine}{m.online === false ? " (off)" : ""}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.signins.map((t) => (
                <tr key={t.tool} className="border-t border-line align-top">
                  <td className="py-2 pr-3 font-semibold text-ink">{TOOL[t.tool] ?? t.tool}</td>
                  {t.machines.map((m) => {
                    const c = cellSay(m, now), plan = planSay(t.tool, m);
                    return (
                      <td key={m.machine} className="px-2 py-2 text-ink-dim" title={m.note}>
                        <span className="flex items-baseline gap-1.5"><Dot mark={c.mark} /><span className={c.mark === "none" ? "text-ink-faint" : "text-ink"}>{c.say}</span></span>
                        {plan && <span className="block pl-3.5 text-[11px] text-ink-faint">{plan}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Accounts" right={<span className="text-[11px] text-ink-faint">tap a name to change it</span>}>
        {accounts.length === 0 && <p className="p-5 text-[13px] text-ink-faint">No signed-in login reported yet.</p>}
        <ul className="grid gap-x-8 px-5 py-2 lg:grid-cols-2">
          {accounts.map((a) => (
            <li key={a.key} className="flex flex-col border-b border-line py-2 last:border-b-0">
              <span className="flex items-center gap-2">
                <Dot mark={a.limited.length ? "wait" : "ok"} />
                <input defaultValue={a.name} key={a.key + a.name} aria-label={`Name for this ${TOOL[a.tool] ?? a.tool} login`} onBlur={(e) => e.target.value.trim() !== a.name && void post({ action: "account-name", key: a.key, name: e.target.value }, "Name saved.").then(() => load())} className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[14px] font-semibold text-ink outline-none hover:border-line focus:border-[color:var(--ac-violet)]" />
                <span className="shrink-0 text-[12px]" style={{ color: a.limited.length ? "var(--ac-amber)" : "var(--color-ink-dim)" }}>{a.limited.length ? `at its limit${a.resetsAt ? ` until ${untilSay(Date.parse(a.resetsAt), now)}` : ""}` : a.usedPercent != null ? `${a.usedPercent}% used` : ""}</span>
              </span>
              <span className="pl-5 text-[12px] text-ink-faint">{[TOOL[a.tool] ?? a.tool, a.plan].filter((w) => w && !a.name.toLowerCase().includes(w.toLowerCase())).concat(listed(a.machines)).join(" · ")}</span>
            </li>
          ))}
        </ul>
      </Panel>

      {v.keys && v.keys.rows.length > 0 && (
        <Panel title="Shared keys, by machine" right={<Link href="/settings#llm-connections" className={link}>Add in Settings</Link>}>
          <div className="px-5 py-3">
            <p className="pb-2 text-[12px] text-ink-faint">
              {v.keys.primary ? `${v.keys.primary.label} hands them out${v.keys.primary.as === "master" ? " (this network's master: it has no Work home)" : " (the Work home)"}.` : "No primary machine yet: keys are copied only when you press Copy."}
              {v.keys.seenFrom && v.keys.primary && v.keys.seenFrom !== v.keys.primary.label ? ` It couldn't be asked just now: this is how ${v.keys.seenFrom} sees it.` : ""}
            </p>
            <ul className="flex flex-col">
              {v.keys.rows.map((r) => {
                const k = keySay(r, v.keys!.machines);
                return (
                  <li key={r.id} className="flex items-baseline gap-2 border-t border-line py-2 text-[13px]">
                    <Dot mark={k.mark} />
                    <span className="min-w-0 sm:flex sm:gap-3">
                      <b className="block text-ink sm:w-44 sm:shrink-0">{r.name}</b>
                      <span className="text-[12px] text-ink-dim">{[k.say, ...k.rest].join(" · ")}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </Panel>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Services">
          <ul className="flex flex-col px-5 py-2">
            {v.services.map((s) => {
              const t = tests[s.id];
              return (
                <li key={s.id} className="border-t border-line py-2.5 first:border-t-0">
                  <div className="flex items-center gap-2">
                  <Dot mark={s.ok ? "ok" : "none"} />
                  <b className="min-w-0 flex-1 text-[13px] text-ink">{s.name}</b>
                  <button type="button" className={btn} disabled={t === "…"} title="Try it for real, now, from this machine. Nothing is changed and no message is sent." onClick={() => void test(s.id)}>{t === "…" ? "Testing…" : "Test"}</button>
                  <Link href={s.manage} className={btn}>{s.ok ? "Manage" : "Connect"}</Link>
                  </div>
                  <p className="pl-4 text-[12px] text-ink-dim">{s.detail}</p>
                  {t && t !== "…" && <p className="pl-4 text-[12px]" style={{ color: t.ok ? "var(--ac-lime)" : "var(--ac-rose)" }}>{t.ok ? "Works" : "Didn't work"}: {t.detail} ({t.ms} ms)</p>}
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="Models added by key, and local models" right={<Link href="/settings#llm-connections" className={link}>Settings</Link>}>
          <div className="px-5 py-2">
            {v.models.length === 0 && <p className="py-2 text-[13px] text-ink-faint">None. Your subscriptions do the work.</p>}
            {v.models.map((m) => (
              <p key={m.id} className="flex items-baseline gap-2 border-t border-line py-2 text-[12px] text-ink-dim first:border-t-0">
                <Dot mark={m.ready ? "ok" : "none"} />
                <span className="min-w-0 [overflow-wrap:anywhere]"><b className="text-[13px] text-ink">{m.name}</b> {[m.name.includes(shortModel(m.model)) ? "" : shortModel(m.model), m.local ? "on this machine, free" : m.ready ? `key saved, billed by ${m.provider}` : "no key", m.autoRoute ? "Auto may use it" : ""].filter(Boolean).join(" · ")}</span>
              </p>
            ))}
            {lent.length > 0 && (
              <p className="border-t border-line py-2 text-[12px] text-ink-faint [overflow-wrap:anywhere]">Lent to runs by your machines: {lent.map((l) => `${l.model} (${listed(l.machines)})`).join("; ")}.</p>
            )}
          </div>
        </Panel>
      </div>

      <PlanCosts plans={v.subscriptions ?? []} now={now} usage={usage} post={post} />
    </div>
  );
}
