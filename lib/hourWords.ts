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
