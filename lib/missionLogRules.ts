import type { Mission } from "./missions";
import { dayTime } from "./hourWords";
import { cutWords, plainText } from "./plainAlertRules";

/**
 * Rule 368: a mission's row in the log says when it ran, how long it took and why it failed. Its time stood there without a day,
 * and on 1 January 2027 twelve red rows of October and November read as that morning's.
 * Pure: scripts/test-mission-log.mjs.
 */
export const STRATEGY_NAMES: Record<Mission["strategy"], string> = { moa: "Mixture of Agents", debate: "Debate", pipeline: "Pipeline", single: "Single", arena: "Arena" };

export function tookSay(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 90 ? `${s} s` : s < 90 * 60 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
}

/** "Nov 4, 8:00 AM · took 10 s", "Debate · 3:15 PM · running for 2 min" */
export function missionSay(m: Pick<Mission, "strategy" | "status" | "createdAt" | "finishedAt">, now: number): string {
  // one that a restart cut off never ended: it neither took a time nor is it running
  return [m.strategy === "single" ? "" : STRATEGY_NAMES[m.strategy], dayTime(m.createdAt, now), m.finishedAt ? `took ${tookSay(m.finishedAt - m.createdAt)}` : m.status !== "running" ? "" : `running for ${tookSay(now - m.createdAt)}`].filter(Boolean).join(" · ");
}

/** a model with a key has no sign-in; Claude Code says "Invalid API key · Please run /login" when it is signed out */
const KEY_REFUSED = /\b(?:invalid|incorrect|wrong|expired)\b[^.\n]{0,20}\bapi[ _-]?key\b(?![^\n]*\blogin\b)|\bapi[ _-]?key\b[^.\n]{0,30}\b(?:invalid|incorrect|expired|not valid)\b(?![^\n]*\blogin\b)/i;
const SIGNED_OUT = /not logged in|\brun `?\/?login|failed to authenticate|oauth (?:session|token)[^.]{0,40}expired|could not be refreshed|unauthori[sz]ed|\b401\b/i;

/** What went wrong, in one line; of one that was done all the same, how many didn't answer. */
export function missionFault(m: Pick<Mission, "status" | "results" | "synthesisError">, nameOf: (id: string) => string): string | undefined {
  const bad = m.results.filter((r) => r.status === "error");
  if (m.status === "done") return bad.length ? `${bad.length} of ${m.results.length} didn't answer.` : undefined;
  if (m.status !== "error") return undefined;
  const names = (list: typeof bad) => [...new Set(list.map((r) => nameOf(r.routedTo ?? r.agentId)))];
  const all = names(bad).length;
  const keys = names(bad.filter((r) => KEY_REFUSED.test(r.error ?? "")));
  if (keys.length && keys.length === all) return `${keys.join(" and ")} refused the key it has here.`;
  const who = names(bad.filter((r) => !KEY_REFUSED.test(r.error ?? "") && SIGNED_OUT.test(r.error ?? "")));
  if (who.length && who.length === all) return `${who.join(" and ")} ${who.length > 1 ? "were" : "was"} signed out here.`;
  const why = plainText(bad.find((r) => r.error)?.error ?? m.synthesisError ?? "").split("\n").find((l) => l.trim());
  return why ? cutWords(why, 160) : "It stopped before it was done.";
}
