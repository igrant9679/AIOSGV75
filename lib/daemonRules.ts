/**
 * How a companion daemon (Ollama, the Hermes dashboard) is started on Windows, and when one an older version
 * started may be restarted (rule 89). Pure: no files, no processes; tested by scripts/test-daemons.mjs.
 */

/** Characters cmd.exe reads as its own. A launch that has any of them goes the old way instead of being escaped. */
const CMD_UNSAFE = /["%^&|<>!\r\n]/;

/**
 * The command line for `cmd.exe /d /s /c`, which starts the daemon inside cmd's own (windowless) console and
 * returns at once. Null when it can't be written safely: an empty or odd word, a program that isn't a full
 * path (the caller must have found the file first), or a batch file (`start /b` would leave a second cmd.exe
 * behind it for good).
 */
export function launchLine(bin: string, args: string[]): string | null {
  const words = [bin, ...args];
  if (!bin || words.some((w) => typeof w !== "string" || !w || CMD_UNSAFE.test(w))) return null;
  // A full path only. Given a bare name, `start` searches for it, and when it finds nothing it puts a
  // "Windows cannot find 'ollama'" box on the owner's screen (a machine without Ollama, 2026-12-06).
  if (!/^[A-Za-z]:[\\/]/.test(bin)) return null;
  if (/\.(cmd|bat)$/i.test(bin)) return null;
  // /s strips the outer pair of quotes; the empty "" is start's window title, without which it would take the
  // quoted program for the title.
  return `"start "" /b ${words.map((w) => `"${w}"`).join(" ")}"`;
}

/**
 * Rule 315: what `node -e` runs to start a daemon: <log file> <launchLine>. A program in between, because Windows gives a child a
 * hidden console of its own only when it is handed no file (libuv leaves CREATE_NO_WINDOW out as soon as one of stdio is a
 * handle, whatever windowsHide says). Handed the log directly, the daemon sat in the SERVER'S console, and whoever stopped it with a
 * Ctrl+C stopped the server too: Ollama's own update does exactly that. This one is started with no files, opens the log itself,
 * and what it starts shares ITS console.
 */
export const STARTER = [
  `const { spawn } = require("node:child_process");`,
  `const log = require("node:fs").openSync(process.argv[1], "a");`,
  `const cmd = spawn("cmd.exe", ["/d", "/s", "/c", process.argv[2]], { stdio: ["ignore", log, log], windowsVerbatimArguments: true });`,
  `cmd.on("error", () => process.exit(1));`,
  `cmd.on("exit", (code) => process.exit(code ?? 1));`,
].join("\n");

/**
 * The launcher (that starter, waiting for its cmd.exe) is done in a moment: it starts the program and exits. One still there after
 * `ms` is waiting behind a message box Windows put up ("Windows cannot find...", a blocked file), which may not
 * even be visible: started with no window, its box is hidden too, and it would wait for good (measured,
 * 2026-12-06). Ending the launcher takes the box with it. A program that DID start is not its concern: by
 * then the launcher has already exited, so nothing is ended.
 */
export function endIfStuck(child: { exitCode: number | null; kill: () => boolean }, ms = 10_000): void {
  const t = setTimeout(() => {
    if (child.exitCode !== null) return;
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }, ms);
  (t as { unref?: () => void }).unref?.();
}

export interface Listener {
  pid: number;
  name: string;
  /** when the process started, as Windows prints it */
  created: string;
  /** its parent's name, "" when the parent no longer runs */
  parent: string;
}

const exeName = (bin: string) => {
  const base = bin.replace(/^.*[\\/]/, "").toLowerCase();
  return /\.[a-z0-9]+$/.test(base) ? base : `${base}.exe`;
};

/**
 * Was the process on the daemon's port started by an older version of this app? That launch was a direct child
 * of the server (node.exe), which has since been replaced, so the parent is gone or is a node. One started by
 * its own app ("ollama app.exe") or from a terminal still has that parent and already has a console: left alone.
 */
export function looksOldLaunch(l: Listener, bin: string): boolean {
  if (l.name.toLowerCase() !== exeName(bin)) return false;
  const parent = l.parent.toLowerCase();
  return parent === "" || parent === "node.exe";
}

export interface LoadedModel {
  name: string;
  /** when Ollama will unload it; moves on each time the model is used */
  expires: string;
}

const UNTOUCHED_MS = 10 * 60_000;

/**
 * May the daemon be restarted without cutting anyone off? Yes when it holds nothing but embedding models (they
 * reload in a second or two), or when the models it holds have not been used for ten minutes: the same names
 * and unload times as ten minutes ago. An unreadable answer is never a yes. `seen` is carried between looks.
 */
export function quietEnough(models: LoadedModel[] | null, seen: { sig: string; at: number } | null, now: number): { ok: boolean; seen: { sig: string; at: number } | null } {
  if (!models) return { ok: false, seen: null };
  const held = models.filter((m) => !/embed/i.test(m.name));
  if (!held.length) return { ok: true, seen: null };
  const sig = held
    .map((m) => `${m.name}@${m.expires}`)
    .sort()
    .join("|");
  if (!seen || seen.sig !== sig) return { ok: false, seen: { sig, at: now } };
  return { ok: now - seen.at >= UNTOUCHED_MS, seen };
}
