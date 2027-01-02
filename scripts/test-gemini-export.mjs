// node --experimental-transform-types scripts/test-gemini-export.mjs — the Gemini app's conversations out of a Google Takeout export
// (rule 374): first the rules, then the real importer on made-up zips, in folders of its own. No Google, no model.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { makeZip } from "./make-zip.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-export-"));
const home = path.join(dir, "home");
const downloads = path.join(home, "Downloads");
const exportsTo = path.join(dir, "Takeout", "exports"); // what the folder above is called says nothing about what lies in it
for (const d of [downloads, exportsTo, path.join(dir, "data"), path.join(dir, "vault")]) fs.mkdirSync(d, { recursive: true });
Object.assign(process.env, { USERPROFILE: home, HOME: home, LLM_EXPORTS_DIR: exportsTo });
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
globalThis.__asked = [];
globalThis.__told = [];
const STUBS = {
  "./runners": stub(`export const runAgentText = async (w, p) => { globalThis.__asked.push(p); return { text: "## Garden shop\\n- Opens in May.\\nTAGS: garden" }; };`),
  "./vault": stub(`export const vaultInfo = () => ({ base: ${JSON.stringify(path.join(dir, "vault"))} }); export const vaultAvailable = async () => true; export const todayStamp = () => "2027-01-02";`),
  "./vaultSearch": stub(`export const collectVaultFiles = async () => [];`),
  "./lightMode": stub(`export const backgroundWaits = async () => false;`),
  "./push": stub(`export const sendPush = async (x) => { globalThis.__told.push(x); };`),
  "./telegram": stub(`export const sendTelegram = async () => {};`),
  "./fleetPause": stub(`export const isPaused = () => false;`),
};
registerHooks({ resolve: (s, c, next) => (STUBS[s] ? { url: STUBS[s], shortCircuit: true } : next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)) });
const at = (f) => new URL(`../lib/${f}.ts`, import.meta.url).href;
const [rules, importer] = [at("geminiExportRules"), at("llmImport")];
process.chdir(dir);
const R = await import(rules);
const I = await import(importer);

let n = 0;
const t = async (name, fn) => {
  await fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};
const T = Date.parse("2026-12-20T15:00:00.000Z");
const min = 60_000;
const row = (m, ask, answer, more = {}) => ({ header: "Gemini Apps", title: `Prompted ${ask}`, time: new Date(T + m * min).toISOString(), products: ["Gemini Apps"], ...(answer ? { safeHtmlItem: [{ html: answer }] } : {}), ...more });
const chats = (...rows) => R.chatsOf(rows.map(R.turnOf).filter(Boolean));

