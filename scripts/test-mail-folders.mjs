// Rule 253: the folders to pick from. Run: node --experimental-strip-types scripts/test-mail-folders.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const F = await import(pathToFileURL(path.join(here, "..", "lib", "mailFolderRules.ts")).href);

const A = { id: "a", label: "Work", folders: ["Archive", "Inbox/Clients", "Inbox/Clients (old)", "Inbox/Clients/Acme", "Inbox/Clients/Zeta", "Inbox/Vendors", "Projects/Acme"] };
const B = { id: "b", label: "Home", folders: ["Inbox/clients", "Inbox/Trips", "Receipts"] };
const extra = ["Daedalus/Notices", "Inbox/Clients"];
const paths = (l) => l.map((f) => f.path);

// parents before their children, each level by name
const one = F.folderChoices([A], [], { place: "in" });
assert.deepEqual(paths(one), ["Clients", "Clients/Acme", "Clients/Zeta", "Clients (old)", "Vendors"]);
assert.deepEqual(one.map((f) => f.depth), [0, 1, 1, 0, 0]);
assert.equal(one[1].name, "Acme");
assert.ok(one.every((f) => f.only === undefined), "one mailbox: every folder is in all of them");

// two mailboxes: one line for a folder both have, and a word about the others
const both = F.folderChoices([A, B], extra, { place: "in" });
assert.deepEqual(paths(both), ["Clients", "Clients/Acme", "Clients/Zeta", "Clients (old)", "Trips", "Vendors"]);
assert.equal(both[0].only, undefined, "clients and Clients are one folder");
assert.deepEqual(both.find((f) => f.path === "Trips").only, ["Home"]);
assert.deepEqual(paths(F.folderChoices([A, B], extra, { place: "in", accounts: ["b"] })), ["clients", "Trips"], "only the mailboxes the rule covers");
assert.deepEqual(paths(F.folderChoices([A, B], extra, { place: "out" })), ["Archive", "Daedalus/Notices", "Projects/Acme", "Receipts"]);
assert.deepEqual(F.folderChoices([A, B], extra, { place: "out" })[1].only, [], "Daedalus's own folder that no mailbox has yet");
assert.equal(F.folderChoices([A, B], extra, { place: "any" })[2].path, "Inbox/Clients");
assert.deepEqual(F.folderChoices([], [], { place: "any" }), []);

// typing finds, and never hides that the list has more: an empty word is the whole list
assert.equal(F.findFolders(both, "").length, both.length);
assert.deepEqual(paths(F.findFolders(both, "clients")), ["Clients", "Clients/Acme", "Clients/Zeta", "Clients (old)"]);
assert.deepEqual(paths(F.findFolders(both, "zet")), ["Clients/Zeta"], "found by its own name, however deep");
assert.deepEqual(paths(F.findFolders(both, "ACME")), ["Clients/Acme"]);
assert.deepEqual(F.findFolders(both, "Quarry"), []);

// what a typed name comes down to
const note = (typed, place = "in", asked = ["Work", "Home"]) => F.folderNote(F.folderChoices([A, B], extra, { place }), typed, { place, asked });
assert.equal(note("Clients"), "");
assert.equal(note(" clients/ "), "");
assert.equal(note("Inbox/Clients"), "", "someone writes the whole path");
assert.equal(note(""), "");
assert.equal(note("Quarry"), "“Quarry” is a new folder: it is made inside the Inbox the first time an email goes there.");
assert.equal(note("Receipts", "any"), "Home has it. In Work it is made the first time an email goes there.");
assert.equal(note("Trips", "any"), "“Trips” is a new folder: it is made beside the Inbox the first time an email goes there.", "Inbox/Trips is another place");
assert.equal(note("Inbox/Trips", "any"), "Home has it. In Work it is made the first time an email goes there.");
assert.equal(note("Inbox/Quarry", "out"), "“Inbox/Quarry” is a new folder: it is made inside the Inbox the first time an email goes there.");
assert.equal(note("Trips"), "Home has it. In Work it is made the first time an email goes there.");
assert.equal(note("Daedalus/Notices", "out"), "“Daedalus/Notices” is a new folder: it is made beside the Inbox the first time an email goes there.");
assert.equal(F.folderNote(one, "Vendors", { place: "in", asked: ["Work"] }), "");

// a mailbox with hundreds of folders: all of them, the last letters too (rule 14: a cap that fills in order is a blind spot)
const many = { id: "m", label: "Big", folders: Array.from({ length: 1200 }, (_, i) => `Inbox/F${i}`) };
const all = F.folderChoices([many], [], { place: "in" });
assert.equal(all.length, 1200);
assert.deepEqual([all[1].path, all[2].path, all[10].path], ["F1", "F2", "F10"], "numbers in their own order");

// Microsoft gives 200 folders at a time: the 201st is offered, and found when mail has to go there (a stand-in server)
const G = await import(pathToFileURL(path.join(here, "..", "lib", "mailGraph.ts")).href);
const inInbox = Array.from({ length: 450 }, (_, i) => ({ id: `c${i}`, displayName: `Client ${i}`, childFolderCount: i === 449 ? 1 : 0 }));
const below = { "": [{ id: "IN", displayName: "Posteingang", childFolderCount: 450 }, { id: "odd", displayName: "In/Out" }, { id: "top", displayName: "Archive" }], IN: inInbox, inbox: inInbox, c449: [{ id: "deep", displayName: "2026" }] };
let made = [], most = 0, open = 0;
globalThis.fetch = async (url, init = {}) => {
  most = Math.max(most, ++open);
  await new Promise((f) => setTimeout(f, 1));
  open--;
  const u = new URL(url);
  const reply = (j) => new Response(JSON.stringify(j), { status: 200 });
  if (u.pathname.endsWith("/mailFolders/inbox")) return reply({ id: "IN" });
  const parent = /\/mailFolders\/([^/]+)\/childFolders$/.exec(u.pathname)?.[1] ?? "";
  if (init.method === "POST") {
    made.push(`${parent}/${JSON.parse(init.body).displayName}`);
    return reply({ id: "new" });
  }
  const skip = Number(u.searchParams.get("$skip") ?? 0), l = below[parent] ?? [];
  u.searchParams.set("$skip", String(skip + 200));
  return reply({ value: l.slice(skip, skip + 200), ...(skip + 200 < l.length ? { "@odata.nextLink": u.href } : {}) });
};
const odd = [];
const tree = (await G.folderTree("t", odd)).map((f) => f.path);
assert.equal(tree.length, 453, "all 450, the inbox itself, the one beside it and the one three deep");
assert.ok(tree.includes("Inbox/Client 449/2026"), "in the inbox by Microsoft's own name for it, whatever its language");
assert.deepEqual(odd, ["In/Out"], "a name that can't be written as a path is named, not dropped");
assert.ok(most <= 4, `never more than four requests at once (${most})`);
assert.equal(await G.folderId("t", "acc", "Inbox/client 420"), "c420");
assert.deepEqual(made, [], "a folder past the 200th is found, not made a second time");
assert.equal(await G.folderId("t", "acc", "Inbox/Client 7/New one"), "new");
assert.deepEqual(made, ["c7/New one"]);
console.log("mail-folders: ok");
