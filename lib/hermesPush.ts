import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { exeExists } from "./exeExists";
import { hermesSwitchedOff } from "./hermesBin";
import { askAgain, cleanNote, howTo, noteText, pushListed, pushOrder, sendResult, type HermesPushRecord, type PushNoteText } from "./hermesPushRules";
import { nameHermesChat } from "./hermesChatName";
import { alertChat, hermesHome, hermesProfiles } from "./hermesSessions";
import { cleanEnv } from "./runners";
import { replaceFileSync } from "./safeWrite";

/**
 * Rule 206: an alert to the Hermes phone app, sent by the Hermes the phone is paired with, through Hermes's own
 * command (`hermes send --to push`). Every machine finds out for itself whether its Hermes can (the scheduler's
 * `hermesPushTick`), says so in its summary (`hermesPush`), and sends for the others when asked (POST
 * /peer/hermes-push). Nothing here pairs a phone or changes Hermes: that is done in the app, by the owner.
 */
const FILE = path.join(process.cwd(), "data", "hermes-push.json");
const PLUGIN = "hermes-mobile-app-connector";

function hermes(args: string[], input: string | null, ms: number): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(process.env.HERMES_BIN || "hermes", args, { shell: false, cwd: os.homedir(), env: cleanEnv(), windowsHide: true });
    } catch (e) {
      return resolve({ code: null, out: "", err: (e as Error).message });
    }
    const timer = setTimeout(() => child.kill(), ms);
    child.stdout?.on("data", (d) => (out += String(d)));
    child.stderr?.on("data", (d) => (err += String(d)));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, out, err: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });
}

export function readHermesPush(): HermesPushRecord | null {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8")) as HermesPushRecord;
    return typeof j.at === "number" && typeof j.ready === "boolean" && typeof j.sig === "string" ? j : null;
  } catch {
    return null;
  }
}
function write(r: HermesPushRecord): HermesPushRecord {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  replaceFileSync(FILE, JSON.stringify(r, null, 2));
  return r;
}

/** The profiles a phone is paired with: whether the pairing file exists and when it changed. It is never opened. */
function paired(): { name: string; at: number }[] {
  const found: { name: string; at: number }[] = [];
  for (const p of hermesProfiles()) {
    try {
      found.push({ name: p.isDefault ? "default" : p.name, at: Math.round(fs.statSync(path.join(p.home, "plugin-data", "hermes-mobile-push", "pairing.json")).mtimeMs) });
    } catch {
      /* not paired */
    }
  }
  return found;
}

/** Hermes is here with the phone app's plugin (without it there is no "push" to ask about). */
function possible(): boolean {
  if (hermesSwitchedOff() || !fs.existsSync(path.join(hermesHome(), "plugins", PLUGIN))) return false;
  const bin = (process.env.HERMES_BIN ?? "").trim();
  return !bin || !/[\\/]/.test(bin) || exeExists(bin);
}

let checking: Promise<HermesPushRecord> | null = null;
/** Ask this machine's Hermes whether it can reach a phone (Hermes takes several seconds to start). */
export function checkHermesPush(): Promise<HermesPushRecord> {
  return (checking ??= (async () => {
    const pairs = paired();
    const sig = pairs.map((p) => `${p.name}:${p.at}`).join(",");
    if (!possible()) return write({ at: Date.now(), ready: false, sig, why: "Hermes or its phone app plugin isn't installed here" });
    for (const name of pairs.length ? pairs.map((p) => p.name) : ["default"]) {
      const r = await hermes([...(name === "default" ? [] : ["-p", name]), "send", "--list", "push", "--json"], null, 60_000);
      if (pushListed(r.code, r.out)) return write({ at: Date.now(), ready: true, ...(name === "default" ? {} : { bot: name }), sig });
    }
    return write({ at: Date.now(), ready: false, sig, why: pairs.length ? "a phone was paired, but Hermes can't send to it" : "no phone is paired with Hermes here" });
  })().finally(() => {
    checking = null;
  }));
}

/** Scheduler instance, every minute: two or three file times; Hermes itself is asked only when they changed, or rarely. */
export async function hermesPushTick(): Promise<void> {
  if (!possible()) {
    if (readHermesPush()?.ready) await checkHermesPush();
    return;
  }
  const sig = paired().map((p) => `${p.name}:${p.at}`).join(",");
  if (askAgain(readHermesPush(), sig, Date.now())) await checkHermesPush();
}

