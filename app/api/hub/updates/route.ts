import os from "os";
import { clusterStatus } from "@/lib/cluster";
import { productName } from "@/lib/netSettings";
import { listJobs, startJob, type SessionJob } from "@/lib/sessionActions";
import { readRemoteSessions, readShareSettings, shareNow, writeShareSettings } from "@/lib/sessionShare";
import { buildInfo, compareToOrigin, diskBuild, originInfo, readUpdateStatus, SELF_UPDATE, updateBlockers, type BuildInfo } from "@/lib/selfUpdate";
import { damageForSummary } from "@/lib/buildRepair";
import { addUpdateWait, cancelUpdateWait, listUpdateWaits } from "@/lib/updateWaits";
import { readAutoSettings, readAutoState, setAutoUpdate } from "@/lib/autoUpdate";
import { autoLine } from "@/lib/autoUpdateRules";
import { cancelRollout, continueRollout, readRollout, rolloutFailures, startRollout } from "@/lib/rollout";
import { rolloutText } from "@/lib/rolloutRules";
import { updateAllSaid } from "@/lib/updateAllRules";
import { updatedAnyway } from "@/lib/versionRules";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const slimJob = (j?: SessionJob) =>
  j && {
    id: j.id,
    status: j.status,
    reply: j.reply,
    error: j.error,
    createdAt: j.createdAt,
    finishedAt: j.finishedAt,
    steps: j.progress?.steps ?? [],
    requestedByLabel: j.requestedByLabel,
    via: j.via,
    startedAt: j.startedAt,
  };

async function view(fetch = false) {
  const [st, files, settings, jobs, origin, waits] = await Promise.all([
    clusterStatus().catch(() => null),
    readRemoteSessions().catch(() => []),
    readShareSettings(),
    listJobs(),
    originInfo(fetch).catch(() => null),
    listUpdateWaits().catch(() => []),
  ]);
  const me = os.hostname();
  const updates = jobs.filter((j) => j.mode === "update").sort((a, b) => b.createdAt - a.createdAt);
  const self = buildInfo();
  const disk = diskBuild();
  const now = Date.now();

  const rows: {
    host: string;
    label: string;
    self: boolean;
    online: boolean;
    via?: "lan" | "vault";
    publishedAt?: number;
    build?: BuildInfo;
    /** rule 127 */
    buildDamaged?: { since: number; note?: string };
    selfUpdate?: number;
    updatesAllowed?: boolean;
    acceptsReplies?: string;
    /** when it was last heard from (an offline machine says how long ago) */
    lastSeen?: number;
  }[] = [{ host: me, label: st?.config.enabled ? st.config.label || me : me, self: true, online: true, build: self ?? undefined, buildDamaged: damageForSummary(), selfUpdate: SELF_UPDATE, updatesAllowed: settings.remoteUpdates }];
  const online = new Map((st?.nodes ?? []).map((n) => [n.host.toLowerCase(), n.online]));
  const seen = new Map((st?.nodes ?? []).map((n) => [n.host.toLowerCase(), n.ts]));
  for (const f of files) {
    rows.push({
      host: f.host,
      label: f.label || f.host,
      self: false,
      online: f.via === "lan" || (online.get(f.host.toLowerCase()) ?? now - f.publishedAt < 2 * 60 * 60_000),
      via: f.via === "lan" ? "lan" : "vault",
      publishedAt: f.publishedAt,
      build: f.build,
      buildDamaged: f.buildDamaged,
      selfUpdate: f.selfUpdate,
      updatesAllowed: f.updatesAllowed,
      acceptsReplies: f.acceptsReplies ?? "off",
      lastSeen: Math.max(seen.get(f.host.toLowerCase()) ?? 0, f.publishedAt ?? 0) || undefined,
    });
  }
  // machines in the group that don't publish sessions at all (sharing off, or very old code)
  for (const n of st?.nodes ?? []) {
    if (!n.self && !rows.some((r) => r.host.toLowerCase() === n.host.toLowerCase())) rows.push({ host: n.host, label: n.label, self: false, online: n.online, lastSeen: n.ts || undefined });
  }

  const machines = await Promise.all(
    rows.map(async (r) => {
      const compare = await compareToOrigin(r.build?.commit, origin).catch(() => null);
      const job = slimJob(updates.find((j) => j.host === r.host && (r.self || !j.requestedBy)));
      const anyway = updatedAnyway(job, r.build, compare?.behind);
      return {
      ...r,
      compare,
      job: job && anyway ? { ...job, settled: anyway } : job,
      // "Update when it's back on" (lib/updateWaits.ts)
      waiting: (() => {
        const w = waits.find((x) => x.host === r.host);
        return w ? { at: w.at, byLabel: w.byLabel, sent: Boolean(w.jobId), lastError: w.lastError } : undefined;
      })(),
      };
    }),
  );
  // rule 128: the staged rollout started here (a finished one is shown for a day)
  const ro = readRollout();
  const roShown = ro && ro.state !== "cancelled" && (ro.state !== "done" || now - ro.at < 86_400_000) ? ro : null;
  const loadOf = new Map((st?.nodes ?? []).map((n) => [n.host.toLowerCase(), n.load]));
  // a build it is visibly running (its heartbeat's busiest programs): an older version can mark a live build failed
  const buildingOf = new Set((st?.nodes ?? []).filter((n) => (n.load?.cpuTop ?? []).some((p) => p.name === "Daedalus build")).map((n) => n.host.toLowerCase()));
  return {
    product: productName(),
    origin,
    machines: machines.map((m) => ({ ...m, memGb: loadOf.get(m.host.toLowerCase())?.memTotalGb ?? undefined, cpu: loadOf.get(m.host.toLowerCase())?.cpu ?? undefined, building: buildingOf.has(m.host.toLowerCase()) || undefined })),
    rollout: roShown ? { state: roShown.state, commit: roShown.commit, text: rolloutText(roShown, roShown.state === "done" ? await rolloutFailures(roShown, machines.filter((m) => m.build?.commit === roShown.commit).map((m) => m.host)) : []), test: roShown.test?.host, rest: roShown.rest.map((m) => m.host) } : null,
    auto: ((s) => ({ on: s.on, line: autoLine(s, readAutoState(), now) }))(readAutoSettings()),
    self: {
      host: me,
      remoteUpdates: settings.remoteUpdates,
      remoteReplies: settings.remoteReplies,
      // built but not restarted yet (a hand build, or an update that is restarting)
      pendingRestart: Boolean(self && disk && disk.commit !== self.commit),
      blockers: await updateBlockers().catch(() => []),
      lastStatus: readUpdateStatus(),
    },
  };
}

