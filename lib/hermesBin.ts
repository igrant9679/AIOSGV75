import fs from "node:fs";
import path from "node:path";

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
