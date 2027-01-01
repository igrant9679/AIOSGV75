import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

// Unit test for lib/remoteCheck.ts (Fleet → Remote actions: merging every machine's log, and
// flagging a request its named sender has no record of sending).
// Run: node scripts/test-remote-log.mjs   (Node 23.6+ reads the .ts file directly)
const here = path.dirname(fileURLToPath(import.meta.url));
const { crossCheck } = await import(pathToFileURL(path.join(here, "..", "lib", "remoteCheck.ts")).href);

const NOW = Date.UTC(2026, 10, 26, 18, 0);
const M = 60_000;
const e = (o) => ({ kind: "reply", via: "vault", what: "x", outcome: "accepted", ...o });
const legion = {
  v: 1,
  host: "legion",
  label: "Legion7",
  publishedAt: NOW - 5 * M,
  coversFrom: NOW - 600 * M,
  entries: [
    e({ id: "a", dir: "in", host: "legion", from: "raider", at: NOW - 60 * M }),
    e({ id: "b", dir: "in", host: "legion", from: "raider", at: NOW - 50 * M }), // raider never sent b
    e({ id: "c", dir: "in", host: "legion", from: "area51", at: NOW - 40 * M }), // area51 keeps no log
    e({ id: "d", dir: "in", host: "legion", from: "raider", at: NOW - 40 * M, outcome: "refused" }),
    e({ id: "f", dir: "in", host: "legion", from: "raider", at: NOW - 2 * M }), // newer than raider's last share
  ],
};
const raider = {
  v: 1,
  host: "raider",
  label: "Raider18",
  publishedAt: NOW - 3 * M,
  coversFrom: NOW - 900 * M,
  entries: [
    e({ id: "a", dir: "out", host: "legion", from: "raider", at: NOW - 61 * M, outcome: "sent", status: "done" }),
    e({ id: "z", dir: "out", host: "legion", from: "raider", at: NOW - 70 * M, outcome: "sent" }),
  ],
};

const rows = crossCheck([raider, legion], NOW);
const row = (id) => rows.find((r) => r.id === id);
let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log(`ok ${n} - ${name}`);
};

