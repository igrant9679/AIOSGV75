/**
 * A JSON answer that may take minutes (rule 106). The web front gives a machine 150 seconds to START answering
 * (front/server.mjs relay) and then waits as long as the answer keeps coming. A Hub question about past sessions
 * (Talos searching the conversations, then a model reading them) took longer, so on the owner's phone it always
 * ended "Legion7 took too long to answer" (2026-12-07) while the same question at the machine worked.
 *
 * This answers at once with the headers and a space, adds a space every 15 seconds while the work runs (JSON
 * allows whitespace before a value, so `await res.json()` reads it unchanged), then writes the result. An error
 * is `{ error }` in the body, as every caller already reads it; the status is 200 because it was sent first.
 */
const KEEP_ALIVE_MS = 15_000;

export function slowJson(work: () => Promise<unknown>): Response {
  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(ctl) {
      ctl.enqueue(enc.encode(" "));
      timer = setInterval(() => {
        try {
          ctl.enqueue(enc.encode(" "));
        } catch {
          clearInterval(timer);
        }
      }, KEEP_ALIVE_MS);
      let out: string;
      try {
        out = JSON.stringify(await work());
      } catch (e) {
        out = JSON.stringify({ error: (e as Error)?.message ?? String(e) });
      }
      clearInterval(timer);
      try {
        ctl.enqueue(enc.encode(out));
        ctl.close();
      } catch {
        /* the asker went away */
      }
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(stream, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
