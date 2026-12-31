import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import type http from "http";
import os from "os";
import path from "path";
import { FULL_COMMIT_RE, KEEP_ON_SWAP, PACK_EXCLUDE, QUICK_STALL_MS, QUICK_TAKE_MS, WAIT_FOR_PEER_MS, giveProblem, lookText, ownChanges, packProblem, peerOrder, takesBuilds, tookText, type BuildPeer } from "./buildShareRules";
import { buildInfo, diskBuild, readUpdateStatus } from "./selfUpdate";
import { renameOver, replaceFile } from "./safeWrite";

/**
 * Rules 124 and 240: give and take finished builds over the LAN (the rules and the why: lib/buildShareRules.ts).
 *
 * Giving (a big machine, peer endpoint GET /peer/build-pack?commit=): only the build this machine serves, never while it
 * is updating; packed once per commit with Windows' own tar into data/build-share/<commit>.tgz (12 s, 116 MB on
 * Raider18), below normal priority, and streamed with its SHA-256 and size.
 * Taking (mid-update, asked by scripts/self-update.ps1 through POST /api/build-take): find a big machine that serves the
 * new commit (a small machine also waits for one that is updating), download over the LAN only (never through the
 * web front), check the hash, unpack beside .next, check the stamp, then put it in place keeping .next/cache. Anything
 * that goes wrong returns ok:false and the update builds here as before.
 */

const REPO = process.cwd();
const NEXT = path.join(REPO, ".next");
const SHARE = path.join(REPO, "data", "build-share");
const INCOMING = path.join(REPO, ".next-incoming");
const TAR = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
const me = () => os.hostname();
const memGb = () => os.totalmem() / 1024 ** 3;

function updatingHere(): boolean {
  const u = readUpdateStatus();
  return u?.state === "running" && Date.now() - (u.at ?? 0) < 2 * 3600e3;
}

/** What /peer/build-has answers: what this machine serves and whether it could give it. */
export function buildHas(): { host: string; serving?: string; disk?: string; updating: boolean; memGb: number; changed?: boolean; platform?: string } {
  return { host: me(), serving: buildInfo()?.commit, disk: diskBuild()?.commit, updating: updatingHere(), memGb: Math.round(memGb()), changed: ownChanges(diskBuild()).length > 0, platform: process.platform };
}

function run(exe: string, args: string[], cwd: string, low = true): Promise<number> {
  return new Promise((resolve) => {
    const c = spawn(exe, args, { cwd, windowsHide: true, stdio: "ignore" });
    if (low && c.pid) {
      try {
        os.setPriority(c.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* it still runs */
      }
    }
    c.on("error", () => resolve(-1));
    c.on("close", (code) => resolve(code ?? -1));
  });
}

async function sha256(file: string): Promise<string> {
  const h = crypto.createHash("sha256");
  for await (const c of fs.createReadStream(file)) h.update(c as Buffer);
  return h.digest("hex");
}

interface Pack {
  file: string;
  size: number;
  sha: string;
}
const packing = globalThis as { __mcPacking?: Map<string, Promise<Pack>> };

/** The pack of this machine's build of `commit`, made once. */
export function packBuild(commit: string): Promise<Pack> {
  if (!FULL_COMMIT_RE.test(commit)) return Promise.reject(Object.assign(new Error("bad commit"), { status: 400 }));
  const why = giveProblem({ running: buildInfo()?.commit, disk: diskBuild()?.commit, updating: updatingHere(), changed: ownChanges(diskBuild()) }, commit);
  if (why) return Promise.reject(Object.assign(new Error(`This machine can't give that build: ${why}.`), { status: 409 }));
  const m = (packing.__mcPacking ??= new Map());
  const had = m.get(commit);
  if (had) return had;
  const p = (async () => {
    const file = path.join(SHARE, `${commit}.tgz`);
    const meta = `${file}.json`;
    try {
      const j = JSON.parse(await fsp.readFile(meta, "utf8")) as Pack;
      const st = await fsp.stat(file);
      if (st.size === j.size) return { file, size: j.size, sha: j.sha };
    } catch {
      /* make it */
    }
    await fsp.mkdir(SHARE, { recursive: true });
    // one pack at a time on disk: the previous commit's goes
    for (const f of await fsp.readdir(SHARE)) if (!f.startsWith(commit)) await fsp.rm(path.join(SHARE, f), { force: true }).catch(() => {});
    const tmp = `${file}.${process.pid}.tmp`;
    const code = await run(TAR, ["-czf", tmp, "-C", NEXT, ...PACK_EXCLUDE.flatMap((x) => ["--exclude", `./${x}`]), "."], REPO);
    if (code !== 0) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw new Error(`packing the build failed (tar exit ${code})`);
    }
    // the build must not have changed under the packer
    if (diskBuild()?.commit !== commit) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw Object.assign(new Error("the build changed while it was packed"), { status: 409 });
    }
    await renameOver(tmp, file);
    const pack = { file, size: (await fsp.stat(file)).size, sha: await sha256(file) };
    await replaceFile(meta, JSON.stringify({ size: pack.size, sha: pack.sha, commit, at: Date.now() }));
    return pack;
  })();
  m.set(commit, p);
  p.catch(() => {}).finally(() => m.delete(commit));
  return p;
}

