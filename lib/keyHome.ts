import crypto from "crypto";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { ACCENT_IDS, isLocalEndpoint, readRegistry, uniqueId, writeRegistry, type LlmConfig } from "./registry";
import { readWorkHome } from "./workHome";

/**
 * The primary machine for shared keys (rule 75): the Work home (rule 48, Legion7 on the owner's own network: always
 * on), else, on a network with no Work home (CommunityForce), the master of the moment. It keeps the keys the fleet
 * shares (the GLM Coding Plan key, the web front's connection) and hands them, over the LAN only, to every machine of
 * this network that lacks them or holds an older one, including machines that come on later. A key saved on another
 * machine is first sent to the primary, and a machine holding a GLM key the primary lacks gives it to the primary on
 * its next pass (so a key added anywhere ends up everywhere). Each target still decides (edit access) and both ends
 * log every copy. Machines on an older version (no `keys` in their summary) are left alone.
 */

export const fp = (s: string, salt: string) => crypto.createHash("sha256").update(`${salt}:${s}`).digest("hex").slice(0, 12);

// ---- model keys (Settings → models added by key) -------------------------------------------------------------
// The owner's rule (2026-12-04): every model key is shared this way EXCEPT Anthropic's and OpenAI's (those tools run on
// subscriptions only, rule 8). A key is known by its endpoint: every model on one base URL uses the same key.

/** Anthropic or OpenAI endpoints: never shared. */
export function excludedEndpoint(baseUrl: string, provider = ""): boolean {
  if (/anthropic|openai|claude/i.test(provider)) return true;
  try {
    const h = new URL(baseUrl).hostname.toLowerCase();
    return /(^|\.)(anthropic|openai|claude)\.(com|ai)$/.test(h) || h.endsWith(".openai.azure.com");
  } catch {
    return true;
  }
}

const normUrl = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
/** The endpoint's id in summaries: a hash of the base URL (short; the URL itself is not secret either) */
export const endpointId = (baseUrl: string) => fp(normUrl(baseUrl), "url");
const keyFp = (key: string) => fp(key, "model");

/** A model this machine may share: a remote endpoint with a key, not Anthropic's or OpenAI's. */
export const shareable = (l: LlmConfig) => !!l.apiKey && /^https:\/\//i.test(l.baseUrl) && !isLocalEndpoint(l.baseUrl) && !excludedEndpoint(l.baseUrl, l.provider);

/** One model per endpoint, the first with a key (what is sent; the receiver gives the key to all its models there). */
function endpoints(llms: LlmConfig[]): LlmConfig[] {
  const seen = new Set<string>();
  return llms.filter((l) => shareable(l) && !seen.has(endpointId(l.baseUrl)) && (seen.add(endpointId(l.baseUrl)), true));
}

export interface SharedModel { baseUrl: string; apiKey: string; name: string; provider: string; model: string; accent: string; autoRoute?: boolean }

/**
 * Take a model key from another machine (checked again here): every model on that endpoint gets it; if there is none,
 * the model is added as the sender has it (name, provider, model, colour, and whether Auto may use it: the owner set
 * that there, rule 20). Returns what changed.
 */
export async function storeModelKey(m: Partial<SharedModel>): Promise<"added" | "updated" | "same"> {
  const baseUrl = String(m.baseUrl ?? "").trim().replace(/\/+$/, "");
  const apiKey = String(m.apiKey ?? "");
  if (!/^https:\/\/[^\s]+$/i.test(baseUrl) || isLocalEndpoint(baseUrl)) throw new Error("That model's address isn't a remote https address.");
  if (excludedEndpoint(baseUrl, String(m.provider ?? ""))) throw new Error("Anthropic and OpenAI keys are never shared between machines.");
  if (!/^[\x21-\x7e]{8,512}$/.test(apiKey)) throw new Error("That doesn't look like an API key.");
  const reg = await readRegistry();
  const id = endpointId(baseUrl);
  const mine = reg.llms.filter((l) => endpointId(l.baseUrl) === id);
  if (mine.length) {
    if (mine.every((l) => l.apiKey === apiKey)) return "same";
    for (const l of mine) l.apiKey = apiKey;
    await writeRegistry(reg);
    return "updated";
  }
  const name = String(m.name ?? "").trim().slice(0, 40) || "Shared model";
  const model = String(m.model ?? "").trim().slice(0, 100);
  if (!model) throw new Error("The model name is missing.");
  const taken = new Set([...reg.llms.map((l) => l.id), ...reg.commandAgents.map((a) => a.id)]);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model";
  reg.llms.push({
    id: uniqueId(slug, taken),
    name,
    provider: String(m.provider ?? "custom").slice(0, 30),
    baseUrl,
    model,
    apiKey,
    accent: (ACCENT_IDS as readonly string[]).includes(String(m.accent)) ? (m.accent as LlmConfig["accent"]) : "cyan",
    autoRoute: m.autoRoute === true ? true : m.autoRoute === false ? false : undefined,
  });
  await writeRegistry(reg);
  return "added";
}

