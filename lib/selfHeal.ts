import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { vaultInfo } from "./vault";
import {
  addEntry,
  behindDue,
  behindVerdicts,
  cleanHealFile,
  cleanHealSettings,
  healAllowed,
  healSummary,
  mayTry,
  noteBehind,
  noteTold,
  noteTry,
  onedriveDue,
  onedriveVerdicts,
  outsideVerdict,
  ownSync,
  shouldTell,
  type HealEntry,
  type HealFile,
  type HealProblem,
  type HealSettings,
  type OwnSync,
  type VersionRow,
} from "./selfHealRules";

/**
 * Self-healing (rule 173). The MASTER's scheduler instance (rule 1) looks every two minutes for the problems it knows how
 * to fix and fixes them: a machine whose OneDrive is far behind gets its OneDrive restarted (on that machine, by that
 * machine: POST /peer/self-heal names the problem only), and a machine left on an older build than the master gets the
 * ordinary "update when back" wait (rule 88). The daily self-test (rule 167) uses the same OneDrive remedy before it tells
 * the owner anything. The master's own OneDrive is healed the same way (rule 235). Settings: vault Cluster/self-heal-settings.json (the page writes it); what was done: vault
 * Cluster/self-heal.json (only the master writes it). Pure rules: lib/selfHealRules.ts.
 */
const cluster = () => path.join(vaultInfo().base, "Cluster");
const SETTINGS_FILE = () => path.join(cluster(), "self-heal-settings.json");
const STATE_FILE = () => path.join(cluster(), "self-heal.json");

const readJson = (f: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};

/** OneDrive briefly refuses a rename onto a file it is syncing (rule 24). */
async function writeJson(target: string, v: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(v, null, 2), "utf8");
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, target);
      return;
    } catch (e) {
      if (i >= 6 || !/EPERM|EBUSY|EACCES/.test((e as Error).message)) {
        await fsp.unlink(tmp).catch(() => {});
        throw e;
      }
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
}

export const readHealSettings = (): HealSettings => cleanHealSettings(readJson(SETTINGS_FILE()));
export async function saveHealSettings(patch: unknown): Promise<HealSettings> {
  const next = cleanHealSettings({ ...readHealSettings(), ...(patch && typeof patch === "object" ? patch : {}) });
  await writeJson(SETTINGS_FILE(), next);
  return next;
}
export const readHeal = (): HealFile => cleanHealFile(readJson(STATE_FILE()), Date.now());

/** What the page and Health show. */
export function healView(): { settings: HealSettings; log: HealEntry[]; summary: { level: "ok" | "info" | "warn"; text: string } } {
  const settings = readHealSettings();
  const f = readHeal();
  return { settings, log: f.log.slice(-30).reverse(), summary: healSummary(settings, f, Date.now()) };
}

const G = globalThis as { __mcHeal?: { busy: boolean; last: number } };
const mem = (G.__mcHeal ??= { busy: false, last: 0 });

/** Write one line of what self-healing did (the master's scheduler instance, or the self-test on the master). */
export async function logHeal(e: Omit<HealEntry, "id" | "at"> & { at?: number }): Promise<void> {
  const f = readHeal();
  await writeJson(STATE_FILE(), addEntry(f, { ...e, at: e.at ?? Date.now() }, crypto.randomBytes(3).toString("hex")));
}

async function tellOwner(title: string, body: string): Promise<string[]> {
  const said: string[] = [];
  const push = await import("./push").then((m) => m.sendPush({ title, body, tag: "self-heal", url: "/selftest" })).catch(() => null);
  if (push?.sent) said.push(`${push.sent} phone${push.sent === 1 ? "" : "s"}`);
  const tg = await import("./telegram").then((m) => m.sendTelegram(`${title}\n${body}`, { pushed: true })).catch(() => false);
  if (tg) said.push("Telegram");
  return said;
}

/**
 * Restart OneDrive on a machine: this one directly, another through POST /peer/self-heal (it decides with its own
 * settings and its own 30-minute guard, and logs the request). Logged here as "out". Never throws.
 */
