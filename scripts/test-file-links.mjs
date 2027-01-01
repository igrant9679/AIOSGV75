// Rule 364: a file named in a session's words opens in the Workbench. Run: node --experimental-transform-types scripts/test-file-links.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const R = await import("../lib/fileLinkRules.ts");
let n = 0;
const test = (name, fn) => (fn(), n++, console.log(`ok ${n} - ${name}`));

test("the links sessions write, with their lines", () => {
  const spot = (h) => { const s = R.spotOf(h); return s && [s.file, s.line, s.to]; };
  for (const [href, file, line, to] of [
    ["src/cart.ts", "src/cart.ts"],
    ["src/cart.ts:12", "src/cart.ts", 12],
    ["src/cart.ts:12:5", "src/cart.ts", 12],
    ["src/cart.ts:12-20", "src/cart.ts", 12, 20],
    ["src/cart.ts#L12", "src/cart.ts", 12],
    ["src/cart.ts#L12-L20", "src/cart.ts", 12, 20],
    ["src/cart.ts#L12C3-L20C8", "src/cart.ts", 12, 20],
    ["src/cart.ts:20-12", "src/cart.ts", 20],
    ["./README.md#how-to-start", "./README.md"],
    // a "#" that belongs to the name, as it is and the way a link writes it
    ["src/C#/beds.cs", "src/C#/beds.cs"],
    ["src/C%23/beds.cs#L5", "src/C#/beds.cs", 5],
    ["src/C#/beds.cs:5-9", "src/C#/beds.cs", 5, 9],
    ["docs/plan%20#2.md", "docs/plan #2.md"],
    ["docs/plan%20%232.md#the-hens", "docs/plan #2.md"],
    ["docs/beds.md#a/b.c", "docs/beds.md"],
    ["Makefile#L3", "Makefile", 3],
    ["<src/C#/beds.cs#L5>", "src/C#/beds.cs", 5],
    ["cart.ts:7", "cart.ts", 7],
    ["Makefile:3", "Makefile", 3],
    [".env.example", ".env.example"],
    ["docs/", "docs/"],
    ["app/(shop)/[id]/page.tsx", "app/(shop)/[id]/page.tsx"],
    ["C:%5Cwork%5Cshop%5Cplan%20b.zip", "C:/work/shop/plan b.zip"],
    ["<C:/work/shop/plan b.zip>", "C:/work/shop/plan b.zip"],
    ["C:\\work\\shop\\src\\cart.ts:9", "C:/work/shop/src/cart.ts", 9],
    ["file:///C:/work/shop/a.ts#L4", "C:/work/shop/a.ts", 4],
    ["file:///home/nina/shop/a.ts", "/home/nina/shop/a.ts"],
    ["100%.md", "100%.md"],
  ]) assert.deepEqual(spot(href), [file, line, to], href);
});

test("…and what is no file", () => {
  for (const href of ["", "#L12", "#prices", "https://oakline.example/a.ts", "mailto:nina@oakline.example", "www.oakline.example", "oakline.com/prices.html", "url", "here", ".", "..", "./", "C:/", "{{link}}", "vscode://file/a.ts", "javascript:alert(1)", "x".repeat(700), "a.ts\nb.ts", "zoom:12x/y", "src/*.ts"]) assert.equal(R.spotOf(href), null, href.slice(0, 40));
});

const shop = { host: "PC1", cwd: "C:\\work\\shop" };
const at = (href, s = shop) => { const a = R.fileAt(href, s); return a && [a.folder, a.file]; };
test("from the folder the session works in, or its whole place", () => {
  assert.deepEqual(at("src/cart.ts:12"), ["C:\\work\\shop", "src/cart.ts"]);
  assert.deepEqual(at("./src/../lib/Cart.ts"), ["C:\\work\\shop", "lib/Cart.ts"]);
  assert.deepEqual(at("c:/WORK/shop/src/Cart.ts"), ["C:\\work\\shop", "src/Cart.ts"], "Windows doesn't mind the case; the file keeps its own");
  assert.deepEqual(at("/c/work/shop/src/cart.ts"), ["C:\\work\\shop", "src/cart.ts"], "as Git Bash writes it");
  assert.deepEqual(at("/src/cart.ts"), ["C:\\work\\shop", "src/cart.ts"], "from the top of the project");
  assert.deepEqual(at("docs/"), ["C:\\work\\shop", "docs"]);
  assert.deepEqual(at("/home/nina/shop/a.ts", { host: "M", cwd: "/home/nina/shop" }), ["/home/nina/shop", "a.ts"]);
});

