import { listPages, pagesStatus, readProjectPage } from "@/lib/projectPages";

export const dynamic = "force-dynamic";

/**
 * Living project pages (rule 67): one page per project, kept by the master from the session notes — where it stands,
 * decisions, open items, recent work, systems and files.
 * GET → every page (project, updated, sessions) and how the writing is going.
 * GET ?name=<project> → that page's Markdown (a part of the name is enough). Read this FIRST for "where are we on X",
 * "what's the status of X", "what's left on X".
 */
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  try {
    if (name) {
      const md = await readProjectPage(name.slice(0, 120));
      return md ? Response.json({ markdown: md }) : Response.json({ error: "No page for that project yet.", pages: (await listPages()).map((p) => p.project) }, { status: 404 });
    }
    return Response.json({ pages: await listPages(), status: pagesStatus() });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
