import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { vaultAvailable, vaultInfo } from "./vault";

/**
 * Connections (/connections, rule 51): every sign-in, key and service the fleet uses, in one list, with
 * where to manage each. It gathers what other pages already know (it stores nothing new and never returns a
 * key's value): AI sign-ins per machine and their plan limits (the fleet snapshot), models added by key
 * (names only), and the services (vault, GitHub, Telegram, LevelUp, the Work home).
 *
 * Subscriptions: what each plan costs and when it renews, kept in the vault
 * (Agentic OS/Cluster/subscriptions.json) so every machine shows the same list, next to its live usage.
 */

type Any = any;
export interface Subscription { id: string; name: string; plan?: string; tool?: string; monthly: number; renewDay?: number; note?: string }
const subFile = () => path.join(vaultInfo().base, "Cluster", "subscriptions.json");

export function readSubscriptions(): Subscription[] {
  try {
    const j = JSON.parse(fs.readFileSync(subFile(), "utf8"));
    return Array.isArray(j?.subscriptions) ? j.subscriptions : [];
  } catch {
    return [];
  }
}
async function writeSubscriptions(list: Subscription[]) {
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  const f = subFile();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ v: 1, subscriptions: list }, null, 1), "utf8");
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, f);
      return;
    } catch (e) {
      if (i >= 8) throw e;
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}
export async function saveSubscription(raw: Any): Promise<Subscription[]> {
  const name = String(raw?.name ?? "").trim().slice(0, 60);
  if (!name) throw new Error("Name the subscription.");
  const monthly = Math.round(Math.max(0, Math.min(100000, Number(raw?.monthly) || 0)) * 100) / 100;
  const day = Number(raw?.renewDay);
  const sub: Subscription = {
    id: typeof raw?.id === "string" && raw.id ? raw.id : `sub-${Date.now().toString(36)}`,
    name,
    plan: String(raw?.plan ?? "").trim().slice(0, 40) || undefined,
    tool: ["claude", "codex", "gemini", "abacus", "hermes", "kimi", "other"].includes(raw?.tool) ? raw.tool : undefined,
    monthly,
    renewDay: Number.isInteger(day) && day >= 1 && day <= 31 ? day : undefined,
    note: String(raw?.note ?? "").trim().slice(0, 200) || undefined,
  };
  const list = readSubscriptions();
  const i = list.findIndex((s) => s.id === sub.id);
  if (i >= 0) list[i] = sub;
  else list.push(sub);
  await writeSubscriptions(list);
  return list;
}
export async function deleteSubscription(id: string): Promise<Subscription[]> {
  const list = readSubscriptions().filter((s) => s.id !== id);
  await writeSubscriptions(list);
  return list;
}

// ─── accounts: several logins of the same tool can be in one fleet ───

const namesFile = () => path.join(vaultInfo().base, "Cluster", "account-names.json");
/** The owner's own names for logins, by "tool:fingerprint" (e.g. "Personal Max", "LSI Team"). */
export function readAccountNames(): Record<string, string> {
  try {
    const j = JSON.parse(fs.readFileSync(namesFile(), "utf8"));
    return j && typeof j.names === "object" && j.names ? j.names : {};
  } catch {
    return {};
  }
}
export async function nameAccount(key: string, name: string): Promise<Record<string, string>> {
  if (!/^[a-z]{2,12}:[0-9a-f]{12}$/.test(key)) throw new Error("Unknown account.");
  if (!(await vaultAvailable())) throw new Error("The vault isn't available on this machine.");
  const names = readAccountNames();
  const n = String(name ?? "").trim().slice(0, 40);
  if (n) names[key] = n;
  else delete names[key];
  const f = namesFile();
  await fsp.mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ v: 1, names }, null, 1), "utf8");
  await fsp.rename(tmp, f);
  return names;
}
export interface FleetAccount { key: string; tool: string; account: string; name: string; plan?: string; machines: string[]; limited: string[]; usedPercent?: number; resetsAt?: string }
/** Every distinct login in the fleet, per tool, with the machines signed in to it (pure). */
export function accountsFrom(machines: Any[], names: Record<string, string> = {}): FleetAccount[] {
  const map = new Map<string, FleetAccount>();
  const count: Record<string, number> = {};
  for (const m of machines ?? [])
    for (const s of m.subscriptions ?? []) {
      if (!s.account || s.status === "not_set_up") continue;
      const key = `${s.tool}:${s.account}`;
      let a = map.get(key);
      if (!a) {
        count[s.tool] = (count[s.tool] ?? 0) + 1;
        a = { key, tool: s.tool, account: s.account, name: names[key] || s.accountLabel || `${s.plan ?? ({ abacus: "Abacus AI", gemini: "Gemini", claude: "Claude", codex: "ChatGPT" } as Record<string, string>)[s.tool] ?? "Account"} ${count[s.tool] > 1 ? `(${count[s.tool]})` : ""}`.trim(), plan: s.plan, machines: [], limited: [] };
        map.set(key, a);
      }
      a.machines.push(m.label);
      if (s.status === "limited") a.limited.push(m.label);
      if (typeof s.usedPercent === "number") a.usedPercent = Math.max(a.usedPercent ?? 0, s.usedPercent);
      if (s.resetsAt) a.resetsAt = s.resetsAt;
      if (!a.plan && s.plan) a.plan = s.plan;
    }
  return [...map.values()].sort((a, b) => a.tool.localeCompare(b.tool) || b.machines.length - a.machines.length);
}

