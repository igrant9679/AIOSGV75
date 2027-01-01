/** nobody waits longer than this for a note: a request that never ends would hold up every save after it */
const PATIENCE_MS = 30_000;

/** The answer of a request as it is, or why there is none, in the words the server gave for it. `status` when a server answered. */
export async function askFor<T>(url: string, init?: RequestInit, patience = PATIENCE_MS): Promise<{ data?: T; why?: string; status?: number }> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), patience);
  try {
    // the page is on its way out: a small save still arrives (a browser takes no more than 64 KB for that)
    const leaving = typeof init?.body === "string" && document.visibilityState === "hidden" && new Blob([init.body]).size < 60_000;
    const res = await fetch(url, { ...init, signal: stop.signal, ...(leaving ? { keepalive: true } : {}) });
    const j = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (stop.signal.aborted) return { why: "Daedalus took too long to answer. Try again in a moment." };
    const status = res.status;
    if (res.ok && j) return { data: j, status };
    // this page is newer than the machine that answers: machines update minutes apart
    if (status === 405) return { why: "The machine that answers still runs an older version and can't do this yet. It works once that machine is updated.", status };
    return { why: j?.error || "Daedalus didn't answer as it should. Try again in a moment.", status };
  } catch {
    return { why: stop.signal.aborted ? "Daedalus took too long to answer. Try again in a moment." : "Daedalus isn't answering just now. Try again in a moment." };
  } finally {
    clearTimeout(timer);
  }
}

/** Takes something away, and gives back why that didn't work, in the server's words; nothing when it is gone. For RemoveButton (rule 360). */
export const takeAway = async (url: string): Promise<string | undefined> => (await askFor(url, { method: "DELETE" })).why;

/** For what a page asks only once: again after 5, 10, 20… and then every 60 seconds, until there is an answer. Gives back how to stop. */
export function untilAnswered(ask: () => Promise<boolean>): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  const go = async (wait: number): Promise<void> => {
    if ((await ask().catch(() => false)) || gone) return;
    timer = setTimeout(() => void go(Math.min(wait * 2, 60_000)), wait);
  };
  void go(5_000);
  return () => {
    gone = true;
    clearTimeout(timer);
  };
}