export async function restartOneDriveOn(host: string, label: string): Promise<{ ok: boolean; detail: string }> {
  const me = os.hostname();
  if (host === me) return (await import("./machineUpkeep")).restartOneDrive().catch((e: Error) => ({ ok: false, detail: e.message }));
  const { peerFetch } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  const cfg = await (await import("./cluster")).readConfig().catch(() => null);
  const id = `heal-${Date.now().toString(36)}`;
  let r: { ok: boolean; detail: string };
  try {
    r = await peerFetch<{ ok: boolean; detail: string }>(host, "/peer/self-heal", { method: "POST", body: { problem: "onedrive" }, timeoutMs: 120_000, force: true });
    r = { ok: r?.ok === true, detail: String(r?.detail ?? "") };
  } catch (e) {
    r = { ok: false, detail: (e as Error).message };
  }
  await logRemote({ id, dir: "out", host, hostLabel: label, from: me, fromLabel: cfg?.label || me, kind: "heal", what: "Restart OneDrive (self-healing)", outcome: r.ok ? "sent" : "failed", ...(r.ok ? {} : { reason: r.detail.slice(0, 200) }) }).catch(() => {});
  return r;
}

const shortC = (c?: string) => (c ?? "").slice(0, 7);

// ─── rule 235: the master's own OneDrive ───

const O = globalThis as { __mcHealOutside?: { at: number; behind: boolean | null; good: number } };
const outside = (O.__mcHealOutside ??= { at: 0, behind: null, good: 0 });
/** how often another machine is asked while nothing looks wrong */
const OUTSIDE_EVERY_MS = 6 * 60_000;
/** an answer is used this long when nobody can be asked again */
const OUTSIDE_KEEP_MS = 15 * 60_000;

/**
 * Do the other machines get this machine's files? Asked of up to three of them, the backup first, until one can tell
 * (`outsideVerdict`). Read only: their ordinary cluster status, over the LAN or the web front.
 */
async function seenBehind(nodes: { host: string; online?: boolean; syncStalled?: boolean; role?: string }[], me: string, watching: boolean): Promise<boolean> {
  const now = Date.now();
  if (watching || now - outside.at >= OUTSIDE_EVERY_MS) {
    outside.at = now;
    const { talosGet } = await import("./talos");
    const ask = nodes
      .filter((n) => n.host !== me && n.online && !n.syncStalled)
      .sort((a, b) => Number(b.role === "backup") - Number(a.role === "backup"))
      .slice(0, 3);
    for (const n of ask) {
      const v = await talosGet("/api/cluster", n.host, 60_000).then((r) => outsideVerdict(r, me, Date.now())).catch(() => null);
      if (v === null) continue;
      outside.behind = v;
      outside.good = Date.now();
      break;
    }
  }
  return outside.behind === true && Date.now() - outside.good < OUTSIDE_KEEP_MS;
}

/** Is this machine, the master, known to be behind right now? For the self-test: whose OneDrive to restart. */
export async function masterBehind(): Promise<boolean> {
  const st = await (await import("./cluster")).clusterStatus().catch(() => null);
  return !!st?.selfSyncStalled || readHeal().track.stalledSince[os.hostname()] !== undefined;
}

/**
 * What Health says about this machine's own OneDrive when it is the master and behind: what Daedalus is doing about it.
 * `here` = it looks stopped from this machine (nothing arrives); otherwise only self-healing's record says so (nothing
 * leaves: the others told it). Null when neither.
 */
export function ownSyncView(here: boolean): (OwnSync & { since?: number }) | null {
  const settings = readHealSettings();
  const f = readHeal();
  const me = os.hostname();
  const since = f.track.stalledSince[me];
  if (!here && (since === undefined || !healAllowed(settings, "onedrive"))) return null;
  return { ...ownSync(settings, f, me, Date.now()), ...(since !== undefined ? { since } : {}) };
}