/** GET [?fetch=1] → every machine's build, how far behind GitHub it is, and its latest update. */
export async function GET(req: Request) {
  try {
    return Response.json(await view(new URL(req.url).searchParams.get("fetch") === "1"));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * { action: "update", host }      update that machine (this one included) once nothing runs there
 * { action: "update-when-back", host }  a machine that is OFF: update it by itself when it is on again (it is
 *                                 sent an ordinary update then; waits up to 30 days; a machine that is on is
 *                                 simply updated now)
 * { action: "cancel-wait", host } stop waiting for that machine
 * { action: "stop-update", host } stop that machine's update while it builds (or waits for a build from another
 *                                 machine); it keeps the version it runs and repairs a part-written build itself
 * { action: "update-all" }       rule 128: a staged rollout: the biggest machine that is behind first, the rest once it
 *                                 serves GitHub's commit; held when it fails. `said` = what it started, or why nothing
 *                                 (rule 217); the owner is told when it ends, and a waiting card for the same thing closes
 *                                 (`auto`: the network starts it itself, rule 218)
 * { action: "auto", value }       rule 218: this network installs releases by itself, or waits for Update all
 * { action: "rollout-continue" }  a held rollout: send it to the rest anyway
 * { action: "rollout-cancel" }    stop the rollout (updates already sent carry on)
 * { action: "allow", value }      this machine's "Updates from my other machines"
 * { action: "fetch" }             look at GitHub now
 */
export async function POST(req: Request) {
  let b: { action?: string; host?: string; value?: unknown; auto?: unknown };
  try {
    b = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    if (b.action === "update") {
      if (!b.host || !/^[\w.-]{1,80}$/.test(b.host)) return Response.json({ error: "bad host" }, { status: 400 });
      const job = await startJob({ mode: "update", host: b.host });
      return Response.json({ job: slimJob(job), ...(await view()) });
    }
    if (b.action === "update-when-back") {
      if (!b.host || !/^[\w.-]{1,80}$/.test(b.host)) return Response.json({ error: "bad host" }, { status: 400 });
      const v = await view();
      const m = v.machines.find((x) => x.host === b.host);
      if (!m) return Response.json({ error: "No machine of that name is in this network." }, { status: 400 });
      if (m.self || m.online) {
        // it is on: no reason to wait
        const job = await startJob({ mode: "update", host: m.host });
        return Response.json({ job: slimJob(job), ...(await view()) });
      }
      if (!m.selfUpdate) return Response.json({ error: `${m.label} runs an older ${productName()} that can't be updated from another machine. Run update.cmd there once.` }, { status: 400 });
      const me = v.machines.find((x) => x.self);
      await addUpdateWait(m.host, m.label, me?.label ?? os.hostname());
      return Response.json(await view());
    }
    if (b.action === "stop-update") {
      if (!b.host || !/^[\w.-]{1,80}$/.test(b.host)) return Response.json({ error: "bad host" }, { status: 400 });
      const v = await view();
      const m = v.machines.find((x) => x.host === b.host);
      if (!m) return Response.json({ error: "No machine of that name is in this network." }, { status: 400 });
      if (!m.self && (m.selfUpdate ?? 0) < 2) return Response.json({ error: `${m.label} runs an older ${productName()} that can't stop an update when asked. It ends by itself.` }, { status: 400 });
      const live = m.job && m.job.status === "running" ? m.job : null;
      if (!live) return Response.json({ error: `No update is running on ${m.label}.` }, { status: 400 });
      const stop = await startJob({ mode: "stop", jobId: live.id });
      return Response.json({ job: slimJob(stop), ...(await view()) });
    }
    if (b.action === "cancel-wait") {
      if (!b.host || !/^[\w.-]{1,80}$/.test(b.host)) return Response.json({ error: "bad host" }, { status: 400 });
      await cancelUpdateWait(b.host);
      return Response.json(await view());
    }
    if (b.action === "allow" && typeof b.value === "boolean") {
      await writeShareSettings({ remoteUpdates: b.value });
      void shareNow().catch(() => {}); // the others learn it from this machine's summary
      return Response.json(await view());
    }
    if (b.action === "auto" && typeof b.value === "boolean") {
      const v = await view();
      await setAutoUpdate(b.value, v.machines.find((x) => x.self)?.label ?? os.hostname());
      return Response.json({ ...v, auto: { on: b.value, line: autoLine(readAutoSettings(), readAutoState(), Date.now()) } });
    }
    if (b.action === "update-all") {
      const v = await view(true);
      if (!v.origin?.commit) return Response.json({ error: "GitHub's newest version isn't known here yet: press Check GitHub." }, { status: 400 });
      const me = v.machines.find((x) => x.self);
      const machines = v.machines.map((m) => ({ ...m, commit: m.build?.commit, updating: Boolean(m.job && ["queued", "sent", "running"].includes(m.job.status)) || Boolean(m.waiting && !m.online) || Boolean(m.building) }));
      const r = await startRollout(machines, v.origin.commit, me?.label ?? os.hostname(), b.auto === true);
      if (r.sent) await import("@/lib/talos").then((m) => m.overtakeCards("/api/hub/updates", "update-all", b.auto === true ? "The network started the update by itself." : "Update all was started by hand.")).catch(() => {});
      const after = await view();
      return Response.json({ sent: r.sent, said: updateAllSaid(v, r.sent, after), ...after });
    }
    if (b.action === "rollout-continue") {
      await continueRollout();
      return Response.json(await view());
    }
    if (b.action === "rollout-cancel") {
      await cancelRollout();
      return Response.json(await view());
    }
    if (b.action === "fetch") return Response.json(await view(true));
    return Response.json({ error: "unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
