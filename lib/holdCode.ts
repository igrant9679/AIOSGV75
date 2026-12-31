import { existsSync, readdirSync } from "fs";
import { createRequire } from "module";
import path from "path";

/**
 * Rule 327: an update builds in place (rule 90), so for its last minutes the files of the server that still runs are gone, and
 * whatever it hadn't needed yet couldn't be loaded any more: a tap ended in "Cannot find module './chunks/…'". So before the update
 * starts, the server loads every part of itself it may still need. Node keeps a loaded part under the folder and the name it was
 * asked by, and gives it out again without looking at the disk: hence the same folder and the same name as webpack-runtime.js uses.
 * Loading one only reads it; nothing in it runs. 966 parts took 0.9 s and 100 MB (31 Dec 2026), which the restart gives back.
 * No imports from lib: scripts/test-held-code.mjs.
 */
export async function holdCode(server = path.join(process.cwd(), ".next", "server")): Promise<{ held: number; missed: number }> {
  const runtime = path.join(server, "webpack-runtime.js");
  const parts = path.join(server, "chunks");
  // another bundler's build loads its parts another way
  if (!existsSync(runtime) || !existsSync(parts)) return { held: 0, missed: 0 };
  const load = createRequire(runtime);
  let held = 0;
  let missed = 0;
  let since = Date.now();
  for (const f of readdirSync(parts)) {
    if (!f.endsWith(".js")) continue;
    try {
      load(`./chunks/${f}`);
      held += 1;
    } catch {
      missed += 1;
    }
    // whoever has a page open meanwhile is answered in between
    if (Date.now() - since > 40) {
      await new Promise((r) => setImmediate(r));
      since = Date.now();
    }
  }
  return { held, missed };
}
