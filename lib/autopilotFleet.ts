import { promises as fsp } from "fs";
import os from "os";
import path from "path";
import { deadlineOf, dueFirst } from "./deadlineRules";
import { adviceButton, adviceIn } from "./autopilotRules";
import { DONE_IT, isCostly, quickAnswers } from "./needsYouRules";
import { addSent, cleanKept, cleanPilots, cleanSent, dropSent, freshSent, isOn, isQuiet, keepPilots, settleKept, stillWanted, withSent, type KeptPilots, type PilotView, type SentRow } from "./autopilotViewRules";
import { mustRead, readStored, replaceFile } from "./safeWrite";

/**
 * Rule 276: every machine's Autopilot runs, so the Inbox and the Board of any machine (and the phone) show them with Stop.
 * Each machine answers for its own (GET /peer/autopilot; an older one's 404 is ignored); what is done to one is done where it
 * runs, through the Workbench's own door (lib/codeApi.ts), which logs it on both ends.
 * Rule 297: a machine that doesn't answer keeps its cards here, as it last said them (data/fleet-pilots.json, so a restart
 * doesn't lose them), and what the owner answers meanwhile waits here (data/pilot-answers.json) until that machine is back.
 * On globalThis, because the routes and the scheduler are two instances of this module (rule 1).
 */
const F = globalThis as unknown as { __mcPilots?: { at: number; list: PilotView[] }; __mcPilotsKept?: { kept: KeptPilots; sig: string; savedAt: number }; __mcPilotsSent?: { chain: Promise<unknown>; busy: boolean } };
const KEPT = path.join(process.cwd(), "data", "fleet-pilots.json");
const SENT = path.join(process.cwd(), "data", "pilot-answers.json");
const out = (F.__mcPilotsSent ??= { chain: Promise.resolve(), busy: false });

/** what is worth a write at once: which runs, what they ask, what they rest for */
const sigOf = (k: KeptPilots): string => JSON.stringify(Object.entries(k).flatMap(([h, x]) => x.runs.map((p) => [h, p.id, p.state, p.rest?.at, p.rest?.fine, p.stuck?.since, p.forMe.map((q) => q.id), p.standing?.map((s) => s.id)])));
async function keptPilots(): Promise<{ kept: KeptPilots; sig: string; savedAt: number }> {
  if (F.__mcPilotsKept) return F.__mcPilotsKept;
  const kept = cleanKept(await readStored(KEPT).catch(() => ({})));
  return (F.__mcPilotsKept ??= { kept, sig: sigOf(kept), savedAt: 0 });
}
async function saveKept(kept: KeptPilots): Promise<void> {
  const m = await keptPilots();
  m.kept = kept;
  const sig = sigOf(kept);
  if (sig === m.sig && (sig === "[]" || Date.now() - m.savedAt < 60_000)) return;
  Object.assign(m, { sig, savedAt: Date.now() });
  await fsp.mkdir(path.dirname(KEPT), { recursive: true });
  await replaceFile(KEPT, JSON.stringify(kept)).catch((e: Error) => console.error(`[mission-control] autopilot, what other machines said: ${e.message}`));
}

/** What the owner told runs on machines that didn't answer, kept on this machine. */
const readSent = async (): Promise<SentRow[]> => freshSent(cleanSent(((await readStored(SENT).catch(() => null)) as { rows?: unknown } | null)?.rows), Date.now());
/** for the other machines' pages: a refusal is said only where it was kept */
export const sentHere = async (): Promise<SentRow[]> => (await readSent()).filter((r) => !r.why);
function changeSent(fn: (rows: SentRow[]) => SentRow[]): Promise<void> {
  const run = out.chain.then(async () => {
    const rows = await readSent();
    mustRead(SENT);
    await fsp.mkdir(path.dirname(SENT), { recursive: true });
    await replaceFile(SENT, JSON.stringify({ rows: fn(rows) }, null, 1));
  });
  out.chain = run.catch(() => {});
  return run;
}

/**
 * Rules 299, 302, 306: what a run keeps for the owner, as its own words say it: the time it must be answered by (those first), the
 * answers that fit it as buttons, and which of them the session would choose. Read here and not where it was asked, so runs on machines with an older version have it too.
 */
export const dressAsks = (p: PilotView, now: number): PilotView =>
  p.forMe.length || p.answered?.length
    ? {
        ...p,
        forMe: dueFirst(
          p.forMe.map((q) => {
            const due = deadlineOf(q.text, q.at);
            return { ...dress(q), ...(due ? { due } : {}) };
          }),
          now,
        ),
        // rule 307: changed by the same buttons; what it would have chosen is said no more
        ...(p.answered ? { answered: p.answered.map((q) => (({ advice: _a, pick: _p, ...x }) => x)(dress(q))) } : {}),
      }
    : p;
