import { signInsElsewhere, signInsHere } from "@/lib/signIns";

export const dynamic = "force-dynamic";

/**
 * Rule 200: machines whose Claude Code sign-in can't be used ("out": signed out; "failing": says signed in, but its
 * tasks fail to sign in), from every machine's own Health report: host, label, online, problem, since, the account's
 * name (never an address), checkedAt. This network only: it is what a managing network asks for every 15 minutes to
 * put "Sign in to Claude again on <machine>" in the owner's own Inbox.
 * GET → { at, machines, codex }   `codex` (rule 267): the machines whose Codex sign-in stopped working
 * GET ?elsewhere=1 → { networks: [{ id, name, at, machines, codex }] }: the lists this network last got from the networks it
 * manages (owner only).
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    if (url.searchParams.get("elsewhere") === "1") {
      const { actorOf } = await import("@/lib/people");
      if ((await actorOf(req)).role !== "owner") return Response.json({ error: "Only the owner sees other networks." }, { status: 403 });
      return Response.json({ networks: signInsElsewhere() });
    }
    return Response.json(await signInsHere());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
