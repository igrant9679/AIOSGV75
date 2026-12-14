// node scripts/test-machine-targets.mjs : naming machines in a request (lib/machineTargets.ts, lib/hubRoute.ts)
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { parseTargets, machineAliases, targetsText, mentionsMachine, machineHost } = await import(pathToFileURL(path.join(here, "..", "lib", "machineTargets.ts")).href);
const { hubRoute } = await import(pathToFileURL(path.join(here, "..", "lib", "hubRoute.ts")).href);

// the LSI fleet as it is named (labels and computer names)
const ms = [
  { host: "WIN-C2ANEVBHN6Q", label: "IdrisMSIRaider18" },
  { host: "IdrisLegion7", label: "IdrisLegion7" },
  { host: "WINAI5", label: "LSI-CF1-WINAI5" },
  { host: "DESKTOP-P2HRJLJ", label: "Sabine-1" },
  { host: "DESKTOP-M484Q7B", label: "Idris-2-16gb" },
  { host: "IdrisArea51", label: "IdrisArea51" },
];
const hosts = (t) => parseTargets(t, ms)?.hosts;

// short names people use resolve to one machine each
const a = machineAliases(ms);
for (const [w, h] of [["legion7", "IdrisLegion7"], ["legion", "IdrisLegion7"], ["area51", "IdrisArea51"], ["raider18", "WIN-C2ANEVBHN6Q"], ["raider", "WIN-C2ANEVBHN6Q"], ["winai5", "WINAI5"], ["sabine", "DESKTOP-P2HRJLJ"], ["sabine1", "DESKTOP-P2HRJLJ"], ["idris2", "DESKTOP-M484Q7B"], ["idris216gb", "DESKTOP-M484Q7B"]]) assert.equal(a.get(w), h, w);
// a word several machines share means none of them
assert.equal(a.get("idris"), undefined);
assert.equal(a.get("area"), undefined);

// @mentions
assert.deepEqual(hosts("@legion7 how much disk is free?"), ["IdrisLegion7"]);
assert.equal(parseTargets("@legion7 how much disk is free?", ms).prompt, "how much disk is free?");
assert.deepEqual(hosts("@Sabine-1 and @idris2 clear the npm cache"), ["DESKTOP-P2HRJLJ", "DESKTOP-M484Q7B"]);
assert.equal(parseTargets("@all check that OneDrive is running", ms).all, true);
// an email address or an unknown @word is not a machine
assert.equal(parseTargets("email bob@legion7.com about it", ms), null);
assert.equal(parseTargets("@Researcher: find the paper", ms), null);

// a leading "on X:" and lists
assert.deepEqual(hosts("on Area51: clear the temp folder"), ["IdrisArea51"]);
assert.equal(parseTargets("on Area51: clear the temp folder", ms).prompt, "clear the temp folder");
assert.deepEqual(hosts("On Legion7, Area51 and Sabine, install the WoW addon"), ["IdrisLegion7", "IdrisArea51", "DESKTOP-P2HRJLJ"]);
assert.equal(parseTargets("On Legion7, Area51 and Sabine, install the WoW addon", ms).prompt, "install the WoW addon");
assert.equal(parseTargets("on all machines: empty the recycle bin", ms).all, true);
assert.equal(parseTargets("Across every machine, report free disk space", ms).all, true);
// "on Monday, …" is not a machine
assert.equal(parseTargets("On Monday, remind me to call the bank", ms), null);

// a trailing list
assert.deepEqual(hosts("Install the WoW addon on Legion7 and Idris 2"), ["IdrisLegion7", "DESKTOP-M484Q7B"]); // "Idris 2" written apart
assert.deepEqual(hosts("Install the WoW addon on Legion7 and Idris-2"), ["IdrisLegion7", "DESKTOP-M484Q7B"]);
assert.equal(parseTargets("clear the temp folder on all machines", ms).all, true);
assert.equal(parseTargets("deploy the site on Railway", ms), null);

assert.equal(targetsText(parseTargets("on Legion7, Area51 and Sabine: x", ms), ms), "IdrisLegion7, IdrisArea51 and Sabine-1");
assert.ok(mentionsMachine("is Idris 2 online?", ms));
assert.ok(!mentionsMachine("write me a poem", ms));

// the Hub's Auto: named machines → Agent on them; a question about the fleet stays with Fleet
const r = (t) => hubRoute(t, { targets: parseTargets(t, ms), namesMachine: mentionsMachine(t, ms) });
assert.equal(r("@legion7 how much disk is free?").route, "agent");
assert.deepEqual(r("@legion7 how much disk is free?").targets.hosts, ["IdrisLegion7"]);
assert.equal(r("on all machines: clear the temp folder").route, "agent");
assert.equal(r("on all machines: clear the temp folder").targets.all, true);
assert.equal(r("clear the temp folder on Legion7 and Sabine").route, "agent");
assert.equal(r("What's running on all machines?").route, "fleet");
assert.equal(r("Is Sabine-1 online?").route, "fleet");
assert.equal(r("Is Idris-2 still behind on updates?").route, "fleet");
assert.equal(r("Write a short poem about autumn").route, "chat");
// without the fleet list it behaves as before
assert.equal(hubRoute("Is Legion7 online?").route, "fleet");

// a machine named by its label is its computer name (the Claude connector and Hermes's door pass labels)
assert.equal(machineHost("LSI-CF1-WINAI5", ms), "WINAI5");
assert.equal(machineHost("lsi-cf1-winai5", ms), "WINAI5");
assert.equal(machineHost("winai5", ms), "WINAI5");
assert.equal(machineHost("IdrisMSIRaider18", ms), "WIN-C2ANEVBHN6Q");
assert.equal(machineHost("win-c2anevbhn6q", ms), "WIN-C2ANEVBHN6Q");
assert.equal(machineHost("Nowhere", ms), "Nowhere");
assert.equal(machineHost("", ms), "");
// a label two machines share is not guessed
assert.equal(machineHost("Twin", [{ host: "A1", label: "Twin" }, { host: "B2", label: "Twin" }]), "Twin");
// a computer name wins over another machine's label of the same words
assert.equal(machineHost("A1", [{ host: "A1", label: "Twin" }, { host: "B2", label: "A1" }]), "A1");

console.log("machine targets: all passed");