let line: Promise<unknown> = Promise.resolve();
/** Send one note through THIS machine's Hermes. One at a time: each starts Hermes. */
export function sendHermesHere(note: PushNoteText): Promise<{ ok: boolean; error?: string }> {
  const run = async () => {
    const rec = readHermesPush();
    if (!rec?.ready || !possible()) return { ok: false, error: rec?.why ?? "no phone is paired with Hermes here" };
    // the text goes in on stdin, so nothing in an alert can be read as an option
    const since = Date.now();
    const r = await hermes([...(rec.bot ? ["-p", rec.bot] : []), "send", "--to", "push", "--json", "--file", "-"], noteText(note), 60_000);
    const res = sendResult(r.code, r.out, r.err);
    // rule 212: the app keeps each alert as a chat, all called "Push delivery", and only one chat can have a name
    const chat = res.ok ? alertChat(rec.bot, noteText(note), since) : null;
    if (chat) void nameHermesChat({ id: chat, profile: rec.bot, words: note.title, at: since, dated: true });
    return res;
  };
  const p = line.then(run, run);
  line = p.catch(() => {});
  return p;
}

export interface PushMachine {
  host: string;
  label: string;
  ready: boolean;
  online: boolean;
}

/** The machines of this network whose Hermes can reach a phone, the one to use first. */
export async function hermesPushMachines(): Promise<PushMachine[]> {
  const self = os.hostname();
  const { readConfig } = await import("./cluster");
  const { mergeRemoteSessions } = await import("./sessionShare");
  const [cfg, remote, door] = await Promise.all([
    readConfig().catch(() => null),
    mergeRemoteSessions([]).then((r) => r.remote).catch(() => []),
    import("./frontDoor").then((m) => m.frontDoor()).catch(() => null),
  ]);
  const all: PushMachine[] = [{ host: self, label: cfg?.label || self, ready: readHermesPush()?.ready === true, online: true }, ...remote.map((m) => ({ host: m.host, label: m.label, ready: m.hermesPush === 1, online: !m.stale }))];
  return pushOrder(all, self, door?.host);
}

/**
 * One alert to the Hermes app, through the first machine that gets it there. `tried` false = no machine's Hermes has a
 * phone. The link is this network's web front, so it opens on the phone.
 */
export async function sendHermes(n: { title: string; body: string; tag?: string; url?: string; front?: string }): Promise<{ ok: boolean; tried: boolean; detail: string; label?: string }> {
  const machines = await hermesPushMachines().catch(() => [] as PushMachine[]);
  if (!machines.length) return { ok: false, tried: false, detail: "no Hermes on this network has a phone paired" };
  let url: string | undefined;
  const page = n.front ?? n.url;
  if (page?.startsWith("/")) {
    const front = await import("./webFront").then((m) => m.frontView()).then((f) => f.url).catch(() => null);
    if (front?.startsWith("https://")) url = `${front.replace(/\/+$/, "")}${page}`;
  }
  const note = cleanNote({ ...n, url, how: howTo(n.tag) });
  if (!note) return { ok: false, tried: false, detail: "nothing to send" };
  const why: string[] = [];
  for (const m of machines.slice(0, 3)) {
    const r = m.host === os.hostname() ? await sendHermesHere(note) : await askMachine(m, note);
    if (r.ok) return { ok: true, tried: true, detail: `to the Hermes app, through ${m.label}`, label: m.label };
    why.push(`${m.label}: ${r.error ?? "not sent"}`);
  }
  return { ok: false, tried: true, detail: `the Hermes app wasn't reached (${why.join("; ")})`.slice(0, 200) };
}

async function askMachine(m: PushMachine, note: PushNoteText): Promise<{ ok: boolean; error?: string }> {
  const [{ peerFetch }, { logRemote }] = await Promise.all([import("./peer"), import("./remoteLog")]);
  const entry = { id: `hpush-${Date.now().toString(36)}`, dir: "out" as const, host: m.host, hostLabel: m.label, from: os.hostname(), kind: "check" as const, what: `Alert to the Hermes app: ${note.title}` };
  try {
    const r = await peerFetch<{ ok?: boolean; error?: string }>(m.host, "/peer/hermes-push", { method: "POST", body: { id: entry.id, note }, timeoutMs: 75_000, force: true });
    await logRemote({ ...entry, outcome: r?.ok ? "sent" : "failed", reason: r?.ok ? undefined : r?.error });
    return r?.ok ? { ok: true } : { ok: false, error: String(r?.error ?? "not sent").slice(0, 160) };
  } catch (e) {
    await logRemote({ ...entry, outcome: "failed", reason: (e as Error).message });
    return { ok: false, error: (e as Error).message.slice(0, 160) };
  }
}
