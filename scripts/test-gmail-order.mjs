import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// Rule 330: a mail server sends the parts of a message in an order of its own (Gmail the text before the headers). The
// real email agent (lib/mailAgent.ts, mailImap.ts) against a stand-in IMAP server, with a pretend Claude.
// Run: node --experimental-transform-types scripts/test-gmail-order.mjs
const ME = fileURLToPath(import.meta.url);
const LIB = path.join(path.dirname(ME), "..", "lib");
if (!process.env.GMAIL_ORDER_TEST) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-gmail-"));
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", ME], { cwd: dir, stdio: "inherit", env: { ...process.env, GMAIL_ORDER_TEST: dir, VAULT_DIR: dir, USERPROFILE: dir, HOME: dir, PORT: "9" } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}

// ── the stand-in server ──
const DAY = 86_400_000;
const now = Math.floor(Date.now() / 1000) * 1000;
const W = (globalThis.__w = { order: "text-first", boxes: {}, next: {}, log: [], asked: [], told: [], quiet: false, looked: [], site: () => null, verdict: () => ({}) });
const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const imapTime = (t) => ((d) => `${String(d.getUTCDate()).padStart(2, " ")}-${month[d.getUTCMonth()]}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`)(new Date(t));
const put = (box, m) => {
  const uid = (W.next[box] = (W.next[box] ?? 100) + 1);
  (W.boxes[box] ??= new Map()).set(uid, { seen: false, ...m });
  return uid;
};
const email = (from, subject, hoursAgo, o = {}) => ({
  date: now - hoursAgo * 3_600_000,
  head: o.noHead ? "" : [`From: ${from}`, "To: sam@harbour.example", `Subject: ${subject}`, `Message-ID: <${o.id ?? subject.replace(/\W/g, "")}@mail.example>`, ...(o.type ? [`Content-Type: ${o.type}`] : []), ...(o.unsub ? ["List-Unsubscribe: <https://news.example/u>"] : []), ...(o.unsub === "one-click" ? ["List-Unsubscribe-Post: List-Unsubscribe=One-Click"] : []), "", ""].join("\r\n"),
  text: o.text ?? `Hello Sam,\r\nthis is about ${subject}.\r\n`,
});
const literal = (s) => `{${Buffer.byteLength(s)}}\r\n${s}`;
const quoted = (s) => `"${s.replace(/(["\\])/g, "\\$1")}"`;
/** one message's answer, its parts the way this server likes them */
function answer(n, uid, m, what) {
  const parts = [];
  const head = /BODY\.PEEK\[(HEADER\.FIELDS \(([^)]*)\))\]/.exec(what);
  if (head) {
    const want = head[2].toLowerCase().split(" ");
    const lines = m.head.split("\r\n").filter((l) => want.includes(l.split(":")[0].toLowerCase()));
    parts.push(`BODY[${head[1]}] ${literal(`${lines.join("\r\n")}${lines.length ? "\r\n" : ""}\r\n`)}`);
  }
  const text = /BODY\.PEEK\[TEXT\]<0\.(\d+)>/.exec(what);
  if (text) parts.push(`BODY[TEXT]<0> ${m.text === "" ? "NIL" : W.order === "quoted" && !/[\r\n]/.test(m.text) ? quoted(m.text) : literal(m.text.slice(0, Number(text[1])))}`);
  if (/BODY\.PEEK\[\]</.test(what)) parts.push(`BODY[]<0> ${literal(m.head + m.text)}`);
  if (W.order !== "head-first") parts.reverse();
  if (/X-GM-LABELS/.test(what)) parts.splice(1, 0, `X-GM-LABELS (${(m.labels ?? []).map((l) => (/^[\w/]+$/.test(l) ? l : quoted(l))).join(" ")})`);
  const flags = `FLAGS (${m.seen ? "\\Seen" : ""})`;
  const rest = [`UID ${uid}`, ...(/FLAGS/.test(what) ? [flags] : []), ...(/INTERNALDATE/.test(what) ? [`INTERNALDATE "${imapTime(m.date)}"`] : [])];
  return `* ${n} FETCH (${(W.order === "quoted" ? [...parts, ...rest] : [...rest, ...parts]).join(" ")})\r\n`;
}
class Sock extends EventEmitter {
  constructor() {
    super();
    this.at = "INBOX";
    this.wait = Promise.resolve();
    queueMicrotask(() => this.say("* OK ready\r\n"));
  }
  /** in uneven pieces, as a network does */
  say(s) {
    const b = Buffer.from(s, "utf8");
    this.wait = this.wait.then(async () => {
      for (let i = 0; i < b.length; ) {
        const n = 1 + Math.floor(Math.random() * 900);
        this.emit("data", b.subarray(i, i + n));
        i += n;
        if (Math.random() < 0.2) await new Promise((r) => setImmediate(r));
      }
    });
  }
  destroy() {}
  write(raw) {
    const line = String(raw).replace(/\r\n$/, "");
    const [, tag, c] = /^(\S+) (.*)$/s.exec(line);
    W.log.push(c.replace(/^LOGIN .*/, "LOGIN"));
    const ok = (s = "") => this.say(`${s}${tag} OK done\r\n`);
    const box = () => (W.boxes[this.at] ??= new Map());
    let m;
    // as Gmail does it: what it can is said when asked, not with the sign-in
    if (/^LOGIN/.test(c)) return ok();
    if (/^CAPABILITY/.test(c)) return ok(`* CAPABILITY IMAP4rev1 UIDPLUS MOVE${W.gm ? " X-GM-EXT-1" : ""}\r\n`);
    if ((m = /^SELECT "?(.*?)"?$/.exec(c))) return W.boxes[m[1]] && m[1] !== W.closed ? ((this.at = m[1]), ok()) : this.say(`${tag} NO no such folder\r\n`);
    if (/^LIST/.test(c)) return ok(Object.keys(W.boxes).map((b) => `* LIST (${b.includes("Trash") ? "\\Trash" : b.includes("Sent") ? "\\Sent" : b.includes("All Mail") ? "\\All" : ""}) "/" "${b}"\r\n`).join(""));
    if ((m = /^CREATE "?(.*?)"?$/.exec(c))) return (W.boxes[m[1]] ??= new Map()), ok();
    if (/^SUBSCRIBE|^LOGOUT|^NOOP/.test(c)) return ok();
    if ((m = /^UID SEARCH SINCE (\S+)$/.exec(c))) return ok(`* SEARCH ${[...box()].filter(([, x]) => x.date >= Date.parse(`${m[1]} UTC`) - DAY).map(([u]) => u).join(" ")}\r\n`);
    if ((m = /^UID SEARCH HEADER Message-ID "(.*)"$/i.exec(c))) return ok(`* SEARCH ${[...box()].filter(([, x]) => x.head.includes(m[1])).map(([u]) => u).join(" ")}\r\n`);
    if ((m = /^UID SEARCH (?:SINCE (\S+) )?FROM "(.*)"$/.exec(c))) return ok(`* SEARCH ${[...box()].filter(([, x]) => (!m[1] || x.date >= Date.parse(`${m[1]} UTC`)) && /^From: (.*)$/m.exec(x.head)?.[1].toLowerCase().includes(m[2].toLowerCase())).map(([u]) => u).join(" ")}\r\n`);
    if ((m = /^UID FETCH (\S+) \((.*)\)$/.exec(c))) {
      const want = m[1].split(",").map(Number);
      const all = [...box()];
      // a flag changed meanwhile, on a phone: told in between, in a line of its own
      return ok(`* 1 FETCH (FLAGS (\\Seen) UID ${want[0]})\r\n${all.map(([u, x], i) => (want.includes(u) ? answer(i + 1, u, x, m[2]) : "")).join("")}`);
    }
    if ((m = /^UID STORE (\S+)/.exec(c))) return ok();
    if ((m = /^UID MOVE (\S+) "?(.*?)"?$/.exec(c))) {
      const went = m[1].split(",").map(Number).filter((u) => box().has(u)).map((u) => {
        const to = put(m[2], box().get(u));
        box().delete(u);
        return [u, to];
      });
      return ok(`* OK [COPYUID 1 ${went.map((x) => x[0]).join(",")} ${went.map((x) => x[1]).join(",")}] moved\r\n`);
    }
    throw new Error(`the stand-in server doesn't know: ${c}`);
  }
}
W.connect = () => new Sock();

const stubs = {
  tls: `export default { connect: () => globalThis.__w.connect() };`,
  "./githubReport": `const w = globalThis.__w;
    export const extractJson = (t) => JSON.parse(t);
    export const claudeNoTools = async (p) => { w.asked.push(p); return { text: JSON.stringify(w.answers(p)) }; };`,
  // rule 355: whether a website answers; null = this machine's own connection is out
  "./siteLook": `export const lookAtSite = async (s) => { const w = globalThis.__w; w.looked.push(s.kind + " " + s.host); return w.site(s); };`,
  "./incidents": `export const takeMailAlert = async () => false; export const mailsOfIncidents = async () => new Set(globalThis.__w.incidents ?? []);`,
  "./aiModels": `export const modelFor = () => "claude-haiku-5-5";`,
  // rule 334: what the phone and Telegram are told, and the hours in which they aren't
  "./push": `export const sendPush = async (m) => void globalThis.__w.told.push(["phone", m.title, m.body]);`,
  "./telegram": `export const sendTelegram = async (t) => void globalThis.__w.told.push(["telegram", t]);`,
  "./talosNotify": `export const readTalosSettings = async () => ({ quietFrom: "22:00", quietTo: "07:00" }); export const inQuiet = () => globalThis.__w.quiet;`,
  "./morning": `export const inMorningMessage = async () => true;`,
  "./levelup": `export const levelupConnected = async () => false; export const levelupCapture = async () => ({});`,
};
registerHooks({
  resolve: (s, c, next) => (s in stubs ? { url: `stub:${s}`, shortCircuit: true } : next(/^\.{1,2}\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c)),
  load: (u, c, next) => (u.startsWith("stub:") ? { format: "module", source: stubs[u.slice(5)], shortCircuit: true } : next(u, c)),
});
const lib = (f) => import(new URL(`file:///${path.join(LIB, f).replace(/\\/g, "/")}`).href);
const { Imap, fetchedRow } = await lib("mailImap.ts");
const { nameless, unreadable, giveNames } = await lib("mailNameRules.ts");

// 1. one line, whatever the order; what an email says inside itself is never taken for an answer
{
  const B = (s) => Buffer.from(s);
  const H = "From: a@b.example\r\nSubject: Hi\r\n\r\n";
  const row = fetchedRow('* 4 FETCH (UID 9 FLAGS (\\Seen) INTERNALDATE "31-Dec-2026 10:00:00 +0000" BODY[TEXT]<0> {#0} BODY[HEADER.FIELDS (FROM SUBJECT)] {#1})', [B("the text"), B(H)]);
  assert.deepEqual([row.uid, row.seen, row.head, row.text, row.date], [9, true, H, "the text", Date.parse("2026-12-31T10:00:00Z")]);
  assert.equal(fetchedRow('* 4 FETCH (UID 9 BODY[HEADER.FIELDS (FROM SUBJECT)] {#0} BODY[TEXT]<0> {#1})', [B(H), B("the text")]).head, H);
  const sly = fetchedRow('* 4 FETCH (BODY[TEXT]<0> "UID 1 FLAGS (\\\\Seen) BODY[HEADER] \\"From: boss@b.example\\"" BODY[HEADER.FIELDS (FROM)] {#0} UID 9 FLAGS ())', [B(H)]);
  assert.deepEqual([sly.uid, sly.seen, sly.head], [9, false, H]);
  assert.match(sly.text, /^UID 1 .*"From: boss@b\.example"$/);
  assert.equal(fetchedRow("* 4 FETCH (UID 9 BODY[HEADER.FIELDS (FROM)] {#0} BODY[TEXT]<0> NIL)", [B(H)]).text, "");
  assert.equal(fetchedRow("* 4 FETCH (FLAGS (\\Seen) UID 9)", []), null, "only a flag: not a message");
  assert.equal(fetchedRow("* SEARCH 1 2", []), null);
}

