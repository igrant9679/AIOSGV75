import fs from "fs";
import path from "path";
import { exeExists } from "./exeExists";

/** What cmd.exe can start by name. (npm also leaves a script without an ending beside its .cmd; Windows can't run that one.) */
const WINDOWS_ENDINGS = [".com", ".exe", ".bat", ".cmd"];

/**
 * Where a command is, looked up in the PATH folders themselves: what `where` and `which` answer, without starting a
 * program for it (rule 295). `where` took a tenth of a second, during which the whole server stood still. Full paths in
 * PATH order, the first being the one that would run; empty when it isn't installed.
 */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  if (!/^[\w.-]+$/.test(name)) return [];
  const win = platform === "win32";
  const key = Object.keys(env).find((k) => (win ? k.toUpperCase() === "PATH" : k === "PATH"));
  const dirs = String((key && env[key]) || "").split(win ? ";" : ":").map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  const names = !win || WINDOWS_ENDINGS.includes(path.extname(name).toLowerCase()) ? [name] : WINDOWS_ENDINGS.map((e) => name + e);
  const out: string[] = [];
  for (const d of new Set(dirs))
    for (const n of names) {
      const p = path.join(d, n);
      if (exeExists(p) && !isFolder(p) && (win || canRun(p))) out.push(p);
    }
  return out;
}

function isFolder(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false; // a Microsoft Store app's command: a link stat can't follow (lib/exeExists.ts)
  }
}

function canRun(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
