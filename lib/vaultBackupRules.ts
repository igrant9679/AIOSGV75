/** The vault backup, the pure parts (rule 61): what is never copied, and what looks like a secret. Tested: scripts/test-vault-backup.mjs. */

/** git exclude patterns, relative to the vault. */
export const BACKUP_EXCLUDE = [
  "/Agentic OS/Cluster/", // the machines' shared network key, the Telegram token, coordination files
  "*.tmp",
  "*.lock",
  "*-conflict*",
  "*(conflict*)*",
  "~$*",
  ".DS_Store",
  "desktop.ini",
  "Thumbs.db",
  ".obsidian/workspace*.json",
  ".obsidian/cache",
  ".trash/",
];

const PATTERNS: RegExp[] = [
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, // Telegram bot token
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}/, // OpenAI / Anthropic keys
  /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/, // GitHub tokens
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/, // Slack
  /\bAKIA[0-9A-Z]{16}\b/, // AWS
  /\bAIza[0-9A-Za-z_-]{35}\b/, // Google
  /\bluf_\d+_\d+_[A-Za-z0-9_-]{20,}/, // LevelUp fleet key
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:api[_-]?key|secret|password|token)\b["']?\s*[:=]\s*["'][^"'\s]{16,}["']/i,
];

/** Does this text look like it holds a key, token or password? */
export function secretIn(text: string): boolean {
  return PATTERNS.some((p) => p.test(String(text ?? "")));
}
