// node scripts/check-jsx-space.mjs [--fix]
//
// Next 16.2's compiler drops the LEADING space of a JSX text that runs over several lines AND contains an HTML
// entity (&apos; &quot; &amp; …). So
//     {n} request{n === 1 ? "" : "s"} carried out here … doesn&apos;t
//       match
// renders as "requestscarried out here": the words are glued to whatever comes before. A text on one line, or
// one without an entity, is not affected (measured 2026-12-06 with the compiler itself). This finds every such
// text and, with --fix, puts the space into an expression of its own ({" "}), which no compiler drops.
// Exit code 1 when any are found and not fixed, so it can gate a build.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const fix = process.argv.includes("--fix");
const ENTITY = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

/** The texts in one file whose leading space the compiler would drop: [{ pos, line, text }] (pos = where the text starts). */
export function gluedTexts(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out = [];
  const walk = (n) => {
    if (n.kind === ts.SyntaxKind.JsxText) {
      const t = n.getFullText(sf);
      const firstLine = t.split(/\r?\n/)[0];
      // several lines, an entity somewhere, and a first line that starts with a space and then says something
      if (/\r?\n/.test(t) && ENTITY.test(t) && /^[ \t]+\S/.test(firstLine)) {
        out.push({ pos: n.getFullStart(), line: sf.getLineAndCharacterOfPosition(n.getFullStart()).line + 1, text: firstLine.trim().slice(0, 70) });
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

function files(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, acc);
    else if (e.name.endsWith(".tsx")) acc.push(p);
  }
  return acc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let found = 0;
  for (const f of [...files(path.join(root, "app")), ...files(path.join(root, "components"))]) {
    let src = fs.readFileSync(f, "utf8");
    const hits = gluedTexts(f, src);
    if (!hits.length) continue;
    found += hits.length;
    for (const h of hits) console.log(`${path.relative(root, f).replace(/\\/g, "/")}:${h.line}  …${h.text}`);
    if (fix) {
      // from the end, so earlier positions stay right; the text's own leading space goes, {" "} takes its place
      for (const h of [...hits].sort((a, b) => b.pos - a.pos)) {
        const lead = /^[ \t]+/.exec(src.slice(h.pos))[0];
        src = `${src.slice(0, h.pos)}{" "}${src.slice(h.pos + lead.length)}`;
      }
      fs.writeFileSync(f, src);
    }
  }
  console.log(found ? `${found} text${found === 1 ? "" : "s"} ${fix ? "fixed" : "would lose the space before them (run with --fix)"}` : "no JSX text would lose its leading space");
  process.exit(found && !fix ? 1 : 0);
}
