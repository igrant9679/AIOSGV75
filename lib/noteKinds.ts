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
async function put(url: string, body: object): Promise<{ data?: Answer; why?: string }> {
  // never saved before it is known which network this page belongs to (rule 320)
  const known = await Promise.race([pageNet().then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 4_000))]);
  if (!known) return { why: "Daedalus isn't answering just now. Try again in a moment." };
  return askFor<Answer>(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** a day of the journal: key "<day> <workspace>" */
export const journalNotes: Kept<string> = keptNotes<string>({
  name: "journal",
  empty: "",
  wait: 900,
  merge: mergeText,
  save: async ({ key, mine, was, id, tried, from }) => {
    const { data, why } = await put("/api/vault/journal", { date: key.slice(0, 10), workspace: key.slice(11), content: mine, wasCut: cutWas(was, mine), id, tried, from });
    return { now: data?.content, on: data?.on, why };
  },
});

export const memoryNotes: Kept<string> = keptNotes<string>({
  name: "memory",
  empty: "",
  wait: 900,
  merge: mergeText,
  save: async ({ mine, was, id, tried, from }) => {
    const { data, why } = await put("/api/memory", { content: mine, wasCut: cutWas(was, mine), id, tried, from });
    return { now: data?.content, on: data?.on, why };
  },
});

const NONE: Tick[] = [];
/** the goals of a workspace */
export const goalNotes: Kept<Tick[]> = keptNotes<Tick[]>({
  name: "goals",
  empty: NONE,
  wait: 500,
  merge: mergeTicks,
  save: async ({ key, mine, was, id, tried, from }) => {
    const { data, why } = await put("/api/vault/goals", { workspace: key, tasks: mine, was, id, tried, from });
    return { now: data?.tasks, on: data?.on, why };
  },
});