/**
 * Try one service for real, now, from this machine: not "is it configured" but "does it answer".
 * Nothing is changed and no message is sent; a key's value never appears in the answer.
 */
export async function testConnection(id: string): Promise<{ ok: boolean; detail: string; ms: number }> {
  const t0 = Date.now();
  const out = (ok: boolean, detail: string) => ({ ok, detail, ms: Date.now() - t0 });
  try {
    if (id === "vault") {
      if (!(await vaultAvailable())) return out(false, "The vault folder can't be reached on this machine. Is OneDrive running?");
      const f = path.join(vaultInfo().base, "Cluster", `.connection-test-${process.pid}.tmp`);
      const word = `ok ${Date.now()}`;
      await fsp.mkdir(path.dirname(f), { recursive: true });
      await fsp.writeFile(f, word, "utf8");
      const back = await fsp.readFile(f, "utf8");
      await fsp.unlink(f).catch(() => {});
      return back === word ? out(true, "A test note was written, read back and removed. (This proves the folder works here; whether OneDrive is syncing it is the Health check.)") : out(false, "A test note was written but read back differently.");
    }
    if (id === "github") {
      const { ghAccounts } = await import("./github");
      const g = ghAccounts();
      if (!g.installed) return out(false, "The GitHub CLI isn't installed on this machine.");
      return g.accounts.length ? out(true, `GitHub answered: signed in as ${g.accounts.map((a: Any) => a.login).join(", ")}.`) : out(false, "The GitHub CLI is installed but not signed in here.");
    }
    if (id === "telegram") {
      const { effectiveNetSettings } = await import("./netSettings");
      const token = effectiveNetSettings().botToken;
      if (!token) return out(false, "No bot token on this machine, so it can't send. (Only machines that may become master need one.)");
      const r = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(12_000) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: { username?: string }; description?: string };
      return j.ok ? out(true, `Telegram answered: the bot is @${j.result?.username ?? "?"}. No message was sent.`) : out(false, r.status === 401 || r.status === 404 ? "Telegram rejected the bot token." : `Telegram answered ${r.status}${j.description ? `: ${j.description}` : ""}.`);
    }
    if (id === "workhome") {
      const home = (await import("./workHome")).readWorkHome();
      if (!home) return out(false, "No Work home is chosen: each machine keeps its own Work.");
      if (home.host === os.hostname()) return out(true, "Work is kept on this machine.");
      const { probePeer } = await import("./peer");
      const p = await probePeer(home.host);
      return p.ok ? out(true, `${home.label} answered over your home network.`) : out(false, `${home.label} didn't answer over your home network (${p.error ?? "no reply"}).`);
    }
    if (id === "levelup") {
      // the link lives on the Work home; asking Work to check it now goes there by itself
      const { callLocalApi } = await import("./talos");
      const r = (await callLocalApi("POST", "/api/work", { action: "levelup-sync" })) as Any;
      if (r?.error) return out(false, String(r.error).slice(0, 200));
      const lu = ((await callLocalApi("GET", "/api/work")) as Any)?.levelup;
      if (!lu?.connected) return out(false, "Not connected to LevelUp.");
      return lu?.status?.ok === false ? out(false, `LevelUp didn't accept the check: ${lu.status.error ?? "unknown"}.`) : out(true, "LevelUp answered and the hand-offs were checked just now.");
    }
    return out(false, "No test for that one.");
  } catch (e) {
    return out(false, (e as Error).message.slice(0, 200));
  }
}

