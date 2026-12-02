import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Tests lib/transcriptIndex.ts's word rules (rule 67). Run: node scripts/test-transcript-index.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const T = await import(pathToFileURL(path.join(here, "..", "lib", "transcriptIndex.ts")).href);

assert.deepEqual(T.wordsOf("OneDrive: path is TOO long (345 chars) in lib/machineBackup.ts"), ["onedrive", "path", "too", "long", "345", "chars", "lib", "machinebackup.ts"]);
assert.deepEqual(T.wordsOf("hash 6a08e02c1f2e3d4c5b6a7980 id 1796167613977 version v1.2.3."), ["hash", "version", "v1.2.3"], "long hashes and ids are left out; a trailing dot is dropped");
assert.deepEqual(T.queryWords("the OneDrive OneDrive path is"), ["the", "onedrive", "path"], "each word once; under 3 letters ignored");
console.log("ok - transcripts and queries are split into words the same way\n1 test passed");
