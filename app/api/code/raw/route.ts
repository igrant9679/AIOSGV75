import { PeerUnavailable } from "@/lib/peer";
import { rawFile } from "@/lib/rawFile";

export const dynamic = "force-dynamic";

/**
 * GET ?folder=&path=[&host=<machine>][&v=<when it was last changed>][&save=1]  → the file itself, for a browser (rule 366): a clip, a sound, a
 * PDF or a picture to play or look at, in the parts the browser asks for (Range), or any file to save (save=1). `folder` as in /api/code; a file
 * that looks like a key store is refused. To read a text file, ask /api/code?op=file instead: that answers in words.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const host = q.get("host") ?? "";
  if (host && !/^[\w.-]{1,64}$/.test(host)) return Response.json({ error: "bad machine" }, { status: 400 });
  // whoever reads Daedalus for the owner takes an answer whole, as words: a clip would only fill this server's memory
  if (req.headers.get("x-mc-origin") === "talos") return Response.json({ error: "This gives a browser the file itself. Read /api/code?op=file instead." }, { status: 400 });
  try {
    return await rawFile({ folder: q.get("folder"), path: q.get("path"), host: host || undefined }, { range: req.headers.get("range"), ifRange: req.headers.get("if-range"), ifNone: req.headers.get("if-none-match"), save: q.get("save") === "1", v: q.get("v") });
  } catch (e) {
    const off = e instanceof PeerUnavailable;
    return Response.json({ error: off ? `That machine can't be reached right now (${(e as Error).message}).` : (e as Error).message }, { status: off ? 503 : ((e as { status?: number }).status ?? 400) });
  }
}
