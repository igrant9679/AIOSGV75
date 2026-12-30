"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readAnswer } from "@/lib/apiAnswer";
import { currentState, leftText, SIGNIN_MINUTES } from "@/lib/hermesSignInRules";
import { HERMES_SETTINGS, splitModel, valueText, type HermesSetting } from "@/lib/controlRules";
import type { ControlMachine } from "@/lib/controls";
import { DOOR_EFFORT, DOOR_EFFORTS, type DoorSetting } from "@/lib/frontDoorRules";
import type { ProviderChoice } from "@/lib/hermesGatewayRules";
import { noProviderPicked, providerName } from "@/lib/hermesModelRules";
import { findSettings } from "@/lib/settingsIndex";
import { LEVEL_TOOLS, TOOL_NAME, verNum } from "@/lib/toolLevelRules";
import Panel from "../ui/Panel";
import { SmallButton } from "../hub/SessionPanel";
import { useMe } from "../hub/PeoplePanel";
import ClaudeSignIns from "./ClaudeSignIns";
import CodexSignIns from "./CodexSignIns";
import { claudeFromHash } from "@/lib/claudeSignInRules";
import { codexFromHash } from "@/lib/codexSignInRules";

/**
 * Settings → Models & settings (rule 204): what used to need a command line, for every machine of the network this page
 * shows. Hermes and its Bots (model, fallback, effort, memory…), the Claude model of each of Daedalus's own jobs, what
 * Claude and Codex sessions run on, and a search over where every other setting is. Everything goes to /api/controls.
 */
interface Job {
  id: string;
  host: string;
  hostLabel?: string;
  action: string;
  target: string;
  title: string;
  status: string;
  reply?: string;
  error?: string;
  at: number;
  finishedAt?: number;
}
interface View {
  machines: ControlMachine[];
  door: { ready: boolean; host?: string; bot?: string; name?: string; label?: string } | null;
  own: { id: string; label: string; what: string; def: string; model: string }[];
  claude: { model?: string; effort?: string };
  codex: { model?: string; effort?: string };
  choices: { claude: { value: string; label: string }[]; claudeEfforts: string[]; codex: { id: string; name: string; efforts: string[] }[]; codexEfforts: string[] };
  jobs: Job[];
  /** rule 236: the AI tools at one version; absent on a machine from before it */
  level?: { auto: boolean; run: { state: string; by: string; auto: boolean; startedAt: number; at: number; lines: { tool: string; held: boolean; text: string }[] } | null };
  error?: string;
  say?: string;
}
type Send = (body: object, what: string) => Promise<boolean>;

