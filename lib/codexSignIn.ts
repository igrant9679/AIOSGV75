import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { cleanEnv } from "./runners";
import { replaceFile } from "./safeWrite";
import { accountShown } from "./signInRules";
import { CODEX_SIGNIN_MINUTES, codexAnswer, codexOutNow, codexOutcome, codexPage, codexTarget, nextCodex, timeToProve, type CodexAnswer, type CodexLimits, type CodexMemory, type CodexPage } from "./codexSignInRules";

/**
 * Rule 267: Codex's sign-in on this machine: really tried (`proveCodex`, for Health), and signed in again from any browser
 * (setup action "codex-signin"). Both talk to Codex's own app-server, over its standard input and output; Codex keeps the
 * sign-in, and Daedalus never opens its file. The code the owner enters at OpenAI lives in memory for these minutes only:
 * never in the job, a log or the vault. Pure parts, and why it is done this way: lib/codexSignInRules.ts.
 */

const FILE = path.join(process.cwd(), "data", "codex-signin.json");
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
/** When Codex's sign-in file last changed; 0 = there is none. */
const signInFileAt = (): number => {
  try {
    return fs.statSync(path.join(codexHome(), "auth.json")).mtimeMs;
  } catch {
    return 0;
  }
};

/** How to start Codex: the tests give a stand-in. */
interface Use {
  bin?: string;
  pre?: string[];
  file?: string;
}
interface Server {
  ask: (method: string, params?: unknown, ms?: number) => Promise<unknown>;
  /** the first message of this kind that `is` says yes to; null when Codex ended first */
  told: (method: string, is: (params: Record<string, unknown>) => boolean) => Promise<Record<string, unknown> | null>;
  end: () => void;
}

/** Codex's app-server for one conversation: a line of JSON each way. It ends by itself once its input is closed. */
function codexServer(use: Use = {}): Server {
  const bin = use.bin ?? "codex";
  // an npm install is a .cmd: only cmd.exe runs those. The arguments are fixed words.
  const shell = process.platform === "win32" && !/\.exe$/i.test(bin);
  const child = spawn(shell && /\s/.test(bin) ? `"${bin}"` : bin, [...(use.pre ?? []), "app-server"], { shell, cwd: os.homedir(), env: cleanEnv(), windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const open = new Map<number, { yes: (v: unknown) => void; no: (e: Error) => void }>();
  const waits: { method: string; is: (p: Record<string, unknown>) => boolean; yes: (p: Record<string, unknown> | null) => void }[] = [];
  const heard: { method: string; params: Record<string, unknown> }[] = [];
  let n = 0;
  let over = false;
  let buf = "";
  const send = (o: object) => {
    if (child.stdin?.writable) child.stdin.write(`${JSON.stringify(o)}\n`);
  };
  const finish = (why: string) => {
    if (over) return;
    over = true;
    for (const w of open.values()) w.no(new Error(why));
    open.clear();
    for (const w of waits.splice(0)) w.yes(null);
  };
  child.stdin?.on("error", () => {});
  child.on("error", (e) => finish(e.message));
  child.on("close", () => finish("Codex ended without an answer"));
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (d: string) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let j: { id?: unknown; result?: unknown; error?: { message?: unknown }; method?: unknown; params?: unknown };
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof j.id === "number" && typeof j.method !== "string") {
        const w = open.get(j.id);
        open.delete(j.id);
        if (j.error) w?.no(new Error(String(j.error.message ?? "refused")));
        else w?.yes(j.result);
      } else if (typeof j.method === "string") {
        const params = (j.params ?? {}) as Record<string, unknown>;
        const at = waits.findIndex((w) => w.method === j.method && w.is(params));
        if (at >= 0) waits.splice(at, 1)[0].yes(params);
        else if (heard.length < 200) heard.push({ method: j.method, params });
      }
    }
  });
  const ask: Server["ask"] = (method, params, ms = 25_000) =>
    new Promise((yes, no) => {
      if (over) return no(new Error("Codex ended without an answer"));
      const id = ++n;
      const timer = setTimeout(() => (open.delete(id), no(new Error("Codex took too long to answer"))), ms);
      open.set(id, { yes: (v) => (clearTimeout(timer), yes(v)), no: (e) => (clearTimeout(timer), no(e)) });
      send({ id, method, ...(params === undefined ? {} : { params }) });
    });
  const ready = ask("initialize", { clientInfo: { name: "daedalus", title: "Daedalus", version: "1" } }).then((v) => (send({ method: "initialized" }), v));
  ready.catch(() => {});
  return {
    ask: async (method, params, ms) => (await ready, ask(method, params, ms)),
    told: (method, is) => {
      const i = heard.findIndex((h) => h.method === method && is(h.params));
      if (i >= 0) return Promise.resolve(heard.splice(i, 1)[0].params);
      return over ? Promise.resolve(null) : new Promise((yes) => waits.push({ method, is, yes }));
    },
    end: () => {
      child.stdin?.end();
      const late = setTimeout(() => void import("./sessionActions").then((m) => m.killTree(child.pid)).catch(() => child.kill()), 4_000);
      late.unref?.();
      child.on("close", () => clearTimeout(late));
    },
  };
}

