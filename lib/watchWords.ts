/** What a watcher waits for, in words (rule 360). */
const WORDS: Record<string, string> = { file: "a new file in a folder", goal_done: "a finished goal", memory_mention: "a word in Shared Memory" };
export const watchWords = (type: string): string => WORDS[type] ?? type.replace(/_/g, " ");
