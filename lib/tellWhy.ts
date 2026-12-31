import { midUpdateError } from "./versionWatchRules";

/**
 * Rule 285: a change that is refused for a reason the app knows (`status` on the error, as lib/safeWrite.ts gives it) is told in
 * words, not as an empty 500 the page can only call "failed". Any other error stays what it was.
 */
export const tellWhy =
  <A extends unknown[]>(run: (...a: A) => Promise<Response>) =>
  async (...a: A): Promise<Response> => {
    try {
      return await run(...a);
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      // rule 327: its own code was replaced under it
      const busy = midUpdateError((e as Error | null)?.message);
      if (busy) return Response.json({ error: busy, updating: true }, { status: 503 });
      if (typeof status !== "number" || status < 400 || status > 599) throw e;
      return Response.json({ error: (e as Error).message }, { status });
    }
  };
