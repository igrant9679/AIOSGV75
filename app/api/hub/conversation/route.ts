import { readConfig } from "@/lib/cluster";
import { sessionsSnapshot } from "@/lib/sessions";
import { mergeRemoteSessions, readRemoteSessions } from "@/lib/sessionShare";
import { conversationFor } from "@/lib/sessionDigest";
import { SESSION_KEY_RE } from "@/lib/sessionTools";

export const dynamic = "force-dynamic";

/**
 * GET ?key=claude:<id> — a session's conversation (your messages + replies,
 * no tool output, secrets redacted) as Markdown. Built live when the session
 * is on this machine; read from the vault digest when it's on another one; from
 * that machine's nightly backup when there is no digest (it is off, or doesn't
 * share conversations). Sessions only in a machine's session record are found too.
 * &find=<words>: only the messages that have them ("Dec 14" is a day), each with the one after it, searched in the WHOLE
 * conversation on the machine that has it → also { found: { messages, of } } (rule 233). Without it a long conversation is
 * its opening and its newest messages.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const key = q.get("key") ?? "";
  const find = (q.get("find") ?? "").trim().slice(0, 300) || undefined;
  if (!SESSION_KEY_RE.test(key)) return Response.json({ error: "bad key" }, { status: 400 });
  try {
    const snap = await sessionsSnapshot();
    const { sessions } = await mergeRemoteSessions(snap.sessions);
    let s = sessions.find((x) => x.key === key);
    let fromRecord: string | undefined;
    if (!s) {
      // older than a machine's newest 500, gone from its disk, or its machine is off: its session record (rule 66)
      const { readAllIndexes } = await import("@/lib/sessionIndex");
      for (const idx of await readAllIndexes().catch(() => [])) {
        const r = idx.rows[key];
        if (!r) continue;
        s = { key: r.key, id: r.id, tool: r.tool, title: r.title, project: r.project, folder: r.folder, cwd: r.folder ?? "", host: idx.host, startedAt: r.startedAt, updatedAt: r.updatedAt, userTurns: r.userTurns, status: "ended" } as unknown as typeof sessions[number];
        fromRecord = idx.label;
        break;
      }
    }
    if (!s) return Response.json({ error: "session not found" }, { status: 404 });
    const cfg = await readConfig().catch(() => null);
    const remote = s.host === snap.host ? null : (await readRemoteSessions()).find((f) => f.host === s!.host);
    const label = fromRecord ?? remote?.label ?? (s.host === snap.host ? cfg?.label || s.host : s.host);
    if (find && s.host !== snap.host && q.get("local") !== "1") {
      // its own machine has all of it; what the vault holds is the opening and the end
      const { peerFetch } = await import("@/lib/peer");
      const there = `/api/hub/conversation?key=${encodeURIComponent(key)}&find=${encodeURIComponent(find)}&local=1`;
      const r = await peerFetch<{ markdown?: unknown; found?: unknown }>(s.host, `/peer/talos-get?path=${encodeURIComponent(there)}`, { timeoutMs: 45_000 }).catch(() => null);
      if (r && typeof r.markdown === "string" && r.found) return Response.json({ markdown: r.markdown, source: "machine", machine: label, found: r.found });
    }
    const conv = await conversationFor(s, label, find);
    if (!conv) {
      return Response.json(
        { error: `No conversation shared yet — ${label} publishes conversations every 5 minutes when sharing is on there.` },
        { status: 404 },
      );
    }
    // the UI shows its own header; drop the note's frontmatter
    return Response.json({ markdown: conv.markdown.replace(/^---[\s\S]*?\n---\n+/, ""), source: conv.source, machine: label, ...(conv.found ? { found: conv.found } : {}) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
