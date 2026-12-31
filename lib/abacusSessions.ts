import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { replaceFileSync } from "./safeWrite";

/**
 * Abacus AI's command-line agent (session tool "abacus", rule 54). It ships inside Abacus AI Desktop
 * (C:\Program Files\AbacusAI\Desktop\resources\native\cli\win32-x64\abacusai.exe) or installs on its own
 * (npm @abacus-ai/cli → `abacusai`), signs in with `abacusai auth login`, and runs unattended:
 * `abacusai -p --output-format json [--resume <id>]` prints one JSON result line with `result`,
 * `session_id` and `credits_used`. Runs are paid from the Abacus plan's monthly CREDITS, not an
 * unlimited subscription (a one-line test cost 5.58), so nothing picks this tool on its own.
 *
 * Its conversations are files: ~/.abacusai/projects/<folder slug>/<id>.json holds the title, folder,
 * times, credits and each turn's prompt label. The messages themselves are kept by Abacus, not on disk,
 * so a thread here shows what was asked and Mission Control's own record of the answer.
 */

const HOME = os.homedir();
const ROOT = path.join(HOME, ".abacusai");

/** The program to run, or null when it isn't installed on this machine. */
export function abacusBin(): string | null {
  const env = process.env.ABACUS_BIN;
  if (env && fs.existsSync(env)) return env;
  const candidates =
    process.platform === "win32"
      ? [
          path.join(process.env.ProgramFiles ?? "C:\\Program Files", "AbacusAI", "Desktop", "resources", "native", "cli", process.arch === "arm64" ? "win32-arm64" : "win32-x64", "abacusai.exe"),
          path.join(process.env.APPDATA ?? "", "npm", "abacusai.cmd"),
        ]
      : ["/Applications/AbacusAI Desktop.app/Contents/Resources/native/cli/darwin-arm64/abacusai", "/Applications/AbacusAI Desktop.app/Contents/Resources/native/cli/darwin-x64/abacusai", path.join(HOME, ".local", "bin", "abacusai"), "/usr/local/bin/abacusai"];
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}
/** Installed AND signed in (it writes its account folder at sign-in). */
export function abacusReady(): boolean {
  return abacusBin() !== null && fs.existsSync(path.join(ROOT, "account", "owner"));
}

/**
 * Which Abacus account, as a fingerprint. The owner file differs on every machine for the same login
 * (two machines on one login showed as two accounts), so the login itself is asked for once per sign-in:
 * `abacusai auth status` prints the address and organisation, and only a hash of those is kept
 * (data/abacus-account.json, keyed by a hash of the owner file so a new sign-in asks again).
 */
let acct: { owner: string; fp?: string; at: number } | null = null;
const sha = (x: string) => crypto.createHash("sha256").update(x).digest("hex");
export function parseAbacusStatus(out: string): { email?: string; org?: string } {
  const email = /^\s*Email:\s*(\S+@\S+)\s*$/im.exec(out)?.[1]?.toLowerCase();
  const org = /^\s*Org:\s*(.+?)\s*$/im.exec(out)?.[1];
  return { email, org };
}
export function abacusFingerprint(email: string, org?: string): string {
  return sha(`mission-control:abacus:${email.toLowerCase()}|${(org ?? "").trim().toLowerCase()}`).slice(0, 12);
}
export function abacusAccount(): string | undefined {
  let owner = "";
  try {
    owner = fs.readFileSync(path.join(ROOT, "account", "owner"), "utf8").trim();
  } catch {
    return undefined;
  }
  if (!owner) return undefined;
  const key = sha(owner).slice(0, 16);
  if (acct && acct.owner === key && (acct.fp || Date.now() - acct.at < 10 * 60_000)) return acct.fp ?? sha(`mission-control:abacus:${owner}`).slice(0, 12);
  const file = path.join(process.cwd(), "data", "abacus-account.json");
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (j?.owner === key && /^[0-9a-f]{12}$/.test(j.fp)) {
      acct = { owner: key, fp: j.fp, at: Date.now() };
      return j.fp;
    }
  } catch {
    /* not asked yet */
  }
  let fp: string | undefined;
  const bin = abacusBin();
  if (bin) {
    try {
      // No provider keys or Claude session variables in its environment (rule 8), spelled out here
      // because this file stays free of local imports for its test.
      const env: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE_|ANTHROPIC_)|_API_KEY$/i.test(k)) env[k] = v;
      const { execFileSync } = require("child_process") as typeof import("child_process");
      const out = execFileSync(bin, ["auth", "status"], { encoding: "utf8", timeout: 15_000, env: env as NodeJS.ProcessEnv, windowsHide: true, shell: /\.cmd$/i.test(bin), stdio: ["ignore", "pipe", "ignore"] });
      const st = parseAbacusStatus(out);
      if (st.email) fp = abacusFingerprint(st.email, st.org);
    } catch {
      /* offline, or signed out: fall back below and ask again later */
    }
  }
  acct = { owner: key, fp, at: Date.now() };
  if (fp) {
    try {
      replaceFileSync(file, JSON.stringify({ owner: key, fp }));
    } catch {
      /* the next start asks again */
    }
  }
  return fp ?? sha(`mission-control:abacus:${owner}`).slice(0, 12);
}

