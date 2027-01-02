/**
 * Rule 381: "what is waiting on me?" and "what should I do first?" are answered from the Inbox's own list, in its order,
 * wherever they are asked: the Hub, Telegram, JARVIS, the Claude connector, Hermes.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stub = (js) => `data:text/javascript,${encodeURIComponent(js)}`;
const STUBS = {
  "./fleetSnapshot": stub("export const buildSnapshot = async () => ({ at: 5, from: 'PC1', machines: [{ label: 'Office PC' }] });"),
  "./netWaits": stub("export const waitsElsewhere = async () => globalThis.__others ?? [];"),
  "./boardCache": stub("export const currentBoard = async () => { if (globalThis.__noBoard) throw new Error('not now'); return { board: { items: globalThis.__items }, old: false }; };"),
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] ? { url: STUBS[s], shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)) });
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const { hubRoute } = await load("lib/hubRoute.ts");
const { waitFacts } = await load("lib/snoozeRules.ts");
const { statusText } = await load("front/connector.mjs");

// ─── where the question goes ───
for (const q of ["What's waiting on me?", "What is waiting for me?", "what waits on me", "What needs my attention?", "What needs me right now?", "What needs me?", "Do I have anything to answer?", "What should I do first?", "What should I answer first today?", "Is anything held up?", "What is holding things up?", "What do you need from me?", "Does anything need my OK?", "Anything urgent?", "What's blocked?", "Is anything stuck?", "How many things are waiting?", "Is a run waiting for my answer?"]) assert.equal(hubRoute(q).route, "fleet", q);
assert.match(hubRoute("What should I do first?").why, /waits on you \(your Inbox\)/, "said before it is sent");
for (const q of ["What should I cook first?", "What should I do first when a pipe bursts?", "What's the capital of France?", "How do I stop waiting so long for bread to rise?", "What is a blocked drain?", "Does the shed need a new roof?", "Which plants need water first?"]) assert.equal(hubRoute(q).route, "chat", q);
assert.equal(hubRoute("Fix what's blocked in the shop repo").route, "agent", "work on code stays work");

// ─── the list as it is handed over ───
const now = new Date(2027, 0, 2, 9).getTime(), H = 3600e3;
const items = [
  { id: "a", state: "waiting", title: "Spades at half price", kindLabel: "Email agent", at: now - H },
  { id: "b", state: "waiting", title: "Which bell?", kindLabel: "Needs your answer", detail: "d".repeat(400), machine: "Office PC", at: now - 30 * H, holds: true },
  { id: "c", state: "running", title: "The cart", kindLabel: "Session", at: now },
  { id: "d", state: "snoozed", title: "The roof", kindLabel: "Asked of you", at: now - 9 * H },
  { id: "e", state: "waiting", title: "Oakline renews", kindLabel: "Bill", at: now - 3 * H, ends: new Date(2027, 0, 3, 23, 59).getTime(), holds: true },
];
const f = waitFacts(items, now);
assert.deepEqual([f.count, f.holdSomethingUp, f.putOff, f.notShown], [3, 2, 1, undefined]);
assert.deepEqual(f.items.map((i) => i.title), ["Oakline renews", "Which bell?", "Spades at half price"], "the Inbox's order, nothing that runs or is put off");
assert.equal(f.items[0].dueBy, "Sun, Jan 3", "the day as the owner reads it, not in another time zone, and no made-up hour");
assert.match(waitFacts([{ ...items[1], ends: new Date(2027, 0, 2, 11, 30).getTime() }], now).items[0].dueBy, /^Sat, Jan 2, 11:30\sAM$/, "a meeting has one");
assert.deepEqual([f.items[1].hoursWaiting, f.items[1].machine, f.items[1].detail.length], [30, "Office PC", 240]);
assert.equal("holdsSomethingUp" in f.items[2], false);
const many = waitFacts(Array.from({ length: 31 }, (_, k) => ({ id: `m${k}`, state: "waiting", title: `Card ${k}`, kindLabel: "Update", at: now - k * H })), now);
assert.deepEqual([many.items.length, many.notShown], [25, 6], "what is left out is said (rule 145)");

// rule 390: what an Autopilot keeps comes question by question: cut short in one text, six read like two
const asks = Array.from({ length: 6 }, (_, k) => `Question ${k + 1}: may the hens have the ${["barn", "shed", "roof", "cart", "till", "bell"][k]} over the winter, ${"as long as it stays dry, ".repeat(6)}or not?`);
const kept = { id: "pilot-ask:PC1:ap-1", state: "waiting", title: "The garden shop", kindLabel: "Kept for you, it goes on meanwhile", detail: `${asks.join(" · ").slice(0, 599)}…`, at: now - H };
const told = waitFacts([{ ...kept, asks }], now).items[0];
assert.deepEqual([told.questionsOpen, told.questions.length, "questionsNotShown" in told, "detail" in told], [6, 6, false, false], "the card's own text is the same questions once more");
assert.ok(told.questions.every((q, k) => q.startsWith(`Question ${k + 1}:`) && q.length <= 170));
const rests = waitFacts([{ ...kept, detail: "51% of this week's plan is used.", asks: [...asks, ...asks] }], now).items[0];
assert.deepEqual([rests.detail, rests.questionsOpen, rests.questions.length, rests.questionsNotShown], ["51% of this week's plan is used.", 12, 8, 4], "why it rests stands beside them; what is left out is said");
assert.deepEqual(Object.keys(waitFacts([{ ...kept, asks: [] }], now).items[0]).filter((k) => /question/.test(k)), []);

// ─── every answer in words gets it ───
globalThis.__items = [...items, { ...kept, pilot: { id: "ap-1", forMe: [...asks.map((text, k) => ({ id: `f${k}`, text, at: now })), { id: "f9", text: "On its way", at: now, sent: { what: "answer", at: now } }] } }];
const { wholePicture } = await load("lib/talos.ts");
const p = await wholePicture();
assert.equal(Object.keys(p)[0], "waitingOnOwner", "on top, so that it is the last thing to be shortened");
assert.deepEqual([p.waitingOnOwner.count, p.machines.length, p.from], [4, 1, "PC1"]);
assert.equal(p.waitingOnOwner.items.find((i) => i.title === "The garden shop").questionsOpen, 6, "one whose answer is on its way isn't open");
assert.equal("otherNetworks" in p.waitingOnOwner, false, "nothing waits elsewhere, or there is no other network");
// rule 382: numbers and kinds of the other networks
globalThis.__others = [{ id: "barn", name: "Barn", at: Date.now() - 25 * 60_000, waiting: 4, holds: 1, kinds: [{ label: "Needs your answer", n: 3, holds: 1 }, { label: "Update", n: 1, holds: 0 }] }];
assert.deepEqual((await wholePicture()).waitingOnOwner.otherNetworks, [{ network: "Barn", says: "4 waiting, 1 holds something up", kinds: "Needs your answer ×3 · Update", asOf: "as of 25 minutes ago" }]);
globalThis.__noBoard = true;
const without = await wholePicture();
assert.match(without.waitingOnOwner.notRead, /couldn't be read: not now/, "no list is not an empty list");
assert.equal(without.machines.length, 1);
assert.equal(without.waitingOnOwner.otherNetworks.length, 1, "what waits elsewhere is known all the same");
const talos = fs.readFileSync(path.join(root, "lib/talos.ts"), "utf8");
assert.equal(talos.match(/await wholePicture\(\)/g).length, 2, "both ways of answering");
assert.equal(talos.match(/^ {4}WAITS_ASK,/gm).length, 2);
assert.match(fs.readFileSync(path.join(root, "app/api/talos/route.ts"), "utf8"), /what === "snapshot"\) return Response\.json\(await wholePicture\(\)\)/);

// ─── Claude's and Hermes's tool ───
const w = (title, holds) => ({ kindLabel: "Question", title, ...(holds ? { holds } : {}) });
const said = statusText({ waiting: [w("Which bell?", true), w("The roof")], running: 1 }).split("\n");
assert.deepEqual(said, ["2 waiting on you, 1 running.", "1 of them holds something up (work stands still until you act, or the day is near):", "- Question: Which bell?", "The rest:", "- Question: The roof"]);
assert.ok(statusText({ waiting: [w("Which bell?", true)], running: 0 }).includes("Each holds something up:"));
assert.ok(!/something up|The rest/.test(statusText({ waiting: [w("The roof")], running: 0 })), "a machine that doesn't say it yet");
assert.ok(statusText({ waiting: Array.from({ length: 23 }, (_, k) => w(`Card ${k}`)), running: 0 }).endsWith("- and 3 more"));
assert.ok(statusText({ waiting: Array.from({ length: 21 }, (_, k) => w(`Card ${k}`)), running: 0 }).endsWith("- Question: Card 20"), "never “and 1 more”");
const two = statusText({ waiting: [], running: 0, elsewhere: [{ name: "Barn", waiting: 4, holds: 1 }, { name: "Mill", waiting: 2, holds: 0 }] }).split("\n");
assert.deepEqual(two.slice(-2), ["In the network Barn: 4 waiting, 1 of them holds something up.", "In the network Mill: 2 waiting."]);
console.log("what waits on you, asked in words: ok");
