/**
 * Rule 343: where a session opens. One place says it, so that an alert, a card, the quick search and the Board lead to the same page.
 * Links from before (/projects?session=…, /sessions?session=…) are sent on by next.config.ts: they stand in alerts on phones and in
 * notes. No imports: pure files write it out where they must have none (scripts/test-session-page.mjs compares them).
 */
export const sessionHref = (key: string, prompt?: string): string => `/session?key=${encodeURIComponent(key)}${prompt ? `&prompt=${encodeURIComponent(prompt)}` : ""}`;

/** The session an address names, also an old one; null when it names none. */
export function sessionIn(search: string): { key: string; prompt?: string } | null {
  const q = new URLSearchParams(search);
  const key = (q.get("key") || q.get("session") || "").trim();
  const prompt = q.get("prompt") ?? "";
  return /^[a-z]+:.{1,200}$/i.test(key) ? { key, ...(prompt.trim() ? { prompt } : {}) } : null;
}