const dress = <Q extends { text: string; say?: string[] }>(q: Q): Q & { advice?: string; pick?: string; sure?: true | "all" } => {
  const { text, advice } = adviceIn(q.text);
  const fits = quickAnswers(text);
  const sure = fits.sure ?? (fits.say.some((w) => w !== "No" && w !== DONE_IT) && isCostly(advice ?? "") ? (true as const) : undefined);
  const pick = adviceButton(advice, q.say?.length ? q.say : fits.say);
  return { ...q, text: fits.text, ...(advice ? { advice } : {}), ...(pick ? { pick } : {}), ...(q.say?.length ? {} : { say: fits.say, ...(sure ? { sure } : {}) }) };
};

/** Every machine asked now: the runs, and who answered. */
async function look(waitMs = 900): Promise<{ list: PilotView[]; heard: Set<string> }> {
  const at = Date.now();
  const [{ clusterStatus, readRetired }, { askMachines }, { pilotsHere }] = await Promise.all([import("./cluster"), import("./fleetAsk"), import("./autopilot")]);
  const others = ((await clusterStatus().catch(() => null))?.nodes ?? []).filter((n) => !n.self);
  const [mine, answers, sent, before, retired] = await Promise.all([pilotsHere(), askMachines<{ runs?: unknown; sent?: unknown }>("/peer/autopilot", others.filter((n) => n.online), { waitMs, timeoutMs: 4_000, keepMs: 5 * 60_000 }), readSent(), keptPilots(), readRetired().catch(() => ({}))]);
  const asked = others.map((n) => {
    const a = answers.find((x) => x.host === n.host);
    // it did answer, but has nothing to say on this: an older version, or it takes nothing from other machines
    const none = (a?.error as { peerAnswered?: boolean; peerStatus?: number } | undefined)?.peerAnswered && ((a!.error as { peerStatus?: number }).peerStatus ?? 500) < 500;
    return { host: n.host, label: n.label || n.host, ...(a?.value ? { runs: cleanPilots(a.value.runs, n.host, n.label || n.host), at: Date.now() - (a.old ?? 0) } : none ? { runs: [] } : {}) };
  });
  const { kept, list: theirs } = keepPilots(before.kept, asked, Object.keys(retired).filter((h) => !others.some((n) => n.host === h)), Date.now());
  await saveKept(kept);
  const rows = [...sent.map((r) => ({ ...r, here: true })), ...answers.flatMap((a) => (a.value ? cleanSent(a.value.sent) : []))];
  const list = withSent([...mine, ...theirs], rows)
    .map((p) => dressAsks(p, Date.now()))
    .sort((a, b) => b.startedAt - a.startedAt);
  if (!F.__mcPilots || F.__mcPilots.at <= at) F.__mcPilots = { at, list };
  return { list, heard: new Set(answers.filter((a) => a.value && !a.old).map((a) => a.host)) };
}

/** `oldMs`: how old the answer may be. */
export async function pilotsFleet(oldMs = 5_000): Promise<PilotView[]> {
  const c = F.__mcPilots;
  return c && Date.now() - c.at < oldMs ? c.list : (await look()).list;
}

/** Something was just done to a run on that machine: what was known of it doesn't count any more. */
export async function forgetPilots(host?: string, did?: Pick<SentRow, "id" | "item" | "what">): Promise<void> {
  F.__mcPilots = undefined;
  if (!host) return;
  (await import("./fleetAsk")).forgetAnswers(host);
  if (did) await saveKept(settleKept((await keptPilots()).kept, { host, ...did }));
}

const unreached = (e: unknown): boolean => (e as { status?: number }).status === 503 || (e as { updating?: boolean }).updating === true;
const carry = async (x: SentRow, host?: string): Promise<string> => {
  const { codeCall } = await import("./codeApi");
  const r = (await codeCall(host, x.what === "stop" ? "autopilot-stop" : "autopilot-tell", { run: x.id, ...(x.what === "stop" ? { now: x.now === true } : { what: x.what, item: x.item, text: x.text, ...(x.asked ? { asked: x.asked } : {}), ...(x.all ? { all: true } : {}) }) })) as { reply?: string };
  await forgetPilots(host, x);
  return r.reply ?? "Done.";
};

