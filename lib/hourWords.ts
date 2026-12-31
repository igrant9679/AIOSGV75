/** An hour of the day as people here write it: 6 → "6 AM", 18 → "6 PM". Client-safe, pure (scripts/test-hour-words.mjs). */
export function hourText(hour: number | string): string {
  const h = ((Math.trunc(Number(hour)) % 24) + 24) % 24 || 0;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
}
