/**
 * A number with its word: “1 run”, “12 runs”. Client-safe, no imports. A new text that can count one of
 * something uses this (scripts/phone-widths.mjs finds those that don't).
 */
export const counted = (n: number, one: string, many = `${one}s`, say: (n: number) => string = String): string => `${say(n)} ${n === 1 ? one : many}`;
