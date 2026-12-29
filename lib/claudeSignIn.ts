import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { cleanEnv } from "./runners";
import { CLAUDE_SIGNIN_MINUTES, claudeCode, claudeOutcome, claudePageFrom, claudePageOk, claudeTarget, type ClaudeAccount } from "./claudeSignInRules";
import { accountShown, dayWords, endsAtFrom } from "./signInRules";

/**
 * Rule 256: Claude Code's own sign-in on THIS machine, started from Daedalus. Setup action "claude-signin" runs
 * `claude auth login` here: Claude's page opens on this machine's screen, or, for "claude/code", its address goes to the
 * browser that asked and the code Claude shows there comes back (`giveClaudeCode`). The approval is the owner's, at
 * Claude; Claude Code checks the code and keeps the sign-in. The address and the code live in memory for these minutes
 * only: never in the job, a log or the vault. Pure parts: lib/claudeSignInRules.ts.
 */

interface Run {
  page?: string;
  answered?: boolean;
  write: (text: string) => void;
  stop: (why: "again" | "time" | "cancel") => void;
  done: Promise<{ ok: boolean; say: string }>;
}
// one at a time, shared by the server's two copies of this file (the pages' and the background's)
const held = globalThis as { __mcClaudeSignIn?: Run };

/** What stands in for a browser when none may open here: a program that shows nothing. */
const noBrowser = () => (process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "where.exe") : "true");

/** `claude auth login`, up to its end. Exported for the test with a stand-in for Claude Code. */
export function startClaude(code: boolean, onPage: (url: string) => void, bin: string, pre: string[] = []): { write: (t: string) => void; stop: () => void; end: Promise<{ code: number | null; out: string }> } {
  let out = "";
  let told = false;
  const env: NodeJS.ProcessEnv = { ...cleanEnv(), ...(code ? { BROWSER: noBrowser() } : {}) };
  // an npm install is a .cmd, and a bare name may be one: only cmd.exe runs those. The arguments are fixed words.
  const shell = process.platform === "win32" && !/\.exe$/i.test(bin);
  const child = spawn(shell && /\s/.test(bin) ? `"${bin}"` : bin, [...pre, "auth", "login"], { shell, cwd: os.homedir(), env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const write = (t: string) => {
    if (child.stdin?.writable) child.stdin.write(t);
  };
  child.stdin?.on("error", () => {}); // it ended while we wrote: its end says how
  let nudged = false;
  const read = (d: Buffer) => {
    if (out.length < 60_000) out += String(d);
    const p = told ? null : claudePageFrom(out);
    if (p) {
      told = true;
      onPage(p);
    }
    // it says it worked and waits for Enter: press it, and don't wait for ever
    if (!nudged && /login successful|logged in|signed in/i.test(out)) {
      nudged = true;
      setTimeout(() => write("\n"), 4_000).unref?.();
    }
  };
  child.stdout?.on("data", read);
  child.stderr?.on("data", read);
  const end = new Promise<{ code: number | null; out: string }>((resolve) => {
    child.on("error", (e) => resolve({ code: null, out: out || e.message }));
    child.on("close", (c) => resolve({ code: c, out }));
  });
  const stop = () => void import("./sessionActions").then((m) => m.killTree(child.pid)).catch(() => child.kill());
  return { write, stop, end };
}

/** Which login Claude Code has here: a fingerprint, its name and plan (never an address). */
async function accountHere(): Promise<ClaudeAccount> {
  const { claudeAccountLabel } = await import("./sessions");
  const a = await claudeAccountLabel();
  const named = a.account ? (await import("./connections")).readAccountNames()[`claude:${a.account}`] : undefined;
  const name = accountShown(named) ?? accountShown(a.label);
  return { ...(a.account ? { account: a.account } : {}), ...(name ? { name } : {}), ...(a.plan ? { plan: a.plan } : {}) };
}

function statusNow(bin: string, pre: string[] = []): Promise<{ loggedIn: boolean; endsAt?: number }> {
  return new Promise((resolve) => {
    let out = "";
    const shell = process.platform === "win32" && !/\.exe$/i.test(bin);
    const child = spawn(shell && /\s/.test(bin) ? `"${bin}"` : bin, [...pre, "auth", "status", "--json"], { shell, cwd: os.homedir(), env: cleanEnv(), windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout?.on("data", (d) => (out += String(d)));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ loggedIn: false });
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as { loggedIn?: boolean; loginExpiresAt?: unknown };
        resolve({ loggedIn: j.loggedIn === true, endsAt: endsAtFrom(j.loginExpiresAt, Date.now()) });
      } catch {
        resolve({ loggedIn: false });
      }
    });
  });
}

/** One small real task, as Daedalus runs them: "signed in" is only true when this works. */
async function tryTask(): Promise<{ proof: "yes" | "no" | "unknown"; why?: string }> {
  const [{ claudeNoTools }, { isLimitError }] = await Promise.all([import("./githubReport"), import("./fallbackPlan")]);
  const r = await claudeNoTools("Reply with the single word: ok", "haiku");
  if (!r.error && r.text.trim()) return { proof: "yes" };
  const why = (r.error || "no reply came back").slice(0, 300);
  return isLimitError(why) ? { proof: "unknown", why: "that account is at its limit" } : { proof: "no", why };
}

