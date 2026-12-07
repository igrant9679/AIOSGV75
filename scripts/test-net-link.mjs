import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/netLinkRules.ts (rule 101). Run: node --experimental-strip-types scripts/test-net-link.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { linkLine, linkVerdict, parseNetsh } = await import(pathToFileURL(path.join(here, "..", "lib", "netLinkRules.ts")).href);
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
console.log("all passed");
