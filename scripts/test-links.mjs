/**
 * Every link written in the app leads to a page that exists (rule 241). The "Sign in again" cards and two Help answers led
 * to /health, which never was a page: Health is at the top of /command (2026-12-27). node scripts/test-links.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = (dir, ok) =>
  fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`, ok) : ok.test(e.name) ? [`${dir}/${e.name}`] : []));

// app/fleet/page.tsx → /fleet; app/agent/[id]/page.tsx → /agent/*
const pages = files("app", /^(?:page\.tsx|route\.ts)$/).map((f) => f.replace(/^app/, "").replace(/\/(?:page\.tsx|route\.ts)$/, "") || "/");
const exact = new Set(pages);
const dynamic = pages.filter((p) => p.includes("[")).map((p) => new RegExp(`^${p.replace(/\[\.\.\.[^\]]+\]/g, ".+").replace(/\[[^\]]+\]/g, "[^/]+")}$`));

/** the address a link names, and whether a value follows it (`/agent/${id}`) */
const LINK = /\b(?:href|url)(?:=|\s*:\s*)\{?\s*["'`](\/[a-z][\w/-]*|\/)(\$\{)?|\.(?:push|replace)\(\s*["'`](\/[a-z][\w/-]*|\/)(\$\{)?/g;
const bad = [];
let n = 0;
for (const f of ["lib", "components", "app"].flatMap((d) => files(d, /\.tsx?$/))) {
  for (const m of fs.readFileSync(path.join(root, f), "utf8").matchAll(LINK)) {
    const p = m[1] ?? m[3];
    if (p.startsWith("/_front")) continue; // the web front's own addresses (front/server.mjs)
    n++;
    const open = m[2] ?? m[4] ?? (p.length > 1 && p.endsWith("/")); // "/agent/" + id
    const known = open ? pages.some((x) => x.startsWith(p)) : exact.has(p) || dynamic.some((r) => r.test(p)) || fs.existsSync(path.join(root, "public", p));
    if (!known) bad.push(`${p} in ${f}`);
  }
}
assert.ok(n > 200, `only ${n} links found: the test no longer reads them`);
assert.deepEqual([...new Set(bad)], [], "links to pages that don't exist");
console.log(`ok - ${n} links, ${pages.length} addresses`);
