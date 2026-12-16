import fs from "node:fs";
import path from "node:path";

/**
 * Rule 177: HERMES_BIN=off in a machine's .env.local means the owner doesn't run Hermes there (Area51,
 * 2026-12-15). An EMPTY HERMES_BIN is not enough: preferHermesLauncher fills it in from Hermes's own launcher.
 * Off = Hermes counts as not installed (hermesInstalled, so no Bots, no Auto pool entry, no sessions, no
 * fallback step), its dashboard isn't started (and one an earlier start left running is stopped), Health says
 * "switched off" instead of warning about its sign-in, and its version isn't read.
 */
export function hermesSwitchedOff(): boolean {
  return /^(off|none|disabled|no)$/i.test((process.env.HERMES_BIN ?? "").trim());
}

/**
 * Newer Hermes versions (0.23+) ship their own launcher, %LOCALAPPDATA%\hermes\bin\hermes.exe, which starts
 * Hermes on the Python its dependency environment was built for. The older launcher inside
 * hermes-agent\venv\Scripts still answers after `hermes update`, but on the venv's old Python it keeps its
 * own older packages and prints "the dependency environment is built for Python 3.14, but this process runs
 * Python 3.11" (Raider18, 2026-12-04; Legion7's version had read as "3.14" from that line).
 *
 * Called once at server start, before anything reads HERMES_BIN (process.env is process-wide, so every
 * module instance sees it: rule 1 is about module caches). Only the venv launcher, or an unset / bare
 * "hermes", is replaced; a path the owner chose elsewhere is left alone. HERMES_CMD follows when it names
 * the same old path.
 */
export function preferHermesLauncher(): string | null {
  if (hermesSwitchedOff()) return null; // rule 177: the owner's "off" is never replaced by a launcher found on disk
  if (process.platform !== "win32" || !process.env.LOCALAPPDATA) return null;
  const launcher = path.join(process.env.LOCALAPPDATA, "hermes", "bin", "hermes.exe");
  if (!fs.existsSync(launcher)) return null;
  const cur = (process.env.HERMES_BIN ?? "").trim();
  const isVenv = /[\\/]hermes-agent[\\/]venv[\\/]Scripts[\\/]hermes(\.exe)?$/i.test(cur);
  if (cur && cur.toLowerCase() !== "hermes" && !isVenv) return null;
  if (cur.toLowerCase() === launcher.toLowerCase()) return null;
  process.env.HERMES_BIN = launcher;
  const cmd = process.env.HERMES_CMD;
  if (cmd && cur && cmd.toLowerCase().startsWith(cur.toLowerCase())) process.env.HERMES_CMD = launcher + cmd.slice(cur.length);
  return launcher;
}
