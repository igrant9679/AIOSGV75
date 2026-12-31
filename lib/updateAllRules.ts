/**
 * Rule 217: Update all says what it did, on one network or on all of them, and the owner is told when it is finished
 * or stuck. Pure, client-safe (Fleet → Versions draws the same lines), tested by scripts/test-update-all.mjs.
 *
 * On 2026-12-25 the owner reported "update all pushed on both networks" while a release had not reached GitHub yet:
 * nothing was behind, so no machine was sent anything, and nothing said so. The day before, a press was lost the same
 * way. Every release also needs the press once per network, and then somebody to look whether it worked.
 */

export interface UpdRow {
  label: string;
  self?: boolean;
  online: boolean;
  build?: { short?: string } | null;
  compare?: { behind: number; ahead: number; docsOnly?: boolean } | null;
  job?: { status: string } | null;
  waiting?: unknown;
  building?: boolean;
  selfUpdate?: number;
  updatesAllowed?: boolean;
  acceptsReplies?: string;
}
export interface UpdView {
  origin: { short: string; releaseAt?: number; error?: string } | null;
  machines: UpdRow[];
  rollout?: { state: string; text: string | null; test?: string; rest: string[] } | null;
  /** rule 218: does it install releases by itself (absent: a version from before the switch) */
  auto?: { on: boolean; line: string | null };
}

export const listOf = (names: string[]): string => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const isBehind = (m: UpdRow) => Boolean(m.compare && m.compare.behind > 0 && !m.compare.docsOnly);
const isLive = (m: UpdRow) => Boolean(m.job && ["queued", "sent", "running"].includes(m.job.status)) || Boolean(m.building);
/** its own settings or commits keep Update all from sending it one (the same rules as lib/rolloutRules.ts updatable) */
const byHand = (m: UpdRow) => Boolean((m.compare && m.compare.ahead > 0) || (!m.self && (!m.selfUpdate || m.acceptsReplies === "off" || m.updatesAllowed === false)));
const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** What a press of Update all did, or why it did nothing. `before` is how things stood when it was pressed. */
export function updateAllSaid(before: UpdView, sent: number, after: UpdView = before): string {
  const v = after.origin?.short ?? before.origin?.short ?? "the new version";
  if (sent > 0) {
    const ro = after.rollout;
    if (ro && (ro.state === "testing" || (ro.state === "rest" && !ro.test)) && ro.text) return `Started. ${ro.text}`;
    const off = before.machines.filter((m) => !m.online && isBehind(m) && !byHand(m) && !m.waiting);
    const on = before.machines.filter((m) => m.online && isBehind(m) && !byHand(m) && !isLive(m));
    return `Started: ${[on.length ? `${listOf(on.map((m) => m.label))} ${on.length === 1 ? "gets" : "get"} ${v} now` : "", off.length ? `${listOf(off.map((m) => m.label))} ${off.length === 1 ? "gets" : "get"} it when back on` : ""].filter(Boolean).join("; ") || `${sent} sent`}.`;
  }
  const github = before.origin?.error ? " GitHub couldn't be reached just now, so a newer release may exist." : "";
  const live = before.machines.filter((m) => isLive(m) && m.online);
  const rest = before.machines.filter((m) => isBehind(m) && !live.includes(m));
  const hand = rest.filter((m) => m.online && byHand(m));
  const off = rest.filter((m) => !m.online);
  const parts: string[] = [];
  if (live.length) parts.push(`${listOf(live.map((m) => m.label))} ${live.length === 1 ? "is" : "are"} already updating.`);
  if (hand.length) parts.push(`${listOf(hand.map((m) => m.label))} can't be updated from here (see ${hand.length === 1 ? "its line" : "their lines"} on Fleet → Versions).`);
  if (off.length) parts.push(`${listOf(off.map((m) => m.label))} ${off.length === 1 ? "is off and updates" : "are off and update"} when back on.`);
  if (!live.length) {
    const at = before.origin?.releaseAt;
    parts.unshift(`Nothing was started: every ${hand.length ? "other " : ""}machine that is on already runs ${v}, the newest on GitHub${at ? ` (released ${clock(at)})` : ""}.`);
  }
  return parts.join(" ") + github;
}

/** One network's line in "Every network". */
export function networkLine(v: UpdView): { text: string; state: "ok" | "behind" | "live" | "held" } {
  const short = v.origin?.short ?? "?";
  const on = v.machines.filter((m) => m.online);
  const off = v.machines.filter((m) => !m.online);
  const current = on.filter((m) => m.compare && !isBehind(m));
  const offText = off.length ? ` · ${listOf(off.map((m) => m.label))} off` : "";
  if (v.rollout?.state === "held") return { text: v.rollout.text ?? "The update is held.", state: "held" };
  const live = on.filter((m) => isLive(m) && isBehind(m));
  if (live.length || v.rollout?.state === "testing" || v.rollout?.state === "rest") return { text: `Updating to ${short}: ${current.length} of ${on.length} done${live.length ? `, now ${listOf(live.map((m) => m.label))}` : ""}${offText}`, state: "live" };
  if (current.length === on.length) return { text: `${on.length === 1 ? "Its machine runs" : `All ${on.length} machines that are on run`} ${short}${offText}`, state: "ok" };
  return { text: `${on.length - current.length} of ${on.length} behind ${short}${offText}`, state: "behind" };
}

