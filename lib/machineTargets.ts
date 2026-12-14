/**
 * Naming machines in a request (rule 73), pure and client-safe so the Hub can show where a request will go
 * before it is sent (scripts/test-machine-targets.mjs).
 *
 *   "@legion7 how much disk is free?"            → Legion7
 *   "on Area51: clear the temp folder"           → Area51
 *   "on Legion7, Area51 and Sabine, install X"   → three machines
 *   "install X on Legion7 and Sabine"            → two machines (a trailing list, every name a machine)
 *   "on all machines: …" / "@all …"              → every machine that can take it
 *
 * Names come from the live fleet, not a fixed list: each machine's label and computer name, and the short
 * forms people use ("legion", "idris2", "winai5", "sabine"). A short form two machines share is dropped, so a
 * name always means one machine. An unknown @word is left alone (it may be a teammate or code).
 */

export interface MachineRef {
  host: string;
  label: string;
}

export interface Targets {
  /** the machines named, in the order named (hosts) */
  hosts: string[];
  /** "all machines": the caller picks every machine that can take it */
  all: boolean;
  /** the request with the addressing taken out ("@legion7", "on Area51:", "on all machines") */
  prompt: string;
  /** how they were named: an @mention, a leading "on X:", or a trailing "… on X and Y" */
  how: "mention" | "leading" | "trailing";
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** words too common to stand for a machine on their own */
const COMMON = new Set(["all", "the", "area", "win", "desktop", "pc", "main", "home", "idris", "lsi", "cf", "nucbox", "mini", "laptop", "server", "machine", "every"]);
const ALL_WORDS = /^(?:all|every|each)(?:\s+(?:of\s+)?(?:my|the|our))?(?:\s+(?:online|other))?\s+(?:machines?|computers?|pcs?|nodes?)$|^(?:the\s+)?(?:whole\s+)?fleet$|^everywhere$|^everyone$|^everybody$/i;

/** Every name each machine answers to (normalized), with names shared by two machines dropped. */
export function machineAliases(ms: MachineRef[]): Map<string, string> {
  const claims = new Map<string, Set<string>>();
  const add = (alias: string, host: string) => {
    if (alias.length < 3 || COMMON.has(alias) || /^\d+$/.test(alias)) return;
    if (!claims.has(alias)) claims.set(alias, new Set());
    claims.get(alias)!.add(host);
  };
  for (const m of ms) {
    const forms = new Set<string>();
    for (const name of [m.label, m.host]) {
      if (!name) continue;
      const n = norm(name);
      forms.add(n);
      for (const pre of ["idris", "desktop", "lsi", "win"]) if (n.startsWith(pre) && n.length - pre.length >= 3) forms.add(n.slice(pre.length));
      // separators and CamelCase: "IdrisMSIRaider18" → Idris, MSI, Raider18
      const parts = name.split(/[-_\s.]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);
      for (let i = 0; i < parts.length; i++) {
        const p = norm(parts[i]);
        if (/[a-z]/.test(p)) forms.add(p);
        // "Idris-2-16gb" → "idris2", "Sabine-1" → "sabine1": how people say it
        if (i + 1 < parts.length && /^\d+$/.test(parts[i + 1])) forms.add(p + parts[i + 1]);
      }
    }
    for (const f of forms) {
      add(f, m.host);
      // "legion7" → "legion", "raider18" → "raider" ("area51" → "area" is too common and dropped)
      const letters = f.match(/^([a-z]{4,})\d+$/)?.[1];
      if (letters) add(letters, m.host);
    }
  }
  const out = new Map<string, string>();
  for (const [alias, hosts] of claims) if (hosts.size === 1) out.set(alias, [...hosts][0]);
  return out;
}

/** One name → a host, "all", or nothing. */
function resolve(word: string, aliases: Map<string, string>): string | "all" | undefined {
  const raw = word.trim().replace(/^@/, "");
  if (ALL_WORDS.test(raw)) return "all";
  const w = raw.replace(/^(?:the\s+)?(?:machine|computer|pc)\s+/i, "").replace(/\s+(?:machine|computer|pc)$/i, "");
  if (!w) return undefined;
  if (ALL_WORDS.test(w) || /^(?:all|everyone|everybody|fleet)$/i.test(w)) return "all";
  return aliases.get(norm(w));
}

/** A list of names ("Legion7, Area51 and Sabine") → hosts, or null when any item isn't a machine. */
function resolveList(list: string, aliases: Map<string, string>): { hosts: string[]; all: boolean } | null {
  const items = list.split(/\s*(?:,|&|\/|\band\b|\bplus\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  if (!items.length || items.length > 16) return null;
  const hosts: string[] = [];
  let all = false;
  for (const it of items) {
    const r = resolve(it, aliases);
    if (!r) return null;
    if (r === "all") all = true;
    else if (!hosts.includes(r)) hosts.push(r);
  }
  return { hosts, all };
}

const tidy = (s: string) => s.replace(/\s{2,}/g, " ").replace(/^[\s,:;-]+/, "").trim();

/** The machines a request names, or null when it names none. */
export function parseTargets(text: string, ms: MachineRef[]): Targets | null {
  const t = text.trim();
  if (!t) return null;
  const aliases = machineAliases(ms);

  // 1. @mentions anywhere (not inside an email address or a path)
  const mentions: { host: string | "all"; raw: string }[] = [];
  for (const m of t.matchAll(/(^|[\s(,;])@([A-Za-z0-9][\w.-]{1,40})/g)) {
    const r = resolve(m[2].replace(/[.,;:!?]+$/, ""), aliases);
    if (r) mentions.push({ host: r, raw: `@${m[2].replace(/[.,;:!?]+$/, "")}` });
  }
  if (mentions.length) {
    let prompt = t;
    for (const m of mentions) prompt = prompt.replace(m.raw, " ");
    const hosts = [...new Set(mentions.map((m) => m.host).filter((h): h is string => h !== "all"))];
    return { hosts, all: mentions.some((m) => m.host === "all"), prompt: tidy(prompt) || t, how: "mention" };
  }

  // 2. a leading "on X:" / "on X, Y and Z, …" / "across all machines: …"
  const lead = t.match(/^(?:please\s+)?(?:on|across|for)\s+/i);
  if (lead) {
    const rest = t.slice(lead[0].length);
    // the longest prefix ending at ":" or "," whose every item is a machine
    let best: { end: number; hosts: string[]; all: boolean } | null = null;
    for (let i = 0; i < Math.min(rest.length, 160); i++) {
      if (rest[i] !== ":" && rest[i] !== ",") continue;
      const r = resolveList(rest.slice(0, i), aliases);
      if (r && (r.hosts.length || r.all)) best = { end: i, ...r };
    }
    if (best && tidy(rest.slice(best.end + 1))) return { hosts: best.hosts, all: best.all, prompt: tidy(rest.slice(best.end + 1)), how: "leading" };
  }

  // 3. a trailing "… on Legion7 and Sabine" / "… on all machines" / "… across the fleet"
  const trail = t.match(/^(.*\S)\s+(?:on|across|for)\s+([^.?!]{2,120}?)\s*[.!]?\s*$/i);
  if (trail) {
    const r = resolveList(trail[2], aliases);
    if (r && (r.hosts.length || r.all) && tidy(trail[1])) return { hosts: r.hosts, all: r.all, prompt: tidy(trail[1]), how: "trailing" };
  }
  return null;
}

/** "Legion7", "Legion7 and Area51", "Legion7, Area51 and Sabine-1", "every machine". */
export function targetsText(t: Targets, ms: MachineRef[]): string {
  if (t.all) return "every machine that can take it";
  const names = t.hosts.map((h) => ms.find((m) => m.host === h)?.label ?? h);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** True when the text names one of the fleet's machines anywhere (single words, or two written apart: "Idris 2"). */
export function mentionsMachine(text: string, ms: MachineRef[]): boolean {
  const aliases = machineAliases(ms);
  const words = text.split(/[\s,;:!?()"']+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (aliases.has(norm(words[i]))) return true;
    if (i + 1 < words.length && aliases.has(norm(words[i] + words[i + 1]))) return true;
  }
  return false;
}

/**
 * The computer name for a machine named by its computer name OR its label ("LSI-CF1-WINAI5" → "WINAI5"), case ignored.
 * A label two machines share is not guessed. Unknown names come back unchanged, so the caller can say so.
 * Tools show labels (daedalus_machines, the Hub), jobs are keyed by computer name: the Claude connector and Hermes's
 * door passed a label and the request was refused as if the machine had sharing off (first live test, 13 Dec 2026).
 */
export function machineHost(name: string, ms: MachineRef[]): string {
  const n = String(name ?? "").trim();
  if (!n) return n;
  const low = n.toLowerCase();
  const byHost = ms.find((m) => m.host.toLowerCase() === low);
  if (byHost) return byHost.host;
  const byLabel = ms.filter((m) => (m.label ?? "").toLowerCase() === low);
  return byLabel.length === 1 ? byLabel[0].host : n;
}
