// Rule 388: a text that is cut ends where a word does and says so with "…"; what makes a question's buttons is never cut off.
// Run: node --experimental-transform-types scripts/test-cut-words.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = await import("../lib/autopilotRules.ts");
const M = await import("../lib/mailRules.ts");
const A = await import("../lib/agentWaitingRules.ts");
const H = await import("../lib/hubHistoryRules.ts");

const words = (n) => "the fern shop sends its weekly list of seedlings and bulbs ".repeat(Math.ceil(n / 59)).slice(0, n).trim();
/** whole words of `from`, then "…" */
const cutWell = (got, from, max) => {
  assert.ok(got.length <= max, `${got.length} > ${max}`);
  assert.match(got, /\p{L}…$/u);
  const head = got.slice(0, -1);
  assert.ok(from.startsWith(head) && /[\s,;:(–—-]/.test(from[head.length]), got.slice(-30));
};

// what the email agent says of an email
const folders = { paid: "", order: "", due: "", asked: "" };
const long = words(500);
const v = M.parseVerdicts({ mail: [{ ref: "a", kind: "asked", sure: 0.9, important: true, summary: long, why: long, asked: { who: "Nina", what: long } }] }, ["a"], folders)[0];
cutWell(v.summary, long, 200);
cutWell(v.why, long, 160);
cutWell(v.asked.what, long, 300);
assert.equal(M.parseVerdicts({ mail: [{ ref: "a", kind: "due", sure: 0.9, summary: "Short.", due: { what: "Water bill" } }] }, ["a"], folders)[0].due.what, "Water bill");

// …and on its card: also one that an older version had cut in the middle of a word
const card = (why) => A.agentItems({ mail: { failed: [{ id: "i-1", at: 1, from: "Fern <a@fern.example>", subject: "Digest", why }] } }, Date.now()).find((i) => i.id === "agent:mail:failed:i-1").detail;
const old = `${words(154)} digest shows aut`.slice(-160);
assert.equal(old.length, 160);
assert.match(card(old), /digest shows…$/);
assert.equal(card("The nightly copy didn't finish."), "The nightly copy didn't finish.");

// a question that is too long keeps its answers and what the session would choose
const q = `Shall I ${words(700)}? I'd say the blue one: it reads better. [the blue one | the red one]`;
const [kept] = P.harvestForMe(`Done.\n\nFOR ME:\n- ${q}`);
assert.ok(kept.length <= 600);
assert.match(kept, /\p{L}…\? I'd say the blue one: it reads better\. \[the blue one \| the red one\]$/u);
assert.equal(P.adviceIn(kept).advice, "The blue one: it reads better.");
assert.match(P.harvestForMe(`FOR ME:\n- May I ${words(700)}?`)[0], /\p{L}…\?$/u, "it is still a question");
cutWell(P.harvestForMe(`FOR ME:\n- Press ${words(700)}`)[0], `Press ${words(700)}`, 600);
const fine = "May I water the beds? I'd say yes: they are dry. [yes | no]";
assert.deepEqual(P.harvestForMe(`FOR ME:\n- ${fine}`), [fine]);

// a turn's commits
const [step] = P.didSteps([{ text: `Beds: ${words(300)}` }]);
cutWell(step, `Beds: ${words(300)}`, 140);

// an answer in the Hub's history
const e = H.newEntry({ q: long, route: "fleet", answer: words(50_000) }, "h-1", Date.now());
assert.equal(e.q, long);
assert.ok(e.answer.length <= H.ANSWER_MAX && /\p{L}…$/u.test(e.answer));

// what a person typed is taken whole, or refused in words before anything happens
const { wholeText } = await import("../lib/wholeText.ts");
assert.equal(wholeText("  Two lines\r\nof it ", 30, "an answer"), "Two lines\nof it");
assert.equal(wholeText(undefined, 30, "an answer"), "");
assert.equal(wholeText("x".repeat(4000), 4000, "an answer").length, 4000);
assert.throws(() => wholeText("x".repeat(5210), 4000, "an answer"), (err) => err.status === 413 && err.message === "That is 5,210 characters, and an answer takes 4,000. Nothing was saved or sent: shorten it and try again.");
for (const f of ["autopilot", "incidents", "meetings", "clientPulse", "webWatch", "teamsUpdates", "watchers"]) {
  const src = fs.readFileSync(path.join(root, `lib/${f}.ts`), "utf8");
  assert.deepEqual(src.match(/\b(?:b|input)\.(?:text|goal|done|say|notes?|gist|prompt)\b[^;\n]{0,60}\.slice\(0, [\d_]{4,}\)/g) ?? [], [], f);
}

// the places that show such texts don't cut them by length alone again
for (const f of ["lib/mailAgent.ts", "lib/agentWaitingRules.ts", "lib/githubReport.ts", "lib/board.ts", "lib/community.ts"]) {
  const bad = fs.readFileSync(path.join(root, f), "utf8").split("\n").filter((l) => /\b(?:why|says|summary|headline|narrative|quiet|health|first|cert)(?: \?\? "")?\)?\.slice\(0, \d{2,4}\)/.test(l) && !/^\s*const id = /.test(l)); // an id is never read
  assert.deepEqual(bad.map((l) => l.trim().slice(0, 120)), [], f);
}
console.log("cut words: ok");
