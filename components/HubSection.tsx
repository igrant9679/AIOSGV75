"use client";

import Product from "@/components/Product";
import { sessionHref } from "@/lib/sessionAddress";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Markdown from "./Markdown";
import { useMission } from "./store";
import { useNetSettings, NET_DEFAULTS } from "./useNetSettings";
import Emblem from "./Emblem";
import { hubRoute, type HubRoute } from "@/lib/hubRoute";
import { mentionsMachine, parseTargets, targetsText, type Targets } from "@/lib/machineTargets";
import { isSignInFailure } from "@/lib/fleetAgentRules";
import { ANSWER_LOOKS, ASK_ON_MS, GONE_LOOKS, GONE_SAYS, HERMES_LOOKS, JOB_LOOKS, LATE_LOOKS, LATE_MS, MISSES_MOST, askedFor, brokeSays, cardSays, ended, fromHistory, goesOn, type Loose, type TalkJob, type TalkTurn } from "@/lib/hubTalkRules";
import { addTurn, askedAs, follow, freshCards, historyChanged, inTalk, inThis, keptEntry, look, setBusy, setHermes, setTurns, showTurns, startOver, talkNow, useTalk } from "./hub/hubTalk";
import { stallStep, stallWhy } from "@/lib/hubFollowRules";
import type { Board } from "@/lib/board";
import MicButton from "./MicButton";
import WriteBox, { CameBack, useTouch } from "./ui/WriteBox";
import { useWords } from "./ui/useWords";
import { appendSpoken } from "@/lib/voiceRules";
import HubHistory from "./hub/HubHistory";
import HubHero from "./hub/HubHero";
import HubNow from "./hub/HubNow";
import { useParts } from "./hub/useParts";
import GotDone, { useGotDone } from "./hub/GotDone";
import type { HubEntry } from "@/lib/hubHistoryRules";
import { doorPrompt, type FrontDoor } from "@/lib/frontDoorRules";
import { useMe } from "./hub/PeoplePanel";
import { codeFolder, homeInText, type ProjectHome } from "@/lib/projectHomesRules";

/**
 * The Hub (rule 49): one box for everything. Auto decides where a request goes and says so:
 *   Fleet → Mission Control answers from the whole fleet, or proposes a change as a confirm card
 *   Agent → a real session on a machine (pick the tool, the machine or let it choose, and what it may do)
 *   Chat  → an answer from the best available model, or the engine you pick
 * Beside it: what waits on you and what is running (rule 260). Below: your engines and machines, wired in, live.
 */

type Mode = "auto" | "hermes" | HubRoute;
/** What is read of a job that is being followed (lib/sessionActions.ts SessionJob). */
type FollowedJob = { id: string; status: string; createdAt?: number; finishedAt?: number; movedTo?: string; movedToLabel?: string; autoMove?: unknown; reply?: string; error?: string; resultKey?: string; effort?: string; answeredWith?: string; progress?: { text?: string; steps?: string[] } };
type Tier = "auto" | "fast" | "balanced" | "best";
interface Candidate { host: string; label: string; ok: boolean; folder?: string; reasons: string[]; blocked?: string; account?: string; plan?: string; bots?: { name: string; title?: string }[] }

/** what was said before, as both kinds of answer want it */
interface Said { who: string; text: string; role: string; content: string }
const said = (turns: TalkTurn[]): Said[] => turns.slice(-6).map((t) => ({ who: t.who === "you" ? "owner" : "mission control", text: t.text, role: t.who === "you" ? "user" : "assistant", content: t.text }));

const TIER_MODEL: Record<Exclude<Tier, "auto">, string> = { fast: "haiku", balanced: "sonnet", best: "opus" };
const post = async (url: string, body: unknown, method = "POST") => (await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();

function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { v: T; l: string; title?: string; off?: boolean }[]; onPick: (v: T) => void }) {
  return (
    <span className="hub-field seg-row flex items-center gap-2">
      <span className="text-[12px] text-ink-faint">{label}</span>
      <span className="studio-seg" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.v} type="button" aria-pressed={value === o.v} disabled={o.off} title={o.title} onClick={() => onPick(o.v)} style={o.off ? { opacity: 0.4, cursor: "not-allowed" } : undefined}>
            {o.l}
          </button>
        ))}
      </span>
    </span>
  );
}

const IDEAS = [
  "What should I do first?",
  "What did the fleet work on this week, by project?",
  "What's still open across my sessions?",
  "On all machines: how much free disk space is there?",
  "Where did I leave off on Mission Control? Continue that session.",
  "Which sessions touched OneDrive, and what was done?",
  "Start a Claude session on Legion7 in my LevelUp repository to review open issues",
];