// ─── does it work? ───

/** One question to OpenAI with this machine's Codex sign-in. It uses nothing of the plan. */
async function askLimits(use: Use): Promise<CodexAnswer> {
  const s = codexServer(use);
  try {
    return codexAnswer({ result: await s.ask("account/rateLimits/read") }, Date.now());
  } catch (e) {
    return codexAnswer({ error: (e as Error).message }, Date.now());
  } finally {
    s.end();
  }
}

export function readCodexMemory(file = FILE): CodexMemory | null {
  try {
    const m = JSON.parse(fs.readFileSync(file, "utf8")) as CodexMemory;
    return m && ["ok", "failing", "out", "never"].includes(m.state) && typeof m.at === "number" && typeof m.fileAt === "number" ? m : null;
  } catch {
    return null;
  }
}

const held = globalThis as { __mcCodexSignIn?: Run; __mcCodexProof?: Promise<CodexMemory | null> };

/**
 * How this machine's Codex sign-in stands. `signedIn`: what `codex login status` says, which only means there is a file.
 * Kept in data/codex-signin.json and asked again twice a day, at once when that file changed, and hourly while it fails.
 */
export function proveCodex(o: { signedIn: boolean; fresh?: boolean }, use: Use = {}): Promise<CodexMemory | null> {
  const going = held.__mcCodexProof;
  if (going && !o.fresh) return going;
  const p = (async () => {
    await going?.catch(() => {});
    const file = use.file ?? FILE;
    const prev = readCodexMemory(file);
    if (held.__mcCodexSignIn) return prev; // the owner is at it: its end looks for itself
    const save = async (m: CodexMemory | null) => {
      if (m && JSON.stringify(m) !== JSON.stringify(prev)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await replaceFile(file, JSON.stringify(m)).catch(() => {});
      }
      return m;
    };
    if (!o.signedIn) return save(nextCodex(prev, { signedIn: false, before: fs.existsSync(path.join(codexHome(), "sessions")), fileAt: signInFileAt() }, Date.now()));
    if (!timeToProve(prev, signInFileAt(), Date.now(), Boolean(o.fresh))) return prev;
    let answer = await askLimits(use);
    if (answer.kind === "no") {
      // another Codex here may just have renewed it: only a second no counts
      await new Promise((r) => setTimeout(r, use.bin ? 50 : 3_000));
      answer = await askLimits(use);
    }
    return save(nextCodex(prev, { signedIn: true, answer, account: await fingerprint(answer), fileAt: signInFileAt() }, Date.now()));
  })().finally(() => {
    if (held.__mcCodexProof === p) held.__mcCodexProof = undefined;
  });
  held.__mcCodexProof = p;
  return p;
}
async function fingerprint(a?: CodexAnswer): Promise<string | undefined> {
  return a?.kind === "yes" && a.accountId ? (await import("./sessions")).accountFingerprint("codex", a.accountId) : undefined;
}
/** What the owner calls that account (Connections), never an address. */
export async function codexAccountName(account?: string): Promise<string | undefined> {
  return account ? accountShown((await import("./connections")).readAccountNames()[`codex:${account}`]) : undefined;
}

/** No Codex work here meanwhile (its meter says so to every machine): the sign-in failed, and nobody signed in since. */
export const codexSignedOut = (): "out" | "failing" | undefined => codexOutNow(readCodexMemory(), signInFileAt());
/** What OpenAI last said about the plan's limits here: newer than Codex's own sessions when nobody used it lately. */
export const codexLimits = (): CodexLimits | undefined => readCodexMemory()?.limits;

// ─── signing in, when the owner asks for it ───

interface Run {
  page?: CodexPage;
  stop: (why: "again" | "time" | "cancel") => void;
  done: Promise<{ ok: boolean; say: string }>;
}

