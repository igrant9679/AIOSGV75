import { spawn } from "child_process";
import crypto from "crypto";
import fsp from "fs/promises";
import path from "path";
import { cleanOrigin, type LoginMeta } from "./testerRules";

/**
 * Rule 157: the tester's saved sign-ins, one per app, on THIS machine only. A password is typed by the owner at this
 * machine's own screen (never through the web front, Talos, another machine or a model), encrypted at once with
 * Windows DPAPI under the owner's Windows account, and written to data/tester-logins.json, which no backup, vault,
 * summary or log carries (MC_DATA_SKIP). Only scripts/tester-browser.mjs decrypts it, while it types it into that
 * sign-in's own site. Nothing here ever returns a password or its encrypted form to a caller.
 */

export const LOGINS_FILE = path.join(process.cwd(), "data", "tester-logins.json");

interface Stored extends LoginMeta {
  username: string;
  /** DPAPI (CurrentUser) of the UTF-8 password, base64 */
  secret: string;
}

async function readAll(): Promise<Stored[]> {
  try {
    const v = JSON.parse(await fsp.readFile(LOGINS_FILE, "utf8"));
    return Array.isArray(v?.logins) ? v.logins : [];
  } catch {
    return [];
  }
}

async function writeAll(list: Stored[]): Promise<void> {
  await fsp.mkdir(path.dirname(LOGINS_FILE), { recursive: true });
  const tmp = `${LOGINS_FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ logins: list }, null, 1), { mode: 0o600 });
  await fsp.rename(tmp, LOGINS_FILE);
}

export const canStore = () => process.platform === "win32";

/** Names, sites and dates only. */
export async function listLogins(): Promise<(LoginMeta & { user: string })[]> {
  return (await readAll()).map((l) => ({ id: l.id, label: l.label, origin: l.origin, setAt: l.setAt, user: maskUser(l.username) }));
}

const maskUser = (u: string) => (u.includes("@") ? `${u.slice(0, 2)}…@${u.split("@")[1]}` : `${u.slice(0, 2)}…`);

function protect(plain: string): Promise<string> {
  const ps = "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $p=[Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'); [Console]::Out.Write([Convert]::ToBase64String($p))";
  return new Promise((resolve, reject) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    const t = setTimeout(() => p.kill(), 30_000);
    p.on("error", (e) => {
      clearTimeout(t);
      reject(new Error(`Windows couldn't encrypt it: ${e.message}`));
    });
    p.on("close", (code) => {
      clearTimeout(t);
      const v = out.trim();
      code === 0 && /^[A-Za-z0-9+/=]{40,}$/.test(v) ? resolve(v) : reject(new Error("Windows couldn't encrypt the password."));
    });
    p.stdin.end(Buffer.from(plain, "utf8").toString("base64"));
  });
}

/** Save (or replace) a sign-in. The password goes straight to Windows' encryption and is not kept anywhere else. */
export async function saveLogin(b: { id?: unknown; label?: unknown; site?: unknown; username?: unknown; password?: unknown }): Promise<LoginMeta> {
  if (!canStore()) throw new Error("Saved sign-ins need Windows (they are encrypted with the owner's Windows account).");
  const label = String(b.label ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const origin = cleanOrigin(b.site);
  const username = String(b.username ?? "").trim().slice(0, 200);
  const password = typeof b.password === "string" ? b.password : "";
  if (!label) throw new Error("Name the sign-in (for example: Velocity staging tester).");
  if (!origin) throw new Error("Give the site's address, starting with https://.");
  if (!username) throw new Error("Give the test account's user name or email.");
  if (!password || password.length > 500) throw new Error("Type the test account's password.");
  const secret = await protect(password);
  const list = await readAll();
  const id = typeof b.id === "string" && list.some((l) => l.id === b.id) ? b.id : `login-${crypto.randomBytes(4).toString("hex")}`;
  const entry: Stored = { id, label, origin, username, secret, setAt: Date.now() };
  await writeAll([...list.filter((l) => l.id !== id), entry]);
  return { id, label, origin, setAt: entry.setAt };
}

export async function removeLogin(id: unknown): Promise<boolean> {
  const list = await readAll();
  const next = list.filter((l) => l.id !== id);
  if (next.length === list.length) return false;
  await writeAll(next);
  return true;
}

/** True when a request came from this machine's own screen: not the web front, Talos, a peer or the connector. */
export function fromOwnScreen(req: Request): boolean {
  const h = req.headers;
  return !h.get("x-mc-web-front") && !h.get("x-mc-origin") && !h.get("x-mc-connector") && !h.get("x-mc-peer") && !h.get("x-mc-person");
}