export interface AbacusSession { id: string; title: string; cwd: string; startedAt: number; updatedAt: number; userTurns: number; credits: number; firstPrompt: string; prompts: { at: number; text: string }[] }

let cache: { at: number; rows: AbacusSession[] } | null = null;
/** Its conversations on this machine, newest first (cached for 20 seconds). */
export function abacusSessions(): AbacusSession[] {
  if (cache && Date.now() - cache.at < 20_000) return cache.rows;
  const rows: AbacusSession[] = [];
  try {
    const dir = path.join(ROOT, "projects");
    for (const proj of fs.readdirSync(dir)) {
      let files: string[] = [];
      try {
        files = fs.readdirSync(path.join(dir, proj)).filter((f) => /^[\w.-]+\.json$/.test(f));
      } catch {
        continue;
      }
      for (const f of files) {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(dir, proj, f), "utf8"));
          if (!j?.conversationId) continue;
          const prompts = (Array.isArray(j.checkpoints) ? j.checkpoints : []).filter((c: { kind?: string; label?: string }) => c?.kind === "turn_start" && c.label).map((c: { createdAt?: string; label: string }) => ({ at: Date.parse(c.createdAt ?? "") || 0, text: String(c.label).slice(0, 4000) }));
          rows.push({
            id: String(j.conversationId),
            title: String(j.title ?? "").slice(0, 200),
            cwd: String(j.workspacePath ?? ""),
            startedAt: Date.parse(j.createdAt) || 0,
            updatedAt: Date.parse(j.updatedAt) || 0,
            userTurns: Array.isArray(j.turns) ? j.turns.length : prompts.length,
            credits: Number(j.creditsUsed) || 0,
            firstPrompt: prompts[0]?.text ?? "",
            prompts,
          });
        } catch {
          /* a file being written */
        }
      }
    }
  } catch {
    /* not installed */
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  cache = { at: Date.now(), rows: rows.slice(0, 400) };
  return cache.rows;
}

/** Credits used by conversations touched in the last `ms` milliseconds. */
export function abacusCredits(ms: number): number {
  const since = Date.now() - ms;
  return Math.round(abacusSessions().filter((s) => s.updatedAt >= since).reduce((a, s) => a + s.credits, 0) * 100) / 100;
}

/** What `-p --output-format json` printed: the last JSON line with type "result". */
export function parseAbacusResult(stdout: string): { reply: string; sessionId?: string; credits?: number; error?: string } {
  const lines = String(stdout ?? "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{"));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const j = JSON.parse(lines[i]);
      if (j?.type !== "result") continue;
      const errs = Array.isArray(j.errors) ? j.errors.map((e: unknown) => (typeof e === "string" ? e : JSON.stringify(e))).join("; ") : "";
      return { reply: String(j.result ?? ""), sessionId: typeof j.session_id === "string" ? j.session_id : undefined, credits: typeof j.credits_used === "number" ? j.credits_used : undefined, error: j.is_error ? errs || String(j.result ?? j.subtype ?? "failed") : undefined };
    } catch {
      /* not that line */
    }
  }
  return { reply: "", error: undefined };
}