/** Setup action "codex-signin", on the machine itself. Returns what happened, in words, or throws them. */
export async function runCodexSignIn(target: string, label: string, tell: (text: string) => void = () => {}, use: Use = {}): Promise<string> {
  if (!codexTarget(target)) throw new Error("bad setup change");
  held.__mcCodexSignIn?.stop("again");
  await held.__mcCodexSignIn?.done.catch(() => {});
  const was = readCodexMemory(use.file)?.account;
  let stopped: "again" | "time" | "cancel" | undefined;
  let end = () => {};
  const run: Run = {
    stop: (why) => {
      stopped ??= why;
      end();
    },
    done: Promise.resolve({ ok: false, say: "" }),
  };
  held.__mcCodexSignIn = run;
  const timer = setTimeout(() => run.stop("time"), CODEX_SIGNIN_MINUTES * 60_000);
  run.done = (async () => {
    tell("Asking Codex there for a code…");
    const s = codexServer(use);
    let login = "";
    end = () => void (login ? s.ask("account/login/cancel", { loginId: login }, 3_000).catch(() => {}) : Promise.resolve()).finally(s.end);
    if (stopped) end();
    let success = false;
    let error: string | undefined;
    try {
      const r = (await s.ask("account/login/start", { type: "chatgptDeviceCode" })) as { loginId?: unknown };
      const page = codexPage(r);
      if (!page || typeof r.loginId !== "string") throw new Error("Codex didn't give OpenAI's page and a code");
      login = r.loginId;
      run.page = page;
      if (stopped) end();
      tell("Waiting for you: enter the code on OpenAI's page.");
      const told = await s.told("account/login/completed", (p) => p.loginId === login);
      success = told?.success === true;
      error = told ? (typeof told.error === "string" ? told.error : undefined) : "Codex ended before the sign-in was finished";
    } catch (e) {
      const m = (e as Error).message;
      error = /unknown variant|unrecognized subcommand|unexpected argument/i.test(m) ? "Codex there is too old for this. Update it under Versions, then try again" : m;
    } finally {
      run.page = undefined;
      s.end();
    }
    if (!success) return codexOutcome({ machine: label, stopped, success, error });
    tell("OpenAI said yes. Trying it…");
    const answer = await askLimits(use);
    const account = await fingerprint(answer);
    return codexOutcome({ machine: label, success, answer, before: { account: was, name: await codexAccountName(was) }, after: { account, name: await codexAccountName(account) } });
  })().finally(() => clearTimeout(timer));
  const r = await run.done.finally(() => {
    if (held.__mcCodexSignIn === run) held.__mcCodexSignIn = undefined;
  });
  // Health looks again at once and tells the others, so the card goes and work comes back here without waiting
  if (!stopped && !use.bin) void import("./claudeSignIn").then((m) => m.saySo()).catch(() => {});
  if (!r.ok && !stopped) throw new Error(r.say);
  return r.say;
}

/** OpenAI's page and the code of the sign-in that waits here, for the browser that asked. */
export const waitingCodexPage = (): CodexPage | null => held.__mcCodexSignIn?.page ?? null;
export function dropCodexSignIn(): void {
  held.__mcCodexSignIn?.stop("cancel");
}

// ─── from the browser, on any machine of this network ───

const PATH = "/peer/codex-signin";
const isMe = (host: string) => host.toLowerCase() === os.hostname().toLowerCase();

export async function codexPageOn(host: string): Promise<CodexPage | null> {
  if (isMe(host)) return waitingCodexPage();
  const { peerFetch } = await import("./peer");
  return codexPage(await peerFetch(host, PATH, { force: true, timeoutMs: 10_000 }));
}
export async function stopCodexSignIn(host: string): Promise<void> {
  if (isMe(host)) return dropCodexSignIn();
  const { peerFetch } = await import("./peer");
  await peerFetch(host, PATH, { body: { drop: true }, force: true, timeoutMs: 10_000 });
}
/** Start it there and wait for the code (Codex asks OpenAI for one: a second or two). */
export async function askCodexSignIn(host: string, label: string): Promise<{ enter: CodexPage; job: { id: string; status: string } }> {
  const { startJob, listJobs } = await import("./sessionActions");
  const job = await startJob({ mode: "setup", host, setupAction: "codex-signin", setupTarget: "codex" });
  if (job.status === "error") throw new Error(job.error ?? "It couldn't be sent.");
  let why = "";
  for (const until = Date.now() + 60_000; Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 1_000));
    const enter = await codexPageOn(host).catch((e: Error) => ((why = e.message), null));
    if (enter) return { enter, job: { id: job.id, status: job.status } };
    const now = (await listJobs()).find((j) => j.id === job.id);
    if (now?.status === "error") throw new Error(now.error ?? "Codex there couldn't start the sign-in.");
  }
  await stopCodexSignIn(host).catch(() => {});
  throw new Error(`Codex on ${label} didn't give a code within a minute${why ? ` (${why.slice(0, 160)})` : ""}. Try again in a moment.`);
}
