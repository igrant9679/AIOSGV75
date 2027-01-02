// node --experimental-transform-types scripts/test-gemini-export.mjs — the Gemini app's conversations out of a Google Takeout export
// (rule 374): first the rules, then the real importer on made-up zips, in folders of its own. No Google, no model.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-export-"));
const home = path.join(dir, "home");
const downloads = path.join(home, "Downloads");
const exportsTo = path.join(dir, "exports");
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
  assert.deepEqual(R.geminiIn(["Takeout/My Activity/Gemini Apps/MyActivity.json", "Takeout/Mail/All.mbox"]), { rows: true, page: false });
  assert.deepEqual(R.geminiIn(["Takeout/My Activity/Gemini Apps/My Activity.html"]), { rows: false, page: true });
  assert.deepEqual(R.geminiIn(["Takeout/Gemini/gemini_gems_data.html", "Takeout/My Activity/Search/MyActivity.json", "Takeout/Drive/gemini.json"]), { rows: false, page: false });
});
await t("much text takes no time", () => {
  const big = "<".repeat(200_000) + "a <p " + "x".repeat(200_000) + "&".repeat(100_000);
  const from = Date.now();
  R.plainHtml(big);
  R.turnOf(row(0, "x", "", { titleUrl: `https://gemini.google.com/${"app/".repeat(50_000)}` }));
  assert.ok(Date.now() - from < 1_500, `${Date.now() - from} ms`);
});

// ─── the importer itself ───
const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const canZip = process.platform === "win32" || process.platform === "darwin";
const zip = (name, files) => {
  const from = fs.mkdtempSync(path.join(dir, "zip-"));
  for (const [f, words] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(from, f)), { recursive: true });
    fs.writeFileSync(path.join(from, f), words);
  }
  execFileSync(tar, ["-a", "-cf", path.join(downloads, name), "-C", from, "Takeout"]);
};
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

if (canZip) {
  await t("a Takeout zip in Downloads: its Gemini part is brought in, and nothing else leaves the zip", async () => {
    zip("takeout-20270101T120000Z-1-001.zip", {
      "Takeout/My Activity/Gemini Apps/MyActivity.json": JSON.stringify([row(90, "And in winter, what does the garden shop sell to its neighbours?", "Hay."), row(0, "When does the garden shop open, and who has the key?", "<p>In May.</p>")]),
      "Takeout/My Activity/Gemini Apps/photo.png": "x",
      "Takeout/My Activity/Search/MyActivity.json": "[]",
      "Takeout/Mail/All mail.mbox": "private",
    });
    const s = await again();
    assert.deepEqual(all(), ["takeout-20270101T120000Z-1-001-extracted/Takeout/My Activity/Gemini Apps/MyActivity.json"]);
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
  await t("one that can't be opened yet is looked at again", async () => {
    const f = path.join(downloads, "takeout-20270105T120000Z-1-001.zip");
    fs.writeFileSync(f, "half a zip");
    await again();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "data", "llm-auto-import.json"), "utf8")).seen["takeout-20270105T120000Z-1-001.zip"], undefined);
    fs.rmSync(f);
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
