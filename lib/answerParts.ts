import crypto from "crypto";
import { partsOf } from "./answerPartsRules";

/** 72 bits of a hash: a changed part that looks unchanged would stay old on the page. */
const tagOf = (text: string) => crypto.createHash("sha1").update(text).digest("base64url").slice(0, 12);

/** Rule 286: the answer to a page's look: whole, or only the parts that changed when it says what it has (`?have=`). */
export const answerParts = (req: Request, body: Record<string, unknown>): Response => Response.json(partsOf(new URL(req.url).searchParams.get("have"), body, tagOf));
