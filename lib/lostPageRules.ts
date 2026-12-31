import { askedWords, quickFind, type FindIndex, type FindItem } from "./quickFindRules";

/**
 * An address that isn't a page (rule 300): an old link, a page's name typed as its address ("/email" while the page is
 * /mail), a slip of the finger. It says which page was meant, or the nearest ones. Pure; scripts/test-lost-page.mjs.
 */
export interface Lost {
  /** the address as words, for the search box; "" when it says nothing */
  words: string;
  /** the one page that goes by this name: opened by itself */
  go?: { href: string; label: string };
  near: FindItem[];
}

/** what these pages are called elsewhere */
const ELSEWHERE: Record<string, string> = Object.fromEntries([...["home", "start", "index", "main", "dashboard", "default", "app"].map((w) => [w, "/"]), ...["help", "docs", "manual", "faq", "documentation"].map((w) => [w, "/guide"])]);

const parts = (path: string): string[] => {
  let p = path.split(/[?#]/)[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    /* a broken % sign: read as it stands */
  }
  return p
    .replace(/\.(?:html?|php|aspx?|jsx?|tsx?)$/i, "")
    .split("/")
    .filter(Boolean);
};

/** "/Client-Pulse/weekly_2" → "client pulse weekly". Ids and numbers say nothing. */
export function wordsOfPath(path: string): string {
  return parts(path)
    .flatMap((s) => s.replace(/([a-z])([A-Z])/g, "$1 $2").split(/[^\p{L}\p{N}]+/u))
    .filter((w) => w && w.length <= 24 && !/^\d+$/.test(w) && !(w.length >= 8 && /\d/.test(w)))
    .join(" ")
    .toLowerCase()
    .slice(0, 80)
    .trim();
}

const bare = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Letters to change, add, leave out or swap to get from one to the other; more than `most` is just "far". */
export function slips(a: string, b: string, most = 2): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    before = row;
    row = next;
  }
  return row[b.length];
}

const pageOf = (href: string) => href.split(/[?#]/)[0];

export function lostPage(index: FindIndex, path: string, max = 5): Lost {
  const segs = parts(path);
  // a chat's address is /agent/<name>: the name is what was asked for
  const said = segs[0]?.toLowerCase() === "agent" && segs.length > 1 ? segs.slice(1) : segs;
  const words = wordsOfPath(said.map(encodeURIComponent).join("/"));
  const name = bare(said.join(" "));
  // whole pages only: a panel of a page is offered, never opened by itself
  const pages = index.reads.map((r) => r.item).filter((x) => x.href && !/[?#]/.test(x.href) && x.kind !== "how");
  const here = pageOf(path);
  const asked = askedWords(said.join(" ")).sort().join(" ");
  const called = (x: FindItem) => bare(x.href!) === name || bare(x.label) === name || (!!asked && [x.label, x.href!].some((t) => askedWords(t).sort().join(" ") === asked));
  let meant = name ? pages.filter(called) : [];
  if (!meant.length && said.length === 1 && Object.hasOwn(ELSEWHERE, name)) meant = pages.filter((x) => x.href === ELSEWHERE[name]);
  const hrefs = [...new Set(meant.map((x) => x.href!))].filter((h) => h !== here);
  if (hrefs.length === 1) {
    const p = meant.find((x) => x.href === hrefs[0])!;
    return { words, go: { href: p.href!, label: p.label }, near: [p] };
  }

  const near: FindItem[] = [...meant];
  // "/work/123": the page it would be in
  const first = segs.length > 1 ? pages.find((x) => x.href!.toLowerCase() === `/${segs[0].toLowerCase()}`) : undefined;
  if (first) near.push(first);
  // a slip of the finger: "/inbix"; not a word that is known here for something else ("/versions" isn't Sessions)
  if (name.length >= 4 && !asked.split(" ").every((w) => index.seen.has(w))) {
    const most = name.length >= 7 ? 2 : 1;
    near.push(
      ...pages
        .map((x) => ({ x, off: Math.min(slips(name, bare(x.href!), most), slips(name, bare(x.label), most)) }))
        .filter((s) => s.off <= most)
        .sort((a, b) => a.off - b.off)
        .map((s) => s.x)
    );
  }
  if (said !== segs) {
    // agents and models are set up here
    const set = index.reads.find((r) => r.item.href === "/settings#llm-connections");
    if (set) near.push(set.item);
  } else if (words) near.push(...quickFind(index, words, 8).map((f) => f.item));
  const seen = new Set<string>();
  return {
    words,
    near: near
      .filter((x) => {
        if (!x.href || pageOf(x.href) === here || seen.has(x.href)) return false;
        seen.add(x.href);
        return true;
      })
      .slice(0, max),
  };
}
