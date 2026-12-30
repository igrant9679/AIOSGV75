import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { cleanAlerts, cleanBox, cleanIds, cleanState, downNote, downStep, emptyState, foldUpdates, freshAlerts, mayGather, netNote, noteSeen, sealedOk, settledNotes, takesAlerts, unheard, upNote, wholeIds, wholeNote, type DownLook, type NetAlertState, type OwnerAlert } from "./netAlertRules";
import { vaultInfo } from "./vault";

/**
 * Rule 216, the part that reads and sends (what may be said, and when: lib/netAlertRules.ts).
 *
 * The MANAGED network answers GET /api/hub/owner-alerts?ask=1 with its alerts of the last day that reached nobody, from
 * its own notification log; being asked is written down (Cluster/owner-relay.json), so its machines know somebody is
 * passing them on. The OWNER'S network asks each managed one every two minutes over the web front (GET only) and says
 * what is new on its own channels; it also watches whether any machine of theirs is connected at all, because a
 * network that lost its power or its internet can't say so itself. The master does both.
 *
 * Rule 257: for each alert it says, the owner's network also asks the managed one for the whole words, sealed for one
 * device at a time (`sealFor` → GET /api/hub/owner-alerts?seal=…): Web Push encrypts a message for the one browser that
 * shows it, whoever encrypts it. So the words are written, and sealed, where they belong; the owner's network signs
 * and sends a message it can't read, and its own log keeps the general sentence.
 */

const base = () => path.join(vaultInfo().base, "Cluster");
const ASKED = () => path.join(base(), "owner-relay.json");
const stateFile = (id: string) => path.join(base(), "environments", "alerts", `${id}.json`);
const ASK_EVERY_MS = 2 * 60_000;
const NOTE_EVERY_MS = 4 * 60_000;
const TRY_AGAIN_MS = 10 * 60_000;

const g = globalThis as {
  __mcNetAlerts?: { noted: number; taken: { at: number; v: number | null } | null; asked: Record<string, number>; notBefore: Record<string, number>; looks: Record<string, DownLook>; states: Record<string, NetAlertState | null>; busy: boolean };
};
const mem = (g.__mcNetAlerts ??= { noted: 0, taken: null, asked: {}, notBefore: {}, looks: {}, states: {}, busy: false });

