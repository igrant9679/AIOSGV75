/** An hour of the day as people here write it: 6 → "6 AM", 18 → "6 PM". Client-safe, pure (scripts/test-hour-words.mjs). */
export function hourText(hour: number | string): string {
  const h = ((Math.trunc(Number(hour)) % 24) + 24) % 24 || 0;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
}
/** A time as it is stored, as people here write it: "08:05" → "8:05 AM". Anything else stays as it is. */
export function timeText(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  return m ? hourText(m[1]).replace(" ", `:${m[2]} `) : time;
}
/**
 * A moment as it is said (rule 368): "6:01 PM" is today. Any other day is named with it: "tomorrow 6:01 PM", "Sun 6:01 PM",
 * "Nov 4, 8:00 AM". A weekly limit "resets 6:01 PM" was read as tonight, and a run of two months ago as this morning's.
 * It stands without "at" before it.
 */
export function dayTime(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  const noon = (t: number) => new Date(t).setHours(12, 0, 0, 0);
  const days = Math.round((noon(at) - noon(now)) / 86_400_000); // days of the calendar: a day with 23 or 25 hours is one too
  if (!days) return time;
  if (Math.abs(days) === 1) return `${days > 0 ? "tomorrow" : "yesterday"} ${time}`;
  if (Math.abs(days) < 7) return `${d.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(Math.abs(days) > 300 ? { year: "numeric" as const } : {}) })}, ${time}`;
}