const toShared = (l: LlmConfig): SharedModel => ({ baseUrl: l.baseUrl, apiKey: l.apiKey, name: l.name, provider: l.provider, model: l.model, accent: l.accent, autoRoute: l.autoRoute });

/**
 * A model key was added or changed in Settings here (the registry route calls this). On the primary: share it now.
 * Elsewhere: send it to the primary (LAN only, logged), which passes it on. Never throws; never for Anthropic / OpenAI.
 */
export async function modelKeySaved(l: LlmConfig): Promise<void> {
  try {
    if (!shareable(l)) return;
    const home = await keyHome();
    if (!home) return;
    if (home.isThis) return keyChanged();
    const { peerFetch } = await import("./peer");
    const { logRemote } = await import("./remoteLog");
    const entry = { id: `modelkey-${Date.now().toString(36)}-${home.host}`, dir: "out" as const, host: home.host, hostLabel: home.label, from: os.hostname(), kind: "setup" as const, via: "lan" as const, what: `Give the ${l.name} key to the primary machine` };
    try {
      await peerFetch(home.host, "/peer/model-key", { body: toShared(l), timeoutMs: 10_000, force: true });
      await logRemote({ ...entry, outcome: "accepted" }).catch(() => {});
    } catch (e) {
      await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message.slice(0, 200) }).catch(() => {});
    }
  } catch {
    /* sharing is a convenience: the key is saved here either way */
  }
}

/** What this machine tells the others about its shared keys: fingerprints only, never a key. */
export interface KeyFingerprints {
  glm: string | null;
  front: string | null;
  /** the owner disconnected this machine from the web front on purpose: the primary leaves it disconnected */
  frontOptOut: boolean;
  /** model keys by endpoint (endpointId → key fingerprint); missing = a version that doesn't share model keys */
  models?: Record<string, string>;
  /** the service's name per endpoint, for Connections (a model name, not secret) */
  labels?: Record<string, string>;
}

export async function keyFingerprints(): Promise<KeyFingerprints> {
  const [{ glmKey, glmFingerprint }, { readFront }] = await Promise.all([import("./glm"), import("./webFront")]);
  const [g, f, reg] = await Promise.all([glmKey().catch(() => null), readFront().catch(() => null), readRegistry().catch(() => null)]);
  const models: Record<string, string> = {};
  const labels: Record<string, string> = {};
  for (const l of endpoints(reg?.llms ?? [])) {
    models[endpointId(l.baseUrl)] = keyFp(l.apiKey);
    labels[endpointId(l.baseUrl)] = l.name.slice(0, 40);
  }
  return { glm: g ? glmFingerprint(g) : null, front: f?.url && f.key ? fp(`${f.url}|${f.key}`, "front") : null, frontOptOut: Boolean(f?.optOut), models, labels };
}

export interface KeyHome {
  host: string;
  label: string;
  isThis: boolean;
  /** why it is the primary: the Work home, or the master because there is no Work home */
  as: "work-home" | "master";
}

/** The primary machine: the Work home, else the current master; null when neither is known (clustering off). */
export async function keyHome(): Promise<KeyHome | null> {
  const me = os.hostname().toLowerCase();
  const w = readWorkHome();
  if (w) return { host: w.host, label: w.label || w.host, isThis: w.host.toLowerCase() === me, as: "work-home" };
  const { clusterStatus } = await import("./cluster");
  const st = await clusterStatus().catch(() => null);
  if (!st?.master) return null;
  const n = (st.nodes as { host: string; label?: string }[]).find((x) => x.host === st.master);
  return { host: st.master, label: n?.label || st.master, isThis: st.master.toLowerCase() === me, as: "master" };
}

export type KeyCell = "same" | "different" | "missing" | "opted-out" | "unknown";
export interface KeysView {
  primary: { label: string; as: "work-home" | "master" } | null;
  machines: { host: string; label: string; primary: boolean; lan: boolean; reports: boolean }[];
  rows: { id: string; name: string; kind: "model" | "front"; cells: Record<string, KeyCell> }[];
  /** the machine whose view this is (the primary's when it answered: "away" means away from the one handing keys out) */
  seenFrom: string;
}

/** The table as the PRIMARY sees it (it is the one that must reach each machine); this machine's own view if it can't be asked. */
export async function keysViewFromPrimary(): Promise<KeysView> {
  const home = await keyHome().catch(() => null);
  if (home && !home.isThis) {
    try {
      const { peerFetch } = await import("./peer");
      const r = (await peerFetch(home.host, `/peer/talos-get?path=${encodeURIComponent("/api/connections?keys=1")}`, { timeoutMs: 15_000, force: true })) as { keys?: KeysView };
      if (r?.keys?.rows) return r.keys;
    } catch {
      /* fall back to this machine's own view */
    }
  }
  return keysView();
}

