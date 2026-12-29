import { ON_FRONT_RE } from "@/lib/frontLinkRules";
import { readFront } from "@/lib/webFront";

export const dynamic = "force-dynamic";

/**
 * GET ?to=/_front/env/<network>?to=<page>  → that page on this network's web front (rule 257). For a tap on another
 * network's notification in a browser on a machine: the machine knows its web front's address, so no message has to
 * name one. Anything else, or no web front here, goes to the Networks page.
 */
export async function GET(req: Request) {
  const to = new URL(req.url).searchParams.get("to") ?? "";
  const c = await readFront().catch(() => null);
  let site = "";
  try {
    const u = new URL(c?.url ?? "");
    if (u.protocol === "https:" && c?.mode !== "off") site = u.origin;
  } catch {
    /* not connected */
  }
  return new Response(null, { status: 302, headers: { Location: site && ON_FRONT_RE.test(to) ? site + to : "/environments", "Cache-Control": "no-store" } });
}
