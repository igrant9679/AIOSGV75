import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { DOOR_RESUME_RE, changeDoorSetting, cleanDoorSetting, doorCard, doorPrompt, pickFrontDoor, type DoorMachine, type DoorSetting, type FrontDoor } from "./frontDoorRules";
import { replaceFile, replaceFileSync } from "./safeWrite";

/**
 * The front door (rule 165): the ONE Hermes Bot that answers the Hub, for the whole network. The choice is a vault
 * file (Agentic OS/Cluster/front-door.json: a machine's name, a Bot's name, how hard it thinks and which model, nothing else) so
 * every machine and the web front agree. Unset = picked by itself: the machine that hands out shared keys (the Work home, else the
 * master: always on) and its Bot that has Daedalus's door connected. The rules are pure: lib/frontDoorRules.ts.
 */
const file = () => path.join(vaultInfo().base, "Cluster", "front-door.json");

export function readDoorSetting(): DoorSetting {
  try {
    return cleanDoorSetting(JSON.parse(fs.readFileSync(file(), "utf8")));
  } catch {
    return {};
  }
}

/** Save the owner's choice (changeDoorSetting says what a change leaves alone). */
export async function writeDoorSetting(v: unknown, by: string): Promise<DoorSetting> {
  const s = changeDoorSetting(readDoorSetting(), v);
  if (!s) throw Object.assign(new Error("That isn't a thinking effort or a model for the Hub."), { status: 400 });
  const f = file();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify({ ...s, at: Date.now(), by: by.replace(/[^\w .-]/g, "").slice(0, 60) }, null, 2));
  return s;
}

/** This network's machines as the rules need them: this one from its own Hermes, the others from their summaries. */
async function doorMachines(): Promise<DoorMachine[]> {
  const [{ hermesBots }, { mergeRemoteSessions }, { readConfig }] = await Promise.all([import("./hermesBots"), import("./sessionShare"), import("./cluster")]);
  const cfg = await readConfig().catch(() => null);
  const { remote } = await mergeRemoteSessions([]);
  const mine = (() => {
    try {
      return hermesBots();
    } catch {
      return [];
    }
  })();
  return [
    { host: os.hostname(), label: cfg?.label || os.hostname(), online: true, bots: mine },
    ...remote.map((m) => ({ host: m.host, label: m.label, online: !m.stale && m.acceptsReplies !== "off", bots: m.hermesBots })),
  ];
}

export async function frontDoor(): Promise<FrontDoor> {
  const { keyHome } = await import("./keyHome");
  const [home, machines, st] = await Promise.all([keyHome().catch(() => null), doorMachines(), import("./cluster").then((c) => c.clusterStatus()).catch(() => null)]);
  // the standby, when the usual machine can't answer: the master first, then the backups
  const standby = [(st as { master?: string | null } | null)?.master, ...(st?.nodes ?? []).filter((n) => (n as { role?: string }).role === "backup").map((n) => n.host)];
  return pickFrontDoor({ setting: readDoorSetting(), home: home?.host ?? null, machines, standby });
}

const TALK = path.join(process.cwd(), "data", "front-door-talk.json");
/** a channel's conversation carries on in one Hermes session for this long after its last answer */
const TALK_MS = 60 * 60_000;

type Talk = Record<string, { sid: string; at: number; host: string; bot: string }>;
const readTalk = (): Talk => {
  try {
    const j = JSON.parse(fs.readFileSync(TALK, "utf8"));
    return j && typeof j === "object" ? (j as Talk) : {};
  } catch {
    return {};
  }
};
const writeTalk = (t: Talk) => {
  try {
    fs.mkdirSync(path.dirname(TALK), { recursive: true });
    replaceFileSync(TALK, JSON.stringify(t, null, 2));
  } catch {
    /* the next message starts a new Hermes session */
  }
};

export type DoorAnswer = { ok: true; say: string; by: string; secs: number; job: string; card?: { id: string; text: string } } | { ok: false; why: string };

/**
 * Hand one message to the front door and wait for its answer (rule 165): for a caller that can't follow a job
 * itself, such as Talos on Telegram (POST /api/talos op "hermes"). The Hub does the same from the page, with a
 * running timer. `channel` names where it came from (Flow's origin) and keeps that channel's conversation in one
 * Hermes session for an hour. Never throws: when Hermes can't answer, the caller answers the old way.
 */
export async function askFrontDoor(text: string, o: { channel: string; waitMs?: number }): Promise<DoorAnswer> {
  const q = text.trim();
  if (!q) return { ok: false, why: "Empty message." };
  try {
    const door = await frontDoor();
    if (!door.ready || !door.host) return { ok: false, why: door.why ?? "The front door isn't ready." };
    const by = `${door.name ?? "Hermes"} on ${door.label ?? door.host}`;
    const channel = /^[a-z-]{2,20}$/.test(o.channel) ? o.channel : "talos";
    const bot = door.bot ?? "default";
    const talk = readTalk();
    const last = talk[channel];
    const resume = last && last.host === door.host && last.bot === bot && Date.now() - last.at < TALK_MS && DOOR_RESUME_RE.test(last.sid) ? last.sid : undefined;
    const { startJob, listJobs } = await import("./sessionActions");
    const started = Date.now();
    const job = await startJob({ mode: "new", host: door.host, folder: "~", tool: "hermes", bot: bot === "default" ? undefined : bot, door: true, resume, access: "answer", prompt: doorPrompt(q, { first: !resume }), origin: channel === "telegram" ? "talos" : channel, dispatch: `Answered by Hermes (front door), asked from ${channel}` });
    if (job.status === "error") return { ok: false, why: String(job.error ?? "It couldn't be started.") };
    const waitMs = Math.min(10 * 60_000, Math.max(20_000, o.waitMs ?? 4 * 60_000));
    while (Date.now() - started < waitMs) {
      await new Promise((r) => setTimeout(r, Date.now() - started < 30_000 ? 700 : 2000)); // rule 203: most answers come in seconds
      const cur = (await listJobs()).find((j) => j.id === job.id);
      if (!cur) continue;
      if (cur.status === "done" && cur.reply) {
        const sid = String(cur.resultKey ?? "").match(/^hermes:(.+)$/)?.[1];
        if (sid && DOOR_RESUME_RE.test(sid)) writeTalk({ ...readTalk(), [channel]: { sid, at: Date.now(), host: door.host, bot } });
        // a change that needs the owner's yes: Hermes made a card on its own machine. When that is this machine, hand it on.
        let card: { id: string; text: string } | undefined;
        if (door.host === os.hostname()) {
          try {
            const { recentCards, cardText } = await import("./talos");
            const c = doorCard(await recentCards(), started, Date.now());
            if (c) card = { id: c.id, text: cardText(c) };
          } catch {
            /* the answer still says what Hermes asked for */
          }
        }
        return { ok: true, say: cur.reply, by, secs: Math.round((Date.now() - started) / 1000), job: job.id, ...(card ? { card } : {}) };
      }
      if (["done", "error", "expired"].includes(cur.status)) {
        // a session Hermes no longer has must not block the next message
        if (resume) {
          const t = readTalk();
          delete t[channel];
          writeTalk(t);
        }
        return { ok: false, why: String(cur.error ?? "Hermes finished without an answer.") };
      }
    }
    return { ok: false, why: `${by} hasn't answered in ${waitMs < 120_000 ? `${Math.round(waitMs / 1000)} seconds` : `${Math.round(waitMs / 60_000)} minutes`} (its run carries on; Flow shows it).` };
  } catch (e) {
    return { ok: false, why: (e as Error).message };
  }
}