/**
 * Connections → Shared keys, by machine (rule 75): which machine holds which key, compared by fingerprint with the
 * primary's (or, where the primary has none, with the key most machines hold). Fingerprints never leave the server.
 * A machine that doesn't report keys (older version, or no summary yet) is "unknown", never "missing".
 */
export async function keysView(): Promise<KeysView> {
  const { readRemoteSessions } = await import("./sessionShare");
  const { readConfig } = await import("./cluster");
  const [home, mine, peers, cfg] = await Promise.all([keyHome().catch(() => null), keyFingerprints(), readRemoteSessions().catch(() => []), readConfig().catch(() => null)]);
  const me = os.hostname();
  const list = [
    { host: me, label: cfg?.label || me, lan: true, keys: mine as KeyFingerprints | undefined },
    ...peers.map((p) => ({ host: p.host, label: p.label || p.host, lan: p.via === "lan", keys: p.keys })),
  ];
  const isPrimary = (h: string) => !!home && home.host.toLowerCase() === h.toLowerCase();
  list.sort((a, b) => Number(isPrimary(b.host)) - Number(isPrimary(a.host)) || a.label.localeCompare(b.label));
  const names: Record<string, string> = {};
  for (const m of list) for (const [id, n] of Object.entries(m.keys?.labels ?? {})) names[id] ??= n;
  const ids = [...new Set(list.flatMap((m) => Object.keys(m.keys?.models ?? {})))];
  const reference = (get: (k: KeyFingerprints) => string | null | undefined): string | null => {
    const p = list.find((m) => isPrimary(m.host))?.keys;
    const pv = p ? get(p) : null;
    if (pv) return pv;
    const counts = new Map<string, number>();
    for (const m of list) {
      const v = m.keys ? get(m.keys) : null;
      if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };
  const rows: KeysView["rows"] = ids
    .map((id) => {
      const ref = reference((k) => k.models?.[id]);
      const cells: Record<string, KeyCell> = {};
      for (const m of list) {
        const v = m.keys?.models ? m.keys.models[id] : undefined;
        cells[m.host] = !m.keys?.models ? "unknown" : !v ? "missing" : v === ref ? "same" : "different";
      }
      return { id, name: names[id] || "Model", kind: "model" as const, cells };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  if (list.some((m) => m.keys?.front)) {
    const ref = reference((k) => k.front);
    const cells: Record<string, KeyCell> = {};
    for (const m of list) cells[m.host] = !m.keys ? "unknown" : m.keys.frontOptOut ? "opted-out" : !m.keys.front ? "missing" : m.keys.front === ref ? "same" : "different";
    rows.push({ id: "front", name: "Web front connection", kind: "front", cells });
  }
  return {
    primary: home ? { label: home.label, as: home.as } : null,
    machines: list.map((m) => ({ host: m.host, label: m.label, primary: isPrimary(m.host), lan: m.lan, reports: !!m.keys?.models })),
    rows,
    seenFrom: cfg?.label || me,
  };
}

const backoff = new Map<string, number>();
let busy = false;

/**
 * What the primary knows about each endpoint's key (data/key-share.json). A key first seen here is a BASELINE: other
 * machines that already hold a DIFFERENT key for that service keep theirs (they may be on purpose: set by hand before
 * sharing existed); only machines with none get it. Once the key changes here (edited on the primary, or sent up from
 * another machine), it is no longer a baseline and goes to every machine whose key differs.
 */
interface ShareRecord { fp: string; baseline: boolean }
const STATE = path.join(process.cwd(), "data", "key-share.json");
async function readShareState(): Promise<Record<string, ShareRecord>> {
  try {
    const j = JSON.parse(await fsp.readFile(STATE, "utf8"));
    return j && typeof j.models === "object" && j.models ? j.models : {};
  } catch {
    return {};
  }
}
async function writeShareState(models: Record<string, ShareRecord>): Promise<void> {
  await fsp.mkdir(path.dirname(STATE), { recursive: true });
  const tmp = `${STATE}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ models }, null, 1), "utf8");
  await fsp.rename(tmp, STATE).catch(() => fsp.unlink(tmp).catch(() => {}));
}

/**
 * Every machine's pass (scheduler instance only, rule 1; every 10 minutes, and soon after a key changes on the primary).
 * On the primary: give each LAN machine the model keys (GLM included; never Anthropic / OpenAI: `shareable`) and the web
 * front connection where its fingerprint differs (a baseline key only where the machine has none, see ShareRecord).
 * Elsewhere: give the primary each model key it has none for. A failure waits an hour per machine and
 * kind, so a machine that refuses (no edit access) isn't asked, or logged, every pass.
 */
export async function keySharingTick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const home = await keyHome();
    if (!home) return;
    const [{ readRemoteSessions }, { glmKey, glmFingerprint }, wf, { peerFetch }, { logRemote }, { readConfig }] = await Promise.all([
      import("./sessionShare"),
      import("./glm"),
      import("./webFront"),
      import("./peer"),
      import("./remoteLog"),
      import("./cluster"),
    ]);
    const [peers, key, front, cfg, reg] = await Promise.all([readRemoteSessions(), glmKey(), wf.readFront(), readConfig(), readRegistry()]);
    const shared = endpoints(reg.llms);
    const me = os.hostname();
    const myLabel = cfg.label || me;
    const glmFp = key ? glmFingerprint(key) : null;
    const send = async (p: { host: string; label?: string }, kind: "glm" | "front" | `model:${string}`, path: string, body: object, what: string) => {
      const label = p.label || p.host;
      const bk = `${p.host}|${kind}`;
      if ((backoff.get(bk) ?? 0) > Date.now()) return;
      const entry = { id: `keyhome-${kind}-${Date.now().toString(36)}-${p.host}`, dir: "out" as const, host: p.host, hostLabel: label, from: me, kind: kind === "front" ? ("web" as const) : ("setup" as const), via: "lan" as const, what };
      try {
        await peerFetch(p.host, path, { body, timeoutMs: 15_000, force: true });
        await logRemote({ ...entry, outcome: "accepted" }).catch(() => {});
      } catch (e) {
        backoff.set(bk, Date.now() + 60 * 60_000);
        await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message.slice(0, 200) }).catch(() => {});
      }
    };

    if (!home.isThis) {
      // a key the primary lacks goes up to it (it then passes it on)
      const hp = peers.find((p) => p.host.toLowerCase() === home.host.toLowerCase());
      if (hp?.via !== "lan" || !hp.keys) return;
      if (hp.keys.models) {
        // every model key the primary has no key for at all (a different key there wins: it is the primary's)
        for (const l of shared) if (!hp.keys.models[endpointId(l.baseUrl)]) await send(hp, `model:${endpointId(l.baseUrl)}`, "/peer/model-key", toShared(l), `Give the ${l.name} key to the primary machine`);
      } else if (key && hp.keys.glm === null) await send(hp, "glm", "/peer/glm-key", { key }, "Give the GLM Coding Plan key to the primary machine");
      return;
    }

    // only a relay key (this network's own), never a managed network's environment key,
    // and only while it works here (connected in the last minute): a stale key must not replace good ones
    const fs = await wf.readFrontState().catch(() => null);
    const frontOk = !!fs?.connected && Date.now() - fs.at < 60_000;
    const frontFp = frontOk && front.url && front.key && !/^mce_/.test(front.key) ? fp(`${front.url}|${front.key}`, "front") : null;
    const state = await readShareState();
    let stateChanged = false;
    for (const l of shared) {
      const id = endpointId(l.baseUrl);
      const cur = keyFp(l.apiKey);
      const rec = state[id];
      if (!rec) (state[id] = { fp: cur, baseline: true }), (stateChanged = true);
      else if (rec.fp !== cur) (state[id] = { fp: cur, baseline: false }), (stateChanged = true);
    }
    if (stateChanged) await writeShareState(state).catch(() => {});
    for (const p of peers) {
      if (p.via !== "lan" || !p.keys || p.host.toLowerCase() === me.toLowerCase()) continue;
      if (p.keys.models) {
        for (const l of shared) {
          const id = endpointId(l.baseUrl);
          const theirs = p.keys.models[id];
          if (theirs === keyFp(l.apiKey) || (theirs && state[id]?.baseline)) continue;
          await send(p, `model:${endpointId(l.baseUrl)}`, "/peer/model-key", toShared(l), `Copy the ${l.name} key (from the primary machine, ${myLabel})`);
        }
      } else if (key && glmFp && p.keys.glm !== glmFp) await send(p, "glm", "/peer/glm-key", { key }, `Copy the GLM Coding Plan key (from the primary machine, ${myLabel})`);
      if (frontFp && p.keys.front !== frontFp && !p.keys.frontOptOut) await send(p, "front", "/peer/web-front", { url: front.url, key: front.key }, `Connect this machine to the web front (from the primary machine, ${myLabel})`);
    }
  } finally {
    busy = false;
  }
}

/** A key changed here: on the primary, share it now rather than at the next pass. */
export function keyChanged(): void {
  void keyHome()
    .then((h) => {
      if (!h?.isThis) return;
      backoff.clear();
      setTimeout(() => void keySharingTick().catch(() => {}), 2_000);
    })
    .catch(() => {});
}