t("one row per action: the target's 'in' record, with the sender's status folded in", () => {
  assert.equal(rows.filter((r) => r.id === "a").length, 1);
  assert.equal(row("a").dir, "in");
  assert.equal(row("a").status, "done");
  assert.equal(row("a").unmatched, undefined);
});
t("a request the named sender has no record of sending is flagged", () => assert.match(row("b").unmatched, /Raider18|raider/));
t("no flag when the sender keeps no log (older version)", () => assert.equal(row("c").unmatched, undefined));
t("no flag on a refused request (nothing ran)", () => assert.equal(row("d").unmatched, undefined));
t("no flag before the sender has shared since the request", () => assert.equal(row("f").unmatched, undefined));
t("an 'out' with no 'in' yet is still shown", () => assert.equal(row("z").dir, "out"));
t("no flag when the sender's log doesn't reach back that far", () => {
  const r = crossCheck([{ ...raider, coversFrom: NOW - 45 * M }, legion], NOW);
  assert.equal(r.find((x) => x.id === "b").unmatched, undefined);
});
t("before the id fix: an update that joined one waiting matches an 'out' of the same kind and machine within 2 min", () => {
  const T = Date.UTC(2026, 11, 9, 14, 32);
  const tgt = { v: 1, host: "legion", label: "Legion7", publishedAt: T + 60 * M, coversFrom: T - 600 * M, entries: [e({ id: "sj-new", dir: "in", kind: "update", host: "legion", from: "winai5", at: T })] };
  const snd = { v: 1, host: "winai5", label: "WINAI5", publishedAt: T + 60 * M, coversFrom: T - 600 * M, entries: [e({ id: "sj-old", dir: "out", kind: "update", host: "legion", from: "winai5", at: T + 50, outcome: "sent" })] };
  assert.equal(crossCheck([tgt, snd], T + 61 * M).find((x) => x.id === "sj-new").unmatched, undefined);
  const far = { ...snd, entries: [{ ...snd.entries[0], at: T + 10 * M }] };
  assert.match(crossCheck([tgt, far], T + 61 * M).find((x) => x.id === "sj-new").unmatched, /WINAI5/);
});
t("before the id fix: a build hand-off isn't judged (its taker kept no record); after it, ids must match", () => {
  const T = Date.UTC(2026, 11, 9, 21, 44);
  const mk = (at) => [
    { v: 1, host: "legion", label: "Legion7", publishedAt: at + 60 * M, coversFrom: at - 600 * M, entries: [e({ id: "build-c0729f1-x1", dir: "in", kind: "update", host: "legion", from: "idris2", at })] },
    { v: 1, host: "idris2", label: "Idris-2", publishedAt: at + 60 * M, coversFrom: at - 600 * M, entries: [] },
  ];
  assert.equal(crossCheck(mk(T), T + 61 * M)[0].unmatched, undefined);
  const L = Date.UTC(2026, 11, 11, 9, 0);
  assert.match(crossCheck(mk(L), L + 61 * M)[0].unmatched, /Idris-2/);
});
// rule 349: doors where each end writes an id of its own, and the two that wrote nothing down at the sender
const pair = (at, inn, outs) => [
  { v: 1, host: "legion", label: "Legion7", publishedAt: at + 60 * M, coversFrom: at - 600 * M, entries: [e({ dir: "in", host: "legion", from: "raider", via: "lan", at, ...inn })] },
  { v: 1, host: "raider", label: "Raider18", publishedAt: at + 60 * M, coversFrom: at - 600 * M, entries: outs.map((o) => e({ dir: "out", host: "legion", from: "raider", outcome: "sent", ...o })) },
];
const flag = (at, inn, outs) => crossCheck(pair(at, inn, outs), at + 61 * M).find((x) => x.dir === "in").unmatched;
const LATER = Date.UTC(2027, 0, 8, 9, 0);
t("a door where each end makes its own id is matched by kind, machine and time", () => {
  assert.equal(flag(LATER, { id: "wake-mk3c2a1b", kind: "wake" }, [{ id: "wake-mk3c2a0z", kind: "wake", at: LATER - 800 }]), undefined);
  assert.equal(flag(LATER, { id: "backup-mk3c2a1b", kind: "backup" }, [{ id: "backup-mk3c2a0z-legion", kind: "backup", at: LATER + 100_000 }]), undefined);
});
t("... and flagged when nothing of that kind was sent there then", () => {
  assert.match(flag(LATER, { id: "wake-mk3c2a1b", kind: "wake" }, []), /Raider18/);
  assert.match(flag(LATER, { id: "wake-mk3c2a1b", kind: "wake" }, [{ id: "wake-x", kind: "wake", at: LATER - 10 * M }]), /Raider18/);
  assert.match(flag(LATER, { id: "wake-mk3c2a1b", kind: "wake" }, [{ id: "wake-x", kind: "wake", host: "area51", at: LATER }]), /Raider18/);
  assert.match(flag(LATER, { id: "wake-mk3c2a1b", kind: "wake" }, [{ id: "b-x", kind: "backup", at: LATER }]), /Raider18/);
});
t("a machine woken through a third one: both name it, and only then", () => {
  const sent = (what) => [{ id: "wake-mk3c2a0z", kind: "wake", host: "AREA-51", what, at: LATER - 800 }];
  const inn = { id: "wake-mk3c2a1b", kind: "wake", what: "Wake area-51" };
  assert.equal(flag(LATER, inn, sent("Wake AREA-51 (sent by Legion7)")), undefined);
  assert.match(flag(LATER, inn, sent("Wake ATTIC (sent by Legion7)")), /Raider18/);
});
t("a request with an id from its sender is never matched by time", () =>
  assert.match(flag(LATER, { id: "sj-mk3c2a1b", kind: "reply" }, [{ id: "sj-other", kind: "reply", at: LATER }]), /Raider18/));
t("Email and Work from before both ends wrote it down aren't judged; newer ones are", () => {
  const T = Date.UTC(2026, 11, 31, 22, 53);
  assert.equal(flag(T, { id: "talos-80aedeccb53f", kind: "talos", what: "Talos: POST /api/mail?local=1 — Email: folders" }, []), undefined);
  assert.equal(flag(T, { id: "work-mk3c2a1b", kind: "work" }, []), undefined);
  assert.match(flag(T, { id: "talos-80aedeccb53f", kind: "talos", what: "Talos: POST /api/schedules" }, []), /Raider18/);
  assert.match(flag(LATER, { id: "talos-80aedeccb53f", kind: "talos", what: "Talos: POST /api/mail?local=1 — Email: folders" }, []), /Raider18/);
  assert.match(flag(LATER, { id: "work-mk3c2a1b", kind: "work" }, []), /Raider18/);
});
t("whoever asks the home of Email, Work or the outputs writes it down", () => {
  const src = (f) => fs.readFileSync(path.join(here, "..", f), "utf8");
  assert.match(src("app/api/mail/route.ts"), /homePost\(home, "\/api\/mail\?local=1"/);
  assert.match(src("app/api/work/route.ts"), /if \(method === "POST"\) await sent\(home/);
  assert.match(src("app/api/work/route.ts"), /await sent\(node, "Move Work there"/);
  assert.match(src("app/api/outputs/route.ts"), /outfill-.*dir: "out"/);
});
t("newest first", () => assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].at >= r.at)));

console.log(`\n${n} passed`);
