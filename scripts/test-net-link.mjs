import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/netLinkRules.ts (rule 101). Run: node --experimental-strip-types scripts/test-net-link.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { linkLine, linkVerdict, parseNetsh, outagesFrom, cleanOutages, sharedDrops, sharedWith, dropAlert, dropLine, wifiGap } = await import(pathToFileURL(path.join(here, "..", "lib", "netLinkRules.ts")).href);
const { quietText } = await import(pathToFileURL(path.join(here, "..", "lib", "quietRules.ts")).href);

// netsh as Raider18 printed it (names and addresses replaced): only the numbers come out
const netsh = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    Physical address       : 00:00:00:00:00:00
    State                  : connected
    SSID                   : HomeNetwork
    AP BSSID               : 00:00:00:00:00:01
            BSSID: 00:00:00:00:00:02,  Band: 5 GHz,  Channel: 36
    Band                   : 6 GHz
    Channel                : 37
    Receive rate (Mbps)    : 1729
    Transmit rate (Mbps)   : 1441
    Signal                 : 86%
    Rssi                   : -54
    Profile                : HomeNetwork
`;
assert.deepEqual(parseNetsh(netsh), { signal: 86, band: "6 GHz", rateMbps: 1729 });
assert.deepEqual(parseNetsh("Location services must be turned on"), { signal: undefined, band: undefined, rateMbps: undefined }, "Windows refusing: unknown, not 0%");
assert.equal(JSON.stringify(parseNetsh(netsh)).includes("Home"), false, "the network's name never leaves");
console.log("ok - reading netsh");

assert.equal(linkLine({ kind: "wired", rateMbps: 1000 }), "Cable 1 Gb/s");
assert.equal(linkLine({ kind: "wired", rateMbps: 2500 }), "Cable 2.5 Gb/s");
assert.equal(linkLine({ kind: "wifi", signal: 86, band: "6 GHz", drops24h: 2 }), "Wi-Fi 86% · 6 GHz · 2 drops in 24 h");
assert.equal(linkLine({ kind: "wifi", drops24h: 1 }), "Wi-Fi · 1 drop in 24 h");
assert.equal(linkLine(undefined), "");
console.log("ok - the Fleet line");

assert.equal(linkVerdict({ kind: "wired", rateMbps: 1000 }).level, "ok");
assert.equal(linkVerdict({ kind: "wifi", signal: 86, drops24h: 2 }).level, "ok", "Raider18 7 Dec: fine");
assert.equal(linkVerdict({ kind: "wifi", signal: 65, drops24h: 0 }).level, "info");
assert.equal(linkVerdict({ kind: "wifi", signal: 90, drops24h: 4 }).level, "info");
let v = linkVerdict({ kind: "wifi", signal: 41, drops24h: 9, cableFree: true });
assert.equal(v.level, "warn");
assert.match(v.detail, /^On Wi-Fi: signal 41%, dropped 9 times in the last 24 hours\. The other machines may not reach it/);
assert.match(v.fix, /free wired port/);
assert.doesNotMatch(linkVerdict({ kind: "wifi", signal: 41 }).fix, /free wired port/, "no cable port: don't promise one");
assert.equal(linkVerdict({ kind: "wifi" }).level, "ok", "nothing known: say nothing alarming");
assert.equal(linkVerdict({ kind: "none" }).level, "warn");
assert.equal(linkVerdict(undefined), null);
console.log("ok - when it is a problem");

const now = Date.UTC(2026, 11, 7, 9, 0);
const base = { host: "DESKTOP-M484Q7B", label: "Idris-2-16gb", online: false, role: "backup", ts: now - 20 * 60_000 };
let t = quietText([{ ...base, load: { memUsed: 50, memTotalGb: 16, link: { kind: "wifi", signal: 44, drops24h: 12, cableFree: true } } }], {}, now);
assert.match(t.body, /It was on unsteady Wi-Fi \(44% signal, 12 drops in the day before\), with its cable port free, so its connection may simply have dropped\./);
t = quietText([{ ...base, load: { memUsed: 50, memTotalGb: 16, link: { kind: "wifi", signal: 88, drops24h: 1 } } }], {}, now);
assert.doesNotMatch(t.body, /Wi-Fi/, "steady Wi-Fi is not the story");
t = quietText([{ ...base, load: { memUsed: 50, memTotalGb: 16, link: { kind: "wired", rateMbps: 1000 } } }], {}, now);
assert.doesNotMatch(t.body, /Wi-Fi|cable/);

// ─── rule 220: whose fault a drop is. The two PCs' own logs of 25 Dec 2026 ───
const D = (hms) => new Date(`2026-12-25T${hms}`).getTime();
const ev = (rows) => rows.map(([hms, up]) => ({ t: D(hms), up: up === 1 }));
const raider = outagesFrom(ev([["11:05:23.100", 0], ["11:05:23.600", 1], ["11:15:16", 0], ["11:15:35", 1], ["11:15:57", 0], ["11:16:37", 1], ["11:16:54", 0], ["11:16:59", 1], ["11:18:05", 0], ["11:18:10", 1], ["12:03:02", 1], ["12:08:44", 1], ["12:26:38.200", 0], ["12:26:38.900", 1]]));
assert.deepEqual(raider, [{ at: D("11:15:16"), s: 174 }], "four events in three minutes are one outage; a switch of band within a second is none");
const sabine = outagesFrom(ev([["11:16:03", 0], ["11:16:11", 1], ["11:16:57", 1], ["11:17:15", 0], ["11:17:28", 0], ["11:18:25", 1], ["12:21:07", 0], ["12:23:26", 1], ["12:23:42", 1], ["12:23:46", 0], ["12:23:59", 0], ["12:24:06", 1], ["14:05:18", 1], ["14:05:22", 0]]));
assert.deepEqual(sabine.map((o) => [new Date(o.at).toTimeString().slice(0, 8), o.s]), [["11:16:03", 142], ["12:21:07", 179]], "seven events were two outages; one never followed by a connection isn't counted");
assert.deepEqual(outagesFrom(ev([["01:00:00", 0], ["07:00:00", 1], ["09:00:00", 0], ["09:01:00", 1]]), [{ at: D("01:00:30"), back: D("06:59:40") }]), [{ at: D("09:00:00"), s: 60 }], "asleep is not a drop");
assert.deepEqual(outagesFrom(ev([["10:00:00", 0], ["10:00:01", 1], ["10:01:00", 0], ["10:01:01", 1]])), [], "two switches of band a minute apart don't add up to an outage");
assert.deepEqual(outagesFrom([{ t: NaN, up: false }, { t: 5, up: true }]), []);
assert.equal(outagesFrom(Array.from({ length: 60 }, (_, i) => ({ t: D("00:00:00") + i * 600_000 + (i % 2) * -500_000, up: i % 2 === 1 }))).length, 20, "the newest 20");
console.log("ok - outages from Windows' log");

const nowX = D("22:30:00");
const idris2 = [{ at: D("12:20:40"), s: 210 }];
const M = (host, outages) => ({ host, label: host, outages });
const shared = sharedDrops([M("Raider18", raider), M("Sabine", sabine), M("Idris-2", idris2), M("Legion7", [])], nowX);
assert.deepEqual(shared.map((d) => d.labels), [["Raider18", "Sabine"], ["Idris-2", "Sabine"]]);
assert.equal(shared[1].until, D("12:24:10"));
assert.equal(dropLine(shared[0], nowX), "11:15 AM (Raider18 and Sabine)");
assert.deepEqual(sharedWith(shared, "Sabine", nowX), { others: ["Idris-2", "Raider18"], times: ["11:15 AM", "12:20 PM"], hits: 2 });
assert.equal(sharedWith(shared, "Legion7", nowX), undefined);
assert.deepEqual(sharedDrops([M("A", raider)], nowX), [], "one machine alone");
assert.deepEqual(sharedDrops([M("A", [{ at: D("11:00:00"), s: 10_000 }]), M("B", [{ at: D("12:00:00"), s: 60 }])], nowX), [], "gone for hours isn't gone together");
const often = (off) => Array.from({ length: 12 }, (_, i) => ({ at: D("08:00:00") + i * 3_600_000 + off, s: 30 }));
assert.deepEqual(sharedDrops([M("A", often(0)), M("B", often(60_000))], D("20:30:00")), [], "two flaky machines meet by chance");
assert.equal(sharedDrops([M("A", often(0)), M("B", often(60_000)), M("C", often(90_000))], D("20:30:00")).length > 5, true, "three together are no chance");
console.log("ok - which drops were shared");

// what other machines send is checked; yesterday's drops leave the picture
assert.deepEqual(cleanOutages([{ at: nowX - 1000, s: 5 }, { at: "x", s: 1 }, null, { at: nowX - 90_000_000, s: 5 }, { at: nowX + 9e6, s: 1 }], nowX), [{ at: nowX - 1000, s: 5 }]);
assert.deepEqual(cleanOutages("no", nowX), []);
assert.match(dropLine({ at: D("23:50:00") - 86_400_000, until: 0, hosts: [], labels: ["A", "B"], hits: [] }, D("09:00:00")), /^11:50 PM yesterday/);

// Health: shared drops aren't held against the PC
let h = linkVerdict({ kind: "wifi", signal: 92, band: "5 GHz", drops24h: 2 }, sharedWith(shared, "Sabine", nowX));
assert.equal(h.level, "info");
assert.match(h.detail, /dropped 2 times in the last 24 hours\. All of them came in the same minutes as on Idris-2 and Raider18 \(11:15 AM and 12:20 PM\), which points to the router/);
assert.match(h.fix, /^Restart the router/);
h = linkVerdict({ kind: "wifi", signal: 92, drops24h: 1 }, sharedWith(shared, "Raider18", nowX));
assert.equal(h.level, "ok", "once is nothing to act on");
assert.match(h.detail, /That one came in the same minutes as on Sabine/);
h = linkVerdict({ kind: "wifi", signal: 92, drops24h: 9 }, sharedWith(shared, "Sabine", nowX));
assert.equal(h.level, "warn", "seven of its own are still its own");
assert.match(h.fix, /^Move it/);
console.log("ok - Health tells the PC from the router");

// the alert: twice in a day, once a day, not while it is going on
const a = dropAlert(shared, undefined, nowX);
assert.equal(a.title, "The Wi-Fi dropped on several machines at once, twice in a day");
assert.match(a.body, /^11:15 AM \(Raider18 and Sabine\); 12:20 PM \(Idris-2 and Sabine\)\. 3 machines losing it/);
assert.equal(dropAlert(shared.slice(0, 1), undefined, nowX), null, "once: no alert");
assert.equal(dropAlert(shared, undefined, D("12:30:00")), null, "still settling");
assert.equal(dropAlert(shared, nowX - 3_600_000, nowX), null, "already said today");
assert.notEqual(dropAlert(shared, nowX - 90_000_000, nowX), null);
console.log("ok - the alert");

// "is back" says so when it was the Wi-Fi
const link = { kind: "wifi", outages: [{ at: D("12:01:00"), s: 1500 }] };
assert.equal(wifiGap(link, D("12:00:30"), D("12:28:00")), "Windows kept running, but its Wi-Fi was gone from 12:01 PM to 12:26 PM.");
assert.equal(wifiGap(link, D("14:00:00"), D("14:30:00")), undefined, "another time");
assert.equal(wifiGap({ kind: "wired" }, 0, 1), undefined);
assert.equal(wifiGap(undefined, 0, 1), undefined);
console.log("ok - why it was gone");
console.log("all passed");
