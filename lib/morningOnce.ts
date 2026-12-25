import fsp from "fs/promises";
import path from "path";

/**
 * Rule 215: the morning summary goes out once a day from the whole network, not once from each machine that is
 * master that day. On 25 Dec 2026 Legion7 sent it at 8:01 and WINAI5, taking over during an update, again at 11:19:
 * each kept "sent today" in its own data folder. Vault Cluster/morning.json keeps it for all of them.
 */
type Kind = "digest" | "brief";

async function file(): Promise<string | null> {
  try {
    const { vaultInfo } = await import("./vault");
    return path.join(vaultInfo().base, "Cluster", "morning.json");
  } catch {
    return null;
  }
}

async function read(): Promise<Partial<Record<Kind, { day?: string; by?: string; at?: number }>>> {
  try {
    const f = await file();
    const j = f ? JSON.parse(await fsp.readFile(f, "utf8")) : null;
    return j && typeof j === "object" && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}

/** Was today's already sent, by any machine? Can't tell (no vault) = no: the machine's own record still holds. */
export async function sentToday(kind: Kind, day: string): Promise<boolean> {
  return (await read())[kind]?.day === day;
}

export async function noteSent(kind: Kind, day: string): Promise<void> {
  try {
    const f = await file();
    if (!f) return;
    const { hostname } = await import("os");
    await fsp.writeFile(f, JSON.stringify({ ...(await read()), [kind]: { day, by: hostname(), at: Date.now() } }, null, 2));
  } catch {
    /* its own record is kept as before */
  }
}
