// lib/countWords.ts: a number with the word that fits it. scripts/phone-widths.mjs looks for the wrong ones on the pages.
import assert from "node:assert/strict";
import { counted } from "../lib/countWords.ts";
assert.deepEqual([0, 1, 2, 1000].map((n) => counted(n, "run")), ["0 runs", "1 run", "2 runs", "1000 runs"]);
assert.deepEqual([counted(1, "reply", "replies"), counted(3, "reply", "replies")], ["1 reply", "3 replies"]);
assert.equal(counted(1234, "conversation", undefined, (n) => n.toLocaleString("en-US")), "1,234 conversations");
console.log("ok");
