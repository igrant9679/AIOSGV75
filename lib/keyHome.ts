import crypto from "crypto";
import os from "os";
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

/** What this machine tells the others about its shared keys: fingerprints only, never a key. */
export interface KeyFingerprints {
  glm: string | null;
  front: string | null;
  /** the owner disconnected this machine from the web front on purpose: the primary leaves it disconnected */
  frontOptOut: boolean;
}

export async function keyFingerprints(): Promise<KeyFingerprints> {
  const [{ glmKey, glmFingerprint }, { readFront }] = await Promise.all([import("./glm"), import("./webFront")]);
  const [g, f] = await Promise.all([glmKey().catch(() => null), readFront().catch(() => null)]);
  return { glm: g ? glmFingerprint(g) : null, front: f?.url && f.key ? fp(`${f.url}|${f.key}`, "front") : null, frontOptOut: Boolean(f?.optOut) };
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

const backoff = new Map<string, number>();
let busy = false;

/**
 * Every machine's pass (scheduler instance only, rule 1; every 10 minutes, and soon after a key changes on the primary).
 * On the primary: give each LAN machine the GLM key and the web front connection if its fingerprint differs.
 * Elsewhere: give the primary this machine's GLM key if the primary has none. A failure waits an hour per machine and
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
    const [peers, key, front, cfg] = await Promise.all([readRemoteSessions(), glmKey(), wf.readFront(), readConfig()]);
    const me = os.hostname();
    const myLabel = cfg.label || me;
    const glmFp = key ? glmFingerprint(key) : null;
    const send = async (p: { host: string; label?: string }, kind: "glm" | "front", path: string, body: object, what: string) => {
      const label = p.label || p.host;
      const bk = `${p.host}|${kind}`;
      if ((backoff.get(bk) ?? 0) > Date.now()) return;
      const entry = { id: `keyhome-${kind}-${Date.now().toString(36)}-${p.host}`, dir: "out" as const, host: p.host, hostLabel: label, from: me, kind: kind === "glm" ? ("setup" as const) : ("web" as const), via: "lan" as const, what };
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
      if (key && hp?.via === "lan" && hp.keys && hp.keys.glm === null) await send(hp, "glm", "/peer/glm-key", { key }, "Give the GLM Coding Plan key to the primary machine");
      return;
    }

    // only a relay key (this network's own), never a managed network's environment key,
    // and only while it works here (connected in the last minute): a stale key must not replace good ones
    const fs = await wf.readFrontState().catch(() => null);
    const frontOk = !!fs?.connected && Date.now() - fs.at < 60_000;
    const frontFp = frontOk && front.url && front.key && !/^mce_/.test(front.key) ? fp(`${front.url}|${front.key}`, "front") : null;
    for (const p of peers) {
      if (p.via !== "lan" || !p.keys || p.host.toLowerCase() === me.toLowerCase()) continue;
      if (key && glmFp && p.keys.glm !== glmFp) await send(p, "glm", "/peer/glm-key", { key }, `Copy the GLM Coding Plan key (from the primary machine, ${myLabel})`);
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
