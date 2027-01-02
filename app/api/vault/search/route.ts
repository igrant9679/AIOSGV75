import { searchVault } from "@/lib/vaultSearch";
import { vaultAvailable } from "@/lib/vault";

export const dynamic = "force-dynamic";

/** Folders `folder=` accepts, by plain name: what each holds. */
const FOLDERS: Record<string, string> = {
  history: "History", // web chats: ChatGPT, Claude.ai and Gemini app conversations imported from their data exports, distilled
  web: "History",
  sessions: "Sessions", // the conversation of each Claude Code / Codex / Hermes session (digests)
  notes: "Session Notes", // the notes of what each session did (rule 66)
  chats: "Chats", // chats had in Mission Control itself
  missions: "Missions",
  journal: "Journal",
};

/**
 * GET ?q=words[&folder=history|sessions|notes|chats|missions|journal][&k=8] → the best-matching passages in the shared
 * vault (BM25), each with its note's path. folder=history (or web) searches WEB CHATS: ChatGPT, Claude.ai and
 * Gemini app conversations imported from their data exports (Import page; new exports in Downloads are picked up by themselves);
 * folder=sessions searches session conversations; folder=notes the session notes. Without folder: everything.
 */
export async function GET(request: Request) {
  if (!(await vaultAvailable())) return Response.json({ error: "vault not reachable" }, { status: 503 });
  const sp = new URL(request.url).searchParams;
  const q = sp.get("q")?.trim() ?? "";
  if (!q) return Response.json({ results: [] });
  const k = Math.max(1, Math.min(20, Number(sp.get("k")) || 8));
  const folder = FOLDERS[(sp.get("folder") ?? "").toLowerCase()];
  if (!folder) return Response.json({ results: await searchVault(q.slice(0, 300), k) });
  // rank the whole vault, keep the passages from that folder (asked wide so the folder still gets k)
  const wide = await searchVault(q.slice(0, 300), 60, false);
  const results = wide.filter((p) => p.file.replace(/\\/g, "/").split("/").includes(folder)).slice(0, k);
  return Response.json({ folder, results });
}
