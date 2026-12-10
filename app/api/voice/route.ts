import os from "os";
import { audioFrom, cleanMime } from "@/lib/voiceRules";

export const dynamic = "force-dynamic";

/**
 * Voice input (rule 135): speech to text on the owner's own machines (faster-whisper), never a speech service.
 *
 * GET                       → { here: { ok, model?, why? }, fleet: [{ host, label }] }   who can transcribe
 * POST { audio, mime }      → { text, lang?, ms, model, where }   `audio` is the recording in base64
 */
export async function GET() {
  const { voiceCapability } = await import("@/lib/voice");
  const here = await voiceCapability();
  const fleet = await import("@/lib/sessionShare")
    .then((m) => m.readRemoteSessions())
    .then((all) => all.filter((f) => f.voice === 1 && Date.now() - (f.publishedAt ?? 0) < 10 * 60_000).map((f) => ({ host: f.host, label: f.label || f.host })))
    .catch(() => []);
  return Response.json({ host: os.hostname(), here: { ok: here.ok, model: here.model, why: here.why }, fleet });
}

export async function POST(req: Request) {
  try {
    const b = (await req.json().catch(() => ({}))) as { audio?: unknown; mime?: unknown };
    const audio = audioFrom(b.audio);
    if (!audio) return Response.json({ error: "No recording came through. Try again." }, { status: 400 });
    const { transcribe } = await import("@/lib/voice");
    return Response.json(await transcribe(audio, cleanMime(b.mime)));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 500 });
  }
}