const sel = "h-8 min-w-0 max-w-full cursor-pointer rounded-lg border border-line bg-panel-2 px-2 text-[12px] text-ink outline-none focus:border-[var(--page-accent)] disabled:opacity-50";
const TABS = [
  { id: "hermes", label: "Hermes" },
  { id: "own", label: "Daedalus's own work" },
  { id: "sessions", label: "Claude & Codex" },
  { id: "find", label: "Every other setting" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const ACTIVE = ["queued", "running", "sent", "waiting"];
const isActive = (j: Job) => ACTIVE.includes(j.status);
const botName = (b: { name: string; title?: string }) => (b.name === "default" ? "Hermes" : `Hermes · ${b.title || b.name}`);
const effortWord = (e: string) => (e === "xhigh" ? "very high" : e);

export default function ModelsSettings() {
  const me = useMe();
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [say, setSay] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("hermes");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    const r = (await readAnswer(fetch("/api/controls"), "Models & settings")) as unknown as View;
    if (r.error) setErr(r.error);
    else {
      setErr("");
      setView(r);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // while a machine is changing something, ask every few seconds
  const working = view?.jobs.some((j) => isActive(j) && Date.now() - j.at < 15 * 60_000) ?? false;
  const levelling = view?.level?.run?.state === "running";
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void load(), working ? 3000 : levelling ? 10_000 : 60_000);
    return () => clearInterval(t);
  }, [working, levelling, load]);

  const send: Send = useCallback(async (body, what) => {
    setBusy(what);
    setSay("");
    const r = (await readAnswer(fetch("/api/controls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), "Models & settings")) as unknown as View;
    setBusy(null);
    if (r.error) {
      setErr(r.error);
      return false;
    }
    setErr("");
    if (r.say) setSay(r.say);
    if (r.machines) setView(r);
    return true;
  }, []);

  // opened from a message about the AI tools: their part, not Hermes's
  useEffect(() => {
    const read = () => (new URLSearchParams(window.location.search).get("part") === "sessions" || claudeFromHash(window.location.hash) || codexFromHash(window.location.hash)) && setTab("sessions");
    read();
    // …or from a card about a machine's Claude or Codex sign-in (rules 256 and 267)
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const found = useMemo(() => findSettings(q), [q]);
  if (me && me.role !== "owner") return null;
  const shown: Tab = q.trim() ? "find" : tab;

  return (
    <Panel title="Models & settings" right={working ? <span className="font-mono text-[10px] text-ink-faint">changing…</span> : undefined}>
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a setting: model, folder, alerts, backup…" aria-label="Find a setting" className="h-10 w-full rounded-lg border border-line bg-panel-2 px-3 text-[13px] text-ink outline-none placeholder:text-ink-faint focus:border-[var(--page-accent)]" />
        <div className="seg-row">
          <span className="studio-seg" role="group" aria-label="Which settings">
            {TABS.map((t) => (
              <button key={t.id} type="button" aria-pressed={shown === t.id} onClick={() => { setQ(""); setTab(t.id); }}>
                {t.label}
              </button>
            ))}
          </span>
        </div>
        {err && <p role="alert" className="rounded-lg border border-neon-rose/30 bg-neon-rose/10 px-3 py-2 text-[12px] text-neon-rose">{err}</p>}
        {say && <p role="status" className="rounded-lg border border-line px-3 py-2 text-[12px] text-ink-dim">{say}</p>}
        {!view && !err && shown !== "find" && <p className="text-[12px] text-ink-faint">Reading what each machine is set to…</p>}
        {view && shown === "hermes" && <HermesTab view={view} send={send} busy={busy} reload={load} />}
        {view && shown === "own" && <OwnTab view={view} send={send} busy={busy} />}
        {view && shown === "sessions" && <SessionsTab view={view} send={send} busy={busy} reload={load} />}
        {shown === "find" && <FindTab found={found} q={q} />}
      </div>
    </Panel>
  );
}

// ─── Hermes ───

function HermesTab({ view, send, busy, reload }: { view: View; send: Send; busy: string | null; reload: () => Promise<void> }) {
  const withHermes = view.machines.filter((m) => m.bots.length);
  const without = view.machines.filter((m) => !m.bots.length);
  return (
    <div className="flex flex-col gap-4">
      <FrontDoorPick view={view} reload={reload} />
      {withHermes.map((m) => (
        <MachineCard key={m.host} m={m} view={view} send={send} busy={busy} reload={reload} />
      ))}
      {!withHermes.length && <p className="text-[12px] text-ink-faint">No machine of this network reports a Hermes yet.</p>}
      {without.length > 0 && <p className="text-[12px] text-ink-faint">{`No Hermes on ${without.map((m) => m.label).join(", ")}.`}</p>}
    </div>
  );
}

const SAVED = "Saved, from your next new conversation on. A machine that gets its settings over OneDrive can take a minute.";

function FrontDoorPick({ view, reload }: { view: View; reload: () => Promise<void> }) {
  const [setting, setSetting] = useState<DoorSetting | null>(null);
  const [note, setNote] = useState("");
  // the models of the plan the answering Hermes already uses (rule 210): nothing here can land on another bill
  const [offer, setOffer] = useState<{ on: string; name: string; models: ProviderChoice["models"] } | null>(null);
  const answers = view.door?.host ? { host: view.door.host, bot: view.door.bot ?? "default" } : null;
  const on = answers ? `${answers.host}|${answers.bot}` : "";
  useEffect(() => {
    if (!on) return;
    let off = false;
    const [host, bot] = on.split("|");
    void readAnswer(fetch(`/api/controls?models=1&host=${encodeURIComponent(host)}&bot=${encodeURIComponent(bot)}`), "the model list").then((r) => {
      const p = ((r.providers as ProviderChoice[]) ?? []).find((x) => x.current);
      if (!off) setOffer({ on, name: p?.name ?? "", models: p?.models ?? [] });
    });
    return () => {
      off = true;
    };
  }, [on]);
  useEffect(() => {
    void readAnswer(fetch("/api/hub/front-door"), "the front door").then((r) => setSetting((r.setting as DoorSetting) ?? {}));
  }, []);
  const save = async (change: Omit<DoorSetting, "model"> & { model?: string | null }, said: string) => {
    const r = await readAnswer(fetch("/api/hub/front-door", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }), "the front door");
    if (r.error) return setNote(String(r.error));
    setNote(said);
    setSetting((r.setting as DoorSetting) ?? {});
    await reload();
  };
  const doors = view.machines.flatMap((m) => m.bots.filter((b) => b.door).map((b) => ({ key: `${m.host}|${b.name}`, label: `${botName(b)} on ${m.label}`, host: m.host, bot: b.name })));
  if (!doors.length) return null;
  const offered = offer?.on === on ? offer : null;
  const ownModel = view.machines.find((m) => m.host === answers?.host)?.bots.find((b) => b.name === answers?.bot)?.model;
  const now = setting?.host ? `${setting.host}|${setting.bot ?? "default"}` : "";
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line p-3">
      <label className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
        Answers you on the Hub and Telegram
        <select
          className={sel}
          value={now}
          disabled={!setting}
          onChange={(e) => {
            const d = doors.find((x) => x.key === e.target.value);
            void save(d ? { host: d.host, bot: d.bot } : {}, "Saved. Your next message goes there.");
          }}
        >
          <option value="">{`Picked by Daedalus${!setting?.host && view.door?.ready ? ` (${view.door.name ?? "Hermes"} on ${view.door.label ?? view.door.host})` : ""}`}</option>
          {doors.map((d) => (
            <option key={d.key} value={d.key}>{d.label}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
        Which model answers your questions there
        <select className={sel} value={setting?.model ?? ""} disabled={!setting || !offered} onChange={(e) => void save({ model: e.target.value || null }, SAVED)}>
          <option value="">{`${ownModel ? `Its own (${ownModel})` : "Its own"}`}</option>
          {setting?.model && !offered?.models.some((x) => x.id === setting.model) && <option value={setting.model}>{`${setting.model} (not offered there, so its own answers)`}</option>}
          {(offered?.models ?? []).filter((x) => x.id !== ownModel || x.id === setting?.model).map((x) => (
            <option key={x.id} value={x.id}>{`${x.id}${x.free ? " · free" : x.in && x.out ? ` · ${x.in} in, ${x.out} out` : ""}`}</option>
          ))}
        </select>
        {on && !offered && <span className="text-[11px] text-ink-faint">Asking it which models it can use…</span>}
      </label>
      <label className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
        How hard it thinks about your questions there
        <select className={sel} value={setting?.effort ?? DOOR_EFFORT} disabled={!setting} onChange={(e) => void save({ effort: e.target.value as DoorSetting["effort"] }, SAVED)}>
          {DOOR_EFFORTS.map((x) => (
            <option key={x.value} value={x.value}>{x.label}</option>
          ))}
        </select>
      </label>
      <p className="text-[11px] text-ink-faint">{note || "Only a Hermes that is connected to Daedalus can answer; when it can't, another machine stands in. The model and the effort are for questions only: coding and other work keep each Hermes's own, below. The models are those of the plan it already uses."}</p>
    </div>
  );
}

function MachineCard({ m, view, send, busy, reload }: { m: ControlMachine; view: View; send: Send; busy: string | null; reload: () => Promise<void> }) {
  const jobs = view.jobs.filter((j) => j.host === m.host && j.action !== "cli-update" && j.action !== "claude-signin" && j.action !== "codex-signin" && (isActive(j) || Date.now() - (j.finishedAt ?? j.at) < 60 * 60_000)).slice(0, 3);
  return (
    <section className="rounded-xl border border-line">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <h3 className="text-[13px] font-semibold text-ink">{m.label}</h3>
        <span className="font-mono text-[10px] text-ink-faint">{[m.self ? "this machine" : "", m.clis.hermes ? `Hermes ${m.clis.hermes}` : "", m.online ? "" : "off"].filter(Boolean).join(" · ")}</span>
        <span className="flex-1" />
        <SmallButton disabled={!m.can || !!busy} onClick={() => void send({ action: "hermes-restart", host: m.host }, `restart ${m.host}`)} title="Stops and starts Hermes's background service there. Answers under way are cut off; its settings, memory and sign-ins stay.">
          Restart Hermes
        </SmallButton>
      </header>
      {m.why && <p className="px-3 pt-2 text-[11px] text-ink-faint">{`Shown as it last reported. ${m.why}`}</p>}
      <div className="divide-y divide-line">
        {m.bots.map((b) => (
          <BotRow key={b.name} m={m} b={b} view={view} send={send} busy={busy} reload={reload} />
        ))}
      </div>
      {jobs.length > 0 && (
        <ul className="border-t border-line px-3 py-2">
          {jobs.map((j) => (
            <li key={j.id} className={`text-[11px] leading-5 ${j.status === "error" ? "text-neon-rose" : "text-ink-dim"}`}>
              {isActive(j) && j.action === "hermes-signin" ? `${j.title}: ${j.reply ?? "sent, waiting for that machine…"}` : isActive(j) ? `${j.title}: ${j.status === "running" ? "being changed there…" : "sent, waiting for that machine…"}` : j.status === "error" ? `${j.title}: ${j.error ?? "it didn't work"}` : (j.reply ?? `${j.title}: done`)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BotRow({ m, b, view, send, busy, reload }: { m: ControlMachine; b: ControlMachine["bots"][number]; view: View; send: Send; busy: string | null; reload: () => Promise<void> }) {
  const [open, setOpen] = useState<"model" | "settings" | "signin" | null>(null);
  const google = b.ultra ? googleLine(b) : null;
  // the Board's "Sign in again" card leads here: this Bot's box, open and in view
  const row = useRef<HTMLDivElement>(null);
  const asked = Boolean(b.ultra && m.signIns);
  useEffect(() => {
    if (!asked || new URLSearchParams(window.location.search).get("signin")?.toLowerCase() !== `${m.host}/${b.name}`.toLowerCase()) return;
    setOpen("signin");
    // again while the panels above fill in and push it down, until the owner scrolls or presses something
    const go = () => row.current?.scrollIntoView({ block: "center" });
    const again = [200, 800, 1600, 3000].map((ms) => setTimeout(go, ms));
    const stop = () => again.forEach(clearTimeout);
    const how = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    how.forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
    return () => {
      stop();
      how.forEach((e) => window.removeEventListener(e, stop));
    };
  }, [asked, m.host, b.name]);
  const none = !b.model || noProviderPicked(b.provider);
  const off = !m.can || !!busy;
  return (
    <div ref={row} className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-56">
          <span className="block text-[13px] text-ink">{botName(b)}</span>
          <span className={`block break-words text-[12px] ${none ? "text-neon-amber" : "text-ink-dim"}`}>
            {none ? "No model picked: it can't answer until it is signed in there." : `${b.model}${b.provider ? ` through ${providerName(b.provider)}` : ""}`}
          </span>
          <span className="block text-[11px] text-ink-faint">
            {b.door ? "Connected to Daedalus: it can search your shared knowledge" : "Not connected to Daedalus: it only knows its own notes"}
          </span>
          {google && <span className={`block text-[11px] ${google.tone}`}>{google.text}</span>}
        </span>
        <span className="flex flex-wrap gap-1.5">
          {!b.door && (
            <SmallButton accent disabled={off} onClick={() => void send({ action: "hermes-door", host: m.host, bot: b.name }, `door ${m.host} ${b.name}`)} title="Hermes's own command adds Daedalus to it there: the vault, session notes, project pages, Work and the fleet. It may then also do routine work without a yes, where that is switched on.">
              Connect
            </SmallButton>
          )}
          {b.ultra && (
            <SmallButton accent={google?.now} disabled={off || !m.signIns} onClick={() => setOpen(open === "signin" ? null : "signin")} title={m.signIns ? "Google's sign-in lasts 7 days. This renews it, and says how long the new one lasts." : `${m.label} runs an older version that can't do this yet: update it in Fleet → Versions.`}>
              {open === "signin" ? "Close" : "Sign in again"}
            </SmallButton>
          )}
          <SmallButton disabled={off} onClick={() => setOpen(open === "model" ? null : "model")}>{open === "model" ? "Close" : "Change model"}</SmallButton>
          <SmallButton onClick={() => setOpen(open === "settings" ? null : "settings")}>{open === "settings" ? "Close" : "Settings"}</SmallButton>
        </span>
      </div>
      {open === "signin" && <GoogleSignIn m={m} b={b} view={view} reload={reload} />}
      {open === "model" && <ModelChange m={m} b={b} view={view} send={send} busy={busy} done={() => setOpen(null)} />}
      {open === "settings" && <BotSettings m={m} b={b} send={send} busy={busy} />}
    </div>
  );
}

/** How long this Bot's Google sign-in has left (rule 72): the words, their colour, and whether it wants renewing now. */
function googleLine(b: ControlMachine["bots"][number]): { text: string; tone: string; now: boolean } {
  const now = Date.now();
  const st = currentState(b.signIn, now);
  const left = leftText(b.signIn, now);
  if (st === "expired") return { text: "Google sign-in ran out: it can't answer until you sign in again", tone: "text-neon-rose", now: true };
  if (st === "out") return { text: "Not signed in to Google: it can't answer until you sign in", tone: "text-neon-rose", now: true };
  if (st === "soon") return { text: `Google sign-in ends soon: ${left || "under 2 days"} left`, tone: "text-neon-amber", now: true };
  return { text: st === "unknown" ? "Google sign-in: not checked yet" : `Google sign-in: ${left ? `${left} left` : "signed in"}`, tone: "text-ink-faint", now: false };
}

/** Is this page open on one of the machines itself? Only then can Google's page answer from this browser. */
const onMachine = () => typeof window !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.localhost)$/.test(window.location.hostname);

/**
 * Rule 222: renew a Bot's Google AI Ultra sign-in. Google's page opens in this browser when Daedalus is open on one of
 * the owner's computers, else on that machine's screen; the approval is the owner's, at Google. How it ended is in the
 * machine's list of changes below, and here.
 */
function GoogleSignIn({ m, b, view, reload }: { m: ControlMachine; b: ControlMachine["bots"][number]; view: View; reload: () => Promise<void> }) {
  const here = onMachine() && !m.self;
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState("");
  const [link, setLink] = useState("");
  const [since, setSince] = useState(0);
  // the newest sign-in of this Bot asked for from this box
  const job = since ? view.jobs.find((j) => j.action === "hermes-signin" && j.host === m.host && j.target.split("/")[0] === b.name && j.at >= since - 2000) : undefined;
  const waiting = asking || (job ? isActive(job) : false);

  const start = async (inBrowser: boolean) => {
    // a tab may only be opened by the press itself, before anything is waited for
    const tab = inBrowser ? window.open("", "_blank") : null;
    if (tab) {
      tab.opener = null;
      tab.document.title = "Google sign-in";
      tab.document.body.textContent = `Asking Hermes on ${m.label} for Google's page…`;
    }
    setAsking(true);
    setErr("");
    setLink("");
    setSince(Date.now());
    const r = (await readAnswer(fetch("/api/controls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "hermes-signin", host: m.host, bot: b.name, ...(inBrowser ? { here: true } : {}) }) }), "The sign-in")) as unknown as { error?: string; open?: string };
    setAsking(false);
    if (r.error) {
      tab?.close();
      setErr(r.error);
    } else if (r.open) {
      if (tab && !tab.closed) tab.location.href = r.open;
      else setLink(r.open);
    }
    await reload();
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line px-3 py-2.5">
      <p className="text-[12px] leading-5 text-ink-dim">
        {here
          ? `Google's page opens in this browser. Pick the Google account with your AI Ultra plan and approve. ${m.label} is then signed in for 7 more days, and you see it here.`
          : m.self
            ? "Google's page opens on this computer. Pick the Google account with your AI Ultra plan and approve. It is then signed in for 7 more days, and you see it here."
            : `Google's page opens on ${m.label}'s screen, so go there (or connect to it) and approve within ${SIGNIN_MINUTES} minutes. To approve in your own browser instead, open Daedalus on one of your computers itself (localhost:3000).`}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <SmallButton accent disabled={asking} onClick={() => void start(here)}>
          {asking ? "Asking Hermes…" : here || m.self ? "Open Google's page" : `Open it on ${m.label}'s screen`}
        </SmallButton>
        {here && (
          <SmallButton disabled={asking} onClick={() => void start(false)}>{`Open it on ${m.label}'s screen`}</SmallButton>
        )}
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="text-[12px] text-ink underline">Your browser held the page back: open it here</a>
        )}
      </div>
      {err && <p role="alert" className="text-[12px] text-neon-rose">{err}</p>}
      {!err && job && (
        <p role="status" className={`text-[12px] ${job.status === "error" ? "text-neon-rose" : "text-ink"}`}>
          {waiting ? (job.reply ?? `Sent to ${m.label}…`) : job.status === "error" ? (job.error ?? "It didn't work.") : (job.reply ?? "Signed in.")}
        </p>
      )}
    </div>
  );
}

/** Pick a model, then say which machines: the same Bot on the others can be changed with it. */
function ModelChange({ m, b, view, send, busy, done }: { m: ControlMachine; b: ControlMachine["bots"][number]; view: View; send: Send; busy: string | null; done: () => void }) {
  const [value, setValue] = useState<string | null>(null);
  const [also, setAlso] = useState<string[]>([]);
  const others = view.machines.filter((x) => x.host !== m.host && x.can && x.bots.some((y) => y.name === b.name && !noProviderPicked(y.provider)));
  const pick = value ? splitModel(value) : null;
  const go = async () => {
    if (!value) return;
    let ok = true;
    for (const host of [m.host, ...also]) ok = (await send({ action: "hermes", host, bot: b.name, key: "model", value }, "model")) && ok;
    if (ok) done();
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-2.5">
      <ModelPick host={m.host} label={m.label} bot={b.name} current={b.provider && b.model ? `${b.provider}:${b.model}` : undefined} value={value} onPick={setValue} />
      {pick && (
        <div className="flex flex-col gap-2 border-t border-line pt-2">
          {others.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-dim">
              Also on
              {others.map((o) => (
                <label key={o.host} className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={also.includes(o.host)} onChange={(e) => setAlso(e.target.checked ? [...also, o.host] : also.filter((h) => h !== o.host))} />
                  {o.label}
                </label>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SmallButton accent disabled={!!busy} onClick={() => void go()}>{`Use ${pick.model}${also.length ? ` on ${also.length + 1} machines` : ""}`}</SmallButton>
            <span className="text-[11px] text-ink-faint">{`Through ${providerName(pick.provider)}. New conversations use it.`}</span>
          </div>
        </div>
      )}
    </div>
  );
}

const price = (x: { in?: string; out?: string; free?: boolean }) => (x.free ? "free" : x.in && x.out ? `${x.in} in, ${x.out} out per million` : "");

function ModelPick({ host, label, bot, current, value, onPick }: { host: string; label: string; bot: string; current?: string; value: string | null; onPick: (v: string) => void }) {
  const [list, setList] = useState<ProviderChoice[] | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const ask = useRef(0);
  const load = useCallback(async (fresh: boolean) => {
    const n = ++ask.current;
    setList(null);
    setErr("");
    const r = await readAnswer(fetch(`/api/controls?models=1&host=${encodeURIComponent(host)}&bot=${encodeURIComponent(bot)}${fresh ? "&fresh=1" : ""}`), "the model list");
    if (n !== ask.current) return;
    if (r.error) setErr(String(r.error));
    else setList((r.providers as ProviderChoice[]) ?? []);
  }, [host, bot]);
  useEffect(() => {
    void load(false);
  }, [load]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = (list ?? []).map((p) => ({ ...p, models: p.models.filter((x) => words.every((w) => `${p.name} ${x.id}${x.free ? " free" : ""}`.toLowerCase().includes(w))) })).filter((p) => p.models.length);
  if (err)
    return (
      <p className="text-[12px] text-neon-rose">
        {`${label} couldn't list its models: ${err} `}
        <button type="button" className="cursor-pointer underline" onClick={() => void load(true)}>Try again</button>
      </p>
    );
  if (!list) return <p className="text-[12px] text-ink-faint">{`Asking Hermes on ${label} which models it can use…`}</p>;
  if (!list.length) return <p className="text-[12px] text-ink-faint">{`Hermes on ${label} isn't signed in to any provider. Sign in at that machine first.`}</p>;
  return (
    <div className="flex flex-col gap-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter: sonnet, glm, free…" aria-label="Filter models" className="h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-[12px] text-ink outline-none placeholder:text-ink-faint focus:border-[var(--page-accent)]" />
      <div className="max-h-72 overflow-y-auto" role="listbox" aria-label="Models">
        {groups.map((p) => (
          <div key={p.slug} className="pb-1.5">
            <p className="sticky top-0 bg-panel px-1 py-1 text-[11px] text-ink-faint">{p.name}</p>
            {p.models.map((x) => {
              const v = `${p.slug}:${x.id}`;
              return (
                <button key={v} type="button" role="option" aria-selected={value === v} onClick={() => onPick(v)} className="flex w-full cursor-pointer flex-wrap items-baseline justify-between gap-x-3 rounded-md px-2 py-1 text-left text-[12px] text-ink hover:bg-white/[0.06]" style={value === v ? { background: "color-mix(in srgb, var(--page-accent) 18%, transparent)" } : undefined}>
                  <span className="min-w-0 break-all">{x.id}{current === v ? <span className="text-ink-faint"> (now)</span> : null}</span>
                  <span className="font-mono text-[10px] text-ink-faint">{price(x)}</span>
                </button>
              );
            })}
          </div>
        ))}
        {!groups.length && <p className="px-1 py-2 text-[12px] text-ink-faint">No model matches that.</p>}
      </div>
    </div>
  );
}

function BotSettings({ m, b, send, busy }: { m: ControlMachine; b: ControlMachine["bots"][number]; send: Send; busy: string | null }) {
  const list = HERMES_SETTINGS.filter((s) => s.kind !== "model" && (!s.defaultBotOnly || b.name === "default"));
  if (!b.set) return <p className="text-[12px] text-ink-faint">{`${m.label} runs a version that doesn't share these yet. Update it in Fleet → Versions.`}</p>;
  return (
    <div className="grid gap-x-6 gap-y-3 rounded-lg border border-line p-3 md:grid-cols-2">
      {list.map((s) => (
        <SettingRow key={s.key} s={s} m={m} b={b} send={send} off={!m.can || !!busy} />
      ))}
    </div>
  );
}

function SettingRow({ s, m, b, send, off }: { s: HermesSetting; m: ControlMachine; b: ControlMachine["bots"][number]; send: Send; off: boolean }) {
  const raw = b.set?.[s.key];
  const now = raw ?? s.def ?? "";
  const [num, setNum] = useState(now);
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => setNum(now), [now]);
  const save = (value: string) => send({ action: "hermes", host: m.host, bot: b.name, key: s.key, value }, `${m.host} ${b.name} ${s.key}`);
  const options = s.kind === "bool" ? [{ value: "true", label: "On" }, { value: "false", label: "Off" }] : (s.options ?? []);
  const known = options.some((o) => o.value === now);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] text-ink">{s.label}</span>
        {(s.kind === "bool" || s.kind === "choice") && (
          <select className={sel} value={known ? now : "?"} disabled={off} aria-label={s.label} onChange={(e) => e.target.value !== "?" && void save(e.target.value)}>
            {!known && <option value="?">{valueText(s, raw)}</option>}
            {options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        )}
        {s.kind === "number" && (
          <span className="flex items-center gap-1.5">
            <input className={`${sel} w-20 cursor-text`} inputMode="numeric" value={num} disabled={off} aria-label={s.label} onChange={(e) => setNum(e.target.value.replace(/\D/g, "").slice(0, 4))} />
            <SmallButton disabled={off || num === now || num === ""} onClick={() => void save(num)}>Save</SmallButton>
          </span>
        )}
        {s.kind === "fallback" && (
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="min-w-0 break-all text-[12px] text-ink-dim">{raw === undefined ? "not set" : valueText(s, raw)}</span>
            <SmallButton disabled={off} onClick={() => setPicking(!picking)}>{picking ? "Close" : "Change"}</SmallButton>
            {raw !== undefined && raw !== "off" && <SmallButton disabled={off} onClick={() => void save("off")}>None</SmallButton>}
          </span>
        )}
      </div>
      <p className={`text-[11px] leading-4 text-ink-faint ${s.key === "approvals" ? "machine-note" : ""}`}>{s.help}</p>
      {picking && (
        <div className="flex flex-col gap-2 rounded-lg border border-line p-2.5">
          <ModelPick host={m.host} label={m.label} bot={b.name} current={raw} value={pick} onPick={setPick} />
          {pick && <span><SmallButton accent disabled={off} onClick={() => void save(pick).then((ok) => ok && setPicking(false))}>{`Fall back to ${splitModel(pick)?.model}`}</SmallButton></span>}
        </div>
      )}
    </div>
  );
}

// ─── Daedalus's own work ───

function OwnTab({ view, send, busy }: { view: View; send: Send; busy: string | null }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12px] leading-5 text-ink-dim">These jobs run on your Claude plan, never on a paid key. A change counts on every machine of this network from the next job. A bigger model writes better and uses more of the plan&apos;s allowance.</p>
      <div className="divide-y divide-line rounded-xl border border-line">
        {view.own.map((u) => (
          <label key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2.5">
            <span className="min-w-0 flex-1 basis-60">
              <span className="block text-[13px] text-ink">{u.label}</span>
              <span className="block text-[11px] leading-4 text-ink-faint">{u.what}</span>
            </span>
            <select className={sel} value={u.model} disabled={!!busy} onChange={(e) => void send({ action: "own-model", use: u.id, model: e.target.value }, u.id)}>
              {view.choices.claude.map((c) => (
                <option key={c.value} value={c.value}>{`${c.label.split(" (")[0]}${c.value === u.def ? " (usual)" : ""}`}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}

// ─── Claude and Codex sessions ───

function SessionsTab({ view, send, busy, reload }: { view: View; send: Send; busy: string | null; reload: () => Promise<void> }) {
  const codex = view.choices.codex;
  const codexEfforts = codex.find((c) => c.id === view.codex.model)?.efforts ?? (codex.length ? codex[0].efforts : view.choices.codexEfforts);
  const save = (tool: "claude" | "codex", patch: { model?: string; effort?: string }) => void send({ action: "sessions", tool, ...view[tool], ...patch }, tool);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[12px] leading-5 text-ink-dim">What sessions Daedalus starts or answers run on when you don&apos;t pick a model there. Your own Claude and Codex windows keep their own setting.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Card title="Claude Code">
          <Pair label="Model">
            <select className={sel} value={view.claude.model ?? ""} disabled={!!busy} onChange={(e) => save("claude", { model: e.target.value })}>
              <option value="">Claude Code&apos;s own default</option>
              {view.choices.claude.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Pair>
          <Pair label="Thinking effort">
            <select className={sel} value={view.claude.effort ?? ""} disabled={!!busy} onChange={(e) => save("claude", { effort: e.target.value })}>
              <option value="">Its own default</option>
              {view.choices.claudeEfforts.map((c) => <option key={c} value={c}>{effortWord(c)}</option>)}
            </select>
          </Pair>
        </Card>
        <Card title="Codex">
          <Pair label="Model">
            <select className={sel} value={view.codex.model ?? ""} disabled={!!busy} onChange={(e) => save("codex", { model: e.target.value })}>
              <option value="">Codex&apos;s own default</option>
              {view.codex.model && !codex.some((c) => c.id === view.codex.model) && <option value={view.codex.model}>{view.codex.model}</option>}
              {codex.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Pair>
          <Pair label="Thinking effort">
            <select className={sel} value={view.codex.effort ?? ""} disabled={!!busy} onChange={(e) => save("codex", { effort: e.target.value })}>
              <option value="">Its own default</option>
              {codexEfforts.map((c) => <option key={c} value={c}>{effortWord(c)}</option>)}
            </select>
          </Pair>
        </Card>
      </div>
      <ClaudeSignIns machines={view.machines} jobs={view.jobs} send={send} busy={busy} reload={reload} />
      <CodexSignIns machines={view.machines} jobs={view.jobs} reload={reload} />
      <CliVersions view={view} send={send} busy={busy} />
    </div>
  );
}

function CliVersions({ view, send, busy }: { view: View; send: Send; busy: string | null }) {
  const newest = Object.fromEntries(LEVEL_TOOLS.map((t) => [t, Math.max(...view.machines.map((m) => verNum(m.clis[t])))]));
  const last = (host: string, tool: string) => view.jobs.find((j) => j.host === host && (j.action === "cli-update" ? j.target.split("/")[0] : j.action === "hermes-update" ? "hermes" : "") === tool);
  const behindOn = view.machines.filter((m) => m.online && m.can && LEVEL_TOOLS.some((t) => m.clis[t] && verNum(m.clis[t]) < newest[t]));
  const run = view.level?.run;
  const running = run?.state === "running";
  return (
    <section className="rounded-xl border border-line">
      <header className="border-b border-line px-3 py-2">
        <h3 className="text-[13px] font-semibold text-ink">Versions on each machine</h3>
        <p className="text-[11px] text-ink-faint">Update runs that tool&apos;s own update command there. Sessions already open keep the version they started with.</p>
        {view.level && (
          <div className="mt-2 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <SmallButton accent={!running && behindOn.length > 0} disabled={!!busy || running || !behindOn.length} onClick={() => void send({ action: "level" }, "level")}>
                {running ? "Under way…" : busy === "level" ? "Starting…" : behindOn.length ? "Update every machine" : "Every machine is level"}
              </SmallButton>
              {running && <SmallButton disabled={!!busy} title="Machines that are updating now finish; no other one is sent an update." onClick={() => void send({ action: "level-stop" }, "level-stop")}>Stop</SmallButton>}
              <label className="flex cursor-pointer items-center gap-2 text-[12px] text-ink-dim">
                <input type="checkbox" checked={view.level.auto} disabled={!!busy} onChange={(e) => void send({ action: "level-auto", value: e.target.checked }, "level-auto")} />
                Do this by itself every night
              </label>
            </div>
            <p className="text-[11px] leading-4 text-ink-faint">
              {`${behindOn.length ? `Behind on at least one tool: ${behindOn.map((m) => m.label).join(", ")}. ` : ""}One machine gets the newest version first and proves that it works; then the others follow, your main machine last. A machine that is using a tool is left alone until it has finished.`}
            </p>
            {run && (
              <div role="status" className="flex flex-col gap-1 rounded-lg border border-line px-3 py-2">
                {run.state === "cancelled" && <span className="text-[12px] text-ink-dim">You stopped it. Where it stood:</span>}
                {run.lines.map((l) => <span key={l.tool} className={`text-[12px] leading-5 ${l.held ? "text-neon-rose" : "text-ink-dim"}`}>{l.text}</span>)}
              </div>
            )}
          </div>
        )}
      </header>
      <div className="divide-y divide-line">
        {view.machines.map((m) => (
          <div key={m.host} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13.5rem),1fr))] items-start gap-x-4 gap-y-1 px-3 py-2.5">
            <span className="col-span-full min-w-0 text-[13px] text-ink">{m.label}{m.online ? "" : <span className="text-ink-faint"> (off)</span>}</span>
            {LEVEL_TOOLS.map((t) => {
              const v = m.clis[t];
              const j = last(m.host, t);
              const active = j && isActive(j) && Date.now() - j.at < 15 * 60_000;
              const behind = verNum(v) < newest[t];
              return (
                <span key={t} className="flex min-w-0 flex-col gap-1">
                  <span className={`flex min-h-8 flex-wrap items-center gap-2 text-[12px] ${v ? "text-ink-dim" : "text-ink-faint"}`}>
                    {`${TOOL_NAME[t]} ${v ?? "not found"}`}
                    {v && <SmallButton accent={behind} disabled={!m.can || !!busy || !!active} title={behind ? "Another machine has a newer one." : "Ask it whether there is a newer version."} onClick={() => void send({ action: "cli-update", host: m.host, tool: t }, `${m.host} ${t}`)}>{active ? "Updating…" : "Update"}</SmallButton>}
                  </span>
                  {j && !active && Date.now() - (j.finishedAt ?? j.at) < 60 * 60_000 && <span className={`text-[11px] leading-4 ${j.status === "error" ? "text-neon-rose" : "text-ink-faint"}`}>{j.status === "error" ? j.error : j.reply}</span>}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
      <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}
function Pair({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-dim">
      {label}
      {children}
    </label>
  );
}

// ─── where everything else is ───

function FindTab({ found, q }: { found: ReturnType<typeof findSettings>; q: string }) {
  const mine = /model|hermes|sonnet|haiku|opus|codex|claude|effort|fallback|memory|version/i.test(q);
  return (
    <div className="flex flex-col gap-2">
      {q.trim() && mine && <p className="text-[12px] text-ink-dim">Models, Hermes&apos;s settings and versions are in the tabs above.</p>}
      <div className="grid gap-2 md:grid-cols-2">
        {found.map((s) => (
          <Link key={`${s.label}${s.href}`} href={s.href} className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-line px-3 py-2.5 transition-colors hover:bg-white/[0.05]">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-[13px] text-ink">{s.label}</span>
              <span className="text-[11px] text-ink-faint">{s.where}</span>
            </span>
            <span className="text-[11px] leading-4 text-ink-faint">{s.what}</span>
          </Link>
        ))}
      </div>
      {!found.length && <p className="text-[12px] text-ink-faint">{`Nothing is called "${q.trim()}". Try another word, or ask on the Hub.`}</p>}
      <p className="front-note text-[11px] text-ink-faint">Settings that take a key, open a window or loosen what a machine allows are changed on one of your machines, not through the web front.</p>
    </div>
  );
}
