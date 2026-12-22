import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultInfo } from "./vault";
import { replaceFile } from "./safeWrite";
import { cleanHome, cleanHomes, codeFolder, codeFolderProblem, homeByName, homeId, upsertHome, type ProjectHome } from "./projectHomesRules";

/**
 * Project homes (rule 199; the rules are in lib/projectHomesRules.ts). One list per network, in the vault (Cluster/
 * project-homes.json: names, machine names and folders; Cluster is never in the GitHub backup), read fresh each time
 * (rule 1). Saving checks the folders ON the machine (the same /api/code status read the Workbench uses: a folder its
 * sessions never used is refused there) and takes the repository from the code folder's own git remote.
 */

const file = () => path.join(vaultInfo().base, "Cluster", "project-homes.json");
const me = () => os.hostname();

export function readHomes(): ProjectHome[] {
  try {
    return cleanHomes(JSON.parse(fs.readFileSync(file(), "utf8")));
  } catch {
    return [];
  }
}

async function writeHomes(homes: ProjectHome[]): Promise<void> {
  const f = file();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  await replaceFile(f, JSON.stringify({ homes }, null, 2));
}

interface CodeState {
  git?: boolean;
  branch?: string;
  onBase?: boolean;
  base?: string;
  detached?: boolean;
  remote?: string;
  files?: unknown[];
}

async function statusOf(host: string, folder: string): Promise<CodeState> {
  const { codeCall } = await import("./codeApi");
  return (await codeCall(host === me() ? undefined : host, "status", { folder })) as CodeState;
}

const repoOf = (remote: string | undefined): string | undefined => {
  const m = String(remote ?? "").match(/^(?:.*github\.com[:/]+)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : undefined;
};

/** This network's machines (computer name + label), this one first. */
async function machines(): Promise<{ host: string; label: string; online: boolean; accepts: string }[]> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { readConfig }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./cluster")]);
  const snap = await sessionsSnapshot();
  const { remote } = await mergeRemoteSessions(snap.sessions);
  const cfg = await readConfig().catch(() => null);
  return [{ host: me(), label: cfg?.label || me(), online: true, accepts: "edit" }, ...remote.map((r) => ({ host: r.host, label: r.label, online: !r.stale, accepts: String(r.acceptsReplies ?? "off") }))];
}

