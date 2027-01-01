/**
 * Rule 356: the same sign-in that ran out on several machines is ONE card in the Inbox, with a row for each machine. Only how
 * it is drawn: every machine keeps its own item on the Board (its id, its snooze, what the phone was told, the count), and a
 * sign-in of one machine alone is the card it always was. Pure and client-safe, no imports; scripts/test-sign-in-group.mjs.
 */
export type SignInKind = "claude" | "google" | "codex";
/** What a card's row says about its machine, in a few words; made with the card (lib/board.ts). */
export interface SignInSays {
  /** it still works, and ends within days */
  soon?: true;
  /** "ran out 2 hours ago", "ends by 4 Jan at the latest" */
  says: string;
}
export interface SignInItem {
  id: string;
  machine?: string;
  hrefLabel?: string;
  signIn?: SignInSays;
  at?: number;
  ends?: number;
  stands?: number;
}
export type Drawn<T> = { id: string; one: T } | { id: string; kind: SignInKind; items: T[] };

const KINDS: [RegExp, SignInKind][] = [
  [/^fleet:signin(?:-net)?:/, "claude"],
  [/^fleet:ultra:/, "google"],
  [/^fleet:codex(?:-net)?:/, "codex"],
];
/** Which sign-in a card is about. One without words for its row (an older Daedalus made it) stays a card of its own. */
export const signInKind = (i: SignInItem): SignInKind | null => (i.signIn ? (KINDS.find(([re]) => re.test(i.id))?.[1] ?? null) : null);

/** The list as it is drawn: two or more of one kind as one card, where the first of them stood. What has ended goes before what ends soon. */
export function withGroups<T extends SignInItem>(items: T[]): Drawn<T>[] {
  const of = new Map<SignInKind, T[]>();
  for (const i of items) {
    const k = signInKind(i);
    if (k) of.set(k, [...(of.get(k) ?? []), i]);
  }
  const out: Drawn<T>[] = [];
  const drawn = new Set<SignInKind>();
  for (const i of items) {
    const k = signInKind(i), all = k ? of.get(k)! : [];
    if (!k || all.length < 2) out.push({ id: i.id, one: i });
    else if (!drawn.has(k)) {
      drawn.add(k);
      out.push({ id: `signins:${k}`, kind: k, items: [...all.filter((x) => !x.signIn?.soon), ...all.filter((x) => x.signIn?.soon)] });
    }
  }
  return out;
}

const PRESS: Record<SignInKind, string> = {
  claude: "you approve on Claude's page in your own browser and paste the code it shows",
  google: "you approve at Google, and Daedalus then says how long it lasts",
  codex: "you get a code and enter it on OpenAI's page in your own browser",
};
/** The card's title, and what is true of all its machines, said once. */
export function groupWords(kind: SignInKind, items: SignInItem[]): { title: string; text: string } {
  const n = new Set(items.map((i) => i.machine ?? i.id)).size;
  const on = n === 1 ? `on ${items[0].machine ?? "one machine"}` : `on ${n} machines`;
  const soon = items.every((i) => i.signIn?.soon);
  const some = items.some((i) => i.hrefLabel);
  const press = some ? ` Press “Sign in again” ${items.every((i) => i.hrefLabel) ? "for each" : "where it stands"}: ${PRESS[kind]}.` : "";
  if (kind === "claude")
    return {
      title: soon ? `Claude's sign-in ends soon ${on}` : `Sign in to Claude again ${on}`,
      text: `While Claude is signed out on a machine, the tasks sent there fail. A sign-in lasts 30 days at most, and using it doesn't renew it.${press} Take the account the machine had, so it keeps its own plan and limits.`,
    };
  if (kind === "google")
    return {
      title: soon ? `The Google AI Ultra sign-in ends soon ${on}` : `Sign in to Google AI Ultra again ${on}`,
      text: `Google's sign-in lasts 7 days and isn't renewed by itself. Without it that Hermes Bot's jobs fail there, and Work sends its coding jobs elsewhere.${press}`,
    };
  return { title: `Sign in to Codex again ${on}`, text: `Daedalus gives Codex's work to other tools and machines until then.${press}` };
}

/** What a snooze of the whole card has to go by: the first of them to end, or to be past answering, decides for all. */
export function snoozeAs<T extends SignInItem>(items: T[]): T {
  const least = (f: (i: T) => number | undefined) => items.map(f).filter((x): x is number => x !== undefined).sort((a, b) => a - b)[0];
  const ends = least((i) => i.ends), stands = least((i) => i.stands);
  return { ...items[0], ...(ends !== undefined ? { ends } : {}), ...(stands !== undefined ? { stands } : {}) };
}
