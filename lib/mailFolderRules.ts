/**
 * Rule 253: the owner's own mail folders, to pick one from. Pure and client-safe; scripts/test-mail-folders.mjs.
 *
 * A folder is a path: "Clients/Acme" stands beside the inbox, "Inbox/Clients/Acme" inside it (rule 243).
 */

/** One mailbox's folders, as its server gives them. */
export interface FolderBox {
  id: string;
  label: string;
  folders: string[];
  /** folders whose name holds a sign a rule can't use: counted and shown, never left out in silence */
  odd?: string[];
}

/** inside the inbox, beside it, or both */
export type FolderPlace = "in" | "out" | "any";

export interface FolderChoice {
  /** as it is written in the field: without "Inbox/" when only folders inside the inbox are offered */
  path: string;
  /** its last part, and how deep it stands */
  name: string;
  depth: number;
  /** the mailboxes that have it, when some of the ones asked about don't; [] = none has it yet */
  only?: string[];
}

const INBOX = /^Inbox\//;
const collate = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** Parents before their children, each level by name: a plain sort puts "Clients (old)" between Clients and Clients/Acme. */
export function byPath(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = collate.compare(x[i], y[i]);
    if (d) return d;
  }
  return x.length - y.length;
}

/**
 * The folders to offer: every one of the mailboxes the rule covers (`accounts`, all when empty), and the ones Daedalus
 * files into itself (`extra`), which may not exist yet. Outlook and Gmail don't tell "clients" from "Clients": one line.
 */
export function folderChoices(boxes: FolderBox[], extra: string[], o: { place: FolderPlace; accounts?: string[] }): FolderChoice[] {
  const asked = o.accounts?.length ? boxes.filter((b) => o.accounts!.includes(b.id)) : boxes;
  const at = new Map<string, { path: string; in: Set<string> }>();
  const put = (full: string, label?: string) => {
    const inside = INBOX.test(full);
    if (!full || (o.place === "in" && !inside) || (o.place === "out" && inside)) return;
    const path = o.place === "in" ? full.replace(INBOX, "") : full;
    const had = at.get(path.toLowerCase()) ?? { path, in: new Set<string>() };
    if (label !== undefined) had.in.add(label);
    at.set(path.toLowerCase(), had);
  };
  for (const b of asked) for (const f of b.folders) put(f, b.label);
  for (const f of extra) put(f);
  return [...at.values()]
    .sort((a, b) => byPath(a.path, b.path))
    .map((f) => {
      const parts = f.path.split("/");
      return { path: f.path, name: parts[parts.length - 1], depth: parts.length - 1, ...(f.in.size < asked.length ? { only: [...f.in] } : {}) };
    });
}

/** What the typed words find: the folder itself first, then names that begin so, then any that hold them. */
export function findFolders(list: FolderChoice[], typed: string): FolderChoice[] {
  const q = typed.trim().toLowerCase();
  if (!q) return list;
  const rank = (f: FolderChoice) => {
    const p = f.path.toLowerCase(), n = f.name.toLowerCase();
    return p === q ? 0 : n === q ? 1 : n.startsWith(q) || p.startsWith(q) ? 2 : p.includes(q) ? 3 : 9;
  };
  return list
    .map((f, i) => ({ f, i, r: rank(f) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.f);
}

/**
 * The folder a typed name stands for: "Clients/" and " clients" are Clients. Among the folders inside the inbox "Inbox/Clients"
 * is one too; anywhere else "Clients" and "Inbox/Clients" are two places, and one never stands for the other.
 */
export function folderNamed(list: FolderChoice[], typed: string, place: FolderPlace): FolderChoice | undefined {
  const t = typed.trim().replace(/\/+$/, "").toLowerCase();
  const name = place === "in" ? t.replace(/^inbox\//, "") : t;
  return name ? list.find((f) => f.path.toLowerCase() === name) : undefined;
}

const and = (l: string[]) => (l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);

/**
 * What picking or typing this comes down to, in a sentence: nothing for a folder that is there, else where it will be made.
 * `asked` are the labels of the mailboxes the rule covers.
 */
export function folderNote(list: FolderChoice[], typed: string, o: { place: FolderPlace; asked: string[] }): string {
  const name = typed.trim().replace(/\/+$/, "");
  if (!name) return "";
  const f = folderNamed(list, name, o.place);
  const where = o.place === "in" || /^inbox\//i.test(name) ? " inside the Inbox" : " beside the Inbox";
  if (!f || (f.only && !f.only.length)) return `“${name}” is a new folder: it is made${where} the first time an email goes there.`;
  if (!f.only) return "";
  const missing = o.asked.filter((l) => !f.only!.includes(l));
  return missing.length ? `${and(f.only)} ${f.only.length === 1 ? "has" : "have"} it. In ${and(missing)} it is made the first time an email goes there.` : "";
}
