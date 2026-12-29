import os from "os";
import { peerFetch } from "./peer";
import { claudePageOk } from "./claudeSignInRules";

/**
 * Rule 256: Claude Code signed in again on any machine of this network, from the browser that shows this page (a phone
 * too). That machine's own Claude Code makes the sign-in and waits; its page's address comes here for the browser, and
 * the code Claude shows after the owner approved goes back. Both live for minutes, are worth nothing without the half
 * that machine's Claude Code keeps, and are never stored or logged. The approval is the owner's, at Claude.
 */

const PATH = "/peer/claude-signin";
const isMe = (host: string) => host.toLowerCase() === os.hostname().toLowerCase();

/** Claude's page of the sign-in that waits on `host`, or null. Told by that machine; checked again here. */
export async function claudePageOn(host: string): Promise<string | null> {
  if (isMe(host)) return (await import("./claudeSignIn")).waitingClaudePage();
  return claudePageOk((await peerFetch<{ url?: string }>(host, PATH, { force: true, timeoutMs: 10_000 }))?.url);
}

/** Start it there and wait for the page (Claude Code takes a few seconds to print it). */
export async function askClaudeSignIn(host: string, label: string): Promise<{ open: string; job: { id: string; status: string } }> {
  const { startJob, listJobs } = await import("./sessionActions");
  const job = await startJob({ mode: "setup", host, setupAction: "claude-signin", setupTarget: "claude/code" });
  if (job.status === "error") throw new Error(job.error ?? "It couldn't be sent.");
  let why = "";
  for (const until = Date.now() + 60_000; Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 1_000));
    const open = await claudePageOn(host).catch((e: Error) => ((why = e.message), null));
    if (open) return { open, job: { id: job.id, status: job.status } };
    const now = (await listJobs()).find((j) => j.id === job.id);
    if (now?.status === "error") throw new Error(now.error ?? "Claude Code there couldn't start the sign-in.");
  }
  await stopClaudeSignIn(host).catch(() => {});
  throw new Error(`Claude Code on ${label} didn't give Claude's page within a minute${why ? ` (${why.slice(0, 160)})` : ""}. Try again in a moment.`);
}

export async function sendClaudeCode(host: string, code: string): Promise<{ ok: boolean; say: string }> {
  if (isMe(host)) return (await import("./claudeSignIn")).giveClaudeCode(code);
  return peerFetch(host, PATH, { body: { code }, force: true, timeoutMs: 45_000 });
}

export async function stopClaudeSignIn(host: string): Promise<void> {
  if (isMe(host)) return (await import("./claudeSignIn")).dropClaudeSignIn();
  await peerFetch(host, PATH, { body: { drop: true }, force: true, timeoutMs: 10_000 });
}