/** The owner tells a run something. Its machine doesn't answer: it is kept here and brought there when it does (rule 297). */
export async function tellPilot(x: Omit<SentRow, "at" | "why" | "here">): Promise<{ said: string; kept?: true }> {
  const row: SentRow = { ...x, at: Date.now() };
  if (!x.host || x.host === os.hostname())
    return {
      said: await carry(row).catch(async (e) => {
        await forgetPilots().catch(() => {}); // it said why not: the page looks again at once
        throw e;
      }),
    };
  const run = (await pilotsFleet()).find((p) => p.host === x.host && p.id === x.id);
  // known to be silent: nobody waits half a minute at a button to hear that again
  if (!run || !isQuiet(run, Date.now()))
    try {
      const said = await carry(row, x.host);
      if ((await readSent()).length) await changeSent((rows) => dropSent(rows, row)).catch(() => {});
      return { said };
    } catch (e) {
      if (!unreached(e)) await forgetPilots(x.host).catch(() => {});
      if (!unreached(e) || !run) throw e;
    }
  if (!cleanSent([row]).length) throw Object.assign(new Error("Write an answer first."), { status: 400 });
  await changeSent((rows) => addSent(rows, row));
  F.__mcPilots = undefined;
  void pilotAnswersTick().catch(() => {});
  return { said: x.what === "stop" ? `Kept. ${run.label} isn't answering. It stops there as soon as it answers again.` : `Kept. ${run.label} isn't answering. It gets this as soon as it answers again.`, kept: true };
}

/** Rule 305: the owner closes the window a run waits for, on its machine. Not kept for later: by then somebody may be working in it. */
export async function shutWindow(x: { host: string; id: string }): Promise<{ said: string }> {
  const { codeCall } = await import("./codeApi");
  const r = (await codeCall(x.host === os.hostname() ? undefined : x.host, "autopilot-tell", { run: x.id, what: "shut" })) as { reply?: string };
  await forgetPilots(x.host === os.hostname() ? undefined : x.host);
  return { said: r.reply ?? "That window is closed." };
}

/** Rule 307: the owner takes back an answer the session hasn't got yet, or puts one they left on the list again. Not kept for later: by then it may have it. */
export async function backPilot(x: { host: string; id: string; item?: string }): Promise<{ said: string }> {
  const { codeCall } = await import("./codeApi");
  const r = (await codeCall(x.host === os.hostname() ? undefined : x.host, "autopilot-tell", { run: x.id, what: "back", item: x.item })) as { reply?: string };
  await forgetPilots(x.host === os.hostname() ? undefined : x.host);
  return { said: r.reply ?? "Taken back." };
}

/** Rule 325: an answer the owner gave for every question like it holds no more. Not kept for later: until its machine says so, it still holds there. */
export async function endStanding(x: { host: string; id: string; item?: string }): Promise<{ said: string }> {
  const { codeCall } = await import("./codeApi");
  const to = x.host === os.hostname() ? undefined : x.host;
  const r = (await codeCall(to, "autopilot-tell", { run: x.id, what: "ask-again", item: x.item })) as { reply?: string };
  await forgetPilots(to);
  return { said: r.reply ?? "It asks you about each of those again." };
}

/** Rule 308: what a run built, to be tried: the list, from its machine. */
export async function pilotTests(x: { host: string; id: string }): Promise<unknown> {
  const { codeCall } = await import("./codeApi");
  return codeCall(x.host === os.hostname() ? undefined : x.host, "autopilot-tests", { run: x.id });
}

/** Rule 308: the owner tried one of them (what doesn't work goes to the session with its next message), or says where the tester opens the app. */
export async function pilotTried(x: { host: string; id: string } & ({ item: string; status: string; note?: string } | { url: string; live: boolean })): Promise<{ said: string }> {
  const { codeCall } = await import("./codeApi");
  const to = x.host === os.hostname() ? undefined : x.host;
  const r = (await ("url" in x ? codeCall(to, "autopilot-tell", { run: x.id, what: "app", text: x.url, live: x.live }) : codeCall(to, "autopilot-test", { run: x.id, id: x.item, status: x.status, note: x.note }))) as { reply?: string };
  await forgetPilots(to);
  return { said: r.reply ?? "Saved." };
}

/** The owner takes back what hasn't gone there yet. */
export async function untellPilot(x: Pick<SentRow, "host" | "id" | "item">): Promise<{ said: string }> {
  let had = false;
  await changeSent((rows) => {
    const left = dropSent(rows, x);
    had = left.length < rows.length;
    return left;
  });
  F.__mcPilots = undefined;
  if (!had) throw Object.assign(new Error("It has gone there already."), { status: 409 });
  return { said: "Taken back. It isn't told that." };
}