async function writeJson(file: string, v: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(v), "utf8");
  for (let i = 0; ; i++) {
    try {
      return await fsp.rename(tmp, file); // OneDrive may hold the file for a moment (rule 24)
    } catch (e) {
      if (i >= 5) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}

// ─── the managed network ───

/** Is this machine's network managed from another one (its web front key is a network key)? */
async function managed(): Promise<boolean> {
  const [{ readFront }, { envIdOfKey }] = await Promise.all([import("./webFront"), import("./environmentsRules")]);
  const c = await readFront().catch(() => null);
  return Boolean(c?.url && c.mode !== "off" && envIdOfKey(c.key));
}

/** What this network has to hand over. `asked`: the owner's network is asking (not somebody looking at the answer). */
export async function ownerAlertsHere(asked: boolean): Promise<{ at: number; alerts: OwnerAlert[] }> {
  const now = Date.now();
  if (asked && Math.abs(now - mem.noted) > NOTE_EVERY_MS && (await managed())) {
    mem.noted = now;
    await writeJson(ASKED(), { at: now }).catch(() => {});
    mem.taken = null;
  }
  const { notifyView } = await import("./notifyLog");
  const { HAND_OVER_MS } = await import("./netAlertRules");
  // rule 264: a question that was answered here meanwhile is no news to the owner any more
  const settled = new Set(await import("./push").then((m) => m.settledHere()).catch(() => []));
  return { at: now, alerts: unheard((await notifyView(HAND_OVER_MS)).entries.filter((e) => e.ok || !e.tag || !settled.has(e.tag)), now) };
}

/**
 * These alerts in full, sealed for one of the owner's devices. `box` is what that browser gave out to be written to
 * (its public key and seal): enough to write to it, not to read or to send, and it is kept nowhere here.
 */
export async function sealedAlerts(q: { ids: string; box: string; name: string; total: number; last?: boolean }): Promise<{ sealed: string } | { error: string; status: number }> {
  const box = cleanBox(q.box);
  const ids = cleanIds(q.ids);
  if (!box || !ids.length) return { error: "Which alerts, and for which device?", status: 400 };
  const [{ readFront }, { envIdOfKey }, { notifyView }, { HAND_OVER_MS }, { encryptPush }] = await Promise.all([import("./webFront"), import("./environmentsRules"), import("./notifyLog"), import("./netAlertRules"), import("./pushCrypto")]);
  const c = await readFront().catch(() => null);
  const network = envIdOfKey(c?.key);
  if (!c?.url || !network) return { error: "This network isn't managed from another one.", status: 409 };
  const entries = (await notifyView(HAND_OVER_MS)).entries;
  const note = wholeNote(entries, ids, q.total, q.name, network, Date.now(), q.last);
  // rule 259: its earlier alerts whose question no longer waits leave that device with this one
  if (note) note.done = settledNotes(entries, await import("./push").then((m) => m.settledHere()).catch(() => []), network, Date.now()).filter((t) => t !== note.tag);
  if (!note) return { error: "Not here any more.", status: 404 };
  try {
    return { sealed: encryptPush(JSON.stringify(note), box.p256dh, box.auth).toString("base64url") };
  } catch {
    return { error: "That isn't a device's key.", status: 400 };
  }
}

/** When the owner's own network last asked for this one's alerts; null = this network isn't managed, or nobody asks. */
export async function homeAskedAt(): Promise<number | null> {
  const now = Date.now();
  if (mem.taken && now - mem.taken.at < 30_000) return mem.taken.v;
  let v: number | null = null;
  if (await managed().catch(() => false)) {
    try {
      const at = Number(JSON.parse(await fsp.readFile(ASKED(), "utf8"))?.at);
      if (takesAlerts(at, now)) v = at;
    } catch {
      /* never asked */
    }
  }
  mem.taken = { at: now, v };
  return v;
}

/** Nothing of the owner's is set up on this network itself, and their own network passes its alerts on. */
export async function onlyHomeTells(): Promise<boolean> {
  if ((await homeAskedAt()) === null) return false;
  const [{ effectiveNetSettings }, push] = await Promise.all([import("./netSettings"), import("./push")]);
  const s = effectiveNetSettings();
  if (s.chatId || (await push.ownerDevices().catch(() => [])).length) return false;
  return s.alertsTo !== "hermes" || !(await import("./hermesPush").then((m) => m.hermesPushMachines()).catch(() => [])).length;
}

// ─── the owner's network ───

async function readState(id: string): Promise<NetAlertState | null> {
  try {
    return cleanState(JSON.parse(await fsp.readFile(stateFile(id), "utf8")));
  } catch {
    return null;
  }
}

/** The whole words of these alerts, one sealed message per device of the owner's. A device without one gets the general sentence. */
async function sealFor(id: string, name: string, alerts: OwnerAlert[], last: boolean): Promise<Record<string, string>> {
  const [{ envFetch }, { ownerBoxes }] = await Promise.all([import("./webFront"), import("./push")]);
  // the front takes a path of 400 characters: six ids, a device's key and the network's name fit
  const as = `seal=${wholeIds(alerts).join(".")}&c=${alerts.length}${last ? "&last=1" : ""}&n=${encodeURIComponent(name.replace(/[^\p{L}\p{N} .-]/gu, "").slice(0, 24)).slice(0, 72).replace(/%.?$/, "")}`;
  const out: Record<string, string> = {};
  await Promise.all(
    (await ownerBoxes()).map(async (d) => {
      const r = await envFetch(id, `/api/hub/owner-alerts?${as}&to=${d.p256dh}.${d.auth}`, 15_000).catch(() => null);
      const s = r?.status === 200 ? (r.json as { sealed?: unknown } | null)?.sealed : null;
      if (sealedOk(s)) out[d.id] = s;
    }),
  );
  return out;
}

/** Scheduler (environmentsTick, every 20 s), the master only. `status`: who is connected, as the front says. */
export async function netAlertsTick(status: { id: string; machines: number }[]): Promise<void> {
  if (mem.busy) return;
  mem.busy = true;
  try {
    const { readEnvConfig } = await import("./environments");
    for (const e of readEnvConfig().envs) {
      if (e.alerts === false) continue;
      const st = status.find((x) => x.id === e.id);
      if (st) await one(e.id, e.name, st.machines).catch((err: Error) => console.warn(`[mission-control] alerts of ${e.id}: ${err.message}`));
    }
  } finally {
    mem.busy = false;
  }
}

async function one(id: string, name: string, machines: number): Promise<void> {
  const now = Date.now();
  const { mayJudgeOthers, tellOwner } = await import("./steady");
  // the vault is read when there is something to decide, not on every look
  let state = id in mem.states ? mem.states[id] : (mem.states[id] = await readState(id));
  const keep = async (s: NetAlertState) => {
    mem.states[id] = state = s;
    await writeJson(stateFile(id), s);
  };
  const { frontLink } = await import("./frontLinkRules");
  const say = (note: { title: string; body: string }, page: string, sealed?: Record<string, string>) => tellOwner(note, `net-${id}`, { url: "/environments", front: frontLink(id, page), away: true }, sealed);
  const waits = now < (mem.notBefore[id] ?? 0);

  // 1. is anybody there at all?
  const step = downStep(mem.looks[id] ?? null, state, machines, now, machines === 0 ? await mayJudgeOthers() : true);
  mem.looks[id] = step.look;
  if (step.say && step.since !== undefined && !waits) {
    // another machine may have been master meanwhile: what the vault says now counts
    const cur = await readState(id);
    if (step.say === "down" && !cur?.down) {
      if ((await say(downNote(name, step.since), "/fleet")).length) await keep({ ...(cur ?? emptyState()), down: { since: step.since, told: now } });
      else mem.notBefore[id] = now + TRY_AGAIN_MS;
    } else if (step.say === "back") {
      if (cur?.down && !(await say(upNote(name, cur.down.since, now), "/fleet")).length) mem.notBefore[id] = now + TRY_AGAIN_MS;
      else await keep({ ...(cur ?? emptyState()), down: undefined });
    } else mem.states[id] = state = cur;
  }
  if (!machines) return;

  // 2. what reached nobody there
  if (Math.abs(now - (mem.asked[id] ?? 0)) < ASK_EVERY_MS) return;
  mem.asked[id] = now;
  const { envFetch } = await import("./webFront");
  const r = await envFetch(id, "/api/hub/owner-alerts?ask=1", 60_000).catch(() => null);
  state = await readState(id);
  mem.states[id] = state;
  if (!state?.lastUp || now - state.lastUp > 3_600_000) await keep({ ...(state ?? emptyState()), lastUp: now });
  if (!r || r.status !== 200) return; // an older version there, or it can't answer right now
  const { readTalosSettings } = await import("./talosNotify");
  const { inWindow, mayRing } = await import("./inboxRules");
  const s = await readTalosSettings();
  const d = new Date(now);
  const quiet = inWindow(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`, s.quietFrom, s.quietTo);
  const news = freshAlerts(cleanAlerts(r.json), state, now, quiet);
  // rule 237: a finished update is said once, for every network, by this one's own message
  const ro = await import("./rollout");
  const once = foldUpdates(news.say, id, await ro.readUpdatesTold(), await ro.homeComing(), now);
  const skip = [...news.skip, ...once.skip];
  // rule 264: what there can wait a little comes with the next ring, in one message; what is left out here is new again at the next look
  const ring = await import("./alertRing");
  const ms = await import("./netSettings").then((m) => m.effectiveNetSettings().alertsGather * 60_000);
  const gathered = once.say.length > 0 && once.say.every(mayGather) && !mayRing(await ring.readRing(), now, ms, null, once.say.map((a) => a.at));
  const fresh = gathered ? [] : once.say;
  if (state?.asked && !fresh.length && !skip.length) return;
  let next = noteSeen(state, skip, now, false);
  const note = netNote(name, fresh, state, now);
  if (note && now >= (mem.notBefore[id] ?? 0)) {
    if ((await say({ title: note.title, body: note.body }, "/inbox", await sealFor(id, name, fresh, note.last).catch(() => ({})))).length) {
      next = noteSeen(next, fresh.map((a) => a.id), now, true);
      if (fresh.some(mayGather)) await ring.writeRing({ at: now, ids: [] });
    } else mem.notBefore[id] = now + TRY_AGAIN_MS;
  } else if (fresh.length && !note) next = noteSeen(next, fresh.map((a) => a.id), now, false); // today's limit
  await keep({ ...next, asked: true, lastUp: now });
}

/** For the Networks page: is it on, when was the owner last told something, and is the network silent. */
export function netAlertsView(id: string, on: boolean): { on: boolean; lastTold: number | null; downSince: number | null } {
  let s: NetAlertState | null = null;
  try {
    s = cleanState(JSON.parse(fs.readFileSync(stateFile(id), "utf8")));
  } catch {
    /* nothing yet */
  }
  return { on, lastTold: s?.told.length ? Math.max(...s.told) : null, downSince: s?.down?.since ?? null };
}