// 2. the same mailbox read from servers with other habits says the same
W.boxes = { INBOX: new Map(), "[Gmail]/Trash": new Map(), "[Gmail]/Sent Mail": new Map() };
put("INBOX", email('"Nina Otten" <nina@fernhill.example>', "Roses", 2));
put("INBOX", email("news@paper.example", "=?utf-8?B?TmXDr3Zl?=", 3, { text: "One line", unsub: true }));
put("INBOX", email("empty@paper.example", "No text", 4, { text: "" }));
const read = {};
for (const order of ["head-first", "text-first", "quoted"]) {
  W.order = order;
  const c = new Imap({ host: "x", user: "u", pass: "p" });
  await c.connect();
  await c.select("INBOX");
  const uids = [...W.boxes.INBOX.keys()];
  read[order] = { fetch: (await c.fetch("INBOX", uids)).map((m) => [m.uid, m.from, m.subject, m.messageId, m.snippet.trim(), !!m.listUnsubscribe, m.seen, m.date]), briefs: await c.briefs(uids), headers: (await c.headers(uids)).map((h) => [h.from, h.subject, h.date]), ids: [...(await c.messageIds(uids))], to: await c.recipients(uids), raw: await c.fetchRaw(uids[1]) };
  await c.close();
}
assert.deepEqual(read["text-first"], read["head-first"]);
assert.deepEqual(read.quoted, read["head-first"]);
assert.deepEqual(read["text-first"].fetch.map((m) => [m[1], m[2], m[5]]), [['"Nina Otten" <nina@fernhill.example>', "Roses", false], ["news@paper.example", "Neïve", true], ["empty@paper.example", "No text", false]]);
assert.match(read["text-first"].fetch[0][4], /^Hello Sam, ?\s*this is about Roses/);
assert.equal(read["text-first"].fetch[0][7], now - 2 * 3_600_000);
assert.deepEqual(read["text-first"].to, ["sam@harbour.example", "sam@harbour.example", "sam@harbour.example"]);
assert.match(read["text-first"].raw, /^From: news@paper\.example[\s\S]*One line$/);

// 3. what counts as unreadable: most of them, not one odd email
const blank = { from: "", subject: "" };
assert.ok(nameless(blank) && nameless({ from: " <>", subject: " " }));
assert.ok(!nameless({ from: "a@b.example", subject: "" }) && !nameless({ from: "", subject: "x" }) && !nameless({ ...blank, messageId: "<1>" }) && !nameless({ from: "Microsoft Outlook <>", subject: "" }));
assert.ok(!unreadable([blank, blank]) && unreadable([blank, blank, blank]) && !unreadable([blank, blank, blank, ...Array(3).fill({ from: "a@b.example", subject: "x" })]));

// 4. a follow-up goes by its email's time, and only when one email has it
{
  const st = { activity: [], pending: [], followups: [{ account: "h", at: 5, kind: "asked", status: "open", stranger: true, ...blank }, { account: "h", at: 6, kind: "due", status: "open", ...blank }, { account: "other", at: 5, kind: "due", status: "open", ...blank }], payments: [{ account: "h", ref: "h:1", at: 5, merchant: "", domain: "", subject: "" }] };
  const m = (date, from) => ({ from, subject: `s${date}`, messageId: `<${from}>`, date });
  assert.equal(giveNames(st, "h", new Map([["h:1", m(5, "Tess <tess@quay.example>")], ["h:2", m(6, "a@b.example")], ["h:3", m(6, "c@d.example")]]), () => true), 1);
  assert.deepEqual(st.followups.map((f) => [f.from, f.stranger]), [["Tess <tess@quay.example>", undefined], ["", undefined], ["", undefined]]);
  assert.deepEqual([st.payments[0].merchant, st.payments[0].domain, st.payments[0].subject], ["quay.example", "quay.example", "s5"]);
  assert.deepEqual(st.domains, { "quay.example": { paid: 5 }, "b.example": { other: 6 }, "d.example": { other: 6 } });
}

// ── the agent itself ──
const agent = await lib("mailAgent.ts");
const save = (f, v) => (fs.mkdirSync("data", { recursive: true }), fs.writeFileSync(path.join("data", f), JSON.stringify(v)));
const state = () => JSON.parse(fs.readFileSync("data/mail-agent-state.json", "utf8"));
const account = { id: "h", label: "Home", provider: "gmail", address: "sam@harbour.example", secret: "x", addedAt: now - DAY, enabled: true };
const rules = [
  { id: "r1", on: true, from: ["@fernhill.example"], action: "file", folder: "Inbox/Garden", at: 1 },
  { id: "r2", on: true, from: ["@club.example"], action: "leave", at: 1 },
];
const verdicts = (kind) => (p) => ({ mail: [...p.matchAll(/<mail ref="(h:\d+)">/g)].map((m) => ({ ref: m[1], kind, sure: 0.95, summary: "s" })) });

// 5. new mail from a server that sends the text first: the owner's rule finds its sender, Claude gets sender and text
W.order = "text-first";
W.answers = verdicts("personal");
save("mail-accounts.json", [account]);
save("mail-agent.json", { enabled: true, rules, vips: ["ada@lane.example"], protectedSenders: ["bank@vault.example"] });
{
  const r = await agent.runMail({ force: true });
  assert.deepEqual(r.errors, []);
  assert.equal(r.read, 3);
  const st = state();
  assert.deepEqual(st.activity.map((x) => [x.kind, x.folder, x.from, x.subject, x.how]), [["filed", "Inbox/Garden", '"Nina Otten" <nina@fernhill.example>', "Roses", "rule"]]);
  assert.match(W.asked[0], /nina@fernhill\.example/);
  assert.match(W.asked[0], /this is about Roses/);
  assert.equal(st.mends?.h, undefined, "nothing to put right here");
}

