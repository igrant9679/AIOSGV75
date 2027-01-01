// Rule 344: a page opens with what it has for the owner; how it works is folded. Run: node scripts/test-page-openings.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "components");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
// the standing agents' pages and the ones whose explanation came first: folded, not gone
const MUST = ["MeetingsSection", "IncidentsSection", "SiteHealthSection", "WebWatchSection", "TeamsUpdatesSection", "ClientPulseSection", "TesterSection", "RunsSection", "PickTrack"].map((n) => `hub/${n}.tsx`);
const all = ["", "hub/"].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith(".tsx")).map((f) => d + f));
const folding = all.filter((f) => read(f).includes("<HowItWorks"));
for (const f of MUST) assert.ok(folding.includes(f), `${f}: its explanation belongs in HowItWorks (components/ui/HowItWorks.tsx)`);
const long = [];
for (const f of folding)
  for (const m of read(f).replace(/<HowItWorks\b[\s\S]*?<\/HowItWorks>/g, "").matchAll(/<p\b[^>]*>\s*([A-Z][^<{]{420,}?)[<{]/g)) long.push(`${f}: ${m[1].replace(/\s+/g, " ").slice(0, 70)}…`);
assert.deepEqual(long, [], "a page that folds how it works doesn't start another long explanation");
// a link inside the guide leads to one of its own sections (they stand on the page as guide-<id>)
const guide = fs.readFileSync(path.join(root, "..", "lib", "guideContent.ts"), "utf8");
const ids = new Set([...guide.matchAll(/^ {4}id: "([^"]+)"/gm)].map((m) => `guide-${m[1]}`));
const inner = [...guide.matchAll(/\]\(#([^)]*)\)/g)].map((m) => m[1]);
assert.ok(ids.size > 20 && inner.length, "the guide is read");
assert.deepEqual(inner.filter((id) => !ids.has(id)), [], "a link in the guide to a section that isn't there");
console.log(`page-openings: ok (${folding.length} files)`);
