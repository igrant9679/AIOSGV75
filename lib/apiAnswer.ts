/**
 * Reading an API answer in a page, when the machine that answers may be on older code (pure, client-safe;
 * scripts/test-api-answer.mjs).
 *
 * While Legion7 was behind on updates, Email and Watcher showed `SyntaxError: Unexpected token '<', "<!DOCTYPE "...
 * is not valid JSON` (2026-12-11). The routes already said "update it" when THEY asked an older agents' home, but here
 * the machine answering the PAGE had no such route at all (on the web front the master answers, and it was the one
 * behind): Next answered with its whole "not found" page, and `r.json()` failed on it before any of our words ran.
 * So a page reads the text first and judges it here.
 */
export function answerFrom(status: number, text: string, what: string): Record<string, unknown> {
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON: judged below */
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const o = data as Record<string, unknown>;
    return status >= 400 && typeof o.error !== "string" ? { ...o, error: `failed (${status})` } : o;
  }
  const page = /<!DOCTYPE|<html/i.test(text);
  if (status === 404) return { error: `The machine answering this page runs an older version of Daedalus without ${what}: update it in Fleet → Versions, then reload.` };
  if (page || status >= 500) return { error: `No usable answer came back (${status}${page ? ", a web page instead of data" : ""}). If a machine is updating, try again in a few minutes.` };
  if (status >= 400) return { error: (text.trim() || `failed (${status})`).slice(0, 300) };
  return { error: "The answer wasn't data this page can read. Reload the page." };
}

/** fetch + `answerFrom`; a network failure becomes an error answer too, never a thrown one. */
export async function readAnswer(r: Response | Promise<Response>, what: string): Promise<Record<string, unknown>> {
  try {
    const res = await r;
    return answerFrom(res.status, await res.text(), what);
  } catch (e) {
    return { error: `No answer: ${(e as Error)?.message ?? String(e)}` };
  }
}
