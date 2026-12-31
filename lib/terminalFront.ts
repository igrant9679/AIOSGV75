import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { replaceFile } from "./safeWrite";

/**
 * The terminal from the web front (rule 136; rule 85 otherwise keeps the terminal at the machine). Off unless the
 * owner switches it on AT THIS MACHINE (the switch is POST /api/terminal, which the front can't change), and then
 * only for the owner's own sign-in (never a person's, never a network managed from another one), only with a passkey
 * confirmed in the last 10 minutes (the front says when, `x-mc-front-auth-at`), never the preview (its page is on
 * this machine), and every command from the front is logged and sent to the owner's phone and Telegram.
 */
const FILE = path.join(process.cwd(), "data", "terminal-front.json");
export const FRESH_MS = 10 * 60_000;

export function terminalFrontOn(): boolean {
  try {
    return (JSON.parse(fs.readFileSync(FILE, "utf8")) as { on?: boolean }).on === true;
  } catch {
    return false;
  }
}

export async function setTerminalFront(on: boolean): Promise<void> {
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  await replaceFile(FILE, JSON.stringify({ on, changedAt: Date.now() }, null, 1));
}

/** Why a request through the web front may not use the terminal; null when it may. */
export function frontTerminalDenied(on: boolean, role: string, authAt: number, now: number, op?: string): { status: number; error: string; reauth?: true } | null {
  if (!on) return { status: 403, error: "The terminal from your phone is off on this machine. Switch it on at the machine itself: Workbench → Terminal → Allow from my phone." };
  if (role !== "owner") return { status: 403, error: "The terminal through the web front is the owner's only." };
  if (op === "preview-start" || op === "preview-stop") return { status: 403, error: "The preview's page is on the machine itself, so it can't be opened from here. Ask the session to show you, or open Daedalus there." };
  if (!Number.isFinite(authAt) || authAt <= 0 || now - authAt > FRESH_MS || authAt > now + 60_000) return { status: 401, error: "Confirm it's you with your passkey first (it's asked again after 10 minutes).", reauth: true };
  return null;
}

/** A command typed from the web front: told to the owner's phones and Telegram, so a stolen sign-in can't act quietly. */
export async function tellFrontCommand(folder: string, command: string): Promise<void> {
  const label = await import("./cluster").then((m) => m.readConfig()).then((c) => c?.label || os.hostname()).catch(() => os.hostname());
  const text = `Terminal from the web front on ${label}, in ${path.basename(folder)}: ${command.slice(0, 160)}`;
  await import("./push").then((m) => m.sendPush({ title: "Terminal used from the web front", body: text, tag: `term-front-${Date.now()}`, url: "/workbench" })).catch(() => {});
  await import("./telegram").then((m) => m.sendTelegram(`⌨️ ${text}`, { pushed: true })).catch(() => {});
}
