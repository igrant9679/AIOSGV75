import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { vaultInfo } from "./vault";
import { ASK_MS, MAX_AGE_MS, changed, cleanWaits, waitsOf, type NetWaits, type Waits } from "./netWaitsRules";
import { frontLink } from "./frontLinkRules";
import { replaceFile } from "./safeWrite";

/**
 * Rule 382: the networks this one manages, and what waits on the owner there. The home master asks each of them every three
 * minutes through the web front (GET /api/environment/waiting: each counts for itself) and keeps the answer in this vault,
 * so every machine here can say it. Numbers and kinds only.
 */
const base = () => path.join(vaultInfo().base, "Cluster");
const file = (id: string) => path.join(base(), "environments", "waits", `${id}.json`);

/** This network's own count: what a managing network is given. */
export async function waitsHere(role: string): Promise<Waits> {
  const [{ currentBoard }, { boardFor }, { INBOX_SHOW_MS }] = await Promise.all([import("./boardCache"), import("./board"), import("./boardCacheRules")]);
  const { board } = await currentBoard(INBOX_SHOW_MS);
  return waitsOf(boardFor(board, role).items, board.at);
}

function read(id: string, now: number): Waits | null {
  try {
    return cleanWaits(JSON.parse(fs.readFileSync(file(id), "utf8")), now);
  } catch {
    return null; // not asked yet
  }
}

/** The managed networks where something waits, those that hold something up first. Empty on a managed network: it has none. */
export async function waitsElsewhere(now = Date.now()): Promise<NetWaits[]> {
  const { readEnvConfig } = await import("./environments");
  if (!(await import("./modules")).moduleOn("environments")) return [];
  const envs = readEnvConfig().envs;
  if (!envs.length) return [];
  const url = (await (await import("./webFront")).readFront()).url?.replace(/\/+$/, "");
  return envs
    .flatMap((e) => {
      const w = read(e.id, now);
      return w && w.waiting && now - w.at < MAX_AGE_MS ? [{ id: e.id, name: e.name.slice(0, 60), ...(url ? { href: `${url}${frontLink(e.id, "/inbox")}` } : {}), ...w }] : [];
    })
    .sort((a, b) => b.holds - a.holds || b.waiting - a.waiting);
}

const g = globalThis as { __mcNetWaits?: { asked: number; busy: boolean } };
/** Scheduler (environmentsTick, every 20 s), the home master only. A network on an older version answers 404 and is left out quietly. */
export async function netWaitsTick(isMaster: boolean, now = Date.now()): Promise<void> {
  const st = (g.__mcNetWaits ??= { asked: 0, busy: false });
  if (!isMaster || st.busy || now - st.asked < ASK_MS) return;
  const { readEnvConfig } = await import("./environments");
  const envs = readEnvConfig().envs;
  if (!envs.length) return;
  st.busy = true;
  st.asked = now;
  try {
    const { envFetch } = await import("./webFront");
    await fsp.mkdir(path.dirname(file("x")), { recursive: true });
    for (const e of envs)
      try {
        const r = await envFetch(e.id, "/api/environment/waiting", 60_000);
        const said = r.status === 200 ? cleanWaits(r.json, Date.now()) : null;
        // its age by this network's clock: the other one's may be minutes off
        const w = said && { ...said, at: Date.now() };
        if (w && changed(read(e.id, Date.now()), w)) await replaceFile(file(e.id), JSON.stringify(w));
      } catch {
        /* none of its machines is connected right now: the last answer ages out by itself */
      }
  } finally {
    st.busy = false;
  }
}
