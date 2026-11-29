import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/outputsRules.ts: which files a finished job's outputs include, and where they go. Run: node scripts/test-outputs.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { pickFiles, outputFolder, safeName, safeRel } = await import(pathToFileURL(path.join(here, "..", "lib", "outputsRules.ts")).href);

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
console.log("2 tests passed");
