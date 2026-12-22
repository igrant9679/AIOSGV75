import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "node:module";

// Tests lib/projectHomesRules.ts, the Hub's routing of a request that names a homed project (lib/hubRoute.ts) and the
// shared start-session tool's `project` (front/connectorTools.mjs) (rule 199). Run: node scripts/test-project-homes.mjs
register("data:text/javascript," + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) { if (/^\\.\\.?\\//.test(specifier) && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context); throw e; }
}`), import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const lib = (f) => pathToFileURL(path.join(root, "lib", f)).href;
const H = await import(lib("projectHomesRules.ts"));
const { hubRoute } = await import(lib("hubRoute.ts"));
const T = await import(pathToFileURL(path.join(root, "front", "connectorTools.mjs")).href);

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

// made-up projects and machines (never a real customer)
const forge = H.cleanHome({ name: "Acme Forge", words: ["forge app", "AF"], repo: "Example-Owner/acme-explorer", host: "WIN-07", hostLabel: "WIN-07", folder: "C:\\Users\\pat\\Documents\\Acme Forge Handoff", code: "C:\\Users\\pat\\Documents\\acme-explorer", at: 1 });
const raise = H.cleanHome({ name: "Raise", repo: "example-owner/raise", host: "WIN-08", folder: "C:\\Users\\pat\\Documents\\raise\\", at: 2 });

test("a home is cleaned: slug id, lowercase repo, short words dropped, trailing slash gone", () => {
  assert.equal(forge.id, "acme-forge");
  assert.equal(forge.repo, "example-owner/acme-explorer");
  assert.deepEqual(forge.words, ["forge app"]);
  assert.equal(raise.folder, "C:\\Users\\pat\\Documents\\raise");
  assert.equal(raise.code, undefined);
  assert.equal(H.codeFolder(forge), "C:\\Users\\pat\\Documents\\acme-explorer");
  assert.equal(H.codeFolder(raise), raise.folder);
});

test("a home needs a real name, a machine and an absolute folder; Daedalus's own words are refused", () => {
  assert.equal(H.cleanHome({ name: "Work", host: "WIN-07", folder: "C:\\x" }), null);
  assert.equal(H.cleanHome({ name: "ok project", host: "bad host!", folder: "C:\\x" }), null);
  assert.equal(H.cleanHome({ name: "ok project", host: "WIN-07", folder: "~" }), null);
  assert.equal(H.cleanHome({ name: "ok project", host: "WIN-07", folder: "relative\\path" }), null);
  assert.equal(H.cleanHome({ name: "ok project", host: "WIN-07", folder: "C:\\a\\..\\b" }), null);
  assert.ok(H.cleanHome({ name: "ok project", host: "WIN-07", folder: "/home/pat/ok" }));
  // a code folder that is the same folder is not kept twice
  assert.equal(H.cleanHome({ name: "ok project", host: "WIN-07", folder: "C:\\x", code: "c:\\X" }).code, undefined);
});

test("one home per repository, one project per name", () => {
  const list = [forge];
  assert.match(H.upsertHome(list, H.cleanHome({ name: "Other", repo: "example-owner/acme-explorer", host: "WIN-08", folder: "C:\\o" })).error, /already has a home: Acme Forge/);
  assert.match(H.upsertHome(list, H.cleanHome({ name: "Forge App", host: "WIN-08", folder: "C:\\o" })).error, /already means Acme Forge/);
  assert.match(H.upsertHome(list, H.cleanHome({ name: "Explorer", words: ["acme-explorer"], host: "WIN-08", folder: "C:\\o" })).error, /already means Acme Forge/);
  // changing a home (same name) replaces it
  const moved = H.upsertHome(list, H.cleanHome({ name: "acme forge", repo: "example-owner/acme-explorer", host: "WIN-09", folder: "C:\\new" }));
  assert.equal(moved.homes.length, 1);
  assert.equal(moved.homes[0].host, "WIN-09");
  assert.deepEqual(H.upsertHome(list, raise).homes.map((h) => h.name), ["Acme Forge", "Raise"]);
});

test("the file is cleaned whole: bad entries dropped, duplicates kept once", () => {
  const got = H.cleanHomes({ homes: [forge, { name: "x" }, forge, raise, "junk"] });
  assert.deepEqual(got.map((h) => h.id), ["acme-forge", "raise"]);
  assert.deepEqual(H.cleanHomes(null), []);
});

test("found by repository and by name, word or repository name", () => {
  const homes = [forge, raise];
  assert.equal(H.homeForRepo(homes, "Example-Owner/Acme-Explorer").name, "Acme Forge");
  assert.equal(H.homeForRepo(homes, "example-owner/other"), undefined);
  assert.equal(H.homeByName(homes, "forge app").name, "Acme Forge");
  assert.equal(H.homeByName(homes, "acme-explorer").name, "Acme Forge");
  assert.equal(H.homeByName(homes, "RAISE").name, "Raise");
  assert.equal(H.homeByName(homes, "nothing"), undefined);
});

test("a project named in a request: leading forms strip it, anywhere keeps the text", () => {
  const homes = [forge, raise];
  const a = H.homeInText("Acme Forge: fix the partner list sort", homes);
  assert.deepEqual([a.home.name, a.leading, a.rest], ["Acme Forge", true, "fix the partner list sort"]);
  assert.equal(H.homeInText("@raise add a column", homes).rest, "add a column");
  assert.equal(H.homeInText("In Acme Forge, add a column", homes).rest, "add a column");
  assert.equal(H.homeInText("for the forge app - rename the button", homes).rest, "rename the button");
  const b = H.homeInText("fix the login bug in acme-explorer please", homes);
  assert.deepEqual([b.home.name, b.leading], ["Acme Forge", false]);
  // whole words only: "raised" and "fundraise" are not Raise
  assert.equal(H.homeInText("we raised the price", homes), null);
  assert.equal(H.homeInText("the fundraise page", homes), null);
  assert.equal(H.homeInText("anything", []), null);
});

test("automatic fixes never commit on someone else's branch", () => {
  assert.equal(H.codeFolderProblem({ git: true, branch: "main", onBase: true }), null);
  assert.equal(H.codeFolderProblem({ git: true, branch: "master", onBase: false }), null);
  assert.equal(H.codeFolderProblem({ git: true, branch: "autopilot/fix-sort", onBase: false }), null);
  assert.match(H.codeFolderProblem({ git: true, branch: "feat/raise", onBase: false, base: "origin/main" }), /on the branch feat\/raise, not main/);
  assert.match(H.codeFolderProblem({ git: false }), /isn't a git folder/);
  assert.match(H.codeFolderProblem({ git: true, detached: true }), /isn't on a branch/);
  assert.match(H.codeFolderProblem(null), /couldn't be read/);
});

test("the Hub: work on a homed project goes to Agent at its home; questions don't", () => {
  const p = (text) => {
    const hit = H.homeInText(text, [forge, raise]);
    return hubRoute(text, { project: hit ? { name: hit.home.name, machine: hit.home.hostLabel ?? hit.home.host, leading: hit.leading, rest: hit.rest } : null });
  };
  const fix = p("Acme Forge: the partner list should sort by name");
  assert.equal(fix.route, "agent");
  assert.match(fix.why, /work on Acme Forge, whose home is WIN-07/);
  assert.equal(p("fix the partner sort in Acme Forge").route, "agent");
  assert.equal(p("Add a Directory search to Raise").route, "agent");
  // questions about it are answered as before (Hermes / Fleet), not sent off as work
  assert.equal(p("what did we do on Acme Forge last week?").route, "fleet");
  assert.notEqual(p("is Acme Forge up?").route, "agent");
  assert.notEqual(p("Acme Forge: is it up?").route, "agent");
  // a named machine still wins
  assert.equal(hubRoute("@legion7 fix the sort in Acme Forge", { targets: { hosts: ["IdrisLegion7"], how: "mention" }, project: null }).route, "agent");
});

test("Hermes and the Claude connector start a session by project", () => {
  const plan = T.planTool("daedalus_start_session", { project: "Acme Forge", prompt: "fix the sort", access: "edit" });
  assert.equal(plan.act.path, "/api/hub/sessions");
  assert.equal(plan.act.body.home, "Acme Forge");
  assert.equal(plan.act.body.folder, undefined);
  assert.match(plan.act.summary, /session for Acme Forge \(at its home\)/);
  // without a project it is as before: the home folder unless one is named
  const plain = T.planTool("daedalus_start_session", { prompt: "hi" });
  assert.equal(plain.act.body.folder, "~");
  assert.equal(plain.act.body.home, undefined);
});

console.log(`\n${n} tests passed`);