await t("a question and its answer, the answer as plain text", () => {
  const x = R.turnOf(row(0, "When does the garden shop open?", "<p>In <b>May</b> &amp; June:</p><ul><li>May 2&#39;nd</li><li>June&nbsp;1</li></ul><p>1 &lt; 2</p>"));
  assert.deepEqual(x, { at: T, ask: "When does the garden shop open?", answer: "In May & June:\n\n- May 2'nd\n- June 1\n1 < 2" });
});
await t("the other shapes told of: the answer as one object or as words, question and answer under details", () => {
  assert.equal(R.turnOf({ ...row(0, "Hens?"), safeHtmlItem: { html: "<p>Four.</p>" } }).answer, "Four.");
  assert.equal(R.turnOf({ ...row(0, "Hens?"), safeHtmlItem: "Four." }).answer, "Four.");
  const x = R.turnOf({ header: "Gemini Apps", title: "Used Gemini Apps", titleUrl: "https://gemini.google.com/app/c/1f2e3d4c5b6a7980", time: new Date(T).toISOString(), products: ["Gemini Apps"], details: [{ name: "Request", value: "Hens?" }, { name: "Response", value: "Four." }] });
  assert.deepEqual(x, { at: T, chat: "1f2e3d4c5b6a7980", ask: "Hens?", answer: "Four." });
});
await t("another language keeps its own word before the question; what is no conversation is left out", () => {
  assert.equal(R.turnOf({ ...row(0, ""), title: "Eingabe: Wie viele Hühner?", safeHtmlItem: [{ html: "Vier." }] }).ask, "Eingabe: Wie viele Hühner?");
  assert.equal(R.turnOf({ ...row(0, ""), title: "Used an extension" }), null);
  assert.equal(R.turnOf({ ...row(0, ""), title: "Hat etwas geändert" }), null);
  assert.equal(R.turnOf({ ...row(0, "Hens?"), time: "yesterday" }), null);
  assert.equal(R.isGeminiRow(row(0, "Hens?")), true);
  assert.equal(R.isGeminiRow({ header: "Search", title: "Searched for gemini", time: "2026-12-20T15:00:00Z", products: ["Search"] }), false, "a search for the word is a search");
  assert.equal(R.isGeminiRow({ mapping: {}, title: "x" }), false);
});
await t("put together by the conversation the row names, whatever lies between", () => {
  const url = (id) => ({ titleUrl: `https://gemini.google.com/app/${id}?hl=en` });
  const got = chats(row(300, "And the roof?", "Red.", url("aaaaaaaaaaaa")), row(5, "Beds?", "Two.", url("bbbbbbbbbbbb")), row(0, "Hens?", "Four.", url("aaaaaaaaaaaa")));
  assert.deepEqual(got.map((c) => [c.id, c.title, c.messages.length, c.createdAt]), [["aaaaaaaaaaaa", "Hens?", 4, T], ["bbbbbbbbbbbb", "Beds?", 2, T + 5 * min]]);
  assert.equal(R.turnOf(row(0, "Hens?", "", { titleUrl: "https://gemini.google.com/app" })).chat, undefined);
});
await t("…else by the pauses; the same row twice counts once", () => {
  const got = chats(row(0, "Hens?", "Four."), row(20, "Why?", "Eggs."), row(45, "More?", "No."), row(0, "Hens?", "Four."), row(80, "Another day", "Yes."));
  assert.deepEqual(got.map((c) => c.messages.length), [6, 2]);
  const later = chats(row(0, "Hens?", "Four."), row(20, "Why?", "Eggs."), row(45, "More?", "No."), row(60, "Sure?", "Sure."));
  assert.equal(later[0].id, got[0].id, "a later export knows it again");
});
await t("only Google's own zips, and only Gemini's files in them", () => {
  for (const x of ["takeout-20270101T120000Z-001.zip", "takeout-20270101T120000Z-1-001.zip", "takeout-20270101T120000Z-1-001 (1).zip"]) assert.equal(R.isTakeout(x), true, x);
  for (const x of ["takeout.zip", "my-takeout-20270101T120000Z.zip", "data-2026-12-20-15-00-00.zip"]) assert.equal(R.isTakeout(x), false, x);
  for (const x of ["Takeout/My Activity/Gemini Apps/MyActivity.json", "Takeout/Meine Aktivitäten/Gemini-Apps/MeineAktivitäten.json", "Takeout/マイ アクティビティ/Gemini アプリ/マイアクティビティ.json", "Takeout\\My Activity\\Bard\\MyActivity.json"]) assert.equal(R.geminiFile(x), "rows", x);
  for (const x of ["Takeout/My Activity/Gemini Apps/My Activity.html", "Takeout/Meine Aktivitäten/Gemini-Apps/MeineAktivitäten.html", "Takeout/Mi actividad/Aplicaciones de Gemini/MiActividad.html", "Takeout/Mon activité/Applications Gemini/MonActivité.html"]) assert.equal(R.geminiFile(x), "page", x);
  for (const x of ["Takeout/Gemini/gemini_gems_data.html", "Takeout/My Activity/Search/MyActivity.json", "Takeout/Drive/gemini.json", "Takeout/Drive/Gemini project/hr/talks.json", "Takeout/Drive/Gemini project/notes.html", "Takeout/My Activity/Gemini Apps/photo.png", "Other/My Activity/Gemini Apps/MyActivity.json"]) assert.equal(R.geminiFile(x), null, x);
  const starts = (x) => R.isGeminiList(JSON.stringify(x, null, 2));
  assert.equal(starts([row(0, "Hens?", "Four.")]), true);
  assert.equal(starts([{ title: "x", products: ["Gemini Apps"], time: "2026-12-20T15:00:00Z" }]), true);
  for (const x of [[], {}, [{ header: "Search", title: "Searched for gemini", products: ["Search"] }], [{ uuid: "1", name: "Gemini", chat_messages: [] }], [{ title: "Talk", messages: [{ header: "Gemini Apps" }] }]]) assert.equal(starts(x), false, JSON.stringify(x));
  assert.deepEqual(["[]", " [ ]\n", "[{}]", ""].map(R.isEmptyList), [true, true, false, false]);
});
await t("much text takes no time", () => {
  const big = "<".repeat(200_000) + "a <p " + "x".repeat(200_000) + "&".repeat(100_000);
  const from = Date.now();
  R.plainHtml(big);
  R.turnOf(row(0, "x", "", { titleUrl: `https://gemini.google.com/${"app/".repeat(50_000)}` }));
  assert.ok(Date.now() - from < 1_500, `${Date.now() - from} ms`);
});

