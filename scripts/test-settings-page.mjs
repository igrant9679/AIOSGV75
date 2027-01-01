/** Rule 352: what each folded part of Settings says about itself, and that every address of a setting leads to a part that is there. node --experimental-transform-types scripts/test-settings-page.mjs */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const r = await import("../lib/settingsSaysRules.ts");
const { SETTING_PLACES, findSettings, panelId } = await import("../lib/settingsIndex.ts");
const H = 3_600_000, NOW = new Date(2027, 0, 5, 12, 0).getTime();
const says = (x, text, bad = false) => assert.deepEqual([x.text, Boolean(x.bad)], [text, bad]);
const day = (d) => `day ${d}`;

{
  for (const f of [r.hermesSays(null, null, NOW), r.ownWorkSays(null), r.toolsSays(null, false), r.setupLeftSays(null), r.modelsSays(null), r.connectedSays(null), r.addedSays(null), r.networkSays(null), r.phoneSays(null), r.groupSays(null), r.profileSays(null, day)]) says(f, "Looking…");
  console.log("ok - no answer yet: nothing is claimed");
}
{
  const bot = (name, more = {}) => ({ name, model: "some/model", provider: "nous", ...more });
  const neon = (state) => bot("neon", { ultra: true, provider: "google-ai-ultra", signIn: { state, ...(state === "ok" ? { hoursLeft: 100, at: NOW } : { at: NOW }) } });
  const m = (label, ...bots) => ({ label, bots });
  says(r.hermesSays([m("Office PC", bot("default")), m("Kitchen PC", bot("default"), neon("ok")), m("Attic PC")], { ready: true, label: "Kitchen PC" }, NOW), "Kitchen PC answers you on the Hub. Hermes on 2 machines");
  says(r.hermesSays([m("Office PC", bot("default"), neon("expired")), m("Kitchen PC", neon("expired"))], null, NOW), "neon on Office PC and Kitchen PC can't answer: the Google sign-in ran out", true);
  says(r.hermesSays([m("Office PC", bot("default", { model: undefined }))], null, NOW), "No model picked for Hermes on Office PC", true);
  says(r.hermesSays([m("Office PC")], null, NOW), "No machine has Hermes yet");
  says(r.hermesMachineSays(m("Office PC", bot("default"), bot("glm"), bot("qwen")), NOW), "some/model · also glm and qwen");
  says(r.hermesMachineSays(m("Office PC", bot("default"), neon("out")), NOW), "neon can't answer: the Google sign-in ran out", true);
  assert.equal(r.botTrouble(bot("neon", { signIn: { state: "expired", at: NOW } }), NOW), null, "a sign-in it no longer uses is no trouble");
  console.log("ok - Hermes: who answers, or which Bot can't and where");
}
{
  const own = (n, mine = 0) => Array.from({ length: n }, (_, i) => ({ label: `Job ${i + 1}`, def: "haiku", model: i < mine ? "opus" : "haiku" }));
  says(r.ownWorkSays(own(21)), "21 jobs, each on its usual Claude model");
  says(r.ownWorkSays(own(21, 1)), "You changed Job 1; the other 20 are on their usual model");
  const t = (label, claude, codex, clis = {}) => ({ label, clis, claude: { state: claude }, codex: { state: codex } });
  says(r.toolsSays([t("A", "ok", "ok"), t("B", "ok", "none")], false), "Claude is signed in on all 2");
  says(r.toolsSays([t("A", "ok", "ok"), t("B", "ok", "none")], true), "Their newest versions are being installed");
  says(r.toolsSays([t("A", "out", "ok"), t("B", "soon", "never")], true), "Claude is signed out on A; it ends soon on B", true);
  says(r.toolsSays([t("A", "soon", "failing")], false), "Codex is signed out on A; Claude's sign-in ends soon on A", true);
  says(r.toolsSays([t("A", "ok", "api")], false), "Codex is billed for every run on A", true);
  says(r.codexSays([t("A", "ok", "ok"), t("B", "ok", "ok")]), "Signed in on all 2 machines");
  says(r.codexSays([t("A", "ok", "ok"), t("B", "ok", "none"), t("C", "ok", "never")]), "Signed in on 1 machine");
  says(r.codexSays([t("A", "ok", "out")]), "Signed out on A", true);
  says(r.codexSays([t("A", "ok", "api")]), "On an API key that is billed for every run on A", true);
  says(r.codexSays([t("A", "ok", "none")]), "Not signed in on any machine");
  console.log("ok - Daedalus's own work, and the sign-ins of Claude and Codex");
}
{
  const item = (title, state, when) => ({ title, state, when });
  says(r.setupLeftSays({ line: "2 when you like; 8 set up.", items: [item("X", "todo", "later")] }), "2 when you like; 8 set up.");
  says(r.setupLeftSays({ line: "1 needs you.", items: [item("Alerts on your phone", "todo", "now"), item("Y", "done", "now")] }), "Alerts on your phone", true);
  says(r.modelsSays([{ name: "Garden", hasKey: true }, { name: "Seeds", hasKey: false }]), "No key yet for Seeds", true);
  says(r.modelsSays([]), "None added yet");
  says(r.connectedSays([{ label: "One", configured: false }]), "None connected");
  const lev = (label, behind, online = true) => ({ label, behind, online });
  assert.equal(r.levelSays([lev("A", false), lev("B", false)]), "The same everywhere");
  assert.equal(r.levelSays([lev("A", false), lev("B", true, false)]), "Behind on at least one tool: B (off)", "a machine that is off isn't the same");
  assert.equal(r.levelSays([lev("B", true, false), lev("A", true)]), "Behind on at least one tool: A and B (off)");
  says(r.connectedSays([{ label: "One", configured: true }, { label: "Two", configured: true }]), "One and Two connected");
  says(r.addedSays([]), "None added");
  says(r.networkSays({ networkName: "Garden shop", vaultOk: true, telegram: { chatId: "", tokenSet: false } }), "Garden shop · Telegram isn't set up");
  says(r.networkSays({ networkName: "Garden shop", vaultOk: false, telegram: { chatId: "1", tokenSet: true } }), "This machine's vault folder can't be found", true);
  says(r.phoneSays({ enabled: false, listening: false, devices: [] }), "Off on this machine");
  says(r.phoneSays({ enabled: true, listening: false, devices: [] }), "On, but phones can't reach this machine", true);
  says(r.phoneSays({ enabled: true, listening: true, devices: [1] }), "On · 1 device signed in");
  const group = { self: "OFFICE", master: "KITCHEN", masterIsSelf: false, vaultOk: true, config: { enabled: true, role: "workstation" }, nodes: [{ host: "OFFICE", label: "Office PC" }, { host: "KITCHEN", label: "Kitchen PC" }] };
  says(r.groupSays(group), "Kitchen PC is the master · 2 machines");
  says(r.groupSays({ ...group, master: null }), "No machine is the master", true);
  says(r.groupSays({ ...group, config: { enabled: false, role: "" }, master: null }), "This machine works by itself");
  console.log("ok - amber only for what the owner can put right in that part");
}
{
  const note = "---\ntype: profile\ndate: 2027-01-04\n---\n# User Profile\ndate: 1999-01-01";
  assert.equal(r.noteDay(note), "2027-01-04");
  assert.equal(r.noteDay("no first lines\ndate: 2027-01-04"), null);
  const v = (more) => ({ exists: true, note, lastRun: null, lastStatus: null, ...more });
  says(r.profileSays(v(), day), "What every agent knows about you, written day 2027-01-04");
  says(r.profileSays(v({ lastRun: NOW - 63 * 24 * H, lastStatus: "failed · signed out" }), day), "What every agent knows about you, written day 2027-01-04");
  says(r.profileSays(v({ lastRun: NOW, lastStatus: "failed · signed out" }), day), "The last try didn't work; written day 2027-01-04", true);
  says(r.profileSays(v({ lastRun: NOW, lastStatus: "updated · 1400 chars" }), day), "What every agent knows about you, written day 2027-01-04");
  says(r.profileSays({ exists: false, note: "", lastRun: null, lastStatus: null }, day), "Not written yet");
  console.log("ok - the profile goes by its own day, not by an old failure of this machine");
}
{
  const part = (hash, search = "") => r.settingsPart(hash, search);
  assert.deepEqual([part("#models-settings"), part("#models-settings", "?part=sessions"), part("", "?part=sessions"), part("#claude=OFFICE"), part("#codex=OFFICE"), part("", "?signin=OFFICE%2Fneon"), part("#hermes"), part("")], ["hermes", "claude-codex", "claude-codex", "claude-codex", "claude-codex", "hermes", null, null]);
  console.log("ok - the addresses on cards and alerts that are already out still arrive");
}
{
  const src = ["components/SettingsSection.tsx", "components/SetupLeft.tsx", "components/ServiceKeysPanel.tsx", "components/PublishingPanel.tsx", "components/NetworkSettingsPanel.tsx", "components/PhoneAccessPanel.tsx", "components/ClusterPanel.tsx", "components/UserProfilePanel.tsx", "components/settings/ModelsSettings.tsx"].map((f) => fs.readFileSync(f, "utf8"));
  const panels = src.flatMap((s) => [...s.matchAll(/<Panel\b[^>]*?\btitle="([^"]+)"/g)].map((x) => panelId(x[1])));
  assert.equal(panels.length, 14, `the parts of Settings: ${panels.join(", ")}`);
  for (const s of src) for (const x of s.matchAll(/<Panel\b(?:[^>{]|\{(?:[^{}]|\{[^{}]*\})*\})*>/g)) assert.match(x[0], /\bsays=/, `a part without a line about itself: ${x[0].slice(0, 80)}`);
  const index = SETTING_PLACES.filter((p) => p.href.startsWith("/settings#")).map((p) => p.href.split("#")[1]);
  assert.deepEqual([...new Set(index)].filter((id) => !panels.includes(id)), [], "a found setting leads to a part that isn't there");
  assert.deepEqual(panels.filter((id) => !index.includes(id)), [], "a part of Settings the search doesn't know");
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
  for (const f of [...files("components"), ...files("lib")].filter((f) => !f.endsWith("whatsNew.ts")))
    for (const x of fs.readFileSync(f, "utf8").matchAll(/["`]\/settings#([a-z0-9-]+)["`]/g)) assert.ok(panels.includes(x[1]), `${f} leads to /settings#${x[1]}, which isn't there`);
  assert.equal(findSettings("email model")[0].href, "/settings#daedalus-s-own-work");
  console.log("ok - every part says how it stands, can be found, and every link to one arrives");
}
