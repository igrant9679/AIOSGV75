import { askFor } from "./askFor";
import { keptNotes, type Kept } from "./keptNotes";
import { cutWas, mergeText, mergeTicks, type Tick } from "./noteMergeRules";
import { pageNet } from "./pageNet";

/** Rule 319: the notes a page changes whole, and how each is saved. One keeper of each for the whole page. */
interface Answer {
  content?: string;
  tasks?: Tick[];
  on?: string;
}
/** the server won't take it, however often it is sent */
const REFUSED = [400, 403, 413];
/**
 * PATCH, not PUT: a machine that doesn't know this rule yet has only PUT, and that writes the whole text over the note. It answers a PATCH
 * with 405, and the words wait until it is updated.
 */
async function put(url: string, body: object): Promise<{ data?: Answer; why?: string; refused?: boolean }> {
  // never saved before it is known which network this page belongs to (rule 320)
  const known = await Promise.race([pageNet().then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 4_000))]);
  if (!known) return { why: "Daedalus isn't answering just now. Try again in a moment." };
  const { data, why, status } = await askFor<Answer>(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { data, why: status === 413 ? "It is longer than one note can be." : why, refused: REFUSED.includes(status ?? 0) };
}

/** which workspace, when it isn't the one everybody begins with */
const of = (workspace: string): string => (workspace === "Default" ? "" : ` (${workspace})`);
const dayWords = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long" });

/** a day of the journal: key "<day> <workspace>" */
export const journalNotes: Kept<string> = keptNotes<string>({
  name: "journal",
  called: (key) => `the journal of ${dayWords(key.slice(0, 10))}${of(key.slice(11))}`,
  text: (note) => note,
  empty: "",
  wait: 900,
  merge: mergeText,
  save: async ({ key, mine, was, id, tried, from }) => {
    const { data, why, refused } = await put("/api/vault/journal", { date: key.slice(0, 10), workspace: key.slice(11), content: mine, wasCut: cutWas(was, mine), id, tried, from });
    return { now: data?.content, on: data?.on, why, refused };
  },
});

export const memoryNotes: Kept<string> = keptNotes<string>({
  name: "memory",
  called: () => "Shared Memory",
  text: (note) => note,
  empty: "",
  wait: 900,
  merge: mergeText,
  save: async ({ mine, was, id, tried, from }) => {
    const { data, why, refused } = await put("/api/memory", { content: mine, wasCut: cutWas(was, mine), id, tried, from });
    return { now: data?.content, on: data?.on, why, refused };
  },
});

const NONE: Tick[] = [];
/** the goals of a workspace */
export const goalNotes: Kept<Tick[]> = keptNotes<Tick[]>({
  name: "goals",
  called: (key) => `Goals${of(key)}`,
  text: (list) => list.map((t) => `- [${t.done ? "x" : " "}] ${t.text}`).join("\n"),
  empty: NONE,
  wait: 500,
  merge: mergeTicks,
  save: async ({ key, mine, was, id, tried, from }) => {
    const { data, why, refused } = await put("/api/vault/goals", { workspace: key, tasks: mine, was, id, tried, from });
    return { now: data?.tasks, on: data?.on, why, refused };
  },
});