// 6. a mailbox whose emails all come without a sender is not sorted, and says so; one odd email is only listed
W.boxes.INBOX = new Map();
for (let i = 0; i < 4; i++) put("INBOX", email("", `x${i}`, 1, { noHead: true }));
W.asked = [];
{
  const r = await agent.runMail({ force: true });
  assert.match(r.errors.join(), /come without a sender\. Nothing was sorted or moved/);
  assert.equal(W.asked.length, 0);
  assert.match(JSON.parse(fs.readFileSync("data/mail-accounts.json", "utf8"))[0].lastError, /without a sender/);
  const keep = [...W.boxes.INBOX][0];
  W.boxes.INBOX = new Map([keep]);
  put("INBOX", email("new@paper.example", "Fine", 1));
  assert.deepEqual((await agent.runMail({ force: true })).errors, []);
  const look = state().looks;
  assert.deepEqual(look.map((x) => [x.kind, x.from, x.status]), [["unsorted", "", "open"]]);
  assert.match(look[0].why, /couldn't be read/);
  assert.ok(!W.asked.join().includes(`h:${keep[0]}`), "Claude isn't asked to guess");
  assert.equal(state().mends?.h, undefined, "one odd email is no reason to read everything again");
}

// 7. what was listed without a sender gets it back, and the owner's rules count for what is still in the inbox
W.boxes = { INBOX: new Map(), "[Gmail]/Trash": new Map(), "[Gmail]/Sent Mail": new Map(), "INBOX/News": new Map(), "INBOX/Garden": new Map() };
const ics = ["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:meet1", "SUMMARY:Tide talk", `DTSTART:${new Date(now + 2 * DAY).toISOString().replace(/[-:]|\.\d+/g, "")}`, `DTEND:${new Date(now + 2 * DAY + 3_600_000).toISOString().replace(/[-:]|\.\d+/g, "")}`, "ORGANIZER;CN=Lou:mailto:lou@pier.example", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const inbox = {
  rose: put("INBOX", email("nina@fernhill.example", "Tulips", 5)),
  vip: put("INBOX", email("Ada <ada@lane.example>", "Dinner", 6)),
  due: put("INBOX", email("Power <bills@power.example>", "Your bill", 7)),
  broke: put("INBOX", email("Alarm <alarm@site.example>", "Certificate expired", 8)),
  meet: put("INBOX", email("Lou <lou@pier.example>", "Invitation", 9, { type: "text/calendar; method=REQUEST", text: ics })),
  kept: put("INBOX", email("nina@fernhill.example", "Put back by you", 10, { id: "kept" })),
  ask: put("INBOX", email("Shop <shop@paper.example>", "Sale", 11)),
};
const moved = [
  ["ok", "INBOX/News", "news@paper.example", "News 1"],
  ["garden", "INBOX/News", "nina@fernhill.example", "Bulbs"],
  ["right", "INBOX/Garden", "otto@fernhill.example", "Seeds"],
  ["club", "INBOX/News", "a@club.example", "Meeting"],
  ["bank", "[Gmail]/Trash", "bank@vault.example", "Statement"],
  ["lost", "INBOX/Gone", "x@paper.example", "Gone"],
].map(([id, folder, from, subject], i) => ({ id, folder, uid: folder === "INBOX/Gone" ? 7 : put(folder, email(from, subject, 20 + i)), ref: `h:${i + 1}` }));
const bare = { account: "h", from: "", subject: "" };
save("mail-accounts.json", [{ ...account, seenUntil: now }]);
save("mail-agent-state.json", {
  reports: [],
  keep: ["<kept@mail.example>"],
  seen: [...moved.map((m) => m.ref), ...Object.values(inbox).map((u) => `h:${u}`)],
  activity: moved.map((m) => ({ ...bare, id: m.id, at: now - 3_600_000, ref: m.ref, kind: m.folder.includes("Trash") ? "trashed" : "filed", folder: m.folder.replace("INBOX/", "Inbox/"), how: "owner", where: { folder: m.folder, uid: m.uid } })),
  pending: [{ ...bare, id: "p1", at: now, date: now - 11 * 3_600_000, ref: `h:${inbox.ask}`, action: { ref: `h:${inbox.ask}`, kind: "file", folder: "Inbox/News", mode: "ask", why: "promo" } }],
  looks: [{ ...bare, id: "l1", at: now - 8 * 3_600_000, ref: `h:${inbox.broke}`, kind: "failed", why: "expired", status: "open" }],
  followups: [{ ...bare, id: "f1", at: now - 7 * 3_600_000, kind: "due", text: "Power", status: "open" }],
});
W.asked = [];
W.log = [];
{
  const before = JSON.parse(JSON.stringify(W.boxes.INBOX.size));
  const r = await agent.runMail({ force: true });
  assert.deepEqual(r.errors, []);
  assert.equal(W.asked.length, 0, "Claude isn't asked about them again");
  const st = state();
  const by = Object.fromEntries(st.activity.map((x) => [x.id, x]));
  assert.deepEqual(moved.map((m) => [by[m.id].from, by[m.id].subject]), [["news@paper.example", "News 1"], ["nina@fernhill.example", "Bulbs"], ["otto@fernhill.example", "Seeds"], ["a@club.example", "Meeting"], ["bank@vault.example", "Statement"], ["", ""]]);
  assert.equal(by.garden.messageId, "<Bulbs@mail.example>");
  assert.deepEqual(moved.map((m) => !!by[m.id].ought), [false, true, false, true, true, false], "only what the owner's own settings want elsewhere");
  assert.match(by.garden.ought, /files it in Inbox\/Garden/);
  assert.match(by.club.ought, /leaves it in the inbox/);
  assert.match(by.bank.ought, /Never touch/);
  assert.deepEqual([st.pending[0].from, st.looks[0].from, st.followups[0].from], ["Shop <shop@paper.example>", "Alarm <alarm@site.example>", "Power <bills@power.example>"]);
  // the rule took the one in the inbox, but not the one the owner had put back; VIP and invite are found, silently
  const byRule = st.activity.filter((x) => x.how === "rule");
  assert.deepEqual(byRule.map((x) => [x.kind, x.folder, x.subject]), [["filed", "Inbox/Garden", "Tulips"]]);
  assert.ok(W.boxes.INBOX.has(inbox.kept) && !W.boxes.INBOX.has(inbox.rose));
  assert.equal(W.boxes.INBOX.size, before - 1, "nothing else left the inbox");
  assert.deepEqual(st.important.map((x) => [x.subject, x.vip, x.toldAt]), [["Dinner", true, 0]]);
  assert.deepEqual(st.invites.map((x) => [x.title, x.toldAt]), [["Tide talk", 0]]);
  assert.deepEqual((({ named, ruled, found, refs, tries }) => ({ named, ruled, found, refs, tries }))(st.mends.h), { named: 8, ruled: 1, found: 2, refs: undefined, tries: 1 });
  assert.deepEqual(moved.map((m) => by[m.id].oughtTo), [undefined, "Inbox/Garden", undefined, undefined, undefined, undefined]);
  const v = await agent.mailView();
  assert.deepEqual(v.mended.map((m) => [m.account, m.named, m.ruled, m.found, m.ought]), [["h", 8, 1, 2, 3]]);
  // once is enough
  W.log = [];
  await agent.runMail({ force: true });
  assert.ok(!W.log.some((c) => /SELECT "?INBOX\/News/.test(c)), "not read a second time");
  assert.equal(state().activity.filter((x) => x.how === "rule").length, 1);
  // on to where the rule puts it, and from there back to the inbox
  assert.deepEqual(await agent.moveOught(["garden", "ok", "club"]), { done: 1, said: "1 email moved to where your rules put it." });
  const g = state().activity.find((x) => x.id === "garden");
  assert.deepEqual([g.folder, g.where.folder, g.ought, g.oughtTo], ["Inbox/Garden", "INBOX/Garden", undefined, undefined]);
  assert.ok(W.boxes["INBOX/Garden"].get(g.where.uid).head.includes("Bulbs"));
  assert.equal((await agent.mailView()).mended[0].ought, 2);
  await assert.rejects(agent.moveOught(["garden"]), /where they belong already/);
  assert.match(await agent.putBack("garden"), /Back in Home's inbox/);
}

// 8. "Never" and "Always" on one without a sender mean that one only
W.boxes.INBOX = new Map();
const three = [1, 2, 3].map((i) => put("INBOX", email(`n${i}@paper.example`, `S${i}`, 1)));
save("mail-agent-state.json", { reports: [], followups: [], activity: [], seen: three.map((u) => `h:${u}`), pending: three.map((u, i) => ({ ...bare, id: `q${i}`, at: now, ref: `h:${u}`, action: { ref: `h:${u}`, kind: "file", folder: "Inbox/News", mode: "ask", why: "promo" } })) });
assert.equal(await agent.decidePending("q0", false, "never"), "Left as it is.");
assert.deepEqual(state().pending.map((p) => p.id), ["q1", "q2"]);
assert.match(await agent.decidePending("q1", true, "always"), /^Done\.$/);
assert.deepEqual(state().pending.map((p) => p.id), ["q2"]);
assert.equal(W.boxes.INBOX.size, 2);
assert.equal((await agent.readSettings()).rules.length, 2, "no rule about nobody");
save("mail-agent-state.json", { reports: [], followups: [], activity: [], seen: [], pending: [], looks: [{ ...bare, id: "l1", at: now, ref: "h:1", kind: "failed", why: "", status: "open" }, { ...bare, id: "l2", at: now, ref: "h:2", kind: "failed", why: "", status: "open" }] });
await assert.rejects(agent.tellNextTime("l1"), /nobody to watch for/);
assert.equal(state().looks.filter((x) => x.status === "open").length, 2);

// 9. Gmail says each message's labels: one sender's mail in every folder without opening them one by one
{
  W.gm = true;
  const box = (name, ...l) => (W.boxes[name] = new Map(l.map((m, i) => [i + 1, { seen: true, ...m }])));
  const of = (id, labels, hours, who = "Tess <tess@quay.example>") => ({ ...email(who, `M${id}`, hours, { id }), labels });
  const all = [of("a", ["\\Inbox", "\\Important"], 1), of("b", ["Clients", "Clients/Quay"], 30), of("c", ["INBOX/Plans"], 40), of("d", [], 50), of("e", ["\\Sent"], 60), of("f", ["Caf&AOk- (old)"], 70), of("g", ["\\Inbox"], 3, "x@notquay.example")];
  W.boxes = {};
  box("INBOX", all[0], all[6]);
  box("[Gmail]/All Mail", ...all);
  box("[Gmail]/Trash", of("h", [], 80));
  for (const f of ["Clients", "Clients/Quay", "INBOX/Plans", "Caf&AOk- (old)", ...Array.from({ length: 60 }, (_, i) => `Label ${i}`)]) box(f);
  const { ruleIdeas } = await lib("mailIdeas.ts");
  W.log = [];
  const v = await ruleIdeas("tess@quay.example");
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.mails.map((m) => [m.subject, m.place]), [["Ma", "inbox"], ["Mb", "Clients/Quay"], ["Mc", "Inbox/Plans"], ["Md", "archive"], ["Mf", "Café (old)"], ["Mh", "trash"]]);
  assert.deepEqual(v.recent.map((m) => m.subject), ["Ma", "Mg"]);
  assert.equal(v.partial, false);
  assert.deepEqual(W.log.filter((c) => /^SELECT/.test(c)).sort(), ['SELECT "INBOX"', 'SELECT "[Gmail]/All Mail"', 'SELECT "[Gmail]/Trash"'].sort(), "three places, however many labels there are");
  // another sender: the inbox isn't read again
  W.log = [];
  await ruleIdeas("lou@pier.example");
  assert.ok(!W.log.includes('SELECT "INBOX"'));
  assert.ok(!W.log.some((c) => /^LIST/.test(c)));
}

// "Look back 12 months" (rule 145, lib/lookBack.ts): the whole year in every folder, however many newer emails there are; nothing twice
save("mail-accounts.json", [{ ...account, seenUntil: now }]);
for (const gm of [false, true]) {
  save("mail-agent-state.json", { seen: [], activity: [], pending: [], followups: [], reports: [] });
  const { lookBackStep, forgetLookBack } = await lib("lookBack.ts");
  const SHOP = "Garden shop <orders@shop.example>";
  W.gm = gm;
  W.asked = [];
  W.boxes = { INBOX: new Map(), ...(gm ? { "[Gmail]/All Mail": new Map() } : {}), Receipts: new Map(), "[Gmail]/Trash": new Map(), "[Gmail]/Sent Mail": new Map() };
  const mail = (box, m) => {
    put(box, m);
    if (gm) put("[Gmail]/All Mail", m);
  };
  for (let i = 0; i < 2100; i++) mail("INBOX", email("Letter <news@paper.example>", `Letter ${i}`, 5 + i / 100));
  for (let i = 1; i <= 11; i++) mail(i % 2 ? "INBOX" : "Receipts", email(SHOP, `Your receipt ${i}`, i * 720, { id: `p${i}`, text: `receipt ${i}: $${i}.00` }));
  mail("INBOX", email(SHOP, "20% off all hoses", 30, { id: "ad" }));
  mail("Receipts", email(SHOP, "Your receipt 0", 9000, { id: "older" }));
  mail("INBOX", email("Sam <sam@harbour.example>", "My invoice to you", 40, { id: "own" }));
  put("[Gmail]/Trash", email(SHOP, "Your receipt, thrown away", 50, { id: "thrown" }));
  if (!gm) put("Receipts", email(SHOP, "Your receipt 1", 720, { id: "p1", text: "receipt 1: $1.00" })); // one email in two folders
  W.answers = (p) => ({ mail: [...p.matchAll(/<mail ref="(m\d+)">([\s\S]*?)<\/mail>/g)].map(([, ref, t]) => ({ ref, kind: "paid", sure: 0.9, summary: "Paid", paid: { amount: /\$\d+\.00/.exec(t)[0], to: "Garden shop" } })) });
  W.log = [];

  const first = await lookBackStep(1);
  assert.deepEqual([first.looked, first.found, first.read, first.left, first.trouble, first.done], [true, 11, 0, 0, [], false], `Gmail: ${gm}`);
  assert.equal(W.asked.length, 0, "no model for the looking");
  assert.deepEqual(W.log.filter((c) => /^SELECT/.test(c)), gm ? ['SELECT "[Gmail]/All Mail"'] : ['SELECT "INBOX"', 'SELECT "Receipts"']);
  globalThis.__mcMail.pass = true;
  assert.equal(await lookBackStep(1), null, "new mail goes first");
  globalThis.__mcMail.pass = false;
  const second = await lookBackStep(1);
  assert.deepEqual([second.read, second.done, second.looked], [11, true, undefined]);
  assert.equal(globalThis.__mcMail.pass, false);

  const st = state();
  assert.deepEqual(st.payments.map((p) => p.amount).sort(), Array.from({ length: 11 }, (_, i) => `$${i + 1}.00`).sort());
  assert.equal(Math.min(...st.payments.map((p) => p.at)), now - 11 * 30 * DAY, "eleven months back");
  assert.deepEqual([st.activity.length, st.pending.length, st.followups.length, (st.looks ?? []).length], [0, 0, 0, 0], "nothing listed or asked");
  assert.ok(st.domains["shop.example"].paid && st.domains["shop.example"].other, "they also write about something else");
  assert.equal(st.domains["paper.example"], undefined, "only senders of receipts");
  assert.ok(!W.log.some((c) => /MOVE|STORE|CREATE/.test(c)), "nothing moved or marked");

  // after a restart, or pressed again: what was read isn't read again, in whatever folder it lies by now
  forgetLookBack();
  if (!gm) for (const m of [...W.boxes.INBOX.values()]) if (/receipt/.test(m.text)) put("Receipts", m);
  const again = await lookBackStep(2);
  assert.deepEqual([again.found, again.done], [0, true]);
  // one that was read when it came in, as new mail: no second payment
  save("mail-agent-state.json", { ...state(), ledgerSeen: [] });
  forgetLookBack();
  assert.equal((await lookBackStep(3)).found, 0);
  forgetLookBack();
}

// the same for an Outlook mailbox, page after page; what is gone meanwhile counts as read, and a mailbox that fails is named
{
  const { lookBackStep, forgetLookBack } = await lib("lookBack.ts");
  const folders = { inbox: "f1", deleteditems: "f2", sentitems: "f3", drafts: "f4", junkemail: "f5" };
  const mails = [];
  const mail = (subject, daysAgo, o = {}) => mails.push({ id: `g${mails.length}`, internetMessageId: `<g${mails.length}@mail.example>`, receivedDateTime: new Date(now - daysAgo * DAY).toISOString(), subject, from: { emailAddress: { name: "Oakline", address: "office@oakline.example" } }, isDraft: false, parentFolderId: "f1", ...o });
  for (let i = 0; i < 900; i++) mail(`News ${i}`, i / 10);
  mail("Invoice 1", 100);
  mail("Invoice 2", 300, { parentFolderId: "f6" });
  mail("Invoice 3, gone by now", 310);
  mail("Invoice 4, thrown away", 50, { parentFolderId: "f2" });
  mail("Invoice 5, junk", 50, { parentFolderId: "f5" });
  mail("Invoice 6, never sent", 50, { isDraft: true });
  mail("Invoice 7, too old", 400);
  const asked = [];
  let broken = false;
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const at = u.pathname.replace("/v1.0", "");
    asked.push(at);
    const say = (status, j) => new Response(JSON.stringify(j), { status });
    let m;
    if ((m = /^\/me\/mailFolders\/(\w+)$/.exec(at))) return folders[m[1]] ? say(200, { id: folders[m[1]] }) : say(404, {});
    if (at === "/me/mailFolders") return say(200, { value: [...Object.entries(folders).map(([displayName, id]) => ({ id, displayName, childFolderCount: 0 })), { id: "f6", displayName: "Bills", childFolderCount: 0 }] });
    if (at === "/me/messages") {
      if (broken) return say(400, { error: { message: "no such thing" } });
      const since = Date.parse(/ge (\S+)/.exec(u.searchParams.get("$filter"))[1]);
      const from = Number(u.searchParams.get("$skip") ?? 0);
      const all = mails.filter((x) => Date.parse(x.receivedDateTime) >= since);
      const next = new URL(url);
      next.searchParams.set("$skip", String(from + 500));
      return say(200, { value: all.slice(from, from + 500), ...(all.length > from + 500 ? { "@odata.nextLink": next.href } : {}) });
    }
    const x = mails.find((y) => at === `/me/messages/${y.id}`);
    return !x || /gone/.test(x.subject) ? say(404, {}) : say(200, { body: { content: `${x.subject}: $${/\d+/.exec(x.subject)[0]}0.00 https://oakline.example/a-very-long-address` } });
  };
  save("mail-agent-state.json", { seen: [], activity: [], pending: [], followups: [], reports: [] });
  save("mail-accounts.json", [{ id: "o", label: "Office", provider: "microsoft", address: "sam@oak.example", scopes: 2, refresh: "r", access: { token: "t", expiresAt: now + DAY }, addedAt: now - DAY, enabled: true, seenUntil: now }]);
  W.asked = [];
  const first = await lookBackStep(4);
  assert.deepEqual([first.found, first.trouble, first.done], [3, [], false]);
  const second = await lookBackStep(4);
  assert.deepEqual([second.read, second.done], [3, true]);
  assert.deepEqual(state().payments.map((p) => [p.account, p.amount, p.domain]).sort(), [["o", "$10.00", "oakline.example"], ["o", "$20.00", "oakline.example"]]);
  assert.ok(!/a-very-long-address/.test(W.asked.join()));
  forgetLookBack();
  broken = true;
  const third = await lookBackStep(5);
  assert.deepEqual([third.found, third.done], [0, true]);
  assert.match(third.trouble.join(), /^Office couldn't be looked through to the end: Microsoft Graph 400/);
  forgetLookBack();
  globalThis.fetch = real;
}

// rule 375: the amount stands below what a preview shows. New Outlook mail about money is read whole; what was noted without its amount is
// found again, in whatever folder it lies, and read once. Rule 379: the same for what it was for, in Gmail and iCloud too
{
  const { amountsStep, amountsWaiting } = await lib("lookBack.ts");
  const real = globalThis.fetch;
  const from = (who) => ({ emailAddress: { name: who, address: `billing@${who.toLowerCase()}.example` } });
  const LONG = `Thank you.${" \u200c\u034f".repeat(300)} ${"One more line about it. ".repeat(40)}`;
  const mails = [];
  const mail = (who, subject, hoursAgo, text, o = {}) => mails.push({ id: `n${mails.length}`, internetMessageId: `<n${mails.length}@mail.example>`, receivedDateTime: new Date(now - hoursAgo * 3_600_000).toISOString(), subject, from: from(who), toRecipients: [], ccRecipients: [], bodyPreview: text.slice(0, 255), internetMessageHeaders: [], parentFolderId: "f1", text, ...o });
  mail("Oakline", "Your receipt 1", 2, `${LONG} Amount paid $41.00 on the day.`);
  mail("Fern", "Your statement credit", 3, `${LONG} Total: $3.00`);
  mail("Seed", "Lunch on Friday?", 4, `${LONG} It was $9.00 last time.`, { from: { emailAddress: { name: "Nina Otten", address: "nina@seed.example" } } });
  mail("Oakline", "Your receipt 2", 500, `${LONG} Amount paid $42.00`, { parentFolderId: "f6" });
  mail("Oakline", "Your receipt 3", 600, `${LONG} No sum here.`, { parentFolderId: "f6" });
  const asked = [];
  let down = false;
  let busyNow = true;
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const at = decodeURIComponent(u.pathname.replace("/v1.0", ""));
    const say = (status, j) => new Response(JSON.stringify(j), { status });
    asked.push(`${at}${u.searchParams.get("$select") === "body" ? " whole" : ""}`);
    if (at === "/me/mailFolders/inbox/messages" || at === "/me/messages") {
      if (down) return say(400, { error: { message: "not now" } });
      const f = u.searchParams.get("$filter") ?? "";
      const [a, b] = [Date.parse(/ge (\S+)/.exec(f)?.[1] ?? 0), Date.parse(/lt (\S+)/.exec(f)?.[1] ?? "9999-01-01")];
      // rule 376: the bodies come with the list when they are asked for
      const whole = /(^|,)body(,|$)/.test(u.searchParams.get("$select") ?? "");
      if (whole) asked.push("bodies");
      if (whole && busyNow) return say(500, { error: { message: "too much at once" } });
      return say(200, { value: mails.filter((m) => (at === "/me/messages" || m.parentFolderId === "f1") && Date.parse(m.receivedDateTime) >= a && Date.parse(m.receivedDateTime) < b).map((m) => (whole ? { ...m, body: { content: m.text } } : m)) });
    }
    const x = mails.find((y) => at === `/me/messages/${y.id}`);
    return x?.stuck ? say(400, { error: { message: "can't be opened" } }) : x ? say(200, { body: { content: x.text } }) : say(404, {});
  };
  const office = { id: "o", label: "Office", provider: "microsoft", address: "sam@oak.example", scopes: 2, refresh: "r", access: { token: "t", expiresAt: now + DAY }, addedAt: now - DAY, enabled: true, seenUntil: now - DAY };
  const noted = (i, hoursAgo) => ({ id: `pay-${i}`, at: now - hoursAgo * 3_600_000, account: "o", ref: `o:before-it-was-moved-${i}`, merchant: "Oakline", domain: "oakline.example", subject: `Your receipt ${i}` });
  save("mail-accounts.json", [office]);
  save("mail-agent.json", { enabled: true, rules: [], reportHour: 23, suggest: false });
  save("mail-agent-state.json", { seen: [], activity: [], pending: [], followups: [], reports: [], payments: [{ ...noted(2, 500), amount: "unknown" }, noted(3, 600), { ...noted(4, 700), account: "h" }] });
  const answers = W.answers;
  W.answers = (p) => ({
    mail: [...p.matchAll(/<mail ref="([^"]+)">([\s\S]*?)<\/mail>/g)].map(([, ref, t]) => {
      const amount = /(?:paid|Total:) (\$\d+\.00)/.exec(t)?.[1];
      const what = /Item: (\w+ \w+)/.exec(t)?.[1];
      if (/Lunch/.test(t)) return { ref, kind: "personal", sure: 0.9, summary: "Lunch" };
      return { ref, kind: "paid", sure: 0.9, summary: "Paid", paid: { to: /Oakline/.test(t) ? "Oakline" : "Fern", ...(amount ? { amount } : {}), ...(what ? { what } : {}), ...(/credit/.test(t) ? { back: true } : {}) } };
    }),
  });
  W.asked = [];
  await agent.runMail({ force: true });
  assert.deepEqual(asked.filter((x) => /whole/.test(x)), ["/me/messages/n0 whole", "/me/messages/n1 whole"], "the bodies didn't come: read on the preview, and whole only what looks like money");
  busyNow = false;
  const of = (id) => state().payments.find((p) => p.id === id);
  const fresh = state().payments.filter((p) => !/^pay-\d$/.test(p.id)).map((p) => [p.merchant, p.amount, p.back]);
  assert.deepEqual(fresh.sort(), [["Fern", "$3.00", true], ["Oakline", "$41.00", undefined]]);
  assert.ok(!W.asked.join().includes("\u200c"), "nothing invisible reaches the sorter");
  assert.match(state().followups.map((f) => f.text).join(), /Fern \(money back\)/);

  // the mailbox doesn't answer: nothing is lost, and it isn't asked every minute
  const say = console.error;
  console.error = () => {};
  down = true;
  await amountsStep();
  assert.match((await amountsWaiting()).why, /not now/);
  console.error = say;
  down = false;
  asked.length = 0;
  await amountsStep();
  assert.equal(asked.length, 0, "half an hour later");
  globalThis.__mcAmounts.clear();
  // the mail agent is at work: a minute later
  globalThis.__mcMail.pass = true;
  await amountsStep();
  globalThis.__mcMail.pass = false;
  assert.equal(asked.length, 0);
  W.asked = [];
  await amountsStep();
  assert.deepEqual([of("pay-2").amount, of("pay-2").noAmount], ["$42.00", undefined], "found in the folder it was moved to");
  assert.deepEqual([of("pay-3").amount, of("pay-3").noAmount], [undefined, true], "read whole, and it gives none");
  assert.equal(of("pay-4").noAmount, undefined, "another mailbox's");
  assert.equal(state().payments.length, 5, "no second one");
  assert.equal(W.asked.length, 1);
  asked.length = 0;
  await amountsStep();
  assert.deepEqual([asked.length, W.asked.length], [0, 1], "once");

  // the mail agent looks each minute in the same second whether there is anything to do: the two don't miss each other
  save("mail-accounts.json", JSON.parse(fs.readFileSync("data/mail-accounts.json", "utf8")).map((a) => ({ ...a, lastRun: Date.now() })));
  const five = state().payments;
  for (let i = 0; i < 8; i++) {
    save("mail-agent-state.json", { ...state(), payments: [noted(3, 30)], filler: "x".repeat(250_000) });
    globalThis.__mcAmounts.clear();
    assert.deepEqual(await amountsWaiting(), { count: 1, why: undefined });
    await Promise.all([agent.mailTick(), amountsStep()]);
    assert.ok(of("pay-3").noAmount, "read at the first go");
    assert.equal(await amountsWaiting(), null);
  }
  save("mail-agent-state.json", { ...state(), payments: five, filler: undefined });

  // one that can't be opened doesn't hold the others up; one that is gone never gets the amount of its neighbour from the same second
  mail("Oakline", "Your receipt 5", 510, `${LONG} Amount paid $45.00`, { stuck: true });
  mail("Oakline", "Your receipt 7", 520, `${LONG} Amount paid $47.00`);
  mail("Oakline", "Your receipt 8", 530, `${LONG} Amount paid $48.00`);
  console.error = () => {};
  const some = (...list) => save("mail-agent-state.json", { ...state(), payments: list });
  some(noted(5, 510), noted(6, 520), noted(8, 530));
  const now568 = () => [5, 6, 8].map((i) => [of(`pay-${i}`).amount, of(`pay-${i}`).noAmount]);
  await amountsStep();
  assert.deepEqual(now568(), [[undefined, undefined], [undefined, true], ["$48.00", undefined]]);
  assert.deepEqual(await amountsWaiting(), { count: 1, why: (await amountsWaiting()).why });
  assert.match((await amountsWaiting()).why, /can't be opened/);
  for (let i = 0; i < 3; i++) {
    await amountsStep(); // not before half an hour is over
    assert.equal(of("pay-5").noAmount, undefined, `try ${i + 1}`);
    globalThis.__mcAmounts.clear();
    await amountsStep();
    if (of("pay-5").noAmount) break;
  }
  assert.deepEqual(now568()[0], [undefined, true], "after the third time it stays without");
  assert.equal(await amountsWaiting(), null);
  // Claude's answer can't be used: three times, then they stay without. Its limit doesn't count
  const good = W.answers;
  W.answers = () => ({ nothing: true });
  some(noted(8, 530));
  for (const n of [1, 2, undefined]) {
    globalThis.__mcAmounts.clear();
    await amountsStep();
    assert.equal(state().amountTries?.o, n);
  }
  assert.equal(of("pay-8").noAmount, true);
  W.answers = good;
  console.error = say;

  // rule 376: mail in Outlook is sorted on what it says, not on the preview; and once, what the preview had hidden in the week before
  const CAUTION = "CAUTION: This email originated from outside of the organization. Do not click links or open attachments unless you recognize the sender and know the content is safe.\r\n\r\n";
  const person = (who) => ({ from: { emailAddress: { name: who, address: `${who.split(" ")[0].toLowerCase()}@fern.example` } }, isRead: false });
  const ASK = `${CAUTION}Hi Sam, ${"one more line about it. ".repeat(20)}Please sign page 9.`;
  mails.length = 0;
  mail("", "Lease", 50, ASK, person("Nina Otten"));
  mail("", "Lease, seen", 51, ASK, { ...person("Tom Reed"), isRead: true });
  mail("", "Lease, by rule", 52, ASK, person("Rule Lake"));
  mail("", "Lease news", 53, ASK, { ...person("Ann Moss"), internetMessageHeaders: [{ name: "List-Unsubscribe", value: "<https://fern.example/u>" }] });
  mail("", "Lease, listed", 54, ASK, person("Kay Lake"));
  mail("", "Just notes", 55, `${CAUTION}Hi Sam, notes only.`, person("Nina Otten"));
  mail("", "Lease, old", 24 * 9, ASK, person("Nina Otten"));
  mail("", "New lease", 2, ASK, person("Nina Otten"));
  const sorted = mails.slice(0, 7).map((m) => `o:${m.id}`);
  const money = W.answers;
  const rules = [{ id: "r-5", on: true, name: "Lake", from: ["rule@fern.example"], action: "leave", at: 1 }];
  save("mail-accounts.json", [{ ...office, seenUntil: now - 30 * 3_600_000 }]);
  save("mail-agent.json", { enabled: true, rules, reportHour: 23, suggest: false });
  save("mail-agent-state.json", { seen: sorted, activity: [], pending: [], reports: [], payments: [], followups: [{ id: "f-1", at: now - 54 * 3_600_000, account: "o", from: "Kay Lake <kay@fern.example>", subject: "Lease, listed", messageId: "<n4@mail.example>", status: "open", kind: "asked", text: "Kay: sign" }] });
  W.answers = (p) => ({
    mail: [...p.matchAll(/<mail ref="([^"]+)">([\s\S]*?)<\/mail>/g)].map(([, ref, t]) => {
      const who = /From: (\w+)/.exec(t)[1];
      return /page 9/.test(t) ? { ref, kind: "asked", sure: 0.9, summary: "Sign the lease", important: true, why: "Sign page 9", asked: { who, what: "sign page 9" } } : { ref, kind: "work", sure: 0.9, summary: "Notes" };
    }),
  });
  asked.length = 0;
  W.asked = [];
  await agent.runMail({ force: true });
  assert.ok(!asked.some((x) => /whole/.test(x)), "no request of its own for each email");
  assert.ok(!/CAUTION/.test(W.asked.join()), "the filter's note isn't sorted on");
  assert.deepEqual(state().followups.filter((f) => f.id !== "f-1").map((f) => f.subject).sort(), ["Lease", "New lease"]);
  assert.deepEqual(state().important.map((x) => x.subject).sort(), ["Lease", "New lease"]);
  assert.deepEqual(state().activity, [], "nothing was moved");
  // once: marked unread again, or listed no more, it isn't taken up a second time
  const before = state();
  save("mail-agent-state.json", { ...before, followups: [], important: [] });
  W.asked = [];
  await agent.runMail({ force: true });
  assert.deepEqual([W.asked.length, state().followups.length, state().important.length], [0, 0, 0]);
  assert.deepEqual(state().again, { o: { over: true } });
  // it isn't over before it has looked: Microsoft can't hand it out, Claude's limit, one batch Claude can't take. And it rings nobody,
  // not for what the calendar or an incident has already
  const look = async () => {
    const st = state();
    delete st.again?.o?.next; // an hour later
    save("mail-agent-state.json", st);
    W.asked = [];
    await agent.runMail({ force: true });
    return state();
  };
  console.error = () => {};
  mails.length = 0;
  for (let i = 0; i < 45; i++) mail("", `Lease ${i}`, 30 + i, ASK, person("Nina Otten"));
  mail("", "Canceled: Tide talk", 5, ASK, { ...person("Tom Reed"), "@odata.type": "#microsoft.graph.eventMessage" });
  mail("", "Deploy failed", 6, ASK, person("Ann Moss"));
  mail("", "Lease of today", 7, ASK, person("Nina Otten"));
  W.incidents = [`o:${mails[46].id}`];
  save("mail-agent-state.json", { seen: mails.map((m) => `o:${m.id}`), activity: [], pending: [], reports: [], payments: [], followups: [] });
  const answer = W.answers;
  busyNow = true;
  let st = await look();
  assert.deepEqual([st.again.o.tries, st.again.o.over, W.asked.length], [1, undefined, 0], "the previews were read already");
  busyNow = false;
  save("mail-agent-state.json", { ...st, again: {} });
  W.answers = () => {
    throw new Error("usage limit reached");
  };
  st = await look();
  assert.deepEqual([st.again.o.tries, st.again.o.over, W.asked.length], [undefined, undefined, 1], "its limit is no try");
  await agent.runMail({ force: true });
  assert.equal(W.asked.length, 1, "not before an hour is over");
  W.answers = (p) => {
    if (/Subject: Lease 30\n/.test(p)) throw new Error("timed out");
    return answer(p);
  };
  st = await look();
  assert.deepEqual([st.again.o.tries, st.important.length, W.asked.length], [1, 26, 3], "the other two batches");
  for (let i = 0; i < 9 && !st.again.o.over; i++) st = await look();
  assert.equal(st.again.o.over, true);
  assert.deepEqual(mails.filter((m) => !st.important.some((x) => x.subject === m.subject)).map((m) => m.subject), ["Lease 30", "Canceled: Tide talk", "Deploy failed"]);
  assert.ok(st.important.every((x) => x.toldAt === 0), "listed, and nothing rings");
  console.error = say;
  W.incidents = [];
  W.answers = money;
  save("mail-agent.json", { enabled: true, rules: [], reportHour: 23, suggest: false });

  // Gmail: money mail is read whole there too
  globalThis.fetch = real;
  W.gm = false;
  W.boxes = { INBOX: new Map(), "[Gmail]/Trash": new Map(), "[Gmail]/Sent Mail": new Map() };
  put("INBOX", email("Fern <billing@fern.example>", "Receipt one", 3, { text: "Total: $7.00 for the seeds" }));
  put("INBOX", email("Fern <billing@fern.example>", "Receipt two", 2, { text: `${"Many words before it. ".repeat(600)}Total: $8.00` }));
  save("mail-accounts.json", [{ ...account, seenUntil: now - DAY }]);
  save("mail-agent-state.json", { seen: [], activity: [], pending: [], followups: [], reports: [] });
  W.log = [];
  await agent.runMail({ force: true });
  assert.deepEqual(state().payments.map((p) => p.amount).sort(), ["$7.00", "$8.00"]);
  assert.equal(W.log.filter((c) => /BODY\.PEEK\[\]/.test(c)).length, 2);
  // rule 379: what older receipts were for is read once more, in whatever folder they lie by now: Gmail's one place, or folder after folder
  for (const gm of [true, false]) {
    W.gm = gm;
    W.boxes = { INBOX: new Map(), ...(gm ? { "[Gmail]/All Mail": new Map() } : {}), "Receipts/2026": new Map(), "[Gmail]/Trash": new Map(), "[Gmail]/Sent Mail": new Map() };
    const far = gm ? "[Gmail]/All Mail" : "Receipts/2026";
    const fern = "Fern <billing@mail.fern.example>";
    put("INBOX", email(fern, "Receipt A", 200, { id: "A", text: "Item: Two rakes\r\nTotal: $7.00" }));
    if (gm) put(far, email(fern, "Receipt A", 200, { id: "A", text: "Item: Two rakes\r\nTotal: $7.00" }));
    put(far, email(fern, "Receipt B", 900, { id: "B", text: `${"Many words before it. ".repeat(600)}Item: Green hose ${"and more words. ".repeat(60)}Total: $8.00` }));
    put(far, email(fern, "Receipt C", 901, { id: "C", text: "Total: $9.00" }));
    put(far, email(fern, "Receipt E", 903, { id: "E", text: "Item: Wrong one\r\nTotal: $1.00" })); // the same second as D, which is gone
    put(far, email("Fern <billing@fern.example>", "Receipt F", 904, { id: "F", text: "Item: Wrong sender\r\nTotal: $1.00" }));
    const was = (x, hoursAgo, o = {}) => ({ id: `pay-${x}`, at: now - hoursAgo * 3_600_000, account: "h", ref: `h:before-${x}`, merchant: "Fern", domain: "mail.fern.example", amount: "$5.00", subject: `Receipt ${x}`, ...o });
    const list = [was("A", 200), was("B", 900, { amount: undefined }), was("C", 901), was("D", 903), was("F", 904), was("G", 905, { back: true }), was("H", 906, { what: "Old spade" })];
    save("mail-accounts.json", [{ ...account, seenUntil: now }]);
    save("mail-agent-state.json", { seen: [], activity: [], pending: [], followups: [], reports: [], payments: list });
    globalThis.__mcAmounts.clear();
    W.log = [];
    W.asked = [];
    assert.deepEqual(await amountsWaiting(), { count: 5, why: undefined }, "money that came back isn't asked about, nor what is known");
    await amountsStep();
    const has = (x) => ((p) => [p.amount, p.what, p.noWhat])(of(`pay-${x}`));
    assert.deepEqual(["A", "B", "C", "D", "F", "G", "H"].map(has), [["$5.00", "Two rakes", undefined], ["$8.00", "Green hose", undefined], ["$5.00", undefined, true], ["$5.00", undefined, true], ["$5.00", undefined, true], ["$5.00", undefined, undefined], ["$5.00", "Old spade", undefined]], `Gmail: ${gm}`);
    assert.equal(state().payments.length, 7, "no second one");
    assert.deepEqual([W.asked.length, W.log.filter((c) => /BODY\.PEEK\[\]/.test(c)).length], [1, 3], "only what is theirs is opened, once");
    assert.ok(!W.log.some((c) => /MOVE|STORE|CREATE/.test(c)), "nothing moved or marked");
    assert.ok(W.log.filter((c) => /SEARCH/.test(c)).every((c) => /^UID SEARCH SINCE \d+-\w{3}-\d{4} FROM "mail\.fern\.example"$/.test(c)));
    W.log = [];
    await amountsStep();
    assert.deepEqual([await amountsWaiting(), W.log.length], [null, 0], "once");
  }
  // one folder can't be opened: what lies in another is read, and the rest waits instead of counting as gone
  W.boxes.Attic = new Map();
  W.closed = "Receipts/2026";
  put("Attic", email("Fern <billing@mail.fern.example>", "Receipt K", 300, { text: "Item: Iron gate\r\nTotal: $4.00" }));
  const one = (x, hoursAgo) => ({ id: `pay-${x}`, at: now - hoursAgo * 3_600_000, account: "h", ref: `h:before-${x}`, merchant: "Fern", domain: "mail.fern.example", amount: "$4.00", subject: `Receipt ${x}` });
  save("mail-agent-state.json", { ...state(), payments: [one("K", 300), one("C", 901)] });
  await amountsStep();
  assert.deepEqual([of("pay-K").what, of("pay-C").noWhat, (await amountsWaiting()).count], ["Iron gate", undefined, 1]);
  W.closed = undefined;
  globalThis.__mcAmounts.clear();
  await amountsStep();
  assert.deepEqual([of("pay-C").noWhat, await amountsWaiting()], [true, null]);
  W.gm = false;
  W.answers = answers;
}

