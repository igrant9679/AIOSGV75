/**
 * Rule 371: a program's version as a person reads it. Hermes says "Hermes Agent v0.23.6+1810.g0df7a0a (2026.9.24) · stable · local
 * 0df7a0ab0d2b": four lines on a phone, where the first five words say it. What says which commit it was built from goes; a date, a
 * name and the number stay. Pure, no imports: scripts/test-lately.mjs.
 */
export function plainVersion(said: string): string {
  const first = said.trim().split(/\r?\n/)[0] ?? "";
  const short = first
    .split(" · ")[0]
    .replace(/(\d)\+[\w.-]+/g, "$1")
    .replace(/ ?\((?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\)/g, "")
    .trim();
  return short || first;
}
