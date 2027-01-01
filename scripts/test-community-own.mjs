import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 339: what the AI team's account wrote itself is not triaged, makes no card and never pushes a member's post out.
// The real community agent (lib/community.ts) with a stand-in site and a pretend Claude.
// Run: node --experimental-transform-types scripts/test-community-own.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.COMMUNITY_OWN_TEST) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-community-"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, COMMUNITY_OWN_TEST: dir, VAULT_DIR: dir, USERPROFILE: dir, HOME: dir, PORT: "9" } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}

const W = (globalThis.__w = { names: ["Oakline AI team", "oakline"], asked: [] });
const stubs = {
  "./githubReport": `export const claudeNoTools = async (p) => { globalThis.__w.asked.push(p); return { text: JSON.stringify({ summary: "s", kind: "bug", severity: "low", clarify: [], reply: "r", next: "n", toQueue: true }) }; }; export const extractJson = (t) => JSON.parse(t);`,
  "./communityPost": `const w = globalThis.__w; export const aiTeamNames = async () => { if (!w.names) throw new Error("no account file"); return w.names; }; export const postingItems = async () => []; export const postingView = async () => ({}); export const postingTick = async () => {}; export const postingPost = async () => undefined;`,
  "./teamsUpdates": `export const siteStreamForums = async () => [];`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, f).replace(/\\/g, "/")}`).href);

// 1. whose post it is, and what is kept
const { ownPost, keepPosts } = await lib("communityRules.ts");
assert.ok(ownPost({ author: "oakline ai team " }, W.names) && ownPost({ author: "Oakline" }, W.names));
assert.ok(!ownPost({ author: "Oakline AI" }, W.names) && !ownPost({ author: "Ada Lane" }, W.names));
assert.ok(!ownPost({ author: "" }, ["", " "]) && !ownPost({ author: "Ada" }, []), "no name, no claim");
{
  const list = Array.from({ length: 50 }, (_, i) => ({ guid: `o${i}`, author: "oakline", at: 1000 + i })).concat([{ guid: "m1", author: "Ada", at: 1 }, { guid: "m2", author: "Ben", at: 2 }, { guid: "m3", author: "Cy", at: 3 }]);
  const kept = keepPosts(list, W.names, 2, 5);
  assert.deepEqual(kept.map((p) => p.guid), ["o49", "o48", "o47", "o46", "o45", "m3", "m2"]);
  assert.equal(keepPosts(list, [], 60, 0).length, 53);
}

// 2. the agent: one member among a release note for every day
const item = (guid, title, who, hoursAgo) => `<item><guid>https://x.example/${guid}</guid><title>${title}</title><link>https://x.example/${guid}</link><pubDate>${new Date(Date.now() - hoursAgo * 3_600_000).toUTCString()}</pubDate><dc:creator><![CDATA[${who}]]></dc:creator><description>text of ${guid}</description></item>`;
globalThis.fetch = async (url) => {
  const feed = /\/forum\/general\/feed/.test(url) ? `<rss>${Array.from({ length: 20 }, (_, i) => item(`note${i}`, `What's new, day ${i}`, "Oakline AI team", i + 1)).join("")}${item("roses", "My roses are gone", "Ada Lane", 30)}</rss>` : "<rss></rss>";
  return { status: 200, text: async () => (/mysq/.test(url) ? JSON.stringify({ threads: [] }) : feed) };
};
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/community.json", JSON.stringify({ startedAt: Date.now() - 90 * 86_400_000, settings: { site: "https://x.example", triage: true }, triage: { "f:https://x.example/note1": { summary: "old", kind: "other", severity: "low", clarify: [], reply: "", next: "", toQueue: true, at: 1 } } }));
const community = await lib("community.ts");
await community.communityPost({ action: "run-now" });
assert.equal(W.asked.length, 1, "Claude reads what the member wrote, and nothing else");
assert.match(W.asked[0], /My roses are gone/);
const v = await community.communityView();
assert.deepEqual(v.forum.map((p) => [p.title, p.triage?.summary]), [["My roses are gone", "s"]]);
assert.deepEqual([v.own.count, v.own.posts.length, v.own.posts[0].title], [20, 20, "What's new, day 0"]);
assert.ok(!("text" in v.own.posts[0]), "its text isn't sent along");
// a note judged before this rule makes no card either
assert.deepEqual(v.items.map((i) => i.title), ["My roses are gone"]);

// 3. no account, or its file can't be read: every post counts as a member's
W.names = null;
assert.equal((await community.communityView()).forum.length, 21);
console.log("community, its own posts: ok");