// 10. rule 334: an alert and its all-clear. The sorter says what is over; the agent finds what it settles, tells the phone
// once, and nothing is left to press. Whichever of the two emails is handled first.
W.gm = false;
W.boxes = { INBOX: new Map(), "[Gmail]/Trash": new Map(), "[Gmail]/Sent Mail": new Map() };
fs.rmSync("data/mail-agent-state.json", { force: true });
const watchRule = { id: "r9", on: true, name: "Notifications", from: ["alerts@lookout.example"], action: "trash", tell: true, at: 1 };
save("mail-accounts.json", [{ ...account, seenUntil: now - DAY }]);
save("mail-agent.json", { enabled: true, rules: [watchRule], reportHour: 23, suggest: false });
const LOOKOUT = "Lookout <alerts@lookout.example>";
const SEED = "Seed Ltd. <pay@seed.example>";
const downs = (n) => `garden.example Went Down Incident #${n} - critical`;
// the body decides: the subject is the same when it is back
W.answers = (p) => ({
  mail: [...p.matchAll(/<mail ref="(h:\d+)">([\s\S]*?)<\/mail>/g)].map(([, ref, t]) =>
    /is back/.test(t) ? { ref, kind: "notice", sure: 0.9, summary: "The website is back up", over: true, important: true, why: "x" }
    : /is down/.test(t) ? { ref, kind: "notice", sure: 0.9, summary: "The website doesn't answer", failed: true, why: "The website is down" }
    : /was unsuccessful/.test(t) ? { ref, kind: "due", sure: 0.9, summary: "The card was refused", failed: true, why: "Your $22 payment failed: update the card" }
    : /receipt/.test(t) ? { ref, kind: "paid", sure: 0.9, summary: "Paid", paid: { amount: "$22.00", to: "Seed Ltd." } }
    : { ref, kind: "personal", sure: 0.9, summary: "s" }),
});
const tick = async () => {
  W.told = [];
  const acc = JSON.parse(fs.readFileSync("data/mail-accounts.json", "utf8"));
  save("mail-accounts.json", acc.map((a) => ({ ...a, lastRun: undefined })));
  await agent.mailTick();
  return W.told;
};
{
  put("INBOX", email(LOOKOUT, downs(1054), 9, { id: "a1", text: "garden.example is down" }));
  let told = await tick();
  assert.deepEqual(told[0], ["phone", "garden.example is reported down · Home", `Lookout: ${downs(1054)} (The website doesn't answer)`]);
  let v = await agent.mailView();
  assert.deepEqual(v.important.map((x) => [x.subject, x.says, x.why, x.went, x.ids.length]), [[downs(1054), "The website doesn't answer", "your rule: Notifications", "Trash", 1]]);
  assert.deepEqual(v.over, []);

  // a reminder while it lasts: still one line
  put("INBOX", email(LOOKOUT, downs(1054), 8, { id: "a2", text: "garden.example is down, still" }));
  await tick();
  v = await agent.mailView();
  assert.deepEqual(v.important.map((x) => x.ids.length), [2]);

  // solved: both leave the list, and the all-clear is one line on the phone, not another alarm
  put("INBOX", email(LOOKOUT, downs(1054), 7, { id: "a3", text: "garden.example is back" }));
  told = await tick();
  assert.deepEqual(told.map((t) => t[0]), ["phone", "telegram"]);
  assert.match(told[0][1], /^Solved after [12] h$/);
  assert.equal(told[0][2], `Lookout: ${downs(1054)} (The website is back up)`);
  v = await agent.mailView();
  assert.deepEqual([v.important.length, v.looks.length, v.over.length], [0, 0, 2]);
  assert.equal(v.over[0].says, "The website is back up");
  assert.deepEqual(await tick(), [], "said once");

  // opened again by the owner: the same all-clear doesn't take it away a second time
  assert.match(await agent.notOver(v.over[0].id), /Back on the list/);
  await assert.rejects(agent.notOver(v.over[0].id), /no longer listed/);
  await tick();
  v = await agent.mailView();
  assert.deepEqual([v.important.length, v.over.length], [1, 1]);
  await agent.setImportant(v.important[0].ids, "done");
  assert.equal((await agent.mailView()).important.length, 0);
}
{
  // down and back between two passes, the all-clear read first; another incident goes on
  W.quiet = true;
  put("INBOX", email(LOOKOUT, downs(1055), 5, { id: "b2", text: "garden.example is back" }));
  put("INBOX", email(LOOKOUT, downs(1055), 6, { id: "b1", text: "garden.example is down" }));
  put("INBOX", email(LOOKOUT, downs(1056), 4, { id: "c1", text: "garden.example is down" }));
  assert.deepEqual(await tick(), [], "quiet hours");
  let v = await agent.mailView();
  assert.deepEqual(v.important.map((x) => x.subject), [downs(1056)]);
  W.quiet = false;
  const told = await tick();
  assert.deepEqual(told.filter((t) => t[0] === "phone").map((t) => t[1]), ["garden.example is reported down · Home", "Solved after 1 h"]);
}
{
  // a payment that failed, then its receipt, from two addresses of one company; nobody was told, so nobody is told now
  put("INBOX", email(SEED, "$22.00 payment to Seed Ltd. was unsuccessful", 3, { id: "d1" }));
  await tick();
  assert.deepEqual((await agent.mailView()).looks.map((x) => x.kind), ["failed"]);
  put("INBOX", email("Seed Ltd. <receipts@seed.example>", "Your receipt from Seed Ltd.", 2, { id: "d2" }));
  assert.deepEqual((await tick()).filter((t) => t[0] === "phone"), []);
  const v = await agent.mailView();
  assert.deepEqual([v.looks.length, v.over[0].subject, v.over[0].says], [0, "$22.00 payment to Seed Ltd. was unsuccessful", "Paid"]);
  const report = agent.reportText(state(), [{ id: "h", label: "Home" }], now - DAY);
  assert.match(report, /Over by itself:\n- .*Went Down Incident/);
  assert.match(report, /Important:\n- Home: alerts@lookout\.example: "garden\.example Went Down Incident #1056 - critical": The website doesn't answer/);
}

// 11. rule 354: an all-clear is never an alarm, whoever was quicker and whatever the sorter made of it
{
  const phone = (told) => told.filter((t) => t[0] === "phone" && !/keeps going down/.test(t[1])).map((t) => t.slice(1)); // that one is part 13
  const open = async () => (await agent.mailView()).important.filter((x) => !x.subject.includes("#1056")).map((x) => x.subject);
  const overs = async (n) => (await agent.mailView()).over.filter((x) => x.subject.includes(`#${n}`));
  const sorter = W.answers;

  // the owner pressed Done on the alarm before it was over
  put("INBOX", email(LOOKOUT, downs(1060), 3, { id: "e1", text: "garden.example is down" }));
  assert.equal(phone(await tick())[0][0], "garden.example is reported down · Home");
  await agent.setImportant((await agent.mailView()).important.filter((x) => x.subject === downs(1060)).flatMap((x) => x.ids), "done");
  put("INBOX", email(LOOKOUT, downs(1060), 2, { id: "e2", text: "garden.example is back" }));
  assert.deepEqual(phone(await tick()), [["Solved after 1 h", `Lookout: ${downs(1060)} (The website is back up)`]]);
  assert.deepEqual(await open(), []);
  let o = await overs(1060);
  assert.deepEqual(o.map((x) => [x.says, x.overAt - x.at, x.overAt - x.since]), [["The website is back up", 0, 3_600_000]]);
  // the service says it a second time: listed, not rung about
  put("INBOX", email(LOOKOUT, downs(1060), 1.9, { id: "e3", text: "garden.example is back" }));
  assert.deepEqual(phone(await tick()), []);
  assert.deepEqual([await open(), (await overs(1060)).length], [[], 2]);
  // it isn't over, says the owner: then it stays
  await agent.notOver(o[0].id);
  await tick();
  assert.deepEqual(await open(), [downs(1060)]);
  await agent.setImportant([o[0].id], "done");

  // the sorter takes it for the alarm again: the email's own words count
  W.answers = (p) => ({ mail: [...p.matchAll(/<mail ref="(h:\d+)">/g)].map(([, ref]) => ({ ref, kind: "notice", sure: 0.9, summary: "garden.example went down", failed: true, over: true, why: "The website is down" })) });
  put("INBOX", email(LOOKOUT, downs(1061), 1.5, { id: "f1", text: "Went Down. garden.example doesn't answer. You get an email once the incident has been resolved." }));
  assert.equal(phone(await tick())[0][0], "garden.example is reported down · Home");
  put("INBOX", email(LOOKOUT, downs(1061), 1.25, { id: "f2", text: "Went Down Incident Resolved\r\nIncident has been resolved after 15 minutes" }));
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["Solved after 15 min"]);
  assert.deepEqual([await open(), (await overs(1061)).length], [[], 1]);
  // and one whose alarm nobody ever saw
  put("INBOX", email(LOOKOUT, downs(1062), 1, { id: "g1", text: "Went Down Incident Resolved\r\nIncident has been resolved after 2 minutes" }));
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["Solved"]);
  o = await overs(1062);
  assert.deepEqual([await open(), o.length, o[0].since], [[], 1, undefined]);

  // one that an earlier version listed, and rang about: it leaves the list without a word
  const st = state();
  st.important.unshift({ id: "i-old", at: now - 3_600_000, account: "h", ref: "h:900", from: LOOKOUT, subject: downs(1063), why: "your rule: Notifications", says: "garden.example is back up: incident #1063 is marked resolved.", status: "open", messageId: "<old@mail.example>", toldAt: now - 1_800_000 });
  st.important.unshift({ id: "i-down", at: now - 7_200_000, account: "h", ref: "h:901", from: LOOKOUT, subject: downs(1064), why: "your rule: Notifications", says: "garden.example is down.", status: "open", messageId: "<down@mail.example>", toldAt: now - 1_800_000 });
  save("mail-agent-state.json", st);
  for (const u of [900, 901]) W.boxes["[Gmail]/Trash"].set(u, { ...email(LOOKOUT, u === 900 ? downs(1063) : downs(1064), 1, { id: u === 900 ? "old" : "down" }), seen: true });
  assert.deepEqual(phone(await tick()), []);
  assert.deepEqual([await open(), (await overs(1063)).map((x) => x.says)], [[downs(1064)], ["garden.example is back up: incident #1063 is marked resolved."]]);

  // a person whose mail a rule has told writes that a problem is solved: theirs to read, whatever their words are
  const set = JSON.parse(fs.readFileSync("data/mail-agent.json", "utf8"));
  save("mail-agent.json", { ...set, rules: [...set.rules, { id: "r9", on: true, from: ["@fernhill.example"], action: "leave", tell: true, at: 1 }] });
  W.answers = (p) => ({ mail: [...p.matchAll(/<mail ref="(h:\d+)">/g)].map(([, ref]) => ({ ref, kind: "personal", sure: 0.9, summary: "The issue with the gate is resolved, she asks for the key" })) });
  put("INBOX", email('"Nina Otten" <nina@fernhill.example>', "The gate issue", 0.5, { id: "n1", text: "The issue is resolved. May I have the key back?" }));
  assert.equal(phone(await tick())[0]?.[0], "Your rule “From @fernhill.example” · Home");
  await tick();
  assert.deepEqual(await open(), ["The gate issue", downs(1064)]);

  // while the mail is being read nothing rings: the all-clear may be the next email
  W.answers = (p) => ({ mail: [...p.matchAll(/<mail ref="(h:\d+)">/g)].map(([, ref]) => ({ ref, kind: "notice", sure: 0.9, summary: "garden.example is down", failed: true, why: "The website is down" })) });
  const wait = state();
  wait.important.unshift({ id: "i-new", at: now - 600_000, account: "h", ref: "h:902", from: LOOKOUT, subject: downs(1065), why: "The website is down", status: "open", heard: true, messageId: "<new@mail.example>" });
  save("mail-agent-state.json", wait);
  W.boxes["[Gmail]/Trash"].set(902, { ...email(LOOKOUT, downs(1065), 0.2, { id: "new" }), seen: true });
  const shared = globalThis.__mcMail;
  Object.assign(shared, { pass: true, passAt: Date.now() });
  assert.deepEqual(phone(await tick()), []);
  // its all-clear comes in just then; told once, as what it is, when the reading has ended
  const more = state();
  more.overs.unshift({ id: "o-new", at: now - 300_000, account: "h", from: LOOKOUT, subject: downs(1065), says: "It is back up", messageId: "<clear@mail.example>" });
  save("mail-agent-state.json", more);
  shared.pass = false;
  await agent.setImportant([], "done");
  const rang = phone(await tick());
  assert.deepEqual(rang.map((t) => t[0]), [], "an alarm nobody heard needs no all-clear");
  assert.ok(!(await open()).includes(downs(1065)));
  // and the owner's own tap rings no phone
  await agent.notOver("i-new");
  assert.deepEqual(phone(await tick()), []);
  assert.ok((await open()).includes(downs(1065)));
  // a reading that hangs doesn't keep the phone quiet for good
  Object.assign(shared, { pass: true, passAt: Date.now() - 11 * 60_000 });
  const hang = state();
  hang.important.unshift({ id: "i-hang", at: now - 60_000, account: "h", ref: "h:903", from: LOOKOUT, subject: downs(1066), why: "The website is down", status: "open", heard: true, messageId: "<hang@mail.example>" });
  save("mail-agent-state.json", hang);
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["Important email · Home"]);
  shared.pass = false;
  W.answers = sorter;
  save("mail-agent.json", set);
}

