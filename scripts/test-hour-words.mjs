// A time on a page is written one way: "6:05 AM" or "6 AM", never "06:05 AM" or "06:00".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { dayTime, hourText, timeText } from "../lib/hourWords.ts";

assert.deepEqual([0, 6, 11, 12, 13, 18, 23].map(hourText), ["12 AM", "6 AM", "11 AM", "12 PM", "1 PM", "6 PM", "11 PM"]);
assert.equal(hourText("7"), "7 AM", "as a select gives it");
assert.equal(hourText(24), "12 AM");
assert.equal(hourText(undefined), "12 AM", "never NaN");
assert.deepEqual(["00:05", "08:00", "12:30", "18:45", "soon"].map(timeText), ["12:05 AM", "8:00 AM", "12:30 PM", "6:45 PM", "soon"]);

// rule 368: a moment on another day says which day
const at = (y, m, d, h, min = 0) => new Date(y, m, d, h, min).getTime();
const now = at(2027, 0, 1, 19, 20); // a Friday
assert.deepEqual(
  [at(2027, 0, 1, 23, 59), at(2027, 0, 1, 0, 5), at(2027, 0, 2, 0, 5), at(2026, 11, 31, 23, 59), at(2027, 0, 3, 18, 1), at(2026, 11, 27, 8), at(2027, 0, 8, 8), at(2026, 10, 4, 8), at(2025, 10, 4, 8)].map((t) => dayTime(t, now)),
  ["11:59 PM", "12:05 AM", "tomorrow 12:05 AM", "yesterday 11:59 PM", "Sun 6:01 PM", "Sun 8:00 AM", "Jan 8, 8:00 AM", "Nov 4, 8:00 AM", "Nov 4, 2025, 8:00 AM"],
);
assert.equal(dayTime(at(2027, 2, 14, 12), at(2027, 2, 13, 23, 30)), "tomorrow 12:00 PM", "the night the clock changes too");

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const bad = [];
for (const f of ["lib", "components", "app"].flatMap(files))
  fs.readFileSync(f, "utf8").split("\n").forEach((l, i) => {
    if (/^\s*(\/\/|\*)/.test(l)) return;
    // a stamp with seconds or a 24-hour clock is for a log or a file name, not for reading
    if (/hour: "2-digit"/.test(l) && !/hour12: false|hourCycle|second:/.test(l)) bad.push(`${f}:${i + 1} hour: "2-digit" (use "numeric")`);
    if (/padStart\(2, ?"0"\)\}:00\b/.test(l)) bad.push(`${f}:${i + 1} an hour written 06:00 (use hourText, lib/hourWords.ts)`);
    // a reader sees 2:02 PM everywhere (rule 369); a log with seconds, the deck's own clock and what a copied chat begins with may count to 24
    if (/hour12: false/.test(l) && !/^(?:lib[\\/]chatMarkdown|components[\\/](?:AgentLog|EventFeed|Header))\.tsx?$/.test(f)) bad.push(`${f}:${i + 1} a 24-hour time`);
    if (/getHours\(\)\)\.padStart/.test(l) && f.startsWith("components")) bad.push(`${f}:${i + 1} a 24-hour time put together by hand (use clockTime)`);
    // a limit may reset on another day: "resets 6:01 PM" was read as tonight (rule 368)
    if (/toLocaleTimeString|\bclock\(/.test(l) && /resetsAt/.test(l)) bad.push(`${f}:${i + 1} a reset without its day (use dayTime, lib/hourWords.ts)`);
    // a schedule's time is stored as 08:00
    if (/\$\{(?:\w+\.)+time\}/.test(l) && /\bfreq\b/.test(l) && (f.startsWith("components") || f.endsWith("fleetAgentRules.ts"))) bad.push(`${f}:${i + 1} a stored time (use timeText, lib/hourWords.ts)`);
  });
assert.deepEqual(bad, []);
console.log("ok: times are written one way");
