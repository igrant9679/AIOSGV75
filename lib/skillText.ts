/**
 * What a skill is for, from the head of its SKILL.md. YAML writes a description on the line itself, in quotes, or below it (`>`, `|`, or only
 * indented), and the Tools page showed a lone ">" for a dozen skills (rule 357). Pure, no imports; scripts/test-skill-text.mjs.
 */
export function skillDescription(md: string, most = 260): string {
  const lines = md.replace(/^\uFEFF/, "").split(/\r?\n/);
  const end = lines[0]?.trim() === "---" ? lines.findIndex((l, i) => i > 0 && l.trim() === "---") : -1;
  const head = end > 0 ? lines.slice(0, end) : lines;
  const at = head.findIndex((l) => l.startsWith("description:"));
  if (at < 0) return "";
  const first = head[at].slice("description:".length).trim();
  // what belongs to it stands further in, or is empty
  const below: string[] = [];
  for (const l of head.slice(at + 1)) {
    if (l.trim() && !/^\s/.test(l)) break;
    below.push(l.trim());
  }
  const block = /^[>|][-+\d]*(\s*#.*)?$/.test(first);
  let text = block ? below.join(" ") : [first, ...below].join(" ");
  if (!block && first.startsWith('"')) text = quoted(text, '"');
  else if (!block && first.startsWith("'")) text = quoted(text, "'");
  text = text.replace(/\s+/g, " ").trim();
  return text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`;
}

/** the words between the first quote and the one that ends it */
function quoted(text: string, mark: string): string {
  let out = "";
  for (let i = 1; i < text.length; i++) {
    const c = text[i];
    if (mark === '"' && c === "\\" && i + 1 < text.length) {
      const n = text[++i];
      const code = n === "u" ? /^[\da-f]{4}/i.exec(text.slice(i + 1)) : null;
      if (code) {
        out += String.fromCharCode(parseInt(code[0], 16));
        i += 4;
      } else out += n === "n" || n === "t" ? " " : n;
    } else if (c === mark) {
      if (mark === "'" && text[i + 1] === mark) out += text[i++];
      else break;
    } else out += c;
  }
  return out;
}

/** Its first sentence: what it does. What follows says when a model should pick it, which helps nobody who reads the list. */
export function firstSentence(text: string, most = 150): string {
  const m = /^.{20,}?[.!?](?=\s+[A-Z“"(])/.exec(text);
  const one = m ? m[0] : text;
  return one.length <= most ? one : `${one.slice(0, most).replace(/\s+\S*$/, "").replace(/[,;:(–-]+$/, "")}…`;
}
