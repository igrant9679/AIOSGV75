import { codexOpen } from "./codexFile";
import { howToStart } from "./plainStart";
import { cleanEnv } from "./runners";
import { runQuiet } from "./runQuiet";

/**
 * Rule 361: a message to a Codex session that a program has open (its app, a terminal) goes INTO that session, like one to an open
 * session of Claude Code's (rule 59). Codex lets only one program write a session, so continuing it beside its window fails; but it
 * has a command of its own for this, `codex queue`: the window takes the message as its next turn, when the one under way is over.
 */
const G = globalThis as unknown as { __mcCodexQueue?: { at: number; can: boolean } };
/** Older versions don't know the command. Asked once an hour. */
async function canQueue(): Promise<boolean> {
  if (G.__mcCodexQueue && Date.now() - G.__mcCodexQueue.at < 3600_000) return G.__mcCodexQueue.can;
  const how = howToStart("codex", ["queue", "--help"]);
  const r = "why" in how || how.verbatim ? null : await runQuiet(how.file, how.args, { timeoutMs: 20_000, env: cleanEnv() });
  const can = Boolean(r && r.code === 0 && /--thread\b/.test(r.out) && /--message\b/.test(r.out));
  G.__mcCodexQueue = { at: Date.now(), can };
  return can;
}

/** Would its window take a message now? undefined = no window has it; false = one has it, but this Codex is too old to be told anything. */
export async function codexListens(id: string | undefined): Promise<boolean | undefined> {
  if (!id || !(await codexOpen()).open.has(id.toLowerCase())) return undefined;
  return canQueue();
}

/** Hand it over. Throws, with Codex's own words, when it wasn't taken; taken is what its exit says, whatever words it uses for it. */
export async function tellCodex(id: string, text: string, cwd?: string): Promise<void> {
  // as one word behind "=": a message may begin with a dash
  const how = howToStart("codex", ["queue", "--thread", id, `--message=${text}`], { cwd });
  if ("why" in how) throw new Error(how.why);
  if (how.verbatim) throw new Error("Codex's own program wasn't found on this computer, only a script that starts it.");
  const began = Date.now();
  const r = await runQuiet(how.file, how.args, { timeoutMs: 60_000, env: cleanEnv(), cwd });
  if (r.code === -1 && Date.now() - began > 55_000) throw new Error("Codex gave no answer within a minute, so it may have the message or not. Look into the session before you send it again.");
  if (r.code !== 0) throw new Error((r.err || r.out).split("\n").filter((l) => l.trim() && !/^WARNING:/i.test(l)).join(" ").trim().slice(-400) || "Codex didn't take the message.");
}