// ─── rule 237: one message for every network ───

/**
 * A release installs itself on every network within minutes, and each network told the owner by itself: four messages a
 * release (two networks, phone and Telegram), 28 of the 51 alerts of 26 Dec 2026. The owner's own network now waits
 * for the others, this long at most, and says it once.
 */
export const NETS_WAIT_MS = 15 * 60_000;
export interface NetDone {
  id: string;
  name: string;
  updated: number;
  off: string[];
}
/** Another network's answer is data: only what is needed here, shortened. */
export function cleanUpdView(x: unknown): UpdView | null {
  const o = x as { machines?: unknown; rollout?: { state?: unknown } | null; auto?: { on?: unknown } } | null;
  if (!o || !Array.isArray(o.machines)) return null;
  const word = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n) : "");
  const machines = (o.machines as (Partial<UpdRow> | null)[]).slice(0, 60).filter((m) => !!m && typeof m === "object").map((m) => ({
    label: word(m!.label, 60) || "a machine",
    online: m!.online === true,
    build: { short: word(m!.build?.short, 12) },
    job: m!.job && typeof m!.job === "object" ? { status: word(m!.job.status, 20) } : null,
    building: m!.building === true,
  }));
  return { origin: null, machines, rollout: o.rollout && typeof o.rollout === "object" ? { state: word(o.rollout.state, 20), text: null, rest: [] } : null, auto: { on: o.auto?.on === true, line: null } };
}
/** Where another network stands with the version this one has just finished. null = it didn't answer just now. */
export function netStands(v: UpdView | null, short: string): "same" | "updating" | "other" {
  if (!v) return "updating";
  if (v.rollout?.state === "held") return "other"; // stuck: that is a message of its own
  const on = v.machines.filter((m) => m.online);
  if (on.length && on.every((m) => m.build?.short === short)) return "same";
  return on.some(isLive) || ["testing", "rest"].includes(v.rollout?.state ?? "") || v.auto?.on ? "updating" : "other";
}
export const netDone = (id: string, name: string, v: UpdView): NetDone => ({ id, name, updated: v.machines.filter((m) => m.online).length, off: v.machines.filter((m) => !m.online).map((m) => m.label) });

/**
 * Rule 280: an end that rings no phone: a step Autopilot put live by itself, installed by itself, everywhere it could be. The
 * owner waits for nothing here; it stands under Finished in the Inbox, and the morning brief says what is new.
 */
export const quietEnd = (r: { state: string; auto?: boolean }, failed: string[], by: string | null): boolean => r.state === "done" && r.auto === true && !failed.length && by === "autopilot";

/** What the owner is told when a rollout ends. `updated`: how many run it; `failed`, `off`: by label; `news`: what it brought (rule 230); `nets`: other networks that run it too (rule 237). */
export function rolloutNote(r: { commit: string; state: string; note?: string; auto?: boolean; rest: unknown[] }, o: { updated: number; failed: string[]; off: string[]; news?: string; nets?: NetDone[]; again?: boolean }): { title: string; body: string } | null {
  const v = r.commit.slice(0, 7);
  if (r.state === "held") {
    return { title: "The update is stuck", body: `${r.note ?? "The first machine didn't update."} The other ${r.rest.length} keep the version they have. Fleet → Versions: send it to the rest anyway, or cancel.` };
  }
  if (r.state !== "done") return null;
  if (!o.updated && o.failed.length) return { title: "The update didn't work", body: `${listOf(o.failed)} ${o.failed.length === 1 ? "keeps the version it" : "keep the version they"} had. Fleet → Versions says why.` };
  const parts = [`${r.auto ? "Installed by itself. " : ""}${o.updated} machine${o.updated === 1 ? "" : "s"} now run${o.updated === 1 ? "s" : ""} ${v}${o.nets?.length ? `, and ${listOf(o.nets.map((n) => `${n.updated} at ${n.name}`))}` : ""}.`];
  // `again`: self-healing sends it once more when the master has run this version for two hours (rule 173)
  if (o.failed.length) parts.push(`Didn't update: ${listOf(o.failed)}.${o.again ? ` Daedalus asks ${o.failed.length === 1 ? "it" : "them"} again in about two hours.` : ""}`);
  const off = [...o.off, ...(o.nets ?? []).flatMap((n) => n.off)];
  if (off.length) parts.push(`${listOf(off)} ${off.length === 1 ? "is off and updates" : "are off and update"} when back on.`);
  return { title: o.failed.length ? "Update finished, but not everywhere" : "Update finished", body: parts.join(" ") + (o.news ?? "") };
}