/** The master's scheduler instance, every two minutes. */
export async function selfHealTick(): Promise<void> {
  if (mem.busy || Date.now() - mem.last < 2 * 60_000) return;
  mem.busy = true;
  mem.last = Date.now();
  try {
    const c = await import("./cluster");
    if (!(await c.isMasterNow().catch(() => false))) return;
    const { updateHoldsWork } = await import("./selfUpdate");
    if (updateHoldsWork()) return;
    const settings = readHealSettings();
    if (!settings.on) return;
    const st = await c.clusterStatus();
    const now = Date.now();
    const me = os.hostname();
    let f = readHeal();
    // A master whose own OneDrive stopped can't tell who else is behind (rule 56): it looks after its own only. Before
    // rule 235 it did nothing at all then, and nobody else restarts the master's: Legion7 stood still for hours.
    const blind = !!st.selfSyncStalled;
    const mine = blind || (healAllowed(settings, "onedrive") && (await seenBehind(st.nodes, me, f.track.stalledSince[me] !== undefined || f.track.checks[me] !== undefined)));
    const all = st.nodes.map((n) => ({ host: n.host, label: String((n as { label?: string }).label || n.host), online: n.online, syncStalled: n.host === me ? mine : n.syncStalled, self: n.host === me }));
    const labelOf = (h: string) => all.find((n) => n.host === h)?.label ?? h;
    const nodes = blind ? all.filter((n) => n.self) : all;
    const log = (e: Omit<HealEntry, "id" | "at">) => {
      f = addEntry(f, { ...e, at: Date.now() }, crypto.randomBytes(3).toString("hex"));
    };

    // OneDrive: judge earlier restarts, then restart where it is due
    if (healAllowed(settings, "onedrive")) {
      const v = onedriveVerdicts(nodes, f.track, now, blind ? me : undefined);
      f = { ...f, track: v.track };
      for (const h of v.healed) log({ host: h, label: labelOf(h), problem: "onedrive", action: "Checked after the restart", outcome: "healed", detail: "Its OneDrive caught up." });
      for (const h of v.notHealed) {
        log({ host: h, label: labelOf(h), problem: "onedrive", action: "Checked after the restart", outcome: "not-healed", detail: "Its OneDrive is still behind 30 minutes after the restart." });
        if (shouldTell(f.track, "onedrive", h, now)) {
          await tellOwner(`Daedalus: ${labelOf(h)}'s OneDrive is stuck`, `Self-healing restarted OneDrive on ${labelOf(h)} and it is still behind 30 minutes later, so ${h === me ? "what it writes isn't reaching your other machines" : "the vault isn't reaching that machine"}. Look at the OneDrive icon there (sign-in, a full disk, or a file it can't sync).`);
          f = { ...f, track: noteTold(f.track, "onedrive", h, now) };
        }
      }
      const d = onedriveDue(nodes, f.track, now);
      f = { ...f, track: d.track };
      for (const h of d.due) {
        const r = await restartOneDriveOn(h, labelOf(h));
        f = { ...f, track: noteTry(f.track, h, now) };
        const why = h !== me ? "Its heartbeat had stopped arriving through the vault for 20 minutes while it answered on the network." : blind ? "It is the main machine, and the other machines' files had stopped arriving here for 20 minutes while they answered." : "It is the main machine, and the other machines had got nothing new from it for 20 minutes.";
        log({ host: h, label: labelOf(h), problem: "onedrive", action: "Restarted OneDrive", outcome: r.ok ? "tried" : "refused", detail: r.ok ? why : r.detail });
      }
    } else f = { ...f, track: { ...f.track, stalledSince: {}, checks: {} } };

    // catch-up updates: only up to what the master itself has served for two hours (a blind master's list may be old)
    if (!blind && healAllowed(settings, "behind")) {
      const rows = await versionRows().catch(() => null);
      if (rows) {
        const v = behindVerdicts(rows.rows, f.track, now);
        f = { ...f, track: v.track };
        for (const h of v.healed) log({ host: h, label: labelOf(h), problem: "behind", action: "Checked the catch-up update", outcome: "healed", detail: `It runs ${shortC(rows.master.commit)} now, like the master.` });
        for (const h of v.notHealed) {
          log({ host: h, label: labelOf(h), problem: "behind", action: "Checked the catch-up update", outcome: "not-healed", detail: "It still runs an older build three hours after the update was asked for." });
          if (shouldTell(f.track, "behind", h, now)) {
            await tellOwner(`Daedalus: ${labelOf(h)} didn't update`, `Self-healing asked ${labelOf(h)} to take the version the master runs (${shortC(rows.master.commit)}), and three hours later it still runs an older one. Fleet → Versions shows why; update.cmd on that machine is the last resort.`);
            f = { ...f, track: noteTold(f.track, "behind", h, now) };
          }
        }
        const { addUpdateWait } = await import("./updateWaits");
        for (const r of behindDue(rows.rows, rows.master, f.track, now)) {
          try {
            await addUpdateWait(r.host, r.label, "Self-healing");
            f = { ...f, track: noteBehind(f.track, r.host, rows.master.commit!, now) };
            log({ host: r.host, label: r.label, problem: "behind", action: `Asked it to update to ${shortC(rows.master.commit)}`, outcome: "tried", detail: `It ran ${shortC(r.commit)}; the master has run ${shortC(rows.master.commit)} for over two hours.` });
          } catch (e) {
            log({ host: r.host, label: r.label, problem: "behind", action: "Asked it to update", outcome: "refused", detail: (e as Error).message });
          }
        }
      }
    }
    await writeJson(STATE_FILE(), f);
  } catch (e) {
    console.error(`[mission-control] self-healing: ${(e as Error).message}`);
  } finally {
    mem.busy = false;
  }
}

