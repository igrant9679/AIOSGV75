import { opens } from "./gotDoneRules";
import { plainText } from "./plainAlertRules";

/**
 * Rule 371: what the sessions did lately, on the Overview. Its "Event Stream" held only what the page itself had to say when it opened
 * ("Telemetry link established", "CLI bridge online"): with twelve machines at work, not one line was about their work. These are the
 * events every machine reports anyway (a turn finished, a question, a session closed), newest first; what one session did several
 * times in a row is one line. Pure: scripts/test-lately.mjs.
 */
export interface LatelyEvent {
  id: string;
  kind: "waiting" | "finished" | "ended";
  key: string;
  title: string;
  hostLabel: string;
  message: string;
  ts: number;
}
export interface LatelyRow {
  id: string;
  at: number;
  key: string;
  title: string;
  machine: string;
  kind: LatelyEvent["kind"];
  /** finished turns in a row that this line stands for, and when the first of them ended */
  turns: number;
  since: number;
  /** what it said last, without raw signs */
  text: string;
}

/** What is written when a session closes ("Closed (other)") says no more than the line itself. */
const NO_WORDS = /^(?:(?:session )?(?:closed|ended)(?: \([\w ]+\))?|finished|done)\.?$/i;
const wordsOf = (e: LatelyEvent): string => {
  const t = opens(plainText(e.message ?? "").replace(/\s*\n\s*/g, " "), 180);
  return NO_WORDS.test(t) ? "" : t;
};

export function lately(events: LatelyEvent[], now: number, max = 40): LatelyRow[] {
  const seen = new Set<string>();
  const rows: LatelyRow[] = [];
  // a clock a little ahead doesn't make a thing of the future of it
  const at = (e: LatelyEvent) => Math.min(e.ts, now);
  for (const e of [...events].sort((a, b) => b.ts - a.ts)) {
    if (!e.key || !e.ts || seen.has(e.id)) continue;
    seen.add(e.id);
    const last = rows.at(-1);
    if (last && last.key === e.key) {
      // older than the line above it, and of the same session: that line stands for it too
      last.turns += e.kind === "finished" ? 1 : 0;
      if (e.kind === "finished") last.since = at(e);
      if (!last.text) last.text = wordsOf(e);
      continue;
    }
    if (rows.length >= max) break;
    rows.push({ id: e.id, at: at(e), key: e.key, title: e.title, machine: e.hostLabel, kind: e.kind, turns: e.kind === "finished" ? 1 : 0, since: at(e), text: wordsOf(e) });
  }
  // that a window was closed, with nothing it did before in sight, is no news
  const told: LatelyRow[] = [];
  for (const r of rows) {
    if (r.kind === "ended" && !r.turns) continue;
    const last = told.at(-1);
    // with that closing out of the way, two lines of one session may stand together: they are one
    if (last?.key === r.key) Object.assign(last, { turns: last.turns + r.turns, since: r.turns ? r.since : last.since, text: last.text || r.text });
    else told.push(r);
  }
  return told;
}

/** …and how the line says it. `when` writes a time. */
export function latelySays(r: LatelyRow, when: (ts: number) => string): string {
  const many = r.turns > 1 ? `${r.turns} turns since ${when(r.since)}` : "";
  if (r.kind === "waiting") return ["asked you something", many && `after ${many}`].filter(Boolean).join(", ");
  if (r.kind === "ended") return `was closed, after ${many || "a turn"}`;
  return many ? `finished ${many}` : "finished a turn";
}
