// A time on a page is written one way: "6:05 AM" or "6 AM", never "06:05 AM" or "06:00".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { hourText, timeText } from "../lib/hourWords.ts";

assert.deepEqual([0, 6, 11, 12, 13, 18, 23].map(hourText), ["12 AM", "6 AM", "11 AM", "12 PM", "1 PM", "6 PM", "11 PM"]);
assert.equal(hourText("7"), "7 AM", "as a select gives it");
assert.equal(hourText(24), "12 AM");
assert.equal(hourText(undefined), "12 AM", "never NaN");
assert.deepEqual(["00:05", "08:00", "12:30", "18:45", "soon"].map(timeText), ["12:05 AM", "8:00 AM", "12:30 PM", "6:45 PM", "soon"]);

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const bad = [];
for (const f of ["lib", "components", "app"].flatMap(files))
  fs.readFileSync(f, "utf8").split("\n").forEach((l, i) => {
    if (/^\s*(\/\/|\*)/.test(l)) return;
    // a stamp with seconds or a 24-hour clock is for a log or a file name, not for reading
    if (/hour: "2-digit"/.test(l) && !/hour12: false|hourCycle|second:/.test(l)) bad.push(`${f}:${i + 1} hour: "2-digit" (use "numeric")`);
    if (/padStart\(2, ?"0"\)\}:00\b/.test(l)) bad.push(`${f}:${i + 1} an hour written 06:00 (use hourText, lib/hourWords.ts)`);
    // a schedule's time is stored as 08:00
    if (/\$\{(?:\w+\.)+time\}/.test(l) && /\bfreq\b/.test(l) && (f.startsWith("components") || f.endsWith("fleetAgentRules.ts"))) bad.push(`${f}:${i + 1} a stored time (use timeText, lib/hourWords.ts)`);
  });
assert.deepEqual(bad, []);
console.log("ok: times are written one way");
