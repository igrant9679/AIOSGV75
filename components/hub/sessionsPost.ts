import type { SessionJob } from "@/lib/sessionActions";

/** Ask for something to be done with a session: /api/hub/sessions. */
export async function sessionsPost(body: object): Promise<{ ok?: boolean; error?: string; message?: string; job?: SessionJob }> {
  try {
    const r = await fetch("/api/hub/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { error: (e as Error).message };
  }
}