test("a file beside its own folder: in the folder another session of that machine works in, the nearest", () => {
  const s = { ...shop, places: ["C:\\work", "C:\\work\\barn", "C:\\work\\barn\\roof", "C:\\Users\\nina", "C:\\"] };
  assert.deepEqual(at("C:/work/barn/hay.md", s), ["C:\\work\\barn", "hay.md"]);
  assert.deepEqual(at("../barn/roof/tiles.md", s), ["C:\\work\\barn\\roof", "tiles.md"]);
  assert.deepEqual(at("C:/work/shop/a.ts", { ...s, cwd: "C:\\work\\shop\\till", folder: "C:\\work\\shop" }), ["C:\\work\\shop", "a.ts"], "its project's folder before the others");
  // a session that began in the home folder names its files from there
  assert.deepEqual(at("Documents/shop/a.ts", { host: "P", cwd: "C:\\Users\\nina", places: ["C:\\Users\\nina\\Documents\\shop"] }), ["C:\\Users\\nina\\Documents\\shop", "a.ts"]);
  // …or from its project's
  assert.deepEqual(at("src/a.ts", { host: "P", cwd: "C:\\Users\\nina", folder: "D:\\shop" }), ["D:\\shop", "src/a.ts"]);
});

test("nowhere the Workbench could open it: no link", () => {
  for (const href of ["/inbox", "/settings/keys", "C:/Windows/win.ini", "../../../../a.ts", "~/.bashrc", "C:/work/shopping/a.ts", "https://oakline.example", "C:/work/shop"]) assert.equal(at(href), null, href);
  assert.equal(at("a.ts", { host: "P", cwd: "C:\\Users\\nina", places: ["C:\\Users\\nina"] }), null, "a home folder is no project");
  assert.equal(at("a.ts", { host: "P", cwd: "D:\\" }), null);
  assert.equal(at("a.ts", { host: "P", cwd: "" }), null);
});

test("the address, and back", () => {
  const a = R.fileAt("src/plan b.ts:12-20", shop);
  const q = new URLSearchParams(R.fileHref(a, { key: "claude:1", cwd: "c:/work/shop/" }).split("?")[1]);
  assert.deepEqual([...q], [["folder", "C:\\work\\shop"], ["host", "PC1"], ["session", "claude:1"], ["file", "src/plan b.ts"], ["line", "12-20"]]);
  assert.deepEqual(R.linesIn(q.get("line")), { line: 12, to: 20 });
  assert.ok(!R.fileHref(a, { key: "claude:1", cwd: "C:\\work\\barn" }).includes("session"), "the session works elsewhere: the Workbench would open on that folder");
  for (const x of [null, "", "0", "x", "12-", "1e3"]) assert.deepEqual(R.linesIn(x), {}, String(x));
  assert.deepEqual(R.linesIn("9-4"), { line: 9 });
  assert.deepEqual(R.foldersOf("src/shop/cart.ts"), ["", "src", "src/shop"]);
  assert.deepEqual(R.foldersOf("cart.ts"), [""]);
});

test("a picture is known by how it begins, not by its name", () => {
  const kind = (...b) => R.pictureType(Buffer.from(b));
  assert.equal(kind(137, 80, 78, 71, 13, 10, 26, 10), "image/png");
  assert.equal(kind(0xff, 0xd8, 0xff, 0xe0), "image/jpeg");
  assert.equal(R.pictureType(Buffer.from("GIF89a")), "image/gif");
  assert.equal(R.pictureType(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  // a sound is a RIFF file too; a page named .png is still a page
  for (const x of ["RIFF\0\0\0\0WAVEfmt ", "<html>", "<svg xmlns", "", "GIF"]) assert.equal(R.pictureType(Buffer.from(x)), null, x);
});

console.log(`\n${n} passed`);
