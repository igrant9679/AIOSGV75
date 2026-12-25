import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/chatNameRules.ts (rule 212). Run: node --experimental-strip-types scripts/test-chat-name.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const r = await import(pathToFileURL(path.join(here, "..", "lib", "chatNameRules.ts")).href);

// short words are the name as they are; a long question is cut at a word
assert.equal(r.chatName("Which machine is the backup?"), "Which machine is the backup?");
const long = r.chatName("What did we decide about how many open requests a member may have, and where is that written down?");
assert.equal(long, "What did we decide about how many open requests a member may…");
assert.ok([...long].length <= 61);
assert.equal(r.chatName("x".repeat(200)), `${"x".repeat(60)}…`);

// one plain line: it goes to a command, so it never starts with a dash and holds no control characters
assert.equal(r.chatName("\n\n  --yolo   do it\nmore"), "yolo do it");
assert.equal(r.chatName("## **Plan** the week"), "Plan** the week");
assert.equal(r.chatName("a\u0000b\u202ec\u200b"), "abc");
assert.equal(r.chatName("📣 Site update ready"), "📣 Site update ready");
assert.equal(r.chatName("📣".repeat(80)), `${"📣".repeat(60)}…`);
for (const x of ["", "  \n ", "---", null, undefined, 5]) assert.equal(r.chatName(x), null, String(x));

// the same name again: with its day and time, and within Hermes's 100 characters
const at = new Date(2026, 11, 25, 14, 5).getTime();
assert.equal(r.datedName("Site update ready", at), "Site update ready · 25 Dec 14:05");
assert.ok([...r.datedName(long, at)].length <= 100);

// no revision, no rename
assert.equal(r.revisionOf({ session_id: "local-1", revision: 0 }), 0);
assert.equal(r.revisionOf({ revision: 3 }), 3);
for (const x of [null, undefined, {}, { revision: "3" }, { revision: -1 }, { revision: 1.5 }]) assert.equal(r.revisionOf(x), null, JSON.stringify(x));

console.log("chat name: ok");