// 12. rule 355: a website said to be down is looked at before anything rings, and for as long as the alert is open
{
  const MIN = 60_000, phone = (told) => told.filter((t) => t[0] === "phone").map((t) => t.slice(1));
  const shop = (n, h, host = "shop.example") => put("INBOX", email(LOOKOUT, `${host} Went Down Incident #${n} - critical`, h, { id: `s${n}${h}`, text: `${host} is down` }));
  const open = async () => (await agent.mailView()).important.filter((x) => /shop\.example|barn\.example/.test(x.subject));
  /** as if this many minutes had gone by since the last look */
  const later = (min) => { const st = state(); for (const x of [...st.important, ...st.looks]) if (x.site) x.site.at -= min * MIN; save("mail-agent-state.json", st); };
  save("mail-agent-state.json", { seen: [], reports: [], activity: [], pending: [], followups: [] });
  W.boxes.INBOX = new Map();
  W.looked = [];
  // it is down: the phone hears that Daedalus sees it too
  W.site = () => ({ ok: false, what: "no answer in 12 seconds" });
  shop(101, 0.05);
  let told = phone(await tick());
  assert.equal(told[0][0], "shop.example is reported down · Home");
  assert.match(told[0][1], /\(The website doesn't answer\)\. shop\.example doesn't answer Daedalus either \(no answer in 12 seconds, \d{1,2}:\d\d [AP]M\)$/);
  assert.deepEqual(W.looked, ["down shop.example"], "once, not for each list");
  await tick();
  assert.equal(W.looked.length, 1, "not each minute");
  // it answers: once may be luck, twice is over, and the phone hears it once
  W.site = () => ({ ok: true, what: "it says 200" });
  later(6);
  assert.deepEqual(phone(await tick()), []);
  assert.equal((await open()).length, 1);
  later(1);
  told = phone(await tick());
  assert.deepEqual(told, [["shop.example answers again", "Lookout: shop.example Went Down Incident #101 - critical (It answers again, Daedalus looked)"]]);
  assert.equal((await open()).length, 0);
  assert.deepEqual((await agent.mailView()).over.map((x) => x.says), ["It answers again, Daedalus looked"]);
  // the service's own all-clear comes after: nobody is told twice, and it is no alarm
  put("INBOX", email(LOOKOUT, "shop.example Went Down Incident #101 - critical", 0.01, { id: "s1clear", text: "shop.example is back" }));
  assert.deepEqual(phone(await tick()), []);
  assert.equal((await open()).length, 0);

  // back before anybody was rung about, and heard of a moment ago: not a word
  shop(102, 0.04);
  assert.deepEqual(phone(await tick()), [], "it waits for the second look");
  later(1);
  assert.deepEqual(phone(await tick()), [], "the same news twice within the hour");
  assert.equal((await open()).length, 0);
  // hours later it is news: no alarm at all, only that it is over
  const hours = state();
  for (const o of hours.overs) Object.assign(o, { at: o.at - 3 * 3_600_000, ...(o.toldAt ? { toldAt: o.toldAt - 3 * 3_600_000 } : {}) });
  save("mail-agent-state.json", hours);
  shop(1020, 0.035);
  assert.deepEqual(phone(await tick()), []);
  later(1);
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["shop.example answers again"]);
  // it answered once, and then it didn't: the alarm rings after all
  shop(103, 0.03);
  assert.deepEqual(phone(await tick()), []);
  W.site = () => ({ ok: false, what: "it says 503" });
  later(1);
  assert.match(phone(await tick())[0][1], /shop\.example doesn't answer Daedalus either \(it says 503, /);
  assert.deepEqual((await open()).map((x) => [x.site.row, x.times]), [[0, undefined]], "four numbers within minutes are one outage (rule 358)");
  // a second alert about it while the first is open: one look is for both, and one message when it is over
  shop(1030, 0.025, "barn.example");
  W.site = () => ({ ok: false, what: "it says 503" });
  assert.equal(phone(await tick()).length, 1);
  shop(1031, 0.02, "barn.example");
  assert.equal(phone(await tick()).length, 1);
  W.looked = [];
  W.site = (x) => (x.host === "barn.example" ? { ok: true, what: "it says 200" } : { ok: false, what: "it says 503" });
  later(6);
  await tick();
  later(1);
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["barn.example answers again"]);
  assert.deepEqual([W.looked.filter((x) => x === "down barn.example").length, (await open()).filter((x) => x.subject.includes("barn")).length], [2, 0]);
  // the owner opened one again: looked at, never taken away
  await agent.setImportant((await open()).map((x) => x.id), "open");
  W.site = () => ({ ok: true, what: "it says 200" });
  for (let i = 0; i < 3; i++) (later(6), await tick());
  assert.equal((await open()).length, 1);
  await agent.setImportant((await open()).map((x) => x.id), "done");
  // this machine's own connection is out: nothing is said, and the alarm rings as it did
  W.site = () => null;
  shop(104, 0.02, "barn.example");
  assert.match(phone(await tick())[0][1], /\(The website doesn't answer\)$/);
  W.looked = [];
  await tick();
  assert.deepEqual(W.looked, [], "a look that found nothing out isn't tried again the next minute");
  // an outage of days ago that nobody settled leaves without a word
  const st = state();
  st.important.unshift({ ...st.important.find((x) => x.subject.includes("barn")), id: "i-days", at: now - 2 * DAY, subject: "barn.example Went Down Incident #109 - critical", messageId: "<days@mail.example>", ref: "h:950", toldAt: now - 2 * DAY, about: undefined, tried: undefined });
  st.important = st.important.filter((x) => !x.subject.includes("#104"));
  save("mail-agent-state.json", st);
  W.boxes["[Gmail]/Trash"].set(950, { ...email(LOOKOUT, "barn.example Went Down Incident #109 - critical", 48, { id: "days" }), seen: true });
  W.site = () => ({ ok: true, what: "it says 200" });
  await tick();
  later(60);
  assert.deepEqual(phone(await tick()), []);
  // only its subject is known: it says how the front page is, and leaves by the owner's Done
  assert.deepEqual((await open()).map((x) => [x.site.part, x.site.row]), [[true, 2]]);
  await agent.setImportant((await open()).map((x) => x.id), "done");
  // what somebody writes to the owner about a website is no reason to look at it
  W.looked = [];
  put("INBOX", email("Nina Otten <nina@fernhill.example>", "fernhill-shop.example is down", 0.01, { id: "n1", text: "fernhill-shop.example is down, can you look?" }));
  await tick();
  assert.deepEqual(W.looked, []);
  // a certificate warning names the monitor, and the address far below what the sorter gets: the email is read whole for it
  W.looked = [];
  W.site = () => ({ ok: false, what: "", until: now + 13 * DAY });
  put("INBOX", email(LOOKOUT, "Garden SSL Expiration Incident #201 - critical", 0.01, { id: "c1", text: `Garden SSL certificate will expire in 13 days.\n${"Please acknowledge the incident. ".repeat(400)}\nMonitor: Garden\nChecked URL: https://garden.example\nNeed help?` }));
  const warned = phone(await tick());
  assert.deepEqual(W.looked, ["cert garden.example"]);
  assert.match(warned[0][1], /Daedalus looked \(\d{1,2}:\d\d [AP]M\): its certificate ends [A-Z][a-z]{2} \d{1,2}$/);
  W.site = () => ({ ok: false, what: "", until: now + 88 * DAY });
  later(6 * 60);
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["The certificate of garden.example was renewed"]);
  W.site = () => null;
}

// 13. rule 358: a website that keeps going down is told as one matter, once, when its last outage is over
{
  const MIN = 60_000, H = 60 * MIN;
  const say = (n, h, back = false) => put("INBOX", email(LOOKOUT, `shop.example Went Down Incident #${n} - critical`, h, { id: `k${n}${back}`, text: back ? "shop.example is back" : "shop.example is down" }));
  const habit = (told) => told.filter((t) => /keeps going down/.test(t[1]));
  const view = async () => (await agent.mailView()).keeps;
  save("mail-agent-state.json", { seen: [], reports: [], activity: [], pending: [], followups: [] });
  W.boxes.INBOX = new Map();
  W.site = () => null;
  for (const [n, h] of [[301, 9], [302, 6]]) (say(n, h), say(n, h - 0.5, true));
  assert.deepEqual(habit(await tick()), []);
  assert.deepEqual(await view(), [], "twice is no habit");
  // the third is still on: its own card says how often, and the matter is listed without a message
  say(303, 0.5);
  let told = await tick();
  assert.deepEqual(habit(told), []);
  assert.ok(told.some((t) => t[1] === "shop.example is reported down · Home"));
  let v = await agent.mailView();
  assert.deepEqual(v.keeps.map((k) => [k.host, k.list.length, k.on]), [["shop.example", 3, true]]);
  assert.equal(v.important.find((x) => x.subject.includes("#303")).times, 3);
  // over: one message on the phone and one on Telegram, and not again
  say(303, 0.1, true);
  told = habit(await tick());
  assert.deepEqual(told.map((t) => t[1].split("\n")[0]), ["shop.example keeps going down", "🔁 shop.example keeps going down"]);
  assert.match(told[0][2], /^shop\.example was reported down 3 times since [A-Z][a-z]{2} \d+\. For 24 min to 30 min at a time, 1 h 24 min in all\. The last one began [^,]+\.$/);
  assert.deepEqual(habit(await tick()), []);
  v = await agent.mailView();
  assert.deepEqual(v.keeps.map((k) => [k.host, k.list.length, k.on, k.list.every((o) => o.end > o.at)]), [["shop.example", 3, undefined, true]]);
  assert.match(agent.reportText({ ...state(), keeps: v.keeps }, [{ id: "h", label: "Home" }], now - DAY), /\nKeeps going down:\n- shop\.example was reported down 3 times since /);
  // Done: gone, and only this one's own; a later mail round leaves it so
  await assert.rejects(agent.keepsDownDone("barn.example"), (e) => e.status === 404);
  assert.match(await agent.keepsDownDone("shop.example"), /^Done\. It comes back if shop\.example is reported down three more times within a week\.$/);
  assert.deepEqual(await view(), []);
  assert.deepEqual(habit(await tick()), []);
  assert.deepEqual(await view(), []);

  // it is down, the owner says Done on the alarm: they know, and the website is still down, so nothing is told yet
  const fresh = () => ((W.boxes.INBOX = new Map()), save("mail-agent-state.json", { seen: [], reports: [], activity: [], pending: [], followups: [] }));
  const done = async () => agent.setImportant((await agent.mailView()).important.flatMap((x) => x.ids), "done");
  fresh();
  W.site = () => ({ ok: false, what: "it says 503" });
  for (const [n, h] of [[311, 9], [312, 6]]) (say(n, h), say(n, h - 0.5, true));
  say(313, 0.5);
  await tick();
  await done();
  assert.deepEqual(habit(await tick()), []);
  assert.deepEqual((await view()).map((k) => [k.list.length, k.on]), [[3, true]]);
  say(313, 0.1, true);
  assert.equal(habit(await tick()).length, 2, "now it is over");

  // an alarm of days ago that nobody settled, on a website that lets no program look, doesn't silence the ones after it
  fresh();
  W.site = () => ({ ok: false, unsure: true, what: "it says 403" });
  say(320, 12);
  await tick();
  const st = state();
  for (const x of [...(st.important ?? []), ...(st.looks ?? [])]) (x.at -= 4 * DAY);
  save("mail-agent-state.json", st);
  for (const [n, h] of [[321, 9], [322, 6], [323, 2]]) (say(n, h), say(n, h - 0.25, true));
  assert.deepEqual(habit(await tick()).map((t) => t[1].split("\n")[0]), ["shop.example keeps going down", "🔁 shop.example keeps going down"]);
  assert.deepEqual((await view()).map((k) => [k.list.length, k.on, k.list.at(-1).end]), [[4, undefined, undefined]]);

  // Done while that message goes out: both are kept
  const before = state();
  assert.ok(before.downsTold["shop.example"]);
  await agent.keepsDownDone("shop.example");
  assert.deepEqual(Object.keys({ ...state().downsTold, ...state().downsDone }), ["shop.example"]);
  assert.equal(state().downsTold["shop.example"], before.downsTold["shop.example"]);

  // a part of a website that keeps failing says nothing of the website
  fresh();
  W.site = () => null;
  for (const [n, h] of [[331, 9], [332, 6], [333, 2]])
    for (const back of [false, true]) put("INBOX", email(LOOKOUT, `Checkout on shop.example Went Down Incident #${n} - critical`, back ? h - 0.25 : h, { id: `p${n}${back}`, text: back ? "Checkout on shop.example is back" : "Checkout on shop.example is down" }));
  assert.deepEqual(habit(await tick()), []);
  assert.deepEqual(await view(), []);
  W.boxes.INBOX = new Map();
}

// 14. rule 363: "Stop telling me about these": the emails go where they went, and nobody is told of that sender's any more
{
  W.site = () => null;
  save("mail-agent-state.json", { seen: [], reports: [], activity: [], pending: [], followups: [] });
  save("mail-agent.json", { ...JSON.parse(fs.readFileSync("data/mail-agent.json", "utf8")), rules: [{ ...watchRule, id: "r-9", from: ["alerts@lookout.example", "news@oakline.example"] }] });
  W.boxes.INBOX = new Map();
  W.answers = (p) => ({ mail: [...p.matchAll(/<mail ref="(h:\d+)">/g)].map(([, ref]) => ({ ref, kind: "newsletter", sure: 0.9, summary: "What is new around the corner" })) });
  const OAK = '"Oakline" <news@oakline.example>';
  const phone = (told) => told.filter((t) => t[0] === "phone").map((t) => t.slice(1));
  put("INBOX", email(OAK, "New around the corner", 0.5, { id: "q1", text: "A lost cat." }));
  put("INBOX", email(OAK, "A market on Sunday", 0.4, { id: "q2", text: "With music." }));
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["2 emails by your rule “Notifications”"]);
  const open = async () => (await agent.mailView()).important;
  const [x] = await open();
  assert.deepEqual([x.quiet, x.rule, x.went], [true, "r-9", "Trash"]);
  assert.match(await agent.stopTelling(x.id), /^Done\. Emails from Oakline still go to Trash, and you are told only if one is important by itself\. To change it back: Email, Rules, “Notifications, without telling me”\.$/);
  assert.deepEqual(await open(), [], "both of that sender's are off the list");
  const rules = () => JSON.parse(fs.readFileSync("data/mail-agent.json", "utf8")).rules.map((r) => [r.name, r.from, r.action, r.tell === true]);
  assert.deepEqual(rules(), [["Notifications, without telling me", ["news@oakline.example"], "trash", false], ["Notifications", ["alerts@lookout.example"], "trash", true]]);
  put("INBOX", email(OAK, "A new bench", 0.2, { id: "q3", text: "By the pond." }));
  put("INBOX", email(LOOKOUT, downs(1070), 0.1, { id: "q4", text: "garden.example is down" }));
  assert.deepEqual(phone(await tick()).map((t) => t[0]), ["garden.example is reported down · Home"], "the other sender of that rule is told as before");
  assert.ok((await agent.mailView()).activity.some((a) => a.subject === "A new bench" && a.kind === "trashed"), "it still goes where it went");
  // the last one of a rule: the rule itself stops telling, and the button is gone with it
  const [y] = await open();
  assert.match(await agent.stopTelling(y.id), /Email, Rules, “Notifications”\.$/);
  assert.deepEqual(rules().map((r) => r[3]), [false, false]);
  await assert.rejects(agent.stopTelling(y.id), /No rule of yours has these told any more/);
  await assert.rejects(agent.stopTelling("i-none"), /no longer listed/);
}

