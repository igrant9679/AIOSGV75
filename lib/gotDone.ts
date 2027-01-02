import { restsSay } from "./autopilotViewRules";
import { foldFinished, isLook, type Brief, type InboxItem } from "./inboxRules";
import { doneSay, gotDone, keyOf, lastDay, type DoneRun, type GotDone } from "./gotDoneRules";

/**
 * Rule 345: what sessions got done, asked for where it is kept: the runs of every machine (those of the last day stay after they
 * ended; they are the owner's) and the Board's finished items, as whoever asks may see them. The items come as the Board has them: each answer
 * of a session is a line of its own, a look isn't work, and only what belongs to no session is folded ("… (on 3 machines)").
 */
const OLD_MS = 45_000;
const runsFor = async (role: string): Promise<DoneRun[]> => (role === "owner" ? (await (await import("./autopilotFleet")).pilotsFleet(OLD_MS).catch(() => [])).map((p) => ({ ...p, rests: restsSay(p, Date.now()) })) : []);

export function finishedOf(items: InboxItem[]): InboxItem[] {
  const done = items.filter((i) => i.state === "done" && !isLook(i));
  return [...done.filter((i) => keyOf(i)), ...foldFinished(done.filter((i) => !keyOf(i))).items];
}

export const doneToday = async (items: InboxItem[], role: string): Promise<GotDone> => lastDay(await runsFor(role), finishedOf(items), Date.now());

/** For the brief, which knows itself how far back it goes. */
export async function doneLines(items: InboxItem[], role: string): Promise<(since: number) => NonNullable<Brief["did"]>> {
  const runs = await runsFor(role);
  const done = finishedOf(items);
  return (since) => doneSay(gotDone(runs, done, since));
}