export default function HubSection() {
  const [allIdeas, setAllIdeas] = useState(false);
  const net = useNetSettings();
  const product = NET_DEFAULTS.productName;
  const { system, agents, registry } = useMission();
  const [text, setText, cameBack, giveText] = useWords("ask");
  const touch = useTouch();
  const [mode, setMode] = useState<Mode>("auto");
  const [engine, setEngine] = useState("auto");
  const [tier, setTier] = useState<Tier>("auto");
  const [tool, setTool] = useState("claude");
  const [machine, setMachine] = useState("auto");
  const [bot, setBot] = useState("default");
  const [access, setAccess] = useState<"answer" | "edit">("answer");
  const [account, setAccount] = useState("");
  const [accountNames, setAccountNames] = useState<Record<string, string>>({});
  // rule 385: the conversation isn't this page's own, so it is still there when somebody comes back to it
  const { turns, busy, gone, kept: histBump } = useTalk((left) => goOn(left));
  const [board, setBoard] = useState<Board | null>(null);
  const lookBoard = useParts<Board>("/api/board", "the Board");
  const done = useGotDone();
  const [cands, setCands] = useState<Candidate[]>([]);
  const feed = useRef<HTMLDivElement>(null);
  // rule 158: each question is kept in this machine's Hub history; its answer is patched in as it arrives
  const hidRef = useRef<string | undefined>(undefined);

  // rule 153: another page can open the Hub with a request typed in (?ask=…&mode=agent); nothing is sent until Send
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ask = q.get("ask");
    if (!ask) return;
    giveText(ask.slice(0, 4000));
    const m = q.get("mode");
    if (m === "agent" || m === "fleet" || m === "chat" || m === "hermes") setMode(m);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    let live = true;
    const load = () => void (document.visibilityState === "visible" && lookBoard().then((b) => live && b.items && setBoard(b)));
    load();
    const t = setInterval(load, 15_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", load);
    };
  }, [lookBoard]);
  useEffect(() => {
    setAccount("");
    if (tool !== "hermes") setBot("default");
  }, [tool]);
  useEffect(() => {
    const b = tool === "hermes" && bot !== "default" ? `&bot=${encodeURIComponent(bot)}` : "";
    fetch(`/api/hub/dispatch?tool=${tool}${b}`).then((r) => r.json()).then((j) => setCands(j.candidates ?? [])).catch(() => {});
  }, [tool, bot]);
  // Hermes Bots across the fleet (each machine's own profiles), for the Bot picker
  const [allBots, setAllBots] = useState<{ name: string; title?: string; n: number }[]>([]);
  useEffect(() => {
    if (tool !== "hermes") return;
    fetch("/api/hub/dispatch?tool=hermes")
      .then((r) => r.json())
      .then((j) => {
        const m = new Map<string, { name: string; title?: string; n: number }>();
        for (const c of (j.candidates ?? []) as Candidate[]) for (const b of c.bots ?? []) if (b.name !== "default") m.set(b.name, { name: b.name, title: m.get(b.name)?.title || b.title, n: (m.get(b.name)?.n ?? 0) + 1 });
        setAllBots([...m.values()].sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => {});
  }, [tool]);
  useEffect(() => {
    fetch("/api/connections").then((r) => r.json()).then((j) => setAccountNames(Object.fromEntries((j.accounts ?? []).map((a: { key: string; name: string }) => [a.key, a.name])))).catch(() => {});
  }, []);
  // the distinct logins of the chosen tool across the fleet (a mix of accounts is normal)
  const accounts = useMemo(() => {
    const m = new Map<string, { id: string; name: string; n: number }>();
    for (const c of cands) if (c.account) m.set(c.account, { id: c.account, name: accountNames[`${tool}:${c.account}`] || c.plan || "Account", n: (m.get(c.account)?.n ?? 0) + 1 });
    return [...m.values()];
  }, [cands, accountNames, tool]);
  const usable = useMemo(() => cands.filter((c) => !account || c.account === account), [cands, account]);
  useEffect(() => {
    feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  // machines named in the request (rule 73): "@legion7 ...", "on Area51: ...", "... on Legion7 and Sabine", "on all machines: ..."
  const fleetMs = useMemo(() => (board?.machines ?? []).map((m) => ({ host: m.host, label: m.label })), [board]);
  const targets: Targets | null = useMemo(() => (fleetMs.length ? parseTargets(text, fleetMs) : null), [text, fleetMs]);
  // rule 199: a project with a home named in the request ("MissionForge: fix…") goes to that home
  const [homes, setHomes] = useState<ProjectHome[]>([]);
  useEffect(() => {
    fetch("/api/project-homes").then((r) => r.json()).then((j) => setHomes(j.homes ?? [])).catch(() => {});
  }, []);
  const homeHit = useMemo(() => (targets ? null : homeInText(text, homes)), [text, homes, targets]);
  const guess = useMemo(
    () => hubRoute(text, { targets, namesMachine: fleetMs.length ? mentionsMachine(text, fleetMs) : false, project: homeHit ? { name: homeHit.home.name, machine: homeHit.home.hostLabel ?? homeHit.home.host, leading: homeHit.leading, rest: homeHit.rest } : null }),
    [text, targets, fleetMs, homeHit],
  );
  const route: HubRoute = mode === "auto" || mode === "hermes" ? guess.route : mode;
  // rule 165: Hermes is the front door. On Auto a question goes to it whenever it is ready; work that names a machine or
  // asks for code still starts its own session. Fleet and Chat stay one click away (the answers Daedalus gave before).
  const me = useMe();
  const owner = !me || me.role === "owner";
  const [door, setDoor] = useState<FrontDoor | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/hub/front-door").then((r) => r.json()).then((j) => live && j.door && setDoor(j.door)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  const doorReady = owner && !!door?.ready && !!door.host;
  const viaHermes = doorReady && (mode === "hermes" || (mode === "auto" && route !== "agent"));
  // the Hub's conversation with Hermes is one Hermes session: its id comes back with each answer (`hermes` of the talk, rule 385).
  // A session lives on ONE machine's Bot, so a standby starts its own
  const aimed = route === "agent" ? targets : null;
  const chatEngines = useMemo(
    () => [
      { v: "auto", l: "Auto" },
      { v: "claude", l: "Claude", off: !system?.claudeVersion },
      ...agents.filter((a) => a.id !== "claude").map((a) => ({ v: a.id, l: a.name, off: !a.available })),
      // a search (embedding) model can't chat (rule 133)
      ...registry.llms.map((l) => ({ v: l.id, l: l.name, off: !l.hasKey })),
    ],
    [system, agents, registry],
  );
  const pushTurn = (t: TalkTurn, hid?: string) => addTurn(t.who === "mc" && !t.hid && hid ? { ...t, hid } : t);
  const continueFrom = (e: HubEntry) => {
    setTurns((x) => [...x, { who: "you", text: e.q }, { who: "mc", text: e.answer || "(no answer was kept)", via: `${e.via ? `${e.via} · ` : ""}from ${new Date(e.at).toLocaleString()}`, ...(e.job ? { job: e.job } : {}), ...(e.group ? { group: e.group } : {}) }]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** The machine that is asked doesn't know this job (any more): what its question's entry has by now, or that nothing can be said. */
  const lost = async (id: string) => {
    const t = talkNow().turns.find((x) => x.job?.id === id);
    if (!t) return;
    const had = t.hid ? fromHistory((await keptEntry(t.hid)).entry, t.hid) : null;
    const known = had && !(had.job && !ended(had.job.status)) ? had : null;
    setTurns((x) => x.map((y, i) => (y.job?.id !== id ? y : (known ?? { ...y, text: GONE_SAYS, job: undefined, again: askedFor(x, i) }))));
  };

  // Agent mode on Auto: a machine that turns out not to be signed in is skipped and the next one tried
  // (up to three), as the Agents page already does. `retry` is what to send again and where it has been.
  const again = useRef({ start: async (_q: string, _tried: string[], _hid?: string): Promise<void> => {}, follow: async (_id: string, _retry?: { q: string; tried: string[]; label: string; hid?: string }, _label?: string): Promise<void> => {} });
  const followJob = useCallback((id: string, retry?: { q: string; tried: string[]; label: string; hid?: string }, label?: string): Promise<void> => follow(id, async () => {
    let told = false;
    let gone = 0;
    for (let i = 0; i < JOB_LOOKS + LATE_LOOKS; i++) {
      await new Promise((r) => setTimeout(r, i < JOB_LOOKS ? 4000 : LATE_MS));
      if (!retry && !inTalk(id)) return;
      try {
        const j = await look<{ jobs?: FollowedJob[] }>(`/api/hub/sessions?job=${encodeURIComponent(id)}`);
        const job = j.jobs?.find((x) => x.id === id);
        if (!job) {
          if (j.jobs && ++gone >= GONE_LOOKS) return await lost(id);
          continue;
        }
        // rule 115: the machine that sent it moved it on (it hadn't started there): follow it to the new machine
        if (job.movedTo) {
          const to = String(job.movedToLabel ?? "another machine");
          setTurns((x) => x.map((t) => (t.job?.id === id ? { ...t, text: `${String(job.error ?? "It hadn't started there.")}`, job: { ...t.job!, id: job.movedTo!, machine: to, status: "sent" } } : t)));
          void again.current.follow(job.movedTo, retry ? { ...retry, label: to } : undefined, to);
          return;
        }
        // a request still not started: say once why it waits. On Auto the server tries to move it first (every 30 s),
        // so the Hub speaks only if that didn't happen within another 90 s (nowhere better, or it couldn't be taken back)
        const step = stallStep({ ...job, createdAt: (job.createdAt ?? 0) + (job.autoMove ? 90_000 : 0) }, Date.now(), { auto: false, tried: 1, told });
        if (step === "tell") {
          told = true;
          const why = stallWhy(retry?.label ?? label ?? "That machine", job, Math.round((Date.now() - (job.createdAt ?? Date.now())) / 60_000));
          setTurns((x) => x.map((t) => (t.job?.id === id ? { ...t, text: `${why} Still waiting for it. The Inbox can send it to another machine or stop it; Flow shows where it is.` } : t)));
        }
        if (job.status === "error" && retry && retry.tried.length < 3 && isSignInFailure(String(job.error ?? ""))) {
          setTurns((x) => x.map((t) => (t.job?.id === id ? { ...t, text: `${retry.label} isn't signed in to that tool (${String(job.error ?? "").slice(0, 80)}). Trying the next machine.`, job: { ...t.job!, status: "error" } } : t)));
          void again.current.start(retry.q, retry.tried, retry.hid);
          return;
        }
        if (["done", "error", "expired"].includes(job.status)) {
          setTurns((x) => x.map((t) => (t.job?.id === id ? { ...t, text: job.status === "done" ? job.reply || "(finished, no text reply)" : `It didn't finish: ${job.error ?? job.status}`, job: { ...t.job!, status: job.status, key: job.resultKey } } : t)));
          return;
        }
        showTurns((x) => x.map((t) => (t.job?.id === id ? { ...t, job: { ...t.job!, status: job.status }, text: job.progress?.text ? `Working… ${String(job.progress.text).slice(-160)}` : t.text } : t)));
      } catch {
        /* next round */
      }
    }
  }), []);

  const startAgent = async (q: string, tried: string[], forced?: string, hidIn?: string) => {
    const hid = hidIn ?? hidRef.current;
    const push = (t: TalkTurn) => pushTurn(t, hid);
    const chosen = forced ?? (machine === "auto" ? undefined : machine);
    // rule 199: on Auto, a request naming a project with a home goes to that home and nowhere else
    const home = !chosen ? homeInText(q, homes)?.home : undefined;
    if (home) {
      const at = cands.find((c) => c.host === home.host);
      const where = home.hostLabel ?? home.host;
      if (!at || !at.ok) {
        push({ who: "mc", text: `${home.name}'s home, ${at?.label ?? where}, can't take it right now${at?.blocked ? `: ${at.blocked}` : ""}. Pick a machine under Machine to send it somewhere else.` });
        return;
      }
      const as = { text: `Started on ${at.label}, ${home.name}'s home, in ${codeFolder(home).split(/[\\/]/).pop()}.`, via: viaAgent(), machine: at.label };
      const r = await begin({ action: "new", collect: true, home: home.name, tool, bot: tool === "hermes" && bot !== "default" ? bot : undefined, prompt: q, access, model: (tool === "claude" || tool === "glm") && tier !== "auto" ? TIER_MODEL[tier] : undefined, hid, as });
      if (!r) return answerKept(q, hid);
      const job = r.job ?? r;
      if (r.error || job?.status === "error") {
        push({ who: "mc", text: String(r.error ?? job?.error ?? "It couldn't be started.") });
        return;
      }
      push({ who: "mc", text: as.text, via: as.via, job: { id: job.id, machine: at.label, status: job.status } });
      void followJob(job.id, undefined, at.label);
      return;
    }
    const pick = chosen ? cands.find((c) => c.host === chosen) : usable.find((c) => c.ok && !tried.includes(c.host));
    if (forced && pick && !pick.ok) {
      push({ who: "mc", text: `${pick.label} can't take it right now: ${pick.blocked ?? "unavailable"}.` });
      return;
    }
    if (!pick) {
      push({ who: "mc", text: tried.length ? "No other machine can take it right now. Sign that tool in on one of them (Connections shows which)." : account ? "No machine signed in to that account can take it right now." : "No machine can take it right now (see Fleet)." });
      return;
    }
    const as = { text: `Started on ${pick.label}${!chosen ? ` (${pick.reasons.slice(0, 2).join(", ")})` : ""}.`, via: viaAgent(), machine: pick.label };
    const r = await begin({ action: "new", collect: true, host: pick.host, folder: pick.folder ?? "~", tool, bot: tool === "hermes" && bot !== "default" ? bot : undefined, prompt: q, access, model: (tool === "claude" || tool === "glm") && tier !== "auto" ? TIER_MODEL[tier] : undefined, autoMove: chosen ? undefined : { tried: [...tried, pick.host], account: account || undefined }, hid, as });
    if (!r) return answerKept(q, hid);
    const job = r.job ?? r;
    if (r.error || job?.status === "error") {
      const why = String(r.error ?? job?.error ?? "It couldn't be started.");
      if (!chosen && tried.length < 2 && isSignInFailure(why)) return startAgent(q, [...tried, pick.host], undefined, hid);
      push({ who: "mc", text: why });
      return;
    }
    push({ who: "mc", text: as.text, via: as.via, job: { id: job.id, machine: pick.label, status: job.status } });
    void followJob(job.id, !chosen ? { q, tried: [...tried, pick.host], label: pick.label, hid } : undefined, pick.label);
  };
  again.current = { start: (q, tried, hid) => startAgent(q, tried, undefined, hid), follow: followJob };
  const toolName = () => (tool === "claude" ? "Claude Code" : tool === "glm" ? "GLM (Claude Code)" : tool === "abacus" ? "Abacus AI" : tool === "pi" ? "Pi (Qwen 4)" : tool === "hermes" ? (bot !== "default" ? `Hermes · ${allBots.find((b) => b.name === bot)?.title || bot}` : "Hermes") : tool === "codex" ? "Codex" : tool);

  const viaAgent = () => `${toolName()} · ${access === "edit" ? "may change files" : "answer only"}`;
  /** Starts a session for a question. null: the line broke on the way, and what came of it is in the question's entry (the server puts it there). */
  const begin = (body: { hid?: string } & Record<string, unknown>) => post("/api/hub/sessions", body).catch((e) => (body.hid ? null : Promise.reject(e)));

  // one request, several machines: a session on each, followed together (rule 73)
  const followGroup = useCallback((gid: string, ids: string[]): Promise<void> => follow(gid, async () => {
    let gone = 0;
    for (let i = 0; i < JOB_LOOKS + LATE_LOOKS; i++) {
      await new Promise((r) => setTimeout(r, i < JOB_LOOKS ? 5000 : LATE_MS));
      if (!inTalk(gid)) return;
      try {
        const j = await look<{ jobs?: unknown }>(`/api/hub/sessions?job=${ids.map(encodeURIComponent).join(",")}`);
        // a look that failed (the machine is just restarting) says nothing about the jobs: look again
        if (!Array.isArray(j.jobs)) continue;
        const jobs = j.jobs as { id: string; status: string; reply?: string; error?: string; resultKey?: string; progress?: { text?: string } }[];
        const isEnd = ended;
        // asked several times, and that machine doesn't know it: nothing more will come of it here
        const missing = ids.every((id) => jobs.some((y) => y.id === id)) ? 0 : ++gone;
        const over = ids.every((id) => (jobs.some((y) => y.id === id) ? isEnd(jobs.find((y) => y.id === id)!.status) : missing >= GONE_LOOKS));
        (over ? setTurns : showTurns)((x) =>
          x.map((t) => {
            if (t.group?.id !== gid) return t;
            const items = t.group.items.map((it) => {
              const job = jobs.find((y) => y.id === it.jobId);
              if (!job) return over && !isEnd(it.status) ? { ...it, status: "expired", text: "can't be looked up from here any more" } : it;
              return { ...it, status: job.status, key: job.resultKey ?? it.key, text: job.status === "done" ? job.reply || "finished" : isEnd(job.status) ? (job.error ?? job.status) : job.progress?.text ? String(job.progress.text).slice(-120) : it.text };
            });
            return { ...t, group: { ...t.group, items } };
          }),
        );
        if (over) return;
      } catch {
        /* next round */
      }
    }
  }), []);
  const fanOut = async (q: string, t: Targets) => {
    const hid = hidRef.current;
    const push = (x: TalkTurn) => pushTurn(x, hid);
    const r = await begin({ action: "fanout", hosts: t.all ? undefined : t.hosts, all: t.all, tool, bot: tool === "hermes" && bot !== "default" ? bot : undefined, prompt: q, access, collect: true, model: (tool === "claude" || tool === "glm") && tier !== "auto" ? TIER_MODEL[tier] : undefined, hid, as: { via: viaAgent() } });
    if (!r) return answerKept(q, hid);
    if (r.error) return push({ who: "mc", text: r.error });
    const started = (r.started ?? []) as { host: string; label: string; job: { id: string; status: string } }[];
    const skipped = (r.skipped ?? []) as { label: string; why: string }[];
    const skip = skipped.length ? `\n\nSkipped: ${skipped.map((x) => `**${x.label}** (${x.why})`).join(", ")}.` : "";
    if (!started.length) return push({ who: "mc", text: `No machine could take it.${skip}` });
    push({
      who: "mc",
      text: `Sent to ${started.length} machine${started.length === 1 ? "" : "s"}: ${started.map((x) => x.label).join(", ")}. Flow shows them together.${skip}`,
      via: viaAgent(),
      group: { id: r.group, items: started.map((x) => ({ jobId: x.job.id, machine: x.label, status: x.job.status })) },
    });
    void followGroup(r.group, started.map((x) => x.job.id));
  };

  /** The answer to a question whose page was closed, or whose line broke: the machine that was asked puts it into the history (rule 385). */
  const answerKept = async (q: string, hid?: string) => {
    const round = talkNow().round;
    let none = 0;
    for (let look = 0; hid && none < 3 && look < ANSWER_LOOKS; look++) {
      if (look) await new Promise((r) => setTimeout(r, 4000));
      if (talkNow().round !== round) return;
      const r = await keptEntry(hid);
      if (r.entry === undefined) continue; // that machine can't be asked just now
      // what stands there while it works is what didn't come of it before (Hermes that failed)
      const t = r.working ? null : fromHistory(r.entry, hid);
      if (t) {
        pushTurn(t, hid);
        if (t.job?.door && !ended(t.job.status)) return followHermes(t.job, t.job.door, q, hid, said(talkNow().turns.slice(0, -2)), "fleet");
        if (t.job && !ended(t.job.status)) void followJob(t.job.id, undefined, t.job.machine);
        if (t.group) void followGroup(t.group.id, t.group.items.map((i) => i.jobId));
        return;
      }
      none = r.working ? 0 : none + 1;
    }
    if (talkNow().round !== round) return;
    const over = !hid || none >= 3;
    pushTurn({ who: "mc", text: over ? "No answer came: the connection broke, or the machine was restarted, before it was ready." : "This is taking long. When the answer comes, it will stand under Recent questions.", again: q }, hid);
  };

  // The old answer, used when Hermes can't give one: the fleet's own answer, or a model's.
  const answerOldWay = async (q: string, hid: string | undefined, history: Said[], lead = "", way: HubRoute = route) => {
    // the line broke while the machine was still working on it (a phone that went to sleep): the answer is in the history when it is done
    const asked = (url: string, body: unknown) => post(url, body).catch((e) => (hid ? null : Promise.reject(e)));
    if (way === "chat") {
      const r = await asked("/api/auto", { prompt: q, history: history.map((h) => ({ role: h.role, content: h.content })), agent: engine, hid });
      if (!r) return answerKept(q, hid!);
      pushTurn({ who: "mc", text: lead + (r.error ? `That didn't work: ${r.error}` : (r.text ?? "No response.")), via: r.routedTo ? `answered by ${r.routedTo}${r.reason ? ` (${r.reason})` : ""}` : undefined }, hid);
    } else {
      const r = await asked("/api/talos", { op: "command", text: q, history, screen: true, from: "hub", hid });
      if (!r) return answerKept(q, hid!);
      pushTurn({ who: "mc", text: lead + (r.error ? `I couldn't do that: ${r.error}` : (r.say ?? "")), via: product, card: r.card }, hid);
    }
  };
  const hermesCant = async (q: string, hid: string | undefined, history: Said[], who: string, label: string, why: string, way?: HubRoute) => {
    if (inThis(hid)) setHermes(undefined);
    await answerOldWay(q, hid, history, `*${who} on ${label} couldn't answer (${why.replace(/\s+/g, " ").slice(0, 200)}), so ${product} answered instead.*\n\n`, way);
  };
  const askHermes = async (q: string, hid: string | undefined, history: Said[]) => {
    const d = door!;
    const who = d.name ?? "Hermes";
    const round = talkNow().round;
    const fallBack = (why: string) => hermesCant(q, hid, history, who, d.label ?? d.host ?? "", why);
    const on = `${d.host}/${d.bot ?? "default"}`;
    const resume = goesOn(talkNow().hermes, on, Date.now());
    const at = { who, label: d.label ?? d.host ?? "", on, from: Date.now() };
    const as = { text: `${who} is working on it…`, via: `${who} on ${at.label} · with your fleet's tools`, machine: at.label, door: at };
    const r = await begin({ action: "new", host: d.host, folder: "~", tool: "hermes", bot: d.bot && d.bot !== "default" ? d.bot : undefined, door: true, resume, access: "answer", prompt: doorPrompt(q, { first: !resume, before: history }), dispatch: "The Hub, answered by Hermes (front door)", hid, as });
    if (!r) return answerKept(q, hid);
    const job = r.job ?? r;
    if (r.error || !job?.id || job.status === "error") return fallBack(String(r.error ?? job?.error ?? "it couldn't be started"));
    const mine: TalkJob = { id: job.id, machine: at.label, status: job.status, door: at };
    pushTurn({ who: "mc", text: as.text, via: as.via, job: mine }, hid);
    if (talkNow().round !== round) return; // "Start over" was pressed meanwhile: the history gets its answer from the job
    await followHermes(mine, at, q, hid, history);
  };
  /** `late`: it has been waited for long enough. Looked for now and then, with the box free for the next question. */
  const followHermes = (job: TalkJob, { who, label, on, from: started }: NonNullable<TalkJob["door"]>, q: string, hid: string | undefined, history: Said[], way?: HubRoute, late = false): Promise<void> => follow(job.id, async () => {
    const round = talkNow().round;
    let missed = 0;
    let gone = 0;
    for (let n = 0; n < (late ? LATE_LOOKS : HERMES_LOOKS) && missed < MISSES_MOST; n++) {
      // rule 203: Hermes answers over an open line, so a short answer is there in seconds; look often at first
      await new Promise((res) => setTimeout(res, late ? LATE_MS : Date.now() - started < 30_000 ? 1000 : 3000));
      if (talkNow().round !== round) return;
      let secs = Math.round((Date.now() - started) / 1000);
      try {
        missed++;
        const j = await look<{ jobs?: FollowedJob[] }>(`/api/hub/sessions?job=${encodeURIComponent(job.id)}`);
        if (talkNow().round !== round) return;
        if (j.jobs) missed = 0;
        const cur = j.jobs?.find((x) => x.id === job.id);
        if (j.jobs && !cur && ++gone >= GONE_LOOKS) return await lost(job.id);
        if (cur && ended(cur.status)) {
          // looked at later than it was done: what it took, not when somebody came back
          if (cur.finishedAt && cur.createdAt) secs = Math.min(secs, Math.max(1, Math.round((cur.finishedAt - cur.createdAt) / 1000)));
          if (cur.status === "done" && cur.reply) {
            const sid = String(cur.resultKey ?? "").match(/^hermes:(.+)$/)?.[1];
            const when = cur.finishedAt && cur.createdAt ? started + (cur.finishedAt - cur.createdAt) : Date.now();
            // one that comes late doesn't take the place of the session a later question began
            if (sid && (talkNow().hermes?.at ?? 0) < when) setHermes({ sid, on, at: when });
            setTurns((x) => x.map((t) => (t.job?.id === job.id ? { ...t, text: cur.reply!, via: `${who} on ${label} · ${secs} s${cur.answeredWith ? ` · ${cur.answeredWith}` : ""}${cur.effort ? ` · ${cur.effort === "xhigh" ? "very high" : cur.effort} effort` : ""}`, job: { ...t.job!, status: "done", key: cur.resultKey } } : t)));
            return;
          }
          // it failed: take its line away and give the old answer in its place
          setTurns((x) => x.filter((t) => t.job?.id !== job.id));
          const why = String(cur.error ?? cur.status);
          // also a page that only slept: nobody is asked hours later without having been told to
          if (Date.now() - started > ASK_ON_MS) return pushTurn({ who: "mc", text: `${who} on ${label} couldn't answer this: ${why.replace(/\s+/g, " ").slice(0, 200)}`, again: q }, hid);
          return hermesCant(q, hid, history, who, label, why, way);
        }
        if (late || !cur) continue;
        const steps = cur.progress?.steps ?? [];
        const written = (cur.progress?.text ?? "").trim();
        const doing = steps.length ? ` · ${steps[steps.length - 1]}` : "";
        showTurns((x) => x.map((t) => (t.job?.id === job.id ? { ...t, text: written || `${who} is working on it… ${secs} s${doing}${secs >= 40 && !doing ? ". It reads your fleet step by step, so a wide question takes a minute or two." : ""}`, job: { ...t.job!, status: cur.status } } : t)));
      } catch {
        /* next round */
      }
    }
    if (late) return;
    setTurns((x) => x.map((t) => (t.job?.id === job.id && !ended(t.job.status) ? { ...t, text: missed >= MISSES_MOST ? `The machine ${who} answers through can't be reached. Its answer comes here when it is back.` : `${who} has been at it for more than 15 minutes. Its answer comes here when it is done; you can go on asking.` } : t)));
    setTimeout(() => void followHermes(job, { who, label, on, from: started }, q, hid, history, way ?? "fleet", true), 0);
  });
  /** Loaded anew: what was running is followed again, and the last question gets its answer (rule 385). */
  const goOn = (left: Loose[]) => {
    const round = talkNow().round;
    const wait = (answer: Promise<void>) => {
      setBusy(true);
      void answer.finally(() => talkNow().round === round && setBusy(false));
    };
    for (const l of left) {
      if (l.kind === "group") void followGroup(l.id, l.ids);
      else if (l.kind === "question") wait(answerKept(l.q, l.hid));
      // one that was begun long ago isn't waited for: the box is free, and its answer comes when it comes
      else if (l.job.door && Date.now() - l.job.door.from > ASK_ON_MS) void followHermes(l.job, l.job.door, l.q, l.hid, said(talkNow().turns.slice(0, -2)), "fleet");
      else if (l.job.door) wait(followHermes(l.job, l.job.door, l.q, l.hid, said(talkNow().turns.slice(0, -2)), "fleet"));
      else void followJob(l.job.id, undefined, l.job.machine);
    }
  };

  const send = async () => {
    const q = text.trim();
    if (!q || busy) return;
    setText("");
    const history = said(turns);
    const round = talkNow().round;
    pushTurn({ who: "you", text: q });
    setBusy(true);
    const hid = await post("/api/hub/history", { action: "add", q, route })
      .then((r) => (typeof r.entry?.id === "string" ? (r.entry.id as string) : undefined))
      .catch(() => undefined);
    hidRef.current = hid;
    if (hid) {
      askedAs(hid, q, round);
      historyChanged();
    }
    try {
      if (viaHermes) {
        await askHermes(q, hid, history);
      } else if (mode === "hermes" && route !== "agent") {
        // asked for Hermes, but the front door isn't ready: say why, and answer the old way
        await answerOldWay(q, hid, history, `*Hermes can't answer right now: ${door?.why ?? "the front door isn't set up"} ${product} answered instead.*\n\n`);
      } else if (route === "fleet" || route === "chat") {
        await answerOldWay(q, hid, history);
      } else if (aimed && (aimed.all || aimed.hosts.length > 1)) {
        await fanOut(aimed.prompt, aimed);
      } else if (aimed && aimed.hosts.length === 1) {
        await startAgent(aimed.prompt, [], aimed.hosts[0]);
      } else {
        await startAgent(q, []);
      }
    } catch (e) {
      pushTurn({ who: "mc", text: brokeSays(e), again: q }, hid);
    } finally {
      if (talkNow().round === round) setBusy(false);
    }
  };
  const answerCard = async (id: string, reply: "yes" | "no") => {
    // a press on the card itself, which shows what it does: it counts after ten minutes too (rule 249)
    const r = await post("/api/talos", { op: "confirm", id, reply, ...(reply === "yes" ? { late: true } : {}) }).catch(() => null);
    // the line broke: what became of it is in the question's entry
    if (!r) return void setTimeout(() => void freshCards(), 3000);
    setTurns((x) => x.map((t) => (t.card?.id === id ? { ...t, card: { ...t.card, state: cardSays(r) } } : t)));
  };

  const first = (net?.ownerName || "").split(" ")[0];
  return (
    <div className="hub-grid">
      <h2 className="calm-only hub-hello text-[17px] font-semibold tracking-tight text-ink">Welcome back{first ? `, ${first}` : ""}</h2>
      <HubHero board={board} done={done} name={first} />

      <div className="hub-ask panel flex min-w-0 flex-col gap-3 p-4">
        <div className="flex items-baseline gap-3">
          <p className="text-[15px] font-semibold text-ink">Ask <Product /></p>
          {turns.length > 0 && (
            <button type="button" onClick={startOver} title="Empties this box, also while an answer is on its way. What you asked stays under Recent questions." className="-my-1.5 ml-auto cursor-pointer py-1.5 pl-3 text-[12px] text-ink-dim underline hover:text-ink">
              Start over
            </button>
          )}
        </div>
        {turns.length > 0 && (
          <div ref={feed} className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-1">
            {!!gone && <p className="self-center text-[11px] text-ink-faint">What you asked before that is under Recent questions.</p>}
            {turns.map((t, i) => (
              <div key={i} className={`max-w-[88%] rounded-xl border border-line px-3 py-2 ${t.who === "you" ? "self-end" : "self-start"}`} style={t.who === "you" ? { background: "var(--surface-panel-2)" } : undefined}>
                {t.via && <p className="pb-0.5 text-[11px] text-ink-faint">{t.via}</p>}
                <div className="text-[13px] leading-6 text-ink">{t.who === "mc" ? <Markdown>{t.text || "…"}</Markdown> : t.text}</div>
                {t.again && (
                  <button type="button" onClick={() => giveText(t.again!)} className="cursor-pointer py-1.5 pr-3 text-[12px] text-ink-dim underline hover:text-ink">
                    Ask again
                  </button>
                )}
                {t.card && (
                  <div className="mt-2 rounded-lg border px-3 py-2" style={{ borderColor: "color-mix(in srgb, var(--ac-amber) 45%, transparent)" }}>
                    <p className="whitespace-pre-wrap text-[12px] text-ink-dim">{t.card.text}</p>
                    {t.card.state ? (
                      <p className="pt-1 text-[12px] font-semibold" style={{ color: t.card.state === "done" ? "var(--ac-lime)" : "var(--ac-rose)" }}>{t.card.state === "done" ? "Done." : t.card.state}</p>
                    ) : (
                      <div className="flex gap-2 pt-2">
                        <button type="button" onClick={() => void answerCard(t.card!.id, "yes")} className="cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: "var(--ac-violet)" }}>
                          Yes, run it
                        </button>
                        <button type="button" onClick={() => void answerCard(t.card!.id, "no")} className="cursor-pointer rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-dim">
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {t.group && (
                  <div className="mt-1.5 flex flex-col gap-1">
                    {t.group.items.map((it) => (
                      <p key={it.jobId} className="text-[12px] leading-5">
                        <span className="font-mono text-[11px]" style={{ color: it.status === "done" ? "var(--ac-lime)" : it.status === "error" || it.status === "expired" ? "var(--ac-rose)" : "var(--color-ink-faint)" }}>
                          {it.status === "done" ? "✓" : it.status === "error" || it.status === "expired" ? "✕" : "…"}
                        </span>{" "}
                        <b className="text-ink">{it.machine}</b> <span className="text-ink-dim">{it.text ? it.text.replace(/\s+/g, " ").slice(0, 220) : it.status}</span>
                        {it.key && (
                          <>
                            {" · "}
                            <Link href={sessionHref(it.key)} className="text-[11px] text-ink-faint underline">
                              thread
                            </Link>
                          </>
                        )}
                      </p>
                    ))}
                    <Link href={`/flow?track=${encodeURIComponent(`job:${t.group.items[0]?.jobId ?? ""}`)}`} className="text-[11px] text-ink-faint underline">
                      See it in Flow
                    </Link>
                  </div>
                )}
                {t.job && (
                  <p className="pt-1 text-[11px] text-ink-faint">
                    {t.job.status === "done" ? "Finished" : ended(t.job.status) ? "Stopped" : `${t.job.status}…`} on {t.job.machine}
                    {t.job.key && (
                      <>
                        {" · "}
                        <Link href={sessionHref(t.job.key)} className="underline">
                          open the session
                        </Link>
                      </>
                    )}
                  </p>
                )}
              </div>
            ))}
            {busy && <p className="self-start text-[12px] text-ink-faint">Working…</p>}
          </div>
        )}
        <div className="rounded-xl border border-line p-3 focus-within:border-[color:var(--ac-violet)]">
          <WriteBox
            value={text}
            onText={setText}
            onSend={() => void send()}
            rows={2}
            placeholder={touch ? "Ask anything, or give it a job." : "Ask anything, or give it a job. Enter sends, Shift and Enter adds a line."}
            aria-label={`Ask ${product}`}
            className="w-full resize-none bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-faint"
          />
          <CameBack at={cameBack} clear={() => setText("")} />
          <div className="hub-go flex items-center gap-2 pt-2">
            <span className="hub-where studio-seg" role="group" aria-label="Where it goes">
              {(
                [
                  ["auto", "Auto", doorReady ? `Hermes answers; work on code or a named machine starts its own session` : `${product} picks: Fleet, Agent or Chat`],
                  ...(owner && door?.host ? ([["hermes", "Hermes", doorReady ? `${door.name ?? "Hermes"} on ${door.label}, with your fleet's tools. It can read everything and do routine work.${door.from === "standby" ? ` Standing in: ${door.insteadOf ?? "the usual machine can't answer."}` : ""}` : (door.why ?? "Not ready")]] as const) : []),
                  ["fleet", "Fleet", "Ask about, or control, your machines and their work"],
                  ["agent", "Agent", "A real session on a machine: it can read and (if you allow) change files"],
                  ["chat", "Chat", "An answer from a model"],
                ] as const
              ).map(([v, l, title]) => (
                <button key={v} type="button" aria-pressed={mode === v} title={title} onClick={() => setMode(v)}>
                  {l}
                </button>
              ))}
            </span>
            {/* where it goes, said before it is sent */}
            <span className="min-w-0 flex-1 text-[12px] leading-snug">
              {mode === "agent" && aimed && (
                <span className="text-ink-faint">
                  → on <b className="text-ink-dim">{targetsText(aimed, fleetMs)}</b>
                  {aimed.all || aimed.hosts.length > 1 ? " (one session on each)" : ""}
                </span>
              )}
              {mode === "agent" && !aimed && homeHit && machine === "auto" && (
                <span className="text-ink-faint">
                  → on <b className="text-ink-dim">{homeHit.home.hostLabel ?? homeHit.home.host}</b>, {homeHit.home.name}&apos;s home
                </span>
              )}
              {mode === "auto" && text.trim() && (
                <span className="text-ink-faint">
                  → <b className="text-ink-dim">{viaHermes ? (door?.name ?? "Hermes") : route === "fleet" ? "Fleet" : route === "agent" ? "Agent" : "Chat"}</b>
                  {aimed ? (
                    <>
                      {" "}on <b className="text-ink-dim">{targetsText(aimed, fleetMs)}</b>
                      {aimed.all || aimed.hosts.length > 1 ? " (one session on each)" : ""}
                    </>
                  ) : viaHermes ? (
                    <> on {door?.label}: it has your fleet&apos;s tools</>
                  ) : (
                    <>: {guess.why}</>
                  )}
                </span>
              )}
            </span>
            <MicButton size={8} onFinal={(t) => setText((x) => appendSpoken(x, t))} />
            <button type="button" onClick={() => void send()} disabled={busy || !text.trim()} className="shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-1.5 text-[13px] font-semibold text-white disabled:opacity-40" style={{ background: "var(--ac-violet)" }}>
              Send
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {/* only where a model of your choice answers: not while the box is empty, nor when Hermes takes it */}
          {route === "chat" && !viaHermes && (mode === "chat" || text.trim()) && (
            <span className="hub-field flex items-center gap-2">
              <span className="text-[12px] text-ink-faint">Engine</span>
              <select value={engine} onChange={(e) => setEngine(e.target.value)} aria-label="Engine" className="h-8 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink">
                {chatEngines.map((e) => (
                  <option key={e.v} value={e.v} disabled={e.off} style={{ background: "var(--color-panel)" }}>
                    {e.off ? `${e.l} (not ready)` : e.l}
                  </option>
                ))}
              </select>
            </span>
          )}
          {route === "agent" && (
            <>
              <Seg label="Tool" value={tool} options={[{ v: "claude", l: "Claude Code" }, { v: "codex", l: "Codex" }, { v: "hermes", l: "Hermes" }, { v: "abacus", l: "Abacus AI" }, { v: "glm", l: "GLM" }, { v: "pi", l: "Pi (Qwen 4)" }]} onPick={setTool} />
              {tool === "hermes" && (
                <span className="hub-field flex items-center gap-2">
                  <span className="text-[12px] text-ink-faint">Bot</span>
                  <select
                    value={bot}
                    onChange={(e) => {
                      setBot(e.target.value);
                      setMachine("auto");
                    }}
                    aria-label="Hermes Bot"
                    title="A Hermes Bot is a Hermes profile: its own model, persona, memory and skills, on the machine it lives on"
                    className="h-8 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink"
                  >
                    <option value="default" style={{ background: "var(--color-panel)" }}>
                      Hermes (default profile)
                    </option>
                    {allBots.map((b) => (
                      <option key={b.name} value={b.name} style={{ background: "var(--color-panel)" }}>
                        {b.title ? `${b.title} (${b.name})` : b.name} · {b.n} machine{b.n === 1 ? "" : "s"}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              <span className="hub-field flex items-center gap-2" style={aimed ? { opacity: 0.45 } : undefined} title={aimed ? "The request names its machines" : undefined}>
                <span className="text-[12px] text-ink-faint">Machine</span>
                <select value={aimed ? "named" : machine} disabled={!!aimed} onChange={(e) => setMachine(e.target.value)} aria-label="Machine" className="h-8 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink">
                  {aimed && <option value="named" style={{ background: "var(--color-panel)" }}>{targetsText(aimed, fleetMs)} (named in the request)</option>}
                  <option value="auto" style={{ background: "var(--color-panel)" }}>{homeHit ? `Auto (${homeHit.home.hostLabel ?? homeHit.home.host}, ${homeHit.home.name}'s home)` : `Auto${usable.find((x) => x.ok) ? ` (${usable.find((x) => x.ok)!.label})` : ""}`}</option>
                  {usable.map((x) => (
                    <option key={x.host} value={x.host} disabled={!x.ok} style={{ background: "var(--color-panel)" }}>
                      {x.label}{x.ok ? ` · ${x.reasons[0] ?? ""}` : ` · ${x.blocked ?? "can't take it"}`}
                    </option>
                  ))}
                </select>
              </span>
              {accounts.length > 1 && (
                <span className="hub-field flex items-center gap-2">
                  <span className="text-[12px] text-ink-faint">Account</span>
                  <select value={account} onChange={(e) => { setAccount(e.target.value); setMachine("auto"); }} aria-label="Account" className="h-8 rounded-lg border border-line bg-transparent px-2 text-[12px] text-ink">
                    <option value="" style={{ background: "var(--color-panel)" }}>Any account</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id} style={{ background: "var(--color-panel)" }}>{a.name} · {a.n} machine{a.n === 1 ? "" : "s"}</option>
                    ))}
                  </select>
                </span>
              )}
              <Seg label="It may" value={access} options={[{ v: "answer", l: "Answer only" }, { v: "edit", l: "Change files" }]} onPick={setAccess} />
              {(tool === "claude" || tool === "glm") && <Seg label="Model" value={tier} options={[{ v: "auto", l: "Auto" }, { v: "fast", l: "Fast" }, { v: "balanced", l: "Balanced" }, { v: "best", l: "Best" }]} onPick={setTier} />}
            </>
          )}
          {route === "fleet" && <span className="text-[12px] text-ink-faint">Answers come from a fresh picture of all your machines and the notes of every session. A change, or a session to start or continue, is shown as a card first: nothing runs until you say yes.</span>}
        </div>
        {!text.trim() && !busy && (
          <div className="flex flex-wrap gap-2" aria-label="Try asking">
            {(allIdeas ? IDEAS : IDEAS.slice(0, 3)).map((q) => (
              <button key={q} type="button" onClick={() => { giveText(q); setMode("auto"); }} className="cursor-pointer rounded-2xl border border-line px-3 py-1 text-left text-[12px] text-ink-dim hover:border-line-bright hover:text-ink">
                {q}
              </button>
            ))}
            {!allIdeas && (
              <button type="button" onClick={() => setAllIdeas(true)} className="cursor-pointer px-1 py-1 text-[12px] text-ink-faint underline">
                More ideas
              </button>
            )}
          </div>
        )}
      </div>

      <div className="hub-now">
        <HubNow board={board} />
      </div>

      <div className="hub-done min-w-0">
        <GotDone done={done} />
      </div>

      <div className="hub-past min-w-0">
      <HubHistory
        bump={histBump}
        onAskAgain={(q) => {
          giveText(q);
          setMode("auto");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        onContinue={continueFrom}
      />
      </div>

      <div className="hub-wires min-w-0">
        <Wiring board={board} engines={chatEngines.filter((e) => e.v !== "auto")} />
      </div>
    </div>
  );
}

/** Engines on the left, Mission Control in the middle, your machines on the right, joined by live lines. */
function Wiring({ board, engines }: { board: Board | null; engines: { v: string; l: string; off?: boolean }[] }) {
  const left = engines.slice(0, 6);
  const right = board?.machines ?? [];
  const rows = Math.max(left.length, right.length, 3);
  const H = rows * 54;
  const y = (i: number, n: number) => (H / n) * (i + 0.5);
  const running = (m: string) => board?.items.filter((i) => i.machine === m && i.state === "running").length ?? 0;
  return (
    <div className="hub-wire-box panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-3">
        <p className="text-[15px] font-semibold text-ink">Your engines and machines, wired in</p>
        <span className="text-[12px] text-ink-faint">
          {right.filter((m) => m.online).length} of {right.length} {right.length === 1 ? "machine" : "machines"} up · <Link href="/connections" className="font-semibold" style={{ color: "var(--ac-violet)" }}>Connections</Link>
        </span>
      </div>
      <div className="hub-wire grid items-center gap-0" style={{ gridTemplateColumns: "minmax(150px,1fr) minmax(60px,0.6fr) minmax(190px,0.9fr) minmax(60px,0.6fr) minmax(170px,1fr)" }}>
        <div className="hub-wire-col flex flex-col justify-around gap-2" style={{ height: H }}>
          {left.map((e) => (
            <div key={e.v} className="hub-wire-tile flex items-center gap-2 rounded-lg border border-line px-3 py-2">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: e.off ? "var(--ac-rose)" : "var(--ac-lime)" }} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{e.l}</span>
              <span className={`text-[11px] text-ink-faint ${e.off ? "" : "hub-wire-ok"}`}>{e.off ? "not ready" : "ready"}</span>
            </div>
          ))}
        </div>
        <svg className="hub-wire-lines" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" style={{ height: H, width: "100%" }} aria-hidden>
          {left.map((e, i) => (
            <path key={e.v} d={`M0,${y(i, left.length)} C50,${y(i, left.length)} 50,${H / 2} 100,${H / 2}`} fill="none" strokeWidth="1.2" vectorEffect="non-scaling-stroke" style={{ stroke: "var(--ac-violet)", opacity: e.off ? 0.15 : 0.45 }} />
          ))}
        </svg>
        <div className="flex flex-col gap-2 rounded-xl border px-4 py-3" style={{ borderColor: "color-mix(in srgb, var(--ac-violet) 40%, transparent)" }}>
          <p className="flex items-center gap-2 text-[14px] font-bold text-ink">
            <Emblem size={30} />
            <Product />
          </p>
          {board && board.yours > 0 && (
            <Link href="/work" className="text-[12px] text-ink-dim underline">
              {board.yours} of your own to-dos in Work
            </Link>
          )}
        </div>
        <svg className="hub-wire-lines" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" style={{ height: H, width: "100%" }} aria-hidden>
          {right.map((m, i) => (
            <path key={m.host} d={`M0,${H / 2} C50,${H / 2} 50,${y(i, right.length)} 100,${y(i, right.length)}`} fill="none" strokeWidth="1.2" vectorEffect="non-scaling-stroke" style={{ stroke: "var(--ac-violet)", opacity: m.online ? 0.45 : 0.15 }} />
          ))}
        </svg>
        <div className="hub-wire-col flex flex-col justify-around gap-2" style={{ height: H }}>
          {right.map((m) => (
            <div key={m.host} className="hub-wire-tile flex items-center gap-2 rounded-lg border border-line px-3 py-2">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: m.noSync ? "var(--ac-amber)" : m.online ? "var(--ac-lime)" : "var(--ac-rose)" }} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{m.label}{m.master ? " ★" : ""}</span>
              <span className="text-[11px] text-ink-faint" title={m.noSync ? "This machine is on and reachable, but its OneDrive has stopped syncing. Start or resume OneDrive there." : undefined}>{m.noSync ? "OneDrive not syncing" : !m.online ? "off" : running(m.label) ? `${running(m.label)} running` : m.mem != null ? `mem ${m.mem}%` : "idle"}</span>
            </div>
          ))}
          {!right.length && <p className="text-[12px] text-ink-faint">Loading machines…</p>}
        </div>
      </div>
    </div>
  );
}
