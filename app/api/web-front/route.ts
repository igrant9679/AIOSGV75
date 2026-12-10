import { connectFront, disconnectFront, frontView, newSetupCode, removePasskey, setConnector, setFrontMode, shareFront, signOutConnector } from "@/lib/webFront";

export const dynamic = "force-dynamic";

/**
 * The hosted web front (lib/webFront.ts, rule 55): this machine's own connection to it. Local only: the
 * front itself can never call this endpoint (lib/webFrontRules.ts), because it takes the front's key.
 * GET                                    → { url, hasKey, mode, passkeys[], setupPending, state } (never the key)
 * POST { action: "connect", url, key }   where the front is, and the key that lets this machine connect
 * POST { action: "disconnect" }
 * POST { action: "mode", mode }          "full" | "view" | "off": what the front may do on this machine
 * POST { action: "setup-code" }          → { code } a one-time code (15 minutes) to register a passkey in a browser
 * POST { action: "remove-passkey", id }
 * POST { action: "connector", on }      rule 142: allow or refuse the Claude connector on this machine
 * POST { action: "connector-signout" }  every Claude connection made so far stops working
 * POST { action: "share" }               pass this connection to your other machines over the LAN → { sent[], failed[] }
 */
function fromFront(req: Request): Response | null {
  return req.headers.get("x-mc-web-front") === "1" ? Response.json({ error: "This is set on the machine itself, not through the web front." }, { status: 403 }) : null;
}
export async function GET(req: Request) {
  return fromFront(req) ?? Response.json(await frontView());
}
export async function POST(req: Request) {
  const no = fromFront(req);
  if (no) return no;
  let b: { action?: string; url?: string; key?: string; mode?: string; id?: string; on?: boolean };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "connect") await connectFront(String(b.url ?? ""), String(b.key ?? ""));
    else if (b.action === "disconnect") await disconnectFront();
    else if (b.action === "mode" && (b.mode === "full" || b.mode === "view" || b.mode === "off")) await setFrontMode(b.mode);
    else if (b.action === "setup-code") return Response.json({ code: await newSetupCode(), ...(await frontView()) });
    else if (b.action === "share") return Response.json({ ...(await shareFront()), ...(await frontView()) });
    else if (b.action === "remove-passkey" && b.id) await removePasskey(b.id);
    else if (b.action === "connector") await setConnector(b.on === true);
    else if (b.action === "connector-signout") await signOutConnector();
    else return Response.json({ error: "unknown action" }, { status: 400 });
    return Response.json(await frontView());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
