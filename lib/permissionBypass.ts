/**
 * Bypass permissions (rule 111): a machine answers Claude Code's permission prompts by itself.
 *
 * The setting is THIS machine's (data/permission-bypass.json), never the vault's: a vault file is writable by anything
 * that syncs it (rule 21), and this switch removes a guard. It is changed at the machine, or from another machine over
 * the LAN (POST /peer/permission-bypass) only where that machine allows changes from the fleet (remoteReplies "edit"),
 * logged on both ends. Never through the web front (lib/webFrontRules.ts NO_ACTIONS). Machines share their level in the
 * session summary (`permBypass`); a machine without it is an older version and is refused before sending (rule 25).
 * What a request may do is still the job's: answer-only jobs withhold the writing tools, agents' denied tools are
 * passed as --disallowedTools, so the hook never sees them. The commands in neverBypass always wait for a person.
 */
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { readConfig } from "./cluster";
import { peerFetch } from "./peer";
import { cleanLevel, type BypassLevel } from "./permissionBypassRules";
import { readStored, renameOver } from "./safeWrite";

const FILE = path.join(process.cwd(), "data", "permission-bypass.json");

export interface BypassSetting {
  level: BypassLevel;
  at?: number;
  /** who set it: a machine's label, or a person's name */
  by?: string;
}

export async function readBypass(): Promise<BypassSetting> {
  try {
    const j = (await readStored(FILE)) as Partial<BypassSetting>;
    return { level: cleanLevel(j.level), at: typeof j.at === "number" ? j.at : undefined, by: typeof j.by === "string" ? j.by.slice(0, 80) : undefined };
  } catch {
    return { level: "off" };
  }
}

export async function writeBypass(level: unknown, by: string): Promise<BypassSetting> {
  const s: BypassSetting = { level: cleanLevel(level), at: Date.now(), by: by.slice(0, 80) };
  await fsp.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(s, null, 2), "utf8");
  await renameOver(tmp, FILE);
  return s;
}

export interface MachineBypass {
  host: string;
  label: string;
  self: boolean;
  /** missing = an older version that has no such setting */
  level?: BypassLevel;
  /** it allows changes from the fleet, so it can be switched from here */
  changeable: boolean;
}

/** Every machine's level: this one from its file, the others from their shared summaries. */
export async function bypassFleet(): Promise<MachineBypass[]> {
  const cfg = await readConfig().catch(() => null);
  const mine = await readBypass();
  const out: MachineBypass[] = [{ host: os.hostname(), label: cfg?.label || os.hostname(), self: true, level: mine.level, changeable: true }];
  const { readRemoteSessions } = await import("./sessionShare");
  for (const f of await readRemoteSessions().catch(() => [])) {
    const lv = (f as { permBypass?: unknown }).permBypass;
    out.push({ host: f.host, label: f.label || f.host, self: false, level: lv === undefined ? undefined : cleanLevel(lv), changeable: f.acceptsReplies === "edit" });
  }
  return out.sort((a, b) => (a.self ? -1 : b.self ? 1 : a.label.localeCompare(b.label)));
}

/** Change it here, or on another machine over the LAN (that machine decides, and both ends log it). */
export async function setBypass(host: string, level: unknown, byName?: string): Promise<BypassSetting> {
  const cfg = await readConfig().catch(() => null);
  const by = byName || cfg?.label || os.hostname();
  const lv = cleanLevel(level);
  if (!host || host === os.hostname()) return writeBypass(lv, by);
  const target = (await bypassFleet()).find((m) => m.host === host);
  if (target && target.level === undefined) throw Object.assign(new Error(`${target.label} runs an older version of Daedalus without this setting: update it first (Fleet → Versions).`), { status: 409 });
  const { logRemote } = await import("./remoteLog");
  const entry = { id: `bypass-${Date.now().toString(36)}`, dir: "out" as const, host, hostLabel: target?.label, from: os.hostname(), fromLabel: by, kind: "permission" as const, via: "lan" as const, what: `Bypass permissions: ${lv}` };
  try {
    const r = await peerFetch<{ setting: BypassSetting }>(host, "/peer/permission-bypass", { body: { level: lv, by }, timeoutMs: 8_000 });
    // a version that doesn't know the level leaves it off (rule 25)
    if (r.setting.level !== lv) throw Object.assign(new Error(`${target?.label ?? host} runs an older version of Daedalus that doesn't know this choice, so it asks for everything now: update it (Fleet → Versions) and choose again.`), { status: 409 });
    await logRemote({ ...entry, outcome: "accepted" });
    return r.setting;
  } catch (e) {
    await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
    throw e;
  }
}