/** Scheduler, every half minute: what was kept goes to each machine that answers again. Costs one file read when there is nothing. */
export async function pilotAnswersTick(): Promise<void> {
  if (out.busy) return;
  out.busy = true;
  try {
    if (!(await readSent()).some((r) => !r.why)) return;
    const { list, heard } = await look(4_500);
    let any = false;
    const silent = new Set<string>();
    for (const r of await readSent()) {
      if (r.why || !heard.has(r.host) || silent.has(r.host)) continue;
      const run = list.find((p) => p.host === r.host && p.id === r.id);
      // taken back while the one before it was on its way
      if (!(await readSent()).some((x) => x.at === r.at && x.id === r.id && x.item === r.item)) continue;
      try {
        // settled there in the meantime (answered on another page, or it goes on by itself): an old word must not follow
        if (run && isOn(run) && (r.item ? stillWanted(run, r) : r.what === "stop" || r.text || run.rest)) await carry(r, r.host);
        await changeSent((rows) => rows.filter((x) => !(x.at === r.at && x.id === r.id && x.item === r.item)));
      } catch (e) {
        if (unreached(e)) {
          silent.add(r.host);
          continue;
        }
        await changeSent((rows) => rows.map((x) => (x.at === r.at && x.id === r.id && x.item === r.item ? { ...x, why: (e as Error).message.slice(0, 300) } : x)));
      }
      any = true;
    }
    if (!any) return;
    F.__mcPilots = undefined;
    (await import("./boardCache")).dropBoard();
  } finally {
    out.busy = false;
  }
}

/** Rule 278: how much of the plan a session works on is used now, from what every machine on that account knows; null: not known. */
export async function planOfSession(key: string): Promise<{ used: number; words: string; resetsAt?: number; at: number } | null> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { cleanWindows, mergeWindows, windowWords }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./planUseRules")]);
  const snap = await sessionsSnapshot();
  const { sessions, remote } = await mergeRemoteSessions(snap.sessions);
  const s = sessions.find((x) => x.key === key);
  if (!s) return null;
  const all = [{ host: os.hostname(), subs: snap.subscriptions }, ...remote.map((m) => ({ host: m.host, subs: m.subscriptions }))];
  const meter = all.find((m) => m.host === s.host)?.subs.find((x) => x.tool === s.tool);
  if (!meter?.account) return null;
  const now = Date.now();
  const w = mergeWindows(all.map((m) => cleanWindows(m.subs.find((x) => x.tool === s.tool && x.account === meter.account)?.windows)), now)[0];
  return w ? { used: w.used, words: windowWords(w.label), at: w.at, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) } : null;
}

/** Put a session on Autopilot until the owner stops it, on the machine that has it. */
export async function pilotSession(b: { key: string; say?: string; live?: boolean; keep?: number; answers?: number }): Promise<{ reply: string }> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { codeCall }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./codeApi")]);
  const { sessions, remote } = await mergeRemoteSessions((await sessionsSnapshot()).sessions);
  const s = sessions.find((x) => x.key === b.key);
  if (!s) throw Object.assign(new Error("That session isn't in the list any more."), { status: 404 });
  const here = s.host === os.hostname();
  const label = here ? "This machine" : (remote.find((r) => r.host === s.host)?.label ?? s.host);
  if (!here) {
    // an older version would take it for a run of 30 turns, on a branch of its own
    const { peerFetch } = await import("./peer");
    const can = await peerFetch<{ can?: unknown }>(s.host, "/peer/autopilot", { timeoutMs: 15_000, force: true }).catch((e: Error) => {
      if (/unknown peer endpoint|404/i.test(e.message)) return null;
      throw e;
    });
    if (!Array.isArray(can?.can) || !can.can.includes("until")) throw Object.assign(new Error(`${label} runs an older version that can't keep a session going until you stop it. Update it first (Fleet → Versions).`), { status: 409 });
    if (b.keep && !can.can.includes("keep")) throw Object.assign(new Error(`${label} runs an older version that can't leave you part of your plan. Update it first (Fleet → Versions), or choose Use all of it.`), { status: 409 });
  }
  const r = (await codeCall(here ? undefined : s.host, "autopilot-start", { folder: s.cwd, key: s.key, until: true, live: b.live === true, ...(b.keep ? { keep: b.keep } : {}), permitAuto: true, branch: false, ...(b.say ? { say: b.say } : {}), ...(b.answers ? { answers: b.answers } : {}) })) as { reply?: string };
  await forgetPilots(here ? undefined : s.host);
  return { reply: r.reply ?? "On Autopilot until you stop it." };
}