/** Save a home: the folders are checked on that machine, the repository read from the code folder there. */
export async function setHome(input: Record<string, unknown>, by: string): Promise<{ home: ProjectHome; said: string }> {
  const ms = await machines();
  const { machineHost } = await import("./machineTargets");
  const host = typeof input.host === "string" ? machineHost(input.host, ms) : "";
  const m = ms.find((x) => x.host === host);
  if (!m) throw new Error("Which machine? Pick one of this network's machines.");
  const draft = cleanHome({ ...input, host, hostLabel: m.label, at: Date.now(), by });
  if (!draft) throw new Error("A home needs a name (3-60 letters, not one of Daedalus's own words), a machine and a folder on it.");
  if (!m.online) throw new Error(`${m.label} is off: its folders can't be checked. Try again when it is on.`);
  let st: CodeState;
  try {
    st = await statusOf(host, draft.folder);
  } catch (e) {
    throw new Error(`${m.label} says: ${(e as Error).message}`);
  }
  let code = st;
  if (draft.code) {
    try {
      code = await statusOf(host, draft.code);
    } catch (e) {
      throw new Error(`The code folder: ${m.label} says ${(e as Error).message}`);
    }
    if (!code.git) throw new Error(`The code folder isn't a git folder on ${m.label}.`);
  }
  const repo = code.git ? repoOf(code.remote) : undefined;
  const home: ProjectHome = { ...draft, ...(repo ? { repo } : {}) };
  if (!repo) delete home.repo;
  const r = upsertHome(readHomes(), home);
  if ("error" in r) throw new Error(r.error);
  await writeHomes(r.homes);
  const problem = code.git ? codeFolderProblem(code) : null;
  const said = [
    `${home.name}'s home is now ${m.label}${repo ? ` (${repo})` : ""}.`,
    repo ? "Work, Incidents, Community intake and LevelUp send its work only there, and a request that names it starts there." : "Its folder has no GitHub repository, so only requests that name it go there (Work and Incidents need a code folder).",
    problem ? `Heads-up: ${problem.replace(/^its/, "its")}. Automatic fixes wait for you until it is back on its main line.` : "",
    m.accepts !== "edit" ? `${m.label} doesn't accept changes from other machines yet (Fleet → Sharing there), so work sent from elsewhere can only answer.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { home, said };
}

export async function removeHome(id: unknown): Promise<{ said: string }> {
  const homes = readHomes();
  const h = homes.find((x) => x.id === (typeof id === "string" ? homeId(id) : ""));
  if (!h) throw new Error("No such home.");
  await writeHomes(homes.filter((x) => x.id !== h.id));
  return { said: `${h.name} has no home now: its work is placed the usual way again.` };
}

export interface HomeLive extends ProjectHome {
  online?: boolean;
  accepts?: string;
  branch?: string;
  base?: string;
  uncommitted?: number;
  problem?: string | null;
  unread?: string;
}

/** The list, and with `live` each home's machine and code-folder state (asked on the machine, in parallel). */
export async function homesView(live = false): Promise<{ homes: HomeLive[] }> {
  const homes = readHomes();
  if (!live || !homes.length) return { homes };
  const ms = await machines().catch(() => []);
  const out = await Promise.all(
    homes.map(async (h): Promise<HomeLive> => {
      const m = ms.find((x) => x.host === h.host);
      const base: HomeLive = { ...h, online: m?.online ?? false, accepts: m?.accepts };
      if (!m?.online) return { ...base, unread: `${h.hostLabel ?? h.host} is off` };
      try {
        const st = await Promise.race([statusOf(h.host, codeFolder(h)), new Promise<never>((_, no) => setTimeout(() => no(new Error("no answer in 20 s")), 20_000))]);
        return { ...base, branch: st.branch, base: st.base?.replace(/^origin\//, ""), uncommitted: Array.isArray(st.files) ? st.files.length : undefined, problem: h.repo ? codeFolderProblem(st) : null };
      } catch (e) {
        return { ...base, unread: (e as Error).message.slice(0, 160) };
      }
    }),
  );
  return { homes: out };
}

/** For the form: each machine and the folders its sessions used (newest first), plus folders made from Projects. */
export async function homeOptions(): Promise<{ machines: { host: string; label: string; online: boolean; folders: { folder: string; project?: string; last: number }[] }[] }> {
  const [{ sessionsSnapshot }, { mergeRemoteSessions }, { readConfig }] = await Promise.all([import("./sessions"), import("./sessionShare"), import("./cluster")]);
  const snap = await sessionsSnapshot();
  const { sessions, remote } = await mergeRemoteSessions(snap.sessions);
  const cfg = await readConfig().catch(() => null);
  const list = [{ host: me(), label: cfg?.label || me(), online: true, made: [] as string[] }, ...remote.map((r) => ({ host: r.host, label: r.label, online: !r.stale, made: r.projects?.folders ?? [] }))];
  return {
    machines: list.map((m) => {
      const seen = new Map<string, { folder: string; project?: string; last: number }>();
      for (const s of sessions) {
        const f = s.folder || s.cwd;
        if (s.host !== m.host || !f || f === "~" || /[\\/]\.removed[\\/]/.test(f) || /scratch-workspaces|[\\/]Temp(?:[\\/]|$)/i.test(f) || /^[A-Za-z]:[\\/]Users[\\/][^\\/]+[\\/]?$/i.test(f) || /^[A-Za-z]:[\\/]?$/.test(f)) continue;
        const was = seen.get(f.toLowerCase());
        if (!was || s.updatedAt > was.last) seen.set(f.toLowerCase(), { folder: f, project: s.project, last: s.updatedAt });
      }
      for (const f of m.made) if (!seen.has(f.toLowerCase())) seen.set(f.toLowerCase(), { folder: f, project: path.basename(f.replace(/\\/g, "/")), last: 0 });
      return { host: m.host, label: m.label, online: m.online, folders: [...seen.values()].sort((a, b) => b.last - a.last).slice(0, 60) };
    }),
  };
}

/** A home asked for by name in a request (POST /api/hub/sessions {home}); the error says which names exist. */
export function resolveHome(v: unknown): ProjectHome {
  const homes = readHomes();
  const h = homeByName(homes, v);
  if (!h) throw new Error(homes.length ? `No project home called "${String(v).slice(0, 60)}". Homes: ${homes.map((x) => x.name).join(", ")}.` : "No project has a home yet (Projects → Project homes).");
  return h;
}
