// Unit test for rule 391: an email says which mailbox it comes from, and never leaves from another one. Run: node scripts/test-sender.mjs
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
registerHooks({ resolve: (s, c, next) => next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const S = await import("../lib/senderRules.ts");
const D = await import("../lib/draftRules.ts");
const P0 = await import("../lib/clientPulseRules.ts");
const MAIL = new URL("../lib/mailAgent.ts", import.meta.url).href;
const SEND = new URL("../lib/mailSend.ts", import.meta.url).href;
let n = 0;
const t = async (name, fn) => {
  await fn();
  console.log(`ok ${++n} - ${name}`);
};
const a = { id: "a1", label: "Garden", address: "nina@garden.example" };
const b = { id: "b2", label: "nina@shop.example", address: "nina@shop.example" };
const two = { list: [a, b], usual: "b2" };
const draft = (from, more = {}) => ({ ref: "client:p1", kind: "client", title: "Week 1", to: "Client A", at: 1, text: "Hi", sent: "Hi", held: [], subject: "S", address: "pat@seed.example", yes: { label: "Yes", after: "", path: "/api/client-pulse", body: { action: "send", id: "p1" } }, no: null, ...(from ? { from } : {}), ...more });

await t("its own mailbox, else the usual one, else the first; none when none is connected", () => {
  assert.equal(S.fromView(two, "a1").id, "a1");
  assert.equal(S.fromView(two).id, "b2");
  assert.equal(S.fromView({ list: [a, b], usual: "gone" }).id, "a1");
  assert.deepEqual(S.fromView({ list: [], usual: "" }), { id: "", list: [] });
});
await t("a chosen mailbox that isn't connected is said, never swapped in silence", () => {
  assert.deepEqual(S.fromView(two, "gone"), { id: "b2", list: [a, b], lost: true });
  assert.equal(S.fromView(two, "a1").lost, undefined);
  assert.equal(S.fromView(two, "").lost, undefined);
});
await t("what a card shows is what it sends with: the picked one while it is connected, else the offered one", () => {
  const f = S.fromView(two);
  assert.equal(S.shownBox(f, "a1").id, "a1");
  assert.equal(S.shownBox(f, "gone").id, "b2", "picked, then disconnected");
  assert.equal(S.shownBox(f).id, "b2");
  assert.equal(S.shownBox(S.fromView({ list: [], usual: "" })), undefined);
  assert.equal(S.shownBox(undefined, "a1"), undefined);
});
await t("every page that emails somebody says who it comes from", () => {
  const dir = new URL("../components/", import.meta.url);
  const all = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".tsx"));
  // the calls that email somebody from a page: a client's update, a follow-up, a watcher's email, a note, an update's Yes, any draft's Yes
  const sends = /action: "send", (?:id|key):|decision: "send"|action: "note-send"|action: "approve", id: r\.id, hash|yesBody\(/;
  const found = all.filter((f) => sends.test(readFileSync(new URL(f.replace(/\\/g, "/"), dir), "utf8")));
  assert.ok(found.length >= 6, found.join(", "));
  for (const f of found) assert.match(readFileSync(new URL(f.replace(/\\/g, "/"), dir), "utf8"), /<FromPick /, f);
});
await t("a mailbox's name, without its address twice", () => {
  assert.equal(S.mailboxSay(a), "Garden (nina@garden.example)");
  assert.equal(S.mailboxSay(b), "nina@shop.example");
});
await t("a client's own sender is kept, taken back, and only for a client we know", () => {
  assert.deepEqual(S.cleanSenders({ "Client A": "a1", Other: "b2", "Client B": "x y" }, { "Client B": "b2" }, ["Client A", "Client B"]), { "Client A": "a1" });
  assert.deepEqual(S.cleanSenders({ "Client A": "" }, { "Client A": "a1" }, ["Client A"]), {});
  assert.deepEqual(S.cleanSenders("no", { "Client A": "a1" }, ["Client A"]), { "Client A": "a1" });
});
await t("changing something else in the client settings keeps each client's sender", () => {
  const prev = { enabled: true, day: 5, hour: 16, clients: [], recipients: {}, senders: { "Client A": "a1" } };
  assert.deepEqual(P0.cleanPulseSettings({ hour: 9 }, prev, ["Client A"]).senders, { "Client A": "a1" });
});
await t("what another machine says is checked", () => {
  assert.deepEqual(S.cleanFrom({ id: "a1", list: [a, { id: 5 }], lost: true, fixed: "yes" }), { id: "a1", list: [a], lost: true });
  assert.equal(S.cleanFrom({ id: "zz", list: [a] }).id, "");
  for (const x of [null, "a1", {}, { id: "a1" }]) assert.equal(S.cleanFrom(x), undefined);
});
await t("the Yes carries the mailbox that was shown, or the one picked; a stream's own is the stream's", () => {
  const d = draft(S.fromView(two));
  assert.deepEqual(D.yesBody(d), { action: "send", id: "p1", to: "pat@seed.example", from: "b2" });
  assert.equal(D.yesBody(d, d.address, "a1").from, "a1");
  assert.equal("from" in D.yesBody(draft(S.fromView(two, "a1", true))), false);
  assert.equal("from" in D.yesBody(draft()), false, "an older home doesn't say it");
});
await t("no mailbox = no Yes, in words; an update that is posted all the same may go", () => {
  const none = S.fromView({ list: [], usual: "" });
  assert.match(D.yesProblem(draft(none)), /^No mailbox is connected in this network/);
  assert.equal(D.yesProblem(draft(S.fromView(two))), null);
  const people = [{ address: "pat@seed.example", on: true }];
  assert.equal(D.yesProblem(draft(none, { address: undefined, people })), null);
  assert.match(D.yesProblem(draft(none, { address: undefined, people, emailOnly: true })), /^No mailbox/);
  const gone = S.fromView(two, "gone", true);
  assert.equal(D.yesProblem(draft(gone, { address: undefined, people })), null);
  assert.equal(D.yesProblem(draft(gone, { address: undefined, people, emailOnly: true })), S.LOST_MAILBOX);
});

// the email agent itself, on made-up mailboxes in a folder of its own
const home = mkdtempSync(join(tmpdir(), "sender-"));
const was = process.cwd();
mkdirSync(join(home, "data"));
process.chdir(home);
const box = (x, more = {}) => ({ ...x, provider: "gmail", enabled: true, secret: "made-up", addedAt: 1, ...more });
const put = (accounts, settings = {}) => {
  writeFileSync("data/mail-accounts.json", JSON.stringify(accounts));
  writeFileSync("data/mail-agent.json", JSON.stringify(settings));
};
try {
  const M = await import(MAIL);
  const P = await import(SEND);
  await t("the mailboxes as they are now: paused or signed out ones send nothing", async () => {
    put([box(a), box(b), box({ id: "c3", label: "C", address: "c@barn.example" }, { enabled: false }), box({ id: "d4", label: "D", address: "d@barn.example" }, { secret: undefined })], { sender: "b2" });
    assert.deepEqual(await M.senders(), two);
    assert.deepEqual(await P.senders(), two);
  });
  await t("one that was asked for and isn't connected: an error, no other address", async () => {
    for (const account of ["gone", "c3", "d4"]) await assert.rejects(M.sendAsOwner({ to: "pat@seed.example", subject: "S", text: "Hi", account }), (e) => e.status === 409 && /Nothing was sent/.test(e.message), account);
  });
  await t("none connected: said with the way there", async () => {
    put([]);
    assert.deepEqual(await M.senders(), { list: [], usual: "" });
    await assert.rejects(M.sendAsOwner({ to: "pat@seed.example", subject: "S", text: "Hi" }), (e) => e.status === 409 && /Mailboxes & settings/.test(e.message));
  });
} finally {
  process.chdir(was);
  rmSync(home, { recursive: true, force: true });
}
console.log(`${n} checks passed`);
process.exit(0);
