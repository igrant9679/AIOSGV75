import { execFile } from "child_process";

export interface Ran {
  out: string;
  err: string;
  /** its exit code; -1 = it couldn't be started (not installed) or was stopped */
  code: number;
}

/**
 * Run a short program without a window and WITHOUT stopping the server while it works (rule 295). `spawnSync` does the
 * same job with the whole of Daedalus standing still: every page, reply and heartbeat waits for the program.
 */
export function runQuiet(file: string, args: string[], opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv; cwd?: string } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { encoding: "utf8", windowsHide: true, timeout: opts.timeoutMs ?? 15_000, maxBuffer: 16 * 1024 * 1024, ...(opts.env ? { env: opts.env } : {}), ...(opts.cwd ? { cwd: opts.cwd } : {}) }, (e, out, err) => {
        const code = (e as { code?: unknown } | null)?.code;
        resolve({ out: out ?? "", err: err ?? "", code: !e ? 0 : typeof code === "number" ? code : -1 });
      });
    } catch {
      resolve({ out: "", err: "", code: -1 });
    }
  });
}
