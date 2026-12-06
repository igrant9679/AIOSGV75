import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// lib/wakeRules.ts (rule 94). Run: node --experimental-strip-types scripts/test-wake.mjs
const here = path.dirname(fileURLToPath(import.meta.url));
const { cleanMac, magicPacket, broadcastOf, cleanWake, wakeMacs, wakeAdvice } = await import(pathToFileURL(path.join(here, "..", "lib", "wakeRules.ts")).href);

assert.equal(cleanMac("a0-d3-65-a0-21-ed"), "A0:D3:65:A0:21:ED");
assert.equal(cleanMac("345A6085313F"), "34:5A:60:85:31:3F");
for (const bad of ["", "00:00:00:00:00:00", "FF-FF-FF-FF-FF-FF", "01:00:5E:00:00:01", "zz:zz:zz:zz:zz:zz", "34:5A:60:85:31", null, 42]) assert.equal(cleanMac(bad), null, String(bad));
console.log("ok - card addresses: only a real card's own");

const p = magicPacket("34-5A-60-85-31-3F");
assert.equal(p.length, 102);
assert.deepEqual([...p.slice(0, 6)], [255, 255, 255, 255, 255, 255]);
for (let i = 0; i < 16; i++) assert.deepEqual([...p.slice(6 + i * 6, 12 + i * 6)], [0x34, 0x5a, 0x60, 0x85, 0x31, 0x3f]);
assert.throws(() => magicPacket("nope"));
console.log("ok - the magic packet: six FF bytes, then the address sixteen times");

assert.equal(broadcastOf("192.168.4.43", 22), "192.168.7.255");
assert.equal(broadcastOf("192.168.1.78", 24), "192.168.1.255");
assert.equal(broadcastOf("10.0.0.5", 8), "10.255.255.255");
assert.equal(broadcastOf("192.168.1.78", 32), null);
assert.equal(broadcastOf("300.1.1.1", 24), null);
console.log("ok - broadcast addresses");

const w = cleanWake({
  adapters: [
    { mac: "A0-D3-65-A0-21-ED", wired: false, up: true, magic: null, name: "Killer Wi-Fi 7 <script>" },
    { mac: "34-5A-60-85-31-3F", wired: true, up: false, magic: true, shutdown: true, name: "Realtek Gaming 2.5GbE" },
    { mac: "9C-EB-E8-7C-5E-9F", wired: true, up: true, magic: "yes", shutdown: false },
    { mac: "34:5a:60:85:31:3f", wired: true, up: true },
    { mac: "bogus" },
  ],
  fastStartup: true,
  autoLogon: "1",
  at: 5,
});
assert.equal(w.adapters.length, 3, "duplicates and junk dropped");
assert.equal(w.adapters[0].name, "Killer Wi-Fi 7 script", "names are cleaned");
assert.equal(w.adapters[2].magic, null, "only true / false count");
assert.equal(w.autoLogon, null);
assert.equal(cleanWake(null), null);
assert.deepEqual(wakeMacs(w), ["9C:EB:E8:7C:5E:9F", "34:5A:60:85:31:3F", "A0:D3:65:A0:21:ED"], "wired and connected first, Wi-Fi last");
console.log("ok - what arrives in a heartbeat is cleaned");

const wifi = wakeAdvice(cleanWake({ adapters: [{ mac: "A0-D3-65-A0-21-ED", wired: false, up: true }], autoLogon: false, at: 1 }));
assert.equal(wifi.canWake, false);
assert.equal(wifi.level, "warn");
assert.match(wifi.wake, /Wi-Fi/);
assert.match(wifi.powerCut, /sign-in screen/);

const good = wakeAdvice(cleanWake({ adapters: [{ mac: "34-5A-60-85-31-3F", wired: true, up: true, magic: true, shutdown: true, name: "Realtek" }], fastStartup: false, autoLogon: true, at: 1 }));
assert.equal(good.canWake, true);
assert.equal(good.level, "ok");
assert.equal(good.fixes.length, 1, "only the BIOS line, which Windows can't read");
assert.match(good.fixes[0], /BIOS/);

const off = wakeAdvice(cleanWake({ adapters: [{ mac: "34-5A-60-85-31-3F", wired: true, up: true, magic: false, shutdown: false, name: "Realtek" }], at: 1 }));
assert.equal(off.canWake, false);
assert.match(off.fixes[0], /Wake on Magic Packet/);

const fast = wakeAdvice(cleanWake({ adapters: [{ mac: "34-5A-60-85-31-3F", wired: true, up: true, magic: true, shutdown: true }], fastStartup: true, autoLogon: true, at: 1 }));
assert.equal(fast.level, "info");
assert.ok(fast.fixes.some((f) => /Fast startup/.test(f)));

assert.equal(wakeAdvice(null).canWake, false);
console.log("ok - the advice");
console.log("all passed");
