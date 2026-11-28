import { rankMachines } from "@/lib/dispatch";
import { asSessionTool } from "@/lib/sessionTools";

export const dynamic = "force-dynamic";

/** GET ?tool=claude|codex|hermes|acp&agent=<acp id>&project=&account=<fingerprint> → machines ranked for a new task (account: only machines signed in to that login). */
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  try {
    const candidates = await rankMachines({ tool: asSessionTool(u.get("tool")), agent: u.get("agent") || undefined, project: u.get("project") || undefined, account: /^[0-9a-f]{12}$/.test(u.get("account") ?? "") ? u.get("account")! : undefined });
    return Response.json({ candidates });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
