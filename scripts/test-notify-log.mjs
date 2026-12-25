// node --experimental-strip-types scripts/test-notify-log.mjs
import assert from "node:assert/strict";
import { cleanEntry, cleanShared, cleanSpan, mergeNotify, notifyHealth, phoneDetail } from "../lib/notifyLogRules.ts";

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
};
const H = 3_600_000;

t("a record from another machine keeps only what it should", () => {
  assert.equal(cleanEntry(null), null);
  assert.equal(cleanEntry({ at: "x", channel: "phone" }), null);
  assert.equal(cleanEntry({ at: 1, channel: "email" }), null);
  const e = cleanEntry({ at: 5, channel: "telegram", what: "x".repeat(400), ok: "yes", detail: "fine", tag: "bad tag!", extra: 1 });
  assert.equal(e.what.length, 160);
  assert.equal(e.ok, false); // only a real true counts
  assert.equal(e.tag, undefined);
  assert.equal("extra" in e, false);
  assert.equal(cleanEntry({ at: 5, channel: "phone", tag: "machine-quiet", ok: true }).tag, "machine-quiet");
});

t("a shared file is checked whole", () => {
  assert.equal(cleanShared({ v: 2, host: "a", entries: [] }), null);
  const f = cleanShared({ v: 1, host: "Legion7", publishedAt: 9, entries: [{ at: 1, channel: "phone", ok: true }, { nope: 1 }] });
  assert.equal(f.entries.length, 1);
  assert.equal(f.label, "Legion7");
});

t("every machine's sends together, newest first, this machine never twice", () => {
  const now = 100 * H;
  const self = { host: "WIN-R18", label: "Raider18", entries: [{ at: now - H, channel: "telegram", what: "a", ok: true, detail: "" }] };
  const shared = [
    { v: 1, host: "IdrisLegion7", label: "Legion7", publishedAt: now - 60_000, entries: [{ at: now - 2 * H, channel: "phone", what: "b", ok: false, detail: "" }, { at: now - 9 * 24 * H, channel: "phone", what: "old", ok: true, detail: "" }] },
    { v: 1, host: "win-r18", label: "Raider18 (stale copy)", publishedAt: now - H, entries: [{ at: now - H, channel: "telegram", what: "a", ok: true, detail: "" }] },
  ];
  const v = mergeNotify(self, shared, now - 7 * 24 * H, now);
  assert.deepEqual(v.entries.map((e) => e.what), ["a", "b"]);
  assert.equal(v.entries[1].label, "Legion7");
  assert.deepEqual(v.counts, { phone: 1, telegram: 1, failed: 1 });
  assert.equal(v.machines.length, 2);
  assert.equal(v.machines[0].self, true);
});

t("spans", () => {
  assert.equal(cleanSpan(null), 7 * 24 * H);
  assert.equal(cleanSpan("24h"), 24 * H);
  assert.equal(cleanSpan("3"), 3 * 24 * H);
  assert.equal(cleanSpan("999d"), 30 * 24 * H);
  assert.equal(cleanSpan("0h"), H);
  assert.equal(cleanSpan("soon"), 7 * 24 * H);
});

t("phone outcome in words", () => {
  assert.equal(phoneDetail({ sent: 0, failed: 0, gone: 0, total: 0, labels: [] }), "nobody has phone notifications switched on");
  assert.equal(phoneDetail({ sent: 2, failed: 0, gone: 0, total: 2, labels: ["iPhone", "Windows"] }), "to 2 of 2 devices (iPhone, Windows)");
  assert.equal(phoneDetail({ sent: 0, failed: 1, gone: 1, total: 2, labels: [] }), "to 0 of 2 devices; 1 refused by the push service, 1 no longer valid (removed)");
  // rule 215: Idris-2 was offline and 50 sends read "2 refused by the push service"
  assert.equal(phoneDetail({ sent: 0, failed: 2, unreached: 2, gone: 0, total: 2, labels: [] }), "to 0 of 2 devices; the push service couldn't be reached for 2 (this machine's own connection)");
  assert.equal(phoneDetail({ sent: 0, failed: 2, unreached: 1, gone: 0, total: 2, labels: [] }), "to 0 of 2 devices; 1 refused by the push service, the push service couldn't be reached for 1 (this machine's own connection)");
});

t("can alerts reach the owner", () => {
  const tg = (ok, at, detail = ok ? "accepted" : "Bot API 400: chat not found") => ({ at, channel: "telegram", what: "x", ok, detail, label: "Legion7" });
  const ph = (ok, at, detail, tag = "machine-quiet") => ({ at, channel: "phone", what: "x", ok, detail, tag, label: "Legion7" });
  // the case found on 2026-12-08: only a Windows browser signed up
  let v = notifyHealth([{ label: "Windows (Edge)" }], [tg(true, 5)], true);
  assert.equal(v.level, "info");
  assert.match(v.detail, /Only Windows \(Edge\) gets phone notifications: no phone/);
  assert.match(v.fix, /phone/);
  v = notifyHealth([], [], true);
  assert.equal(v.level, "info");
  assert.match(v.detail, /No device gets phone notifications/);
  // all well
  v = notifyHealth([{ label: "iPhone (Safari)" }], [tg(true, 5), ph(true, 4, "to 1 of 1 devices")], true);
  assert.equal(v.level, "ok");
  assert.match(v.detail, /1 phone notification and 1 Telegram message got through.*iPhone \(Safari\)/);
  // the latest Telegram failed: warn; an older failure the latest put right: info
  v = notifyHealth([{ label: "Android (Chrome)" }], [tg(false, 9), tg(true, 5)], true);
  assert.equal(v.level, "warn");
  assert.match(v.detail, /last Telegram message \(from Legion7\) didn't get through: Bot API 400/);
  v = notifyHealth([{ label: "Android (Chrome)" }], [tg(true, 9), tg(false, 5)], true);
  assert.equal(v.level, "info");
  // a phone refused by its push service is a warning; a test send is not judged
  v = notifyHealth([{ label: "iPhone (Safari)" }], [ph(false, 9, "to 0 of 1 device; 1 refused by the push service")], true);
  assert.equal(v.level, "warn");
  v = notifyHealth([{ label: "iPhone (Safari)" }], [ph(false, 9, "to 0 of 1 device; 1 refused by the push service", "test")], true);
  assert.equal(v.level, "ok");
  // no Telegram chat for the network
  assert.equal(notifyHealth([{ label: "iPhone (Safari)" }], [], false).level, "info");
});

console.log(`${n} tests passed`);