export async function connectionsView(): Promise<Any> {
  const { buildSnapshot } = await import("./fleetSnapshot");
  const snap: Any = await buildSnapshot();
  const { readRegistry, isLocalEndpoint } = await import("./registry");
  const reg: { llms: Any[] } = await readRegistry().catch(() => ({ llms: [] as Any[] }));
  const { ghAccounts } = await import("./github");
  const { telegramTransport } = await import("./telegram");
  let gh: { installed: boolean; accounts: Any[] } = { installed: false, accounts: [] };
  try {
    gh = ghAccounts();
  } catch {
    /* not installed */
  }
  const levelup = (snap.levelup ?? [])[0];
  const home = (await import("./workHome")).readWorkHome();
  const vaultOk = await vaultAvailable();
  const bot = telegramTransport() === "bot";
  const tools = ["claude", "codex", "gemini", "abacus", "hermes", "kimi"];
  const signins = tools
    .map((tool) => ({
      tool,
      machines: (snap.machines ?? []).map((m: Any) => {
        const s = (m.subscriptions ?? []).find((x: Any) => x.tool === tool);
        return { machine: m.label, online: m.online, status: s?.status ?? "not_set_up", plan: s?.plan, usedPercent: s?.usedPercent, resetsAt: s?.resetsAt, note: s?.note, ...(s?.signIn ? { signedOut: true } : {}) };
      }),
    }))
    .filter((t) => t.machines.some((m: Any) => m.status !== "not_set_up") || ["claude", "codex"].includes(t.tool));
  return {
    at: Date.now(),
    signins,
    models: reg.llms.map((l: Any) => ({ id: l.id, name: l.name, provider: l.provider, model: l.model, local: isLocalEndpoint(l.baseUrl), ready: isLocalEndpoint(l.baseUrl) || Boolean(l.apiKey), autoRoute: Boolean(l.autoRoute) })),
    services: [
      { id: "vault", name: "Obsidian vault (the shared brain)", ok: vaultOk, detail: vaultOk ? "Reachable on this machine; shared through OneDrive." : "Not reachable on this machine.", manage: "/settings" },
      { id: "github", name: "GitHub", ok: gh.accounts.length > 0, detail: gh.accounts.length ? `Signed in here as ${gh.accounts.map((a: Any) => a.login).join(", ")}.` : gh.installed ? "The GitHub CLI isn't signed in on this machine (the Work home borrows reports from one that is)." : "The GitHub CLI isn't installed on this machine.", manage: "/github" },
      { id: "telegram", name: "Telegram (Talos)", ok: bot, detail: bot ? "This machine can send Telegram messages." : "No bot token on this machine (only machines that may become master need one).", manage: "/fleet" },
      { id: "levelup", name: "LevelUp", ok: Boolean(levelup?.connected && levelup.status?.ok !== false), detail: levelup?.connected ? `Connected on ${levelup.heldBy}${levelup.status?.ok === false ? `, but the last check failed: ${levelup.status.error}` : "."}` : `Not connected. Make a key in LevelUp (Fleet), then connect in Work${home ? `: it is kept on ${home.label}` : ""}.`, manage: "/work" },
      { id: "workhome", name: "Work home", ok: Boolean(home), detail: home ? `Work is kept on ${home.label}.` : "No Work home chosen: each machine keeps its own.", manage: "/work" },
    ],
    machines: (snap.machines ?? []).map((m: Any) => ({ label: m.label, online: m.online, localModel: m.localModel, acpAgents: m.acpAgents })),
    subscriptions: readSubscriptions(),
    keys: await import("./keyHome").then((m) => m.keysViewFromPrimary()).catch(() => null),
    accounts: accountsFrom(snap.machines ?? [], readAccountNames()),
    notReached: snap.notReachedOverLan ?? [],
  };
}
