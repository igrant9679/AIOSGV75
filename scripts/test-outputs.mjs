import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/outputsRules.ts: which files a finished job's outputs include, and where they go. Run: node scripts/test-outputs.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { pickFiles, outputFolder, safeName, safeRel, cleanLimits, docFiles, clientInText } = await import(pathToFileURL(path.join(here, "..", "lib", "outputsRules.ts")).href);

const W = (s) => s.split("/").join(String.fromCharCode(92)); // Windows paths
const cwd = W("C:/Users/Admin/meyousocial");
const got = pickFiles([W("C:/Users/Admin/meyousocial/docs/report.md"), "C:/Users/Admin/meyousocial/docs/report.md", W("C:/Users/Admin/other/x.md"), W("C:/Users/Admin/meyousocial/node_modules/a.js"), W("C:/Users/Admin/meyousocial/../escape.md"), W("C:/Users/Admin/meyousocialX/y.md")], cwd);
assert.deepEqual(got.map((f) => f.rel), ["docs/report.md"], "only files inside its own folder, once, no dependencies, no climbing out, no look-alike folder");
assert.deepEqual(pickFiles([W("C:/a.md")], "~"), [], "a job in the home folder has no project files to copy");
console.log("ok - only the job's own files, inside its folder");

const o = outputFolder("LSI Media", "Research 1st 1000: website?", new Date(2026, 10, 29, 9, 5).getTime());
assert.equal(o.group, "LSI Media");
assert.equal(o.name, "2026-11-29 0905 Research 1st 1000 website");
assert.equal(outputFolder(undefined, "", 0).group, "Other");
assert.equal(safeName("con"), "Untitled");
assert.equal(safeName('a<b>c:"d"|e?*'), "a b c d e");
assert.equal(safeRel("../x"), null);
assert.equal(safeRel("docs/sub/r.md"), "docs/sub/r.md");
console.log("ok - a folder per client or project, a dated name, safe on Windows and Mac");
const MB = 1024 * 1024;
assert.deepEqual(cleanLimits(null), { files: 40, fileBytes: 8 * MB, totalBytes: 40 * MB }, "the defaults");
assert.deepEqual(cleanLimits({ files: 100, fileMB: 50, totalMB: 200 }), { files: 100, fileBytes: 50 * MB, totalBytes: 200 * MB });
assert.deepEqual(cleanLimits({ files: 9999, fileMB: -3, totalMB: 2 }), { files: 500, fileBytes: 8 * MB, totalBytes: 8 * MB }, "kept in bounds; a job allows at least one whole file");
assert.equal(pickFiles(["C:/p/a.md", "C:/p/b.md", "C:/p/c.md"], "C:/p", 2).length, 2, "the owner's file limit");
console.log("ok - the limits are the owner's, kept within bounds");
const docs = docFiles(["C:/Users/i/proj/report.md", "C:/Users/i/proj/src/app.ts", "C:/Users/i/proj/CLAUDE.md", "C:/Users/i/Desktop/deck.pptx", "D:/Vault/Agentic OS/Memory.md", "C:/Users/i/.claude/plans/x.md", "C:/Users/i/proj/node_modules/a/README.md", "D:/Other/notes.pdf"], "C:/Users/i/proj", "C:/Users/i", ["D:/Vault"]);
assert.deepEqual(docs.map((d) => d.rel), ["report.md", "Desktop/deck.pptx", "Other/notes.pdf"], "documents only: no code, no instruction files, no vault, no Claude folders, no dependencies");
console.log("ok - the first run copies documents, never code");
assert.equal(clientInText("LSI Media AI sales presentation deck"), "LSI Media");
assert.equal(clientInText("Fix lost spaces in Publisher page text"), null);
assert.equal(clientInText("MeYouSocial Website_Remote"), "MeYouSocial");
assert.equal(clientInText("LSI and MeYouSocial videos"), null, "two clients: neither");
assert.equal(clientInText("Get CommunityForce staff billable"), "CommunityForce");
assert.equal(clientInText("Islands of the world"), null, "lsi inside a word doesn't count");
console.log("ok - a title that names one client files under that client");
console.log("5 tests passed");

{
  // rule 349: two pages looking at once said "The folder can't be used": both wrote and removed one file of the same name
  const [{ registerHooks }, fsp, os] = await Promise.all([import("node:module"), import("node:fs/promises"), import("node:os")]);
  registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
  const { checkLocalFolder, folderLook } = await import("../lib/outputs.ts");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "mc-outputs-"));
  const all = await Promise.all(Array.from({ length: 40 }, () => checkLocalFolder(dir)));
  assert.deepEqual(all.filter((r) => !r.ok), []);
  assert.deepEqual(await fsp.readdir(dir), [], "and nothing is left behind");
  // a page that only shows it doesn't write into a synced folder at every look
  assert.ok((await folderLook(dir)).ok);
  await fsp.rm(dir, { recursive: true });
  assert.ok((await folderLook(dir)).ok, "what was found minutes ago");
  assert.equal((await checkLocalFolder(dir)).ok, false, "asked on purpose it looks again");
  console.log("ok - many looks at the folder at once agree");
}