/** Peer endpoint GET /peer/build-pack?commit= : the pack, streamed (called after the peer key was checked). */
export async function servePack(q: URLSearchParams, res: http.ServerResponse, from: string): Promise<void> {
  const commit = q.get("commit") ?? "";
  const { logRemote } = await import("./remoteLog");
  // the taker's id when it sent one (rule 138: both ends' records match), else our own
  const rid = q.get("rid") ?? "";
  const id = BUILD_RID_RE.test(rid) && rid.startsWith(`build-${commit.slice(0, 7)}-`) ? rid : `build-${commit.slice(0, 7)}-${Date.now().toString(36)}`;
  const entry = { id, dir: "in" as const, host: me(), from, kind: "update" as const, via: "lan" as const, what: `give the build of ${commit.slice(0, 7)}` };
  let pack: Pack;
  try {
    pack = await packBuild(commit);
  } catch (e) {
    await logRemote({ ...entry, outcome: "refused", reason: (e as Error).message });
    res.writeHead((e as { status?: number }).status ?? 500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: (e as Error).message }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/gzip", "Content-Length": String(pack.size), "x-mc-sha256": pack.sha, "x-mc-commit": commit });
  const s = fs.createReadStream(pack.file);
  s.pipe(res);
  await new Promise<void>((r) => {
    res.on("close", () => r());
    s.on("error", () => {
      res.destroy();
      r();
    });
  });
  await logRemote({ ...entry, outcome: res.writableFinished ? "accepted" : "refused", reason: res.writableFinished ? undefined : "the download was cut off" });
}

export interface TakeResult {
  ok: boolean;
  /** a line for the update's steps */
  said: string;
  from?: string;
  bytes?: number;
  ms?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ask every other online machine what it serves (LAN only, a few seconds each). */
async function askPeers(): Promise<BuildPeer[]> {
  const { clusterStatus } = await import("./cluster");
  const { peerFetch } = await import("./peer");
  const st = await clusterStatus().catch(() => null);
  const others = (st?.nodes ?? []).filter((n) => !n.self && n.online);
  return Promise.all(
    others.map(async (n): Promise<BuildPeer> => {
      const base: BuildPeer = { host: n.host, label: n.label || n.host, online: true, memGb: n.load?.memTotalGb };
      try {
        const r = await peerFetch<ReturnType<typeof buildHas>>(n.host, "/peer/build-has", { timeoutMs: 6_000, force: true, lanOnly: true });
        return { ...base, reached: true, serving: r.serving, updating: !!r.updating, memGb: r.memGb ?? base.memGb, changed: r.changed === true, platform: r.platform };
      } catch {
        return { ...base, reached: false };
      }
    }),
  );
}

async function exists(p: string) {
  return fsp.stat(p).then(() => true, () => false);
}

const BUILD_RID_RE = /^build-[0-9a-f]{7}-[a-z0-9]{6,12}$/;

/** Download, check, unpack and put in place. Throws with the reason. */
async function takeFrom(peer: BuildPeer, commit: string, limits: { stallMs: number; maxMs: number }): Promise<{ bytes: number }> {
  const { peerDownload } = await import("./peer");
  const { logRemote } = await import("./remoteLog");
  await fsp.mkdir(SHARE, { recursive: true });
  const file = path.join(SHARE, `taken-${commit}.tgz`);
  // the taking side's record of asking (rule 138): the giver logs the same id as "in"
  const rid = `build-${commit.slice(0, 7)}-${Date.now().toString(36)}`;
  const out = { id: rid, dir: "out" as const, host: peer.host, hostLabel: peer.label, from: me(), kind: "update" as const, via: "lan" as const, what: `give the build of ${commit.slice(0, 7)}` };
  try {
    const got = await peerDownload(peer.host, `/peer/build-pack?commit=${commit}&rid=${rid}`, file, limits).catch(async (e) => {
      await logRemote({ ...out, outcome: "refused", reason: (e as Error).message }).catch(() => {});
      throw e;
    });
    await logRemote({ ...out, outcome: "accepted" }).catch(() => {});
    const { bytes, sha } = got;
    if ((await sha256(file)) !== sha) throw new Error("the download doesn't match its checksum");
    await fsp.rm(INCOMING, { recursive: true, force: true });
    await fsp.mkdir(INCOMING, { recursive: true });
    const code = await run(TAR, ["-xzf", file, "-C", INCOMING], REPO);
    if (code !== 0) throw new Error(`unpacking failed (tar exit ${code})`);
    const stamp = JSON.parse(await fsp.readFile(path.join(INCOMING, "mc-build.json"), "utf8").catch(() => "null")) as { commit?: string; dirty?: boolean; dirtyFiles?: string[]; dirtyCount?: number } | null;
    const bad = packProblem(stamp, commit, {
      buildId: await exists(path.join(INCOMING, "BUILD_ID")),
      server: await exists(path.join(INCOMING, "server", "app")),
      static: await exists(path.join(INCOMING, "static")),
    });
    if (bad) throw new Error(`the build that came is wrong: ${bad}`);
    // in place: everything but the build cache and the dev server's files goes, then the new parts move in.
    // The stamp goes first and comes last, so a cut-off swap never reads as the new build (the update then builds here).
    await fsp.rm(path.join(NEXT, "mc-build.json"), { force: true });
    await fsp.mkdir(NEXT, { recursive: true });
    for (const f of await fsp.readdir(NEXT)) if (!KEEP_ON_SWAP.includes(f)) await fsp.rm(path.join(NEXT, f), { recursive: true, force: true });
    for (const f of await fsp.readdir(INCOMING)) if (f !== "mc-build.json") await fsp.rename(path.join(INCOMING, f), path.join(NEXT, f));
    await fsp.rename(path.join(INCOMING, "mc-build.json"), path.join(NEXT, "mc-build.json"));
    // rule 239: a machine that takes its builds never runs scripts/trim-build-cache.mjs, which clears what Turbopack left
    if (process.env.MC_BUILD_BUNDLER?.trim().toLowerCase() !== "turbopack") await fsp.rm(path.join(NEXT, "cache", "turbopack"), { recursive: true, force: true }).catch(() => {});
    return { bytes };
  } finally {
    await fsp.rm(INCOMING, { recursive: true, force: true }).catch(() => {});
    await fsp.rm(file, { force: true }).catch(() => {});
  }
}

/**
 * Mid-update on this machine: take the build of `commit` from another machine. ok:false (with why) means "build it
 * here". Only the update that is running here may ask (its job id), so nothing else can swap the build under the server.
 * `check` answers at once: whether it takes one (a big machine only when one is ready now), the line to show (`step`),
 * and whether a build of its own gets the small machines' time limit (`limit`).
 */
export async function takeBuild(commit: string, jobId: string, check = false): Promise<TakeResult & { take?: boolean; limit?: boolean; step?: string }> {
  if (!FULL_COMMIT_RE.test(commit)) return { ok: false, said: "bad commit" };
  const u = readUpdateStatus();
  if (!jobId || u?.state !== "running" || u.jobId !== jobId) return { ok: false, said: "only the update running on this machine can ask for a build" };
  const { readShareSettings } = await import("./sessionShare");
  const t = takesBuilds(memGb(), process.env.MC_PEER_BUILD, (await readShareSettings().catch(() => null))?.remoteReplies === "edit");
  if (!t.take) return { ok: false, take: false, limit: false, said: `Building here (${t.why})` };
  if (check) {
    // a big machine looks now, so the update of the first machine doesn't show a search that can't find anything
    const from = t.waits ? undefined : peerOrder(await askPeers(), commit, process.platform).ready[0]?.label;
    if (!t.waits && !from) return { ok: false, take: false, limit: false, said: "Building here (no other machine has it ready)" };
    return { ok: false, take: true, limit: t.waits, said: t.why, step: lookText(commit, t, from) };
  }
  const until = Date.now() + (t.waits ? WAIT_FOR_PEER_MS : QUICK_TAKE_MS);
  const tried = new Set<string>();
  const why: string[] = [];
  while (Date.now() < until) {
    const { ready, coming } = peerOrder(await askPeers(), commit, process.platform);
    const next = ready.find((p) => !tried.has(p.host));
    if (next) {
      tried.add(next.host);
      const t0 = Date.now();
      try {
        const { bytes } = await takeFrom(next, commit, t.waits ? { stallMs: 3 * 60_000, maxMs: 60 * 60_000 } : { stallMs: QUICK_STALL_MS, maxMs: Math.max(1000, until - t0) });
        return { ok: true, said: tookText(next.label, bytes, Date.now() - t0), from: next.host, bytes, ms: Date.now() - t0 };
      } catch (e) {
        why.push(`${next.label}: ${(e as Error).message}`);
        continue;
      }
    }
    if (!t.waits || !coming.length) break; // nobody has it and nobody is on the way; a big machine doesn't wait
    await sleep(30_000);
  }
  return { ok: false, said: `No other machine could give the build${why.length ? ` (${why.join("; ")})` : " (none serves it yet)"}, so it is built here` };
}