/** Every machine's build as Fleet → Versions sees it, and the master's own. */
async function versionRows(): Promise<{ rows: VersionRow[]; master: { commit?: string; current: boolean; servingSince?: number; rolloutHeld?: boolean } }> {
  const { callLocalApi } = await import("./talos");
  const v = (await callLocalApi("GET", "/api/hub/updates")) as {
    machines?: { host: string; label?: string; self?: boolean; online?: boolean; build?: { commit?: string }; compare?: { behind?: number; docsOnly?: boolean } | null; selfUpdate?: number; updatesAllowed?: boolean; job?: { status?: string } | null; waiting?: unknown; building?: boolean }[];
    rollout?: { state?: string } | null;
  };
  const ms = Array.isArray(v?.machines) ? v.machines : [];
  const me = ms.find((m) => m.self);
  const { runningSince } = await import("./selfUpdate");
  const rows: VersionRow[] = ms.map((m) => ({
    host: m.host,
    label: m.label || m.host,
    self: m.self,
    online: m.online,
    commit: m.build?.commit,
    docsOnly: m.compare?.docsOnly,
    canUpdate: !!m.selfUpdate && m.updatesAllowed !== false,
    updating: Boolean(m.job && ["queued", "sent", "running"].includes(String(m.job.status))) || Boolean(m.waiting) || Boolean(m.building),
  }));
  return {
    rows,
    master: { commit: me?.build?.commit, current: !!me?.compare && (me.compare.behind ?? 1) === 0, servingSince: runningSince() ?? undefined, rolloutHeld: v?.rollout?.state === "held" },
  };
}

/** For the self-test (rule 167 + 173): may it try a OneDrive restart on this machine now, and note it. */
export async function selfTestOneDrive(host: string, label: string): Promise<{ ok: boolean; detail: string }> {
  const settings = readHealSettings();
  if (!healAllowed(settings, "onedrive" as HealProblem)) return { ok: false, detail: "OneDrive restarts are switched off in self-healing." };
  let f = readHeal();
  const now = Date.now();
  if (!mayTry(f.track, host, now)) return { ok: false, detail: "OneDrive was restarted there recently; not again so soon." };
  const r = await restartOneDriveOn(host, label);
  f = { ...readHeal(), track: noteTry(readHeal().track, host, now) };
  // the self-test judges this restart itself: no second verdict from the tick
  const checks = { ...f.track.checks };
  delete checks[host];
  f = addEntry({ ...f, track: { ...f.track, checks } }, { at: now, host, label, problem: "onedrive", action: "Restarted OneDrive (the daily self-test failed there)", outcome: r.ok ? "tried" : "refused", detail: r.ok ? "Today's self-test note hadn't reached it." : r.detail }, crypto.randomBytes(3).toString("hex"));
  await writeJson(STATE_FILE(), f);
  return r;
}
