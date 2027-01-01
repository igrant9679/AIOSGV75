import type { Brief } from "./inboxRules";
import { doneSay, gotDone, lastDay, type DoneItem, type DoneRun, type GotDone } from "./gotDoneRules";

/**
 * Rule 345: what sessions got done, asked for where it is kept: the runs of every machine (those of the last day stay after they
 * ended; they are the owner's) and the Board's finished items, as whoever asks may see them.
 */
const OLD_MS = 45_000;
const runsFor = async (role: string): Promise<DoneRun[]> => (role === "owner" ? (await import("./autopilotFleet")).pilotsFleet(OLD_MS).catch(() => []) : []);

export const doneToday = async (items: DoneItem[], role: string): Promise<GotDone> => lastDay(await runsFor(role), items, Date.now());

/** For the brief, which knows itself how far back it goes. */
export async function doneLines(items: DoneItem[], role: string): Promise<(since: number) => NonNullable<Brief["did"]>> {
  const runs = await runsFor(role);
  return (since) => doneSay(gotDone(runs, items, since));
}
