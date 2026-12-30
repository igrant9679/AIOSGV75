/**
 * What waits on the owner, by what kind of answer it wants (rule 260): the Inbox offers these as a filter once there are
 * many. Pure and client-safe, no imports; tested by scripts/test-wait-groups.mjs.
 */
export interface WaitItem {
  kind: string;
  kindLabel: string;
  draft?: string;
}

/** In the order they are offered. */
export const WAIT_GROUPS = [
  { id: "questions", label: "Questions" },
  { id: "approvals", label: "Approvals" },
  { id: "drafts", label: "Drafts to send" },
  { id: "email", label: "Email" },
  { id: "signins", label: "Sign-ins" },
  { id: "incidents", label: "Incidents" },
  { id: "other", label: "Everything else" },
] as const;
export type WaitGroup = (typeof WAIT_GROUPS)[number]["id"];

export function waitGroup(i: WaitItem): WaitGroup {
  if (i.draft) return "drafts";
  if (i.kind === "session" || /autopilot|^kept for you/i.test(i.kindLabel)) return "questions";
  if (i.kind === "permission" || i.kind === "approval" || i.kind === "card") return "approvals";
  if (/^incident/i.test(i.kindLabel)) return "incidents";
  if (/e-?mail/i.test(i.kindLabel)) return "email";
  if (/^sign in/i.test(i.kindLabel)) return "signins";
  return "other";
}

/** Fewer than this and the list is read quicker than a filter is chosen. */
export const FILTER_MIN = 6;

/** The filters to offer, with how many each holds: none for a short list, or one of a single kind. */
export function waitFilters(items: WaitItem[]): { id: WaitGroup; label: string; n: number }[] {
  if (items.length < FILTER_MIN) return [];
  const found = WAIT_GROUPS.map((g) => ({ ...g, n: items.filter((i) => waitGroup(i) === g.id).length })).filter((g) => g.n > 0);
  return found.length > 1 ? found : [];
}