/** Setup action "claude-signin", on the machine itself. Returns what happened, in words, or throws them. */
export async function runClaudeSignIn(target: string, label: string, tell: (text: string) => void = () => {}, use: { bin?: string; pre?: string[]; task?: typeof tryTask } = {}): Promise<string> {
  const t = claudeTarget(target);
  if (!t) throw new Error("bad setup change");
  const bin = use.bin ?? (await import("./machineSetup")).claudeBin();
  const before = await accountHere();
  held.__mcClaudeSignIn?.stop("again");
  await held.__mcClaudeSignIn?.done.catch(() => {});
  let stopped: "again" | "time" | "cancel" | undefined;
  const run: Run = { write: () => {}, stop: () => {}, done: Promise.resolve({ ok: false, say: "" }) };
  tell("Asking Claude Code there for Claude's page…");
  const c = startClaude(
    t.code,
    (url) => {
      run.page = url;
      tell(t.code ? "Waiting for you: approve on Claude's page and paste the code it shows." : `Claude's page is open on ${label}'s screen. Approve it there within ${CLAUDE_SIGNIN_MINUTES} minutes.`);
    },
    bin,
    use.pre,
  );
  run.write = c.write;
  run.stop = (why) => {
    stopped ??= why;
    c.stop();
  };
  const timer = setTimeout(() => run.stop("time"), CLAUDE_SIGNIN_MINUTES * 60_000);
  run.done = c.end.then(async (r) => {
    clearTimeout(timer);
    run.page = undefined;
    const ended = !stopped && r.code === 0;
    if (ended) tell("Claude said yes. Trying a small task…");
    const st = ended ? await statusNow(bin, use.pre) : undefined;
    const after = st ? { ...(await accountHere()), loggedIn: st.loggedIn } : undefined;
    const proof = st?.loggedIn ? await (use.task ?? tryTask)().catch((e: Error) => ({ proof: "unknown" as const, why: e.message.slice(0, 160) })) : undefined;
    if (ended && !use.bin) void saySo();
    return claudeOutcome({ machine: label, code: r.code, out: r.out, stopped, before, after, proof, ends: st?.endsAt ? dayWords(st.endsAt) : undefined });
  });
  held.__mcClaudeSignIn = run;
  const r = await run.done;
  if (held.__mcClaudeSignIn === run) held.__mcClaudeSignIn = undefined;
  // nobody came, or the owner took it back: nothing failed, so it isn't a failure on the Board (the card still stands)
  if (!r.ok && !stopped) throw new Error(r.say);
  return r.say;
}

/** Health looks again at once and tells the others, so the card goes and work comes back here without waiting. */
async function saySo(): Promise<void> {
  await import("./health").then((m) => m.runHealthChecks({ fresh: true })).catch(() => {});
  await import("./sessionShare").then((m) => m.shareNow()).catch(() => {});
}

/** Claude's page of the sign-in that waits here, for the browser that will open it. */
export const waitingClaudePage = (): string | null => {
  const r = held.__mcClaudeSignIn;
  return r?.page && !r.answered ? claudePageOk(r.page) : null;
};

/** The code the owner pasted: handed to the Claude Code that waits, which checks it. Says how it ended. */
export async function giveClaudeCode(raw: unknown): Promise<{ ok: boolean; say: string }> {
  const r = held.__mcClaudeSignIn;
  if (!r?.page || r.answered) throw new Error('That sign-in isn\'t waiting any more. Press "Sign in again".');
  const code = claudeCode(raw);
  if (!code) throw new Error("That isn't a code from Claude's page. Copy the whole code it shows and paste it here.");
  r.answered = true;
  r.write(`${code}\n`);
  const slow = new Promise<{ ok: boolean; say: string }>((res) => setTimeout(() => res({ ok: true, say: "Claude Code has the code and is still finishing. How it ended shows here." }), 20_000).unref?.());
  return Promise.race([r.done, slow]);
}

export function dropClaudeSignIn(): void {
  held.__mcClaudeSignIn?.stop("cancel");
}

/**
 * Can Claude's tasks run here? Health's own record (data/claude-signin.json, every 10 minutes), unless Claude Code has
 * signed in or renewed since it was written. Goes into this machine's Claude meter, so no work is sent here meanwhile.
 */
export function claudeSignedOut(home = os.homedir(), data = path.join(process.cwd(), "data")): "out" | "failing" | undefined {
  try {
    const file = path.join(data, "claude-signin.json");
    const problem = (JSON.parse(fs.readFileSync(file, "utf8")) as { problem?: unknown }).problem;
    if (problem !== "out" && problem !== "failing") return undefined;
    let signedInAt = 0;
    try {
      signedInAt = fs.statSync(path.join(home, ".claude", ".credentials.json")).mtimeMs;
    } catch {
      /* no sign-in file: signed out */
    }
    return signedInAt > fs.statSync(file).mtimeMs ? undefined : problem;
  } catch {
    return undefined;
  }
}
