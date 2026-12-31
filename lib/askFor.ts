/** nobody waits longer than this for a note: a request that never ends would hold up every save after it */
const PATIENCE_MS = 30_000;

/** The answer of a request as it is, or why there is none, in the words the server gave for it. */
export async function askFor<T>(url: string, init?: RequestInit, patience = PATIENCE_MS): Promise<{ data?: T; why?: string }> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), patience);
  try {
    // the page is on its way out: a small save still arrives (a browser takes no more than 64 KB for that)
    const leaving = typeof init?.body === "string" && document.visibilityState === "hidden" && new Blob([init.body]).size < 60_000;
    const res = await fetch(url, { ...init, signal: stop.signal, ...(leaving ? { keepalive: true } : {}) });
    const j = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (stop.signal.aborted) return { why: "Daedalus took too long to answer. Try again in a moment." };
    if (res.ok && j) return { data: j };
    return { why: j?.error || "Daedalus didn't answer as it should. Try again in a moment." };
  } catch {
    return { why: stop.signal.aborted ? "Daedalus took too long to answer. Try again in a moment." : "Daedalus isn't answering just now. Try again in a moment." };
  } finally {
    clearTimeout(timer);
  }
}