// ─── the importer itself ───
const zip = (name, files) => fs.writeFileSync(path.join(downloads, name), makeZip(Object.entries(files)));
const all = () => fs.readdirSync(exportsTo, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(exportsTo, f)).isFile()).map((f) => f.replace(/\\/g, "/"));
const settle = async () => {
  for (let i = 0; i < 100 && (await I.readState()).job.status === "running"; i++) await new Promise((r) => setTimeout(r, 50));
};
const again = async () => {
  globalThis.__mcAutoImportAt = 0;
  await I.autoImportTick();
  await settle();
  return I.readState();
};

{
  await t("a Takeout zip in Downloads: its Gemini part is brought in, and nothing else leaves the zip", async () => {
    zip("takeout-20270101T120000Z-1-001.zip", {
      "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(90, "And in winter, what does the garden shop sell to its neighbours?", "Hay."), row(0, "When does the garden shop open, and who has the key?", "<p>In May.</p>")]),
      "Takeout/My Activity/Gemini Apps/photo.png": "x",
      "Takeout/My Activity/Search/MyActivity.json": "[]",
      "Takeout/Mail/All mail.mbox": "private",
    });
    const s = await again();
    assert.deepEqual(all(), ["takeout-20270101T120000Z-1-001-extracted/Takeout/Gemini/activity-1.json"]);
    assert.deepEqual([s.sources, s.duplicates, s.warnings, s.conversations.every((c) => c.processed)], [{ gemini: 2 }, 0, [], true]);
    const say = globalThis.__told.at(-1);
    assert.deepEqual([say.title, say.body, say.url], ["Your Gemini chats are in", "2 conversations are new. Claude sums them up for the shared memory, at most 40 a day.", "/import"]);
    assert.match(globalThis.__asked[0], /TITLE: When does the garden shop open, and who has the key\? \[gemini\]\nU: When does/);
  });
  await t("the next export brings only what is new", async () => {
    const before = globalThis.__asked.length;
    zip("takeout-20270102T120000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(400, "How many hens fit into the new barn, and who feeds them?", "Nine."), row(0, "When does the garden shop open, and who has the key?", "<p>In May.</p>")]) });
    const s = await again();
    assert.deepEqual([s.sources, s.duplicates], [{ gemini: 3 }, 1]);
    assert.equal(globalThis.__asked.length, before + 1);
    assert.match(globalThis.__told.at(-1).body, /^1 conversation is new\./);
    const told = globalThis.__told.length;
    await again();
    assert.equal(globalThis.__told.length, told, "an export is told of once");
    assert.doesNotMatch(globalThis.__asked.at(-1), /who has the key/);
  });
  await t("one without Gemini in it is left where it is; one made as a web page says what to choose", async () => {
    const before = all();
    zip("takeout-20270103T120000Z-1-001.zip", { "Takeout/Drive/plans.json": "[]" });
    const told = globalThis.__told.length;
    await again();
    assert.deepEqual([all(), globalThis.__told.length], [before, told]);
    zip("takeout-20270104T120000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/My Activity.html": "<html>" });
    const s = await again();
    assert.deepEqual(s.warnings, [`takeout-20270104T120000Z-1-001: ${R.AS_A_PAGE}`]);
    assert.deepEqual([globalThis.__told.at(-1).title, globalThis.__told.at(-1).body], ["Your chat export can't be read", R.AS_A_PAGE]);
    zip("takeout-20270104T130000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(900, "Where does the hay lie in winter, and who carries it there?", "In the loft.")]) });
    assert.deepEqual((await again()).warnings, [], "made again as JSON: the page before it is settled");
  });
  await t("one that can't be opened yet is looked at again; still the same after two hours, it is said once", async () => {
    const f = path.join(downloads, "takeout-20270105T120000Z-1-001.zip");
    const kept = () => JSON.parse(fs.readFileSync(path.join(dir, "data", "llm-auto-import.json"), "utf8"));
    const told = globalThis.__told.length;
    for (const words of ["half a zip", "half a zip, and more", "half a zip, and more", "half a zip, and more"]) {
      fs.writeFileSync(f, words);
      await again();
      assert.deepEqual([kept().seen[path.basename(f)], globalThis.__told.length], [undefined, told]);
    }
    await again();
    assert.deepEqual([globalThis.__told.length, globalThis.__told.at(-1).title, kept().bad[path.basename(f)]], [told + 1, "Your Google export can't be opened", undefined]);
    await again();
    assert.equal(globalThis.__told.length, told + 1);
    fs.rmSync(f);
  });
  await t("a folder of the owner's that is called Gemini stays in the zip, whatever lies in it", async () => {
    const before = all();
    const told = globalThis.__told.length;
    zip("takeout-20270106T120000Z-1-001.zip", {
      "Takeout/Drive/Gemini project/talks.json": JSON.stringify([{ uuid: "x-1", name: "Private", chat_messages: [{ sender: "human", text: "Nobody reads this, and it is long enough to count." }] }]),
      "Takeout/Drive/Gemini project/hr/talks.json": JSON.stringify([{ title: "Private", messages: [{ role: "user", content: "x" }] }]),
      "Takeout/Google Photos/Gemini night/IMG_1.jpg.json": JSON.stringify({ title: "IMG_1.jpg" }),
    });
    const s = await again();
    assert.deepEqual([all(), globalThis.__told.length, s.sources.claude], [before, told, undefined]);
    assert.doesNotMatch(globalThis.__asked.join(), /Nobody reads this/);
  });
  await t("names in any language, also such as no program of Windows can show", async () => {
    zip("takeout-20270107T120000Z-1-001.zip", { "Takeout/マイ アクティビティ/Gemini アプリ/マイアクティビティ.json": JSON.stringify([row(1_500, "Who paints the barn door this year, and in which color?", "Green.")]), "Takeout/Keep/🎉 party.json": "{}" });
    assert.match((await again(), globalThis.__told.at(-1).body), /^1 conversation is new\./);
    zip("takeout-20270108T120000Z-1-001.zip", { "Takeout/Meine Aktivitäten/Gemini-Apps/MeineAktivitäten.html": "<html>" });
    assert.deepEqual((await again()).warnings, [`takeout-20270108T120000Z-1-001: ${R.AS_A_PAGE}`]);
  });
  await t("the wrong part chosen, or a list with nothing in it: said, with what to choose", async () => {
    zip("takeout-20270109T120000Z-1-001.zip", { "Takeout/Gemini/gemini_gems_data.html": "<html>", "Takeout/archive_browser.html": "x" });
    await again();
    assert.equal(globalThis.__told.at(-1).body, R.NONE_IN.gems);
    zip("takeout-20270109T130000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": "[]" });
    await again();
    assert.equal(globalThis.__told.at(-1).body, R.NONE_IN.empty);
  });
  await t("a damaged zip brings nothing in, not even a part of it", async () => {
    const name = "takeout-20270110T120000Z-1-001.zip";
    zip(name, { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify(Array.from({ length: 300 }, (_, i) => row(5_000 + i * 60, `Question ${i} about the roof, the beds and the rhubarb: ${Math.sin(i)}`, `Answer ${Math.cos(i)}`))) });
    const b = fs.readFileSync(path.join(downloads, name));
    b.fill(0, 4_000, 4_400);
    fs.writeFileSync(path.join(downloads, name), b);
    const before = all();
    const s = await again();
    assert.deepEqual([all(), s.conversations.some((c) => /^Question/.test(c.title))], [before, false]);
    fs.rmSync(path.join(downloads, name));
  });
  await t("a conversation that went on is read again; another one with the same first question is another one", async () => {
    const day = "Good morning! What is there to do in the garden today, and what can wait?";
    zip("takeout-20270111T120000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(9_000, day, "Water the beds.")]) });
    await again();
    const asked = globalThis.__asked.length;
    zip("takeout-20270112T120000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(9_000, day, "Water the beds."), ...[1, 2, 3].map((i) => row(9_000 + i, `And after that, number ${i}?`, `Rest ${i}.`)), row(10_440, day, "Mow the lawn."), row(11_880, day, "Mend the gate.")]) });
    const s = await again();
    assert.equal(globalThis.__asked.length, asked + 1);
    for (const x of [/Rest 1\./, /Mow the lawn/, /Mend the gate/, /goes on from an earlier note/]) assert.match(globalThis.__asked.at(-1), x);
    assert.doesNotMatch(globalThis.__asked.at(-1), /Water the beds/, "what was summed up before isn't paid for again");
    assert.match(globalThis.__told.at(-1).body, /^2 conversations are new\. 1 conversation went on since the last export\. Claude sums them up/);
    assert.ok(s.conversations.every((c) => c.processed));
    await again();
    assert.equal(globalThis.__asked.length, asked + 1, "once");
  });
  await t("a long one that went on: its new part is read, not its beginning again, also where the export gives it another name", async () => {
    const first = "What goes into the plan for the garden this year, bed by bed, and in which order?";
    const long = (upTo) => Array.from({ length: upTo }, (_, i) => ({ sender: i % 2 ? "assistant" : "human", text: `${i ? `Part ${i}.` : first} ${"Rhubarb and hay. ".repeat(40)}` }));
    const put = (id, upTo) => fs.writeFileSync(path.join(exportsTo, "chats.json"), JSON.stringify([{ uuid: id, name: "Garden plan", created_at: "2026-12-01T10:00:00Z", chat_messages: long(upTo) }]));
    const read = async () => {
      await I.startDistill("claude", 40);
      await settle();
      return (await I.readState()).conversations.find((c) => c.title === "Garden plan");
    };
    put("g-1", 20);
    assert.deepEqual([(await read()).doneAt, /goes on/.test(globalThis.__asked.at(-1))], [20, false]);
    const asked = globalThis.__asked.length;
    put("g-1", 22); // too little to be worth it
    assert.deepEqual([(await read()).doneAt, globalThis.__asked.length], [20, asked]);
    put("g-1", 30);
    assert.deepEqual([(await read()).doneAt, globalThis.__asked.length], [30, asked + 1]);
    assert.match(globalThis.__asked.at(-1), /goes on from an earlier note: only its new part\)\nU: Part 20\./);
    assert.doesNotMatch(globalThis.__asked.at(-1), /bed by bed/);
    put("g-2", 30); // the same one under another id
    assert.deepEqual([(await read()).doneAt, globalThis.__asked.length], [30, asked + 1]);
    put("g-3", 41);
    assert.deepEqual([(await read()).doneAt, globalThis.__asked.length], [41, asked + 2]);
    assert.match(globalThis.__asked.at(-1), /\nU: Part 30\./);
    await I.resetProcessed();
    await read();
    assert.match(globalThis.__asked.slice(asked + 2).join(), /\[claude\]\nU: What goes into the plan/, "all over again means from its beginning");
    fs.rmSync(path.join(exportsTo, "chats.json"));
    await I.scan();
  });
  await t("an export in several parts: one without conversations says nothing when another one has them, or may still bring them", async () => {
    const gems = { "Takeout/Gemini/gemini_gems_data.html": "<html>" };
    const rows = { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(25_000, "Which beds get hay this year, and how much of it for each?", "All of them.")]) };
    zip("takeout-20270112T130000Z-1-001.zip", rows);
    zip("takeout-20270112T130000Z-1-002.zip", gems);
    const told = globalThis.__told.length;
    assert.deepEqual((await again()).warnings, []);
    assert.deepEqual(globalThis.__told.slice(told).map((x) => x.title), ["Your Gemini chats are in"]);
    zip("takeout-20270112T140000Z-1-001.zip", gems);
    fs.writeFileSync(path.join(downloads, "Unconfirmed 12.crdownload"), "half");
    await again();
    assert.equal(globalThis.__told.length, told + 1, "something is still being loaded");
    fs.rmSync(path.join(downloads, "Unconfirmed 12.crdownload"));
    await again();
    await again();
    assert.deepEqual(globalThis.__told.slice(told + 1).map((x) => x.body), [R.NONE_IN.gems]);
  });
  await t("a zip under another name in the exports folder: known by what is in it", async () => {
    zip("x.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(20_000, "How long does the hay last, and when is more of it needed?", "Till May.")]), "Takeout/Mail/All mail.mbox": "private", "Takeout/My Activity/Search/MyActivity.json": "[]" });
    fs.renameSync(path.join(downloads, "x.zip"), path.join(exportsTo, "Gemini export.zip"));
    fs.writeFileSync(path.join(exportsTo, "broken.zip"), "no zip");
    const s = await I.scan();
    assert.deepEqual(all().filter((f) => f.startsWith("Gemini export-")), ["Gemini export-extracted/Takeout/Gemini/activity-1.json"]);
    assert.ok(s.warnings.includes(`broken.zip: ${R.DAMAGED}`));
    fs.rmSync(path.join(exportsTo, "broken.zip"));
  });
  await t("the same trouble in a later export is said again, and goes when one could be read", async () => {
    const odd = (i) => ({ "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify(Array.from({ length: 5 }, (_, k) => ({ header: "Gemini Apps", title: "Something new", time: new Date(T + (30_000 + i * 9 + k) * min).toISOString(), products: ["Gemini Apps"] }))) });
    zip("takeout-20270113T120000Z-1-001.zip", odd(1));
    await again();
    zip("takeout-20270114T120000Z-1-001.zip", odd(2));
    const s = await again();
    assert.deepEqual([globalThis.__told.at(-1).title, globalThis.__told.at(-1).body], ["Your chat export can't be read", R.NOT_READ(5)]);
    assert.deepEqual(s.warnings, ["13", "14"].map((d) => `takeout-202701${d}T120000Z-1-001: ${R.NOT_READ(5)}`));
    zip("takeout-20270115T120000Z-1-001.zip", { "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(40_000, "What does the barn roof cost, and who can mend it before winter?", "Ask around.")]) });
    assert.deepEqual((await again()).warnings, []);
  });
}
await t("rows nobody can read are said, not passed over; the other exports still work", async () => {
  fs.mkdirSync(path.join(exportsTo, "by-hand"));
  fs.writeFileSync(path.join(exportsTo, "by-hand", "MyActivity.json"), JSON.stringify([{ header: "Gemini Apps", title: "Something new", time: new Date(T).toISOString(), products: ["Gemini Apps"] }]));
  fs.writeFileSync(path.join(exportsTo, "by-hand", "conversations.json"), JSON.stringify([{ uuid: "c-1", name: "Barn", created_at: "2026-12-01T10:00:00Z", chat_messages: [{ sender: "human", text: "Is the barn dry?" }] }, { uuid: "c-2", name: "Empty", chat_messages: [] }]));
  const s = await I.scan();
  assert.equal(s.sources.claude, 1);
  assert.ok(s.warnings.includes(`MyActivity.json: ${R.NOT_READ(1)}`), s.warnings.join("\n"));
});

process.chdir(os.tmpdir());
for (let i = 0; i < 20; i++)
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 250));
  }
console.log(`\n${n} tests passed`);
