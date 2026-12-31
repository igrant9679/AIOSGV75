/**
 * Bypass permissions (rule 111), the pure part: which requests a machine's setting answers by itself, and the few
 * commands that always ask anyway. Client-safe, no imports. Tested by scripts/test-permission-bypass.mjs.
 *
 * The owner asked (2026-12-07) for a Bypass Permissions setting after a run started from the app sat on Area51 for
 * nine minutes waiting for someone to press Allow on `railway link …`. The setting is per machine and off by default.
 */

/** off: every request waits for an answer (the old behaviour); reads: Daedalus's own unattended runs may look at files outside
 *  their folder (rule 311: lib/onlyReads.ts says what only looks; when it isn't sure, it waits), everything else waits as before; runs: Daedalus's own unattended runs (replies, new
 *  sessions, agents, Work) are allowed at once; all: also terminal sessions whose prompts are sent to the app. */
export type BypassLevel = "off" | "reads" | "runs" | "all";

export function cleanLevel(x: unknown): BypassLevel {
  return x === "reads" || x === "runs" || x === "all" ? x : "off";
}

/** Does this machine's level answer a request by itself? Headless = one of Daedalus's own runs. */
export function bypassApplies(level: BypassLevel, headless: boolean): boolean {
  return level === "all" || ((level === "runs" || level === "reads") && headless);
}

const ROOTISH = String.raw`(?:\/|(?:~|\$HOME|\$env:USERPROFILE|%USERPROFILE%)[\\\/]?|[A-Za-z]:[\\\/]?|[A-Za-z]:[\\\/]Users(?:[\\\/][^\s\\\/'"]+)?[\\\/]?)`;
const END = String.raw`(?=["']?(?:\s|$|;|&|\||\*))`;

/** [pattern, what it would do] for commands that always wait for a person, whatever the setting says. */
const NEVER: [RegExp, string][] = [
  [new RegExp(String.raw`\brm\s+(?:-[a-zA-Z]*\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\s+(?:-[a-zA-Z]+\s+)*["']?${ROOTISH}${END}`), "deletes a drive or a home folder"],
  [new RegExp(String.raw`\bRemove-Item\b(?=[^;|&]*-Recurse)[^;|&]*\s["']?${ROOTISH}${END}`, "i"), "deletes a drive or a home folder"],
  [new RegExp(String.raw`\b(?:rd|rmdir|del|erase)\b[^;|&]*\/s\b[^;|&]*\s["']?${ROOTISH}${END}`, "i"), "deletes a drive or a home folder"],
  [/\bformat(?:\.com)?\s+[A-Za-z]:/i, "formats a drive"],
  [/\b(?:diskpart|mkfs(?:\.\w+)?|Format-Volume|Clear-Disk|Initialize-Disk)\b/i, "changes disks"],
  [/\bdd\b[^;|&]*\bof=\/dev\//, "writes over a disk"],
  [/\bgit\s+push\b[^;|&]*(?:\s--force(?:-with-lease)?\b|\s-f\b|\s\+[\w./-]+)/, "force-pushes over history"],
  [/\bgit\s+reset\s+--hard\b/, "throws away uncommitted work"],
  [/\bgit\s+clean\s+-[a-zA-Z]*f/, "deletes untracked files"],
  [/\b(?:shutdown(?:\.exe)?|Stop-Computer|Restart-Computer)\b/i, "shuts down or restarts the machine"],
  [/\breg(?:\.exe)?\s+delete\b|\bRemove-Item(?:Property)?\b[^;|&]*\bHK(?:LM|CU|CR|U):/i, "deletes registry keys"],
];

/** What the setting says to one request: allow it now, `held` (the setting would, but this command always asks), or
 *  null when the setting doesn't answer for it. Known before the request is recorded (rule 211). `looks`: it only reads. */
export function bypassAnswer(level: BypassLevel, headless: boolean, tool: string, input: Record<string, unknown>, looks = false): { allow: boolean; held?: string } | null {
  if (!bypassApplies(level, headless)) return null;
  if (level === "reads") return looks ? { allow: true } : null;
  const held = neverBypass(tool, input);
  return held ? { allow: false, held } : { allow: true };
}

/** Why this request must still be answered by a person, or null when the setting may answer it. */
export function neverBypass(tool: string, input: Record<string, unknown>): string | null {
  if (!/^(?:Bash|PowerShell)$/.test(tool)) return null;
  const cmd = typeof input.command === "string" ? input.command : "";
  if (!cmd) return null;
  for (const [re, what] of NEVER) if (re.test(cmd)) return what;
  return null;
}
