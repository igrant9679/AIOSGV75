import os from "os";
import { PeerUnavailable, peerFetch } from "@/lib/peer";
import { readThreadImage } from "@/lib/sessionThread";
import { SESSION_KEY_RE } from "@/lib/sessionTools";

export const dynamic = "force-dynamic";

/** 6 MB of picture, in base64 */
const FRONT_MAX_B64 = Math.ceil((6 * 1024 * 1024 * 4) / 3);

/**
 * GET ?key=<session>&ref=<line.block[.part]>[&host=<machine>]  → one picture from a session's thread (rule 77):
 * a screenshot a tool returned, an image Claude read, or one the owner pasted. Read from the session file on the
 * machine that owns it (another machine: over the LAN only). Through the web front too since rule 136, up to 6 MB a
 * picture (the relay carries it in pieces; a bigger one says so instead).
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const key = q.get("key") ?? "";
  const ref = q.get("ref") ?? "";
  const host = q.get("host") ?? "";
  if (!SESSION_KEY_RE.test(key) || !/^\d{1,9}\.\d{1,4}(\.\d{1,4})?$/.test(ref) || (host && !/^[\w.-]{1,64}$/.test(host))) return Response.json({ error: "bad request" }, { status: 400 });
  try {
    const img =
      host && host.toLowerCase() !== os.hostname().toLowerCase()
        ? ((await peerFetch(host, `/peer/image?key=${encodeURIComponent(key)}&ref=${encodeURIComponent(ref)}`, { timeoutMs: 15_000 })) as { mediaType: string; data: string })
        : await readThreadImage(key, ref);
    if (!img?.data) return Response.json({ error: "That picture isn't in the session any more." }, { status: 404 });
    if (req.headers.get("x-mc-web-front") === "1" && img.data.length > FRONT_MAX_B64) return Response.json({ error: "That picture is too big to send through the web front. Open it on the machine." }, { status: 413 });
    const mediaType = /^image\/(png|jpeg|webp|gif)$/.test(img.mediaType) ? img.mediaType : "image/png";
    // a reference never changes what it points at (the session file only grows), so the browser may keep it
    return new Response(Buffer.from(img.data, "base64"), { headers: { "Content-Type": mediaType, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof PeerUnavailable ? 503 : 502 });
  }
}
