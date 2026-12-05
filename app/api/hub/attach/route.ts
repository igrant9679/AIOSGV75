import { saveUpload } from "@/lib/attachments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * A picture or file for a message (rule 81).
 * POST { name, data }   data = the file as base64 (up to 8 MB; pictures, PDFs, text and code files)
 *   → { id, name, size }   name the id in `attachments` when sending the message (POST /api/hub/sessions reply / new)
 * The file is kept on this machine for 14 days; a message for another machine carries it there over the home network.
 */
export async function POST(req: Request) {
  let b: { name?: unknown; data?: unknown };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    return Response.json(await saveUpload(b.name, b.data));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
