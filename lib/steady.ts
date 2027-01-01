import { mayJudge, noteLook, type Look, type ReachState } from "./steadyRules";

/**
 * Rule 215, the part that touches the world: is this machine's own connection good enough to say that others are
 * gone, and did an alert about the fleet reach anybody? Kept process-wide, because route handlers and the scheduler
 * are separate module instances (rule 1).
 */
const g = globalThis as { __mcSteady?: { state: ReachState | null; pending: Promise<void> | null; cantTell: number } };
const reach = (g.__mcSteady ??= { state: null, pending: null, cantTell: 0 });

const FRESH_MS = 45_000;

/** Does the internet answer? The two addresses Health's clock check asks; plain requests that carry nothing. */
export async function internetAnswers(): Promise<boolean> {
  const ask = (url: string) =>
    fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8_000), cache: "no-store", redirect: "manual" }).then(
      (r) => r.status > 0 && r.status < 500,
      () => false,
    );
  const [a, b] = await Promise.all([ask("http://www.msftconnecttest.com/connecttest.txt"), ask("http://www.google.com/generate_204")]);
  return a || b;
}

async function look(): Promise<Look> {
  const f = await import("./webFront");
  const v = await f.frontView().catch(() => null);
  const set = Boolean(v?.url && v.hasKey && v.mode !== "off");
  const front = set ? f.frontHearing() : null;
  return { front, net: front ? null : await internetAnswers() };
}

/** May this machine say that others are off, or that nothing is master? Asked each minute by the watches. */
export async function mayJudgeOthers(): Promise<boolean> {
  if (!reach.state || Math.abs(Date.now() - reach.state.at) >= FRESH_MS) // a clock set back counts as old too
    await (reach.pending ??= look()
      .then((l) => {
        reach.state = noteLook(reach.state, l, Date.now());
      })
      .catch(() => {})
      .finally(() => {
        reach.pending = null;
      }));
  return mayJudge(reach.state, Date.now());
}

/** When this machine last tried to tell the owner something about the fleet and reached nobody (0 = it can). */
export const cantTellSince = (): number => reach.cantTell;

/**
 * Tell the owner on every channel that is set up. Returns the ones that worked; [] = nobody was told. On a network the
 * owner manages from another one, their own network counts: it asks for what reached nobody here (rule 216).
 * `link.front`: the page for the Hermes app, where every link goes through the web front.
 */
export async function tellOwner(note: { title: string; body: string }, tag: string, link: { url: string; front?: string; away?: boolean } = { url: "/fleet" }, sealed?: Record<string, string>): Promise<string[]> {
  const said: string[] = [];
  const push = await import("./push").then((m) => m.sendPush({ ...note, tag, ...link }, undefined, { sealed })).catch(() => null);
  if (push?.sent) said.push(`${push.sent} phone${push.sent === 1 ? "" : "s"}`);
  const tg = await import("./telegram").then((m) => m.sendTelegram(`${note.title}\n${note.body}`, { pushed: true })).catch(() => false);
  if (tg) said.push("Telegram");
  if (!said.length && (await import("./netAlerts").then((m) => m.homeAskedAt()).catch(() => null)) !== null) {
    // what is handed over is read from the notification log, where alerts set to Telegram only leave no phone record
    await import("./notifyLog").then((m) => m.logNotify({ channel: "phone", what: `${note.title}: ${note.body}`, tag, ok: false, detail: "handed to your own network, which passes it on", note: { ...note, url: link.url } }));
    said.push("your own network");
  }
  // the heartbeat carries it, so another machine speaks for the fleet meanwhile (isAnnouncer)
  reach.cantTell = said.length ? 0 : Date.now();
  return said;
}