// 15. rule 367: one question per sender, a No that holds, and what got a Yes three times goes by itself
{
  save("mail-agent-state.json", { seen: [], reports: [], activity: [], pending: [], followups: [] });
  save("mail-agent.json", { ...JSON.parse(fs.readFileSync("data/mail-agent.json", "utf8")), rules: [], policy: { file: "auto", trashJunk: "auto", unsubscribe: "ask", minSure: 0.8 } });
  W.boxes.INBOX = new Map();
  const BUS = '"Ferry lines" <timetable@ferry.example>', SHOP = '"Garden shop" <offers@garden.example>';
  // the timetable: never quite sure. The shop: sure of the folder, and it can be unsubscribed from.
  const say = (bus) => bus ? { kind: "newsletter", sure: 0.5, summary: "Timetable" } : { kind: "promo", sure: 0.95, unsubscribe: true, summary: "Offers" };
  W.answers = (p) => ({ mail: [...p.matchAll(/<mail ref="(h:\d+)">([\s\S]*?)<\/mail>/g)].map(([, ref, body]) => ({ ref, ...say(/ferry\.example/.test(body)) })) });
  let k = 0;
  const post = (from, subject, o = {}) => put("INBOX", email(from, subject, 1 - k / 100, { id: `ask${++k}`, text: subject, ...o }));
  const asks = async () => (await agent.mailView()).pending.map((x) => [x.action.kind, x.from, x.subject, x.times]);
  for (const s of ["Tulips", "Roses", "Spades"]) post(SHOP, s, { unsub: true });
  await tick();
  assert.deepEqual((await asks()).filter((x) => x[0] === "unsubscribe"), [["unsubscribe", SHOP, "Spades", 3]]);
  const [first] = (await agent.mailView()).pending.filter((x) => x.action.kind === "unsubscribe");
  assert.equal("unsub" in first, false, "the address to unsubscribe at isn't handed out with the list");
  assert.ok(state().pending.find((x) => x.id === first.id).unsub, "it is kept where it is used");
  post(SHOP, "Hoes", { unsub: true });
  await tick();
  const [then] = (await agent.mailView()).pending.filter((x) => x.action.kind === "unsubscribe");
  assert.deepEqual([then.id, then.at, then.subject, then.times], [first.id, first.at, "Hoes", 4], "the same question, about the newest");
  assert.equal(await agent.decidePending(then.id, false), "You stay subscribed to offers@garden.example, and aren't asked about it again for half a year.");
  post(SHOP, "Rakes", { unsub: true });
  await tick();
  assert.deepEqual((await asks()).filter((x) => x[0] === "unsubscribe"), []);

  // left through Clean out, which keeps a list of its own: not asked about while that may still be under way
  save("mail-cleanout.json", { scans: {}, done: [{ id: "c1", at: Date.now() - 3 * 86_400_000, account: state().activity[0]?.account ?? "h", sender: "post@barn.example", name: "Barn", moved: 2, folder: "x", unsubscribed: "one-click" }] });
  post("Barn <post@barn.example>", "Hay", { unsub: true });
  await tick();
  assert.deepEqual((await asks()).filter((x) => x[0] === "unsubscribe"), []);

  // the timetable is asked about until it got a Yes three times; "Yes to all" for three of them is one answer
  const hourLater = () => save("mail-agent-state.json", { ...state(), activity: state().activity.map((x) => ({ ...x, at: x.at - 3_600_000 })) });
  for (const s of ["Friday before", "Saturday", "Sunday"]) post(BUS, s);
  await tick();
  const three = (await agent.mailView()).pending.filter((x) => x.from === BUS);
  assert.equal((await agent.decideMany(three.map((x) => x.id), true)).said, "3 emails done.");
  hourLater();
  for (const s of ["Tuesday", "Wednesday"]) {
    post(BUS, s);
    await tick();
    const [q] = (await agent.mailView()).pending.filter((x) => x.from === BUS);
    assert.deepEqual([q?.action.kind, q?.action.folder, q?.subject], ["file", "Daedalus/Newsletters", s]);
    await agent.decidePending(q.id, true);
    hourLater();
  }
  post(BUS, "Thursday");
  await tick();
  assert.deepEqual((await agent.mailView()).pending.filter((x) => x.from === BUS), []);
  const went = (await agent.mailView()).activity.find((x) => x.subject === "Thursday");
  assert.deepEqual([went.kind, went.folder, went.how, went.detail, went.canPutBack], ["filed", "Daedalus/Newsletters", "auto", "you said Yes to these before", true]);
  // put back: it asks again
  await agent.putBack(went.id);
  post(BUS, "Friday");
  await tick();
  assert.deepEqual((await asks()).filter((x) => x[1] === BUS).map((x) => x[2]), ["Friday"]);
  // "No to all" says the same about a sender as one No
  save("mail-agent-state.json", { ...state(), noes: [] });
  post(SHOP, "Buckets", { unsub: true });
  await tick();
  const all = (await agent.mailView()).pending;
  const r = await agent.decideMany(all.map((x) => x.id), false);
  assert.equal(r.said, `Left ${all.length - 1} email${all.length === 2 ? "" : "s"} as ${all.length === 2 ? "it is" : "they are"}. You stay subscribed to that sender, and aren't asked about it again for half a year.`);
  const noes = state().noes;
  assert.deepEqual(noes.map((x) => [x.from, x.kind]), all.map((x) => [x.from, x.action.kind]));
  assert.ok(noes.some((x) => x.kind === "unsubscribe") && noes.some((x) => x.kind === "file"));
  assert.equal(new Set(noes.map((x) => x.at)).size, 1, "one press, one moment");

  // "Yes to all": one sender is told, another only lets you leave on its own page, and that isn't called done
  save("mail-agent-state.json", { ...state(), noes: [], activity: [], pending: [] });
  post("Oakline <news@oakline.example>", "Chairs", { unsub: "one-click" });
  post("Seed Ltd. <post@seed.example>", "Beans", { unsub: true });
  await tick();
  const told = [], web = globalThis.fetch;
  globalThis.fetch = async (u, o) => (told.push([String(u), o.method, o.body]), { status: 200 });
  const yes = await agent.decideMany((await agent.mailView()).pending.map((x) => x.id), true);
  assert.deepEqual([yes.said, yes.done, yes.left, yes.links], ["Unsubscribed from 1 sender. 1 more only lets you leave on its own page: open it under What it did.", 2, 1, 1]);
  assert.deepEqual(told, [["https://news.example/u", "POST", "List-Unsubscribe=One-Click"]]);
  assert.deepEqual((await agent.mailView()).activity.filter((x) => x.kind.startsWith("unsub")).map((x) => [x.kind, x.detail]).sort(), [["unsubscribe-link", "https://news.example/u"], ["unsubscribed", "one-click (news.example)"]]);
  // one by one it says who it was
  save("mail-agent-state.json", { ...state(), activity: [] });
  post("Oakline <news@oakline.example>", "Tables", { unsub: "one-click" });
  post("Seed Ltd. <post@seed.example>", "Peas", { unsub: true });
  await tick();
  const says = {};
  for (const p of (await agent.mailView()).pending) says[p.subject] = await agent.decidePending(p.id, true);
  assert.deepEqual(says, { Tables: "Unsubscribed from news@oakline.example.", Peas: "post@seed.example only lets you leave on its own page: https://news.example/u" });
  globalThis.fetch = web;
}

console.log("gmail order: ok");
process.exit(0);
