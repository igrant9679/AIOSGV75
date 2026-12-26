import { WHATS_NEW } from "@/lib/whatsNew";

export const dynamic = "force-dynamic";

/**
 * What is new in Daedalus (rule 230): what this machine's version brought, newest first, in the owner's words.
 * GET → { product, commit, things: [{ rule, day, title, say, href }] }
 */
export async function GET() {
  const [{ buildInfo }, { productName }] = await Promise.all([import("@/lib/selfUpdate"), import("@/lib/netSettings")]);
  return Response.json({ product: productName(), commit: buildInfo()?.short ?? null, things: WHATS_NEW });
}
