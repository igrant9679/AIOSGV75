import fs from "fs";

/**
 * Whether a program file is there, counting a Windows app execution alias. A Microsoft Store app's command
 * (%LOCALAPPDATA%\Microsoft\WindowsApps\<name>.exe, e.g. the Store's Hermes Agent) is a reparse point that runs
 * fine but that `fs.existsSync` reports as MISSING, because stat can't follow it (measured on Raider18 with
 * winget.exe: existsSync false, lstat a 99-byte link). SabineDell's Hermes is the Store app, so every
 * "is Hermes there" check said no (2026-12-17). lstat reads the link itself, which is enough to know it is there.
 */
export function exeExists(p: string): boolean {
  if (fs.existsSync(p)) return true;
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
