import crypto from "crypto";
import http from "http";
import { PeerUnavailable, peerFetch } from "./peer";
import { SIGNIN_MINUTES, googleAnswer, googlePage, type GooglePage } from "./hermesSignInRules";

/**
 * Rule 222: a Google AI Ultra sign-in for a Hermes Bot on ANOTHER machine, approved in the browser of this one.
 *
 * Hermes there makes the sign-in and waits for Google's answer at an address of its own machine (127.0.0.1:<port>).
 * The browser is here, so Google sends that answer to the same port HERE: this machine listens on it once, for that one
 * answer, and passes it over the home network (never the vault or the web front) to the machine whose Hermes is
 * waiting. The answer is worth nothing anywhere else: only the Hermes that made the sign-in holds its other half.
 * Nothing of it is stored or logged. It works only from a page opened on a machine itself (the route checks): a phone's
 * browser has no Daedalus beside it to listen.
 */

const open: Map<string, () => void> = ((globalThis as { __mcSignInListeners?: Map<string, () => void> }).__mcSignInListeners ??= new Map());

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const answerPage = (title: string, text: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;background:#0d1016;color:#e8ecf4;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:32rem;padding:2rem}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:.5rem 0;color:#a9b3c6}</style></head><body><main><h1>${esc(title)}</h1><p>${esc(text)}</p><p>You can close this tab.</p></main></body></html>`;

/**
 * Listen on the sign-in's port for Google's one answer, hand it to `pass`, and show how it ended. Resolves once it
 * listens; rejects when the port is taken here.
 */
export function listenForGoogle(page: GooglePage, pass: (a: Record<string, string>) => Promise<{ ok: boolean; say: string }>, minutes = SIGNIN_MINUTES): Promise<() => void> {
  return new Promise((resolve, reject) => {
    let used = false;
    const server = http.createServer((req, res) => {
      const reply = (status: number, title: string, text: string) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
        res.end(answerPage(title, text));
      };
      let u: URL;
      try {
        u = new URL(req.url ?? "/", `http://127.0.0.1:${page.port}`);
      } catch {
        return reply(400, "Not for this page", "Nothing was changed.");
      }
      if (req.method !== "GET" || u.pathname !== page.path) return reply(404, "Not found", "This address only takes Google's answer.");
      const given = Buffer.from(u.searchParams.get("state") ?? ""), want = Buffer.from(page.state);
      const a = given.length === want.length && crypto.timingSafeEqual(given, want) ? googleAnswer(u.searchParams, page.state) : null;
      if (!a) return reply(400, "Not the answer to this sign-in", 'Nothing was changed. Press "Sign in again" in Daedalus.');
      if (used) return reply(200, "Already passed on", "Daedalus shows how it ended.");
      used = true;
      void pass(a)
        .then((r) => reply(200, r.ok ? "Done" : "It didn't work", r.say))
        .catch((e: Error) => reply(200, "It didn't work", `${e.message} Press "Sign in again" in Daedalus.`))
        .finally(close);
    });
    const timer = setTimeout(() => close(), (minutes + 1) * 60_000);
    timer.unref?.();
    const close = () => {
      clearTimeout(timer);
      server.close();
    };
    server.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    // this machine only: nothing else on the network can reach it
    server.listen(page.port, "127.0.0.1", () => resolve(close));
  });
}

/** Ask `host` to start the sign-in, listen here for its answer, and return Google's address for the browser. */
export async function signInFromHere(host: string, bot: string, label: string): Promise<{ open: string; job: { id: string; status: string } }> {
  const lan = { lanOnly: true, force: true } as const;
  const away = `Daedalus can't reach ${label} over your home network right now, so Google's page can't answer it from here. Use "Open it on ${label}'s screen" instead.`;
  try {
    await peerFetch(host, "/peer/ping", { ...lan, timeoutMs: 5_000 });
  } catch (e) {
    throw new Error(e instanceof PeerUnavailable ? away : (e as Error).message);
  }
  const key = `${host.toLowerCase()}/${bot}`;
  open.get(key)?.();
  open.delete(key);
  const { startJob, listJobs } = await import("./sessionActions");
  const job = await startJob({ mode: "setup", host, setupAction: "hermes-signin", setupTarget: `${bot}/here` });
  if (job.status === "error") throw new Error(job.error ?? "It couldn't be sent.");
  const path = `/peer/hermes-signin?bot=${encodeURIComponent(bot)}`;
  let page: GooglePage | null = null;
  for (const until = Date.now() + 60_000; !page && Date.now() < until; ) {
    await new Promise((r) => setTimeout(r, 1_000));
    const r = await peerFetch<{ url?: string }>(host, path, { ...lan, timeoutMs: 8_000 }).catch(() => null);
    page = googlePage(r?.url);
    if (page) break;
    const now = (await listJobs()).find((j) => j.id === job.id);
    if (now?.status === "error") throw new Error(now.error ?? "Hermes there couldn't start the sign-in.");
  }
  const drop = () => peerFetch(host, path, { ...lan, body: { bot, drop: true }, timeoutMs: 8_000 }).catch(() => null);
  if (!page) {
    await drop();
    throw new Error(`Hermes on ${label} didn't give Google's page within a minute. Try again in a moment.`);
  }
  try {
    const close = await listenForGoogle(page, (answer) => peerFetch(host, path, { ...lan, body: { bot, answer }, timeoutMs: 90_000 }));
    open.set(key, close);
  } catch {
    await drop();
    throw new Error("Another program on this computer uses the port Google would answer to. Press it again: it is a different one each time.");
  }
  return { open: page.url, job: { id: job.id, status: job.status } };
}
