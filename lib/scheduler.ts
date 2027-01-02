import { checkDueSchedules } from "./schedules";
import { checkWatchers } from "./watchers";
import { nudgeStaleApprovals } from "./attention";
import { maybeRescan } from "./youtubeWatch";
import { syncExecuting } from "./pipeline";
import { ensureScaffold } from "./vault";
import { chatLlms, readRegistry } from "./registry";
import { clusterTick, readConfig } from "./cluster";
import os from "os";
import path from "path";
import { maybeRefreshProfile } from "./userProfile";
import { syncApprovedMissions } from "./approvals";
import { maybeRunHealth } from "./health";
import { maybeShare } from "./sessionShare";
import { bridgeTick } from "./bridge";
import { sessionJobsTick } from "./sessionActions";
import { teamTick } from "./team";
import { githubDailyTick, sourcesTick } from "./githubReport";
import { workTick } from "./repoTasks";
import { levelupTick } from "./levelup";
import { borrowGithubReport } from "./workHome";
import { fleetAgentsTick } from "./fleetAgents";
import { talosNotifyTick } from "./talosNotify";
import { failoverTick } from "./telegramFailover";
import { vaultBackupTick } from "./vaultBackup";
import { environmentsTick, peekTick } from "./environments";
import { startPeerServer } from "./peer";
import { alertsTick, drainSpool, maintainHooks } from "./sessionEvents";
import { publishLive } from "./fleetLive";
import { maybeDailySummary } from "./dailySummary";
import { sessionsSnapshot } from "./sessions";
import { mergeRemoteSessions } from "./sessionShare";
import { maybeWeeklyRollup } from "./rollup";
import { runsTick } from "./runs";
import { markSchedulerInstance, recordRunningBuild, updateHoldsWork } from "./selfUpdate";
import { MEM_FULL, MEM_WARN, memPressure, sampleLoad } from "./machineLoad";
import { runHealthChecks } from "./health";
import { isPaused } from "./fleetPause";
import { publishSetup } from "./machineSetup";
import { maybePublishLog } from "./remoteLog";

async function refreshScaffold(): Promise<void> {
  const reg = await readRegistry().catch(() => null);
  const agents = reg
    ? [...chatLlms(reg).map((l) => ({ id: l.id, tagline: `${l.provider} · ${l.model}` })), ...reg.commandAgents.map((a) => ({ id: a.id, tagline: a.tagline }))]
    : [];
  await ensureScaffold(agents).catch(() => {});
}

/**
 * Background tick that fires due schedules. Started once per server process
 * from instrumentation.ts (both `next dev` and `next start`).
 */
let started = false;

export function startScheduler(): void {
  if (started) return;
  started = true;
  console.log("[mission-control] schedule tick armed (30s interval)");
  // Which build this process serves (Fleet → Versions), and: updates start from this instance only.
  recordRunningBuild();
  markSchedulerInstance();
  // The hosted web front (rule 55): this machine calls out to it; nothing listens for it here.
  void import("./webFront").then((m) => m.startWebFront()).catch(() => {});
  // Health checks run on EVERY machine (a signed-out CLI on a backup node
  // matters the moment it becomes master). Throttled to every 10 min inside.
  setInterval(() => void maybeRunHealth().catch(() => {}), 60_000);
  // Session summaries, conversation digests and tool memory → the vault, for
  // the rest of the machine group (every machine; throttled to 5 min inside).
  setInterval(() => void maybeShare().catch(() => {}), 60_000);
  // Web chats: a ChatGPT / Claude.ai data export left in Downloads is imported and distilled by itself (every 30 min inside)
  setInterval(() => void import("./llmImport").then((m) => m.autoImportTick()).catch((e: Error) => console.error(`[mission-control] chat import: ${e.message}`)), 5 * 60_000);
  // Living project pages (rule 67): the master revises one page per 10 minutes from the session notes
  setInterval(() => void import("./projectPages").then((m) => m.projectPagesTick()).catch((e: Error) => console.error(`[mission-control] project pages: ${e.message}`)), 60_000);
  // Transcript word index (rule 67): this machine's full threads, so a search reaches every session (local only)
  setInterval(() => void import("./transcriptIndex").then((m) => m.transcriptIndexTick()).catch(() => {}), 60_000);
  // Meaning search (rule 67): this machine's vector index of the vault's passages, with a local embedding model
  setInterval(() => void import("./semanticIndex").then((m) => m.semanticTick()).catch(() => {}), 60_000);
  // Session notes (rule 66): a short note of each quiet session, one at a time, capped per day (every 2 min inside)
  setInterval(() => void import("./sessionIndex").then((m) => m.notesTick()).catch((e: Error) => console.error(`[mission-control] session notes: ${e.message}`)), 60_000);
  // Each machine's AI-tool setup (MCP servers, skills, plugins, CLI versions) → the vault for
  // Fleet → Setup (every 15 minutes inside; names and versions only, never settings or keys).
  setInterval(() => void publishSetup().catch(() => {}), 60_000);
  // The remote-action log (what other machines asked of this one, and what it asked of them) →
  // the vault for Fleet → Remote actions (when it changed, at most every 10 minutes inside).
  setInterval(() => void readConfig().then((c) => maybePublishLog(c.label || os.hostname())).catch(() => {}), 60_000);
  // Rule 113: the phone notifications and Telegram messages this machine sent → the vault (within 2 minutes)
  setInterval(() => void readConfig().then((c) => import("./notifyLog").then((m) => m.maybePublishNotify(c.label || os.hostname()))).catch(() => {}), 60_000);
  // Projects page: replies / new sessions / threads asked for by your other
  // machines (through the vault), and results of the ones this machine sent.
  setInterval(() => void sessionJobsTick().catch(() => {}), 15_000);
  // rule 361: turns that ended in Codex, Gemini CLI or ZCode, which don't tell us themselves
  setInterval(() => void import("./directTurns").then((m) => m.directTurnsTick()).catch((e: Error) => console.error(`[mission-control] direct sessions: ${e.message}`)), 30_000);
  // Rule 155: Autopilot moves each of this machine's runs on (a turn ends -> its checks -> the next nudge, or stop)
  setInterval(() => void import("./autopilot").then((m) => m.autopilotTick()).catch((e: Error) => console.error(`[mission-control] autopilot: ${e.message}`)), 20_000);
  // Rule 297: what the owner told a run whose machine didn't answer goes there when it does
  setInterval(() => void import("./autopilotFleet").then((m) => m.pilotAnswersTick()).catch((e: Error) => console.error(`[mission-control] autopilot, kept answers: ${e.message}`)), 30_000);
  // Rule 115: a Hub request on Auto that its machine hasn't started in 4 minutes moves to the next machine (page open or not)
  setInterval(() => void import("./autoMove").then((m) => m.autoMoveTick()).catch((e: Error) => console.error(`[mission-control] auto-move: ${e.message}`)), 30_000);
  // Work: follow tasks handed to the fleet (and start the next one if "start automatically" is on)
  setInterval(() => void workTick().catch((e: Error) => console.error(`[mission-control] work: ${e.message}`)), 30_000);
  // LevelUp hand-offs (rule 46): this machine calls LevelUp when it holds a connection (data/levelup.json)
  setInterval(() => void levelupTick().catch((e: Error) => console.error(`[mission-control] levelup: ${e.message}`)), 60_000);
  // shared keys (rule 75): the primary hands them to machines that lack them; the others give it a GLM key it lacks
  setInterval(() => void import("./keyHome").then((m) => m.keySharingTick()).catch((e: Error) => console.error(`[mission-control] key sharing: ${e.message}`)), 10 * 60_000);
  // rule 72: how long each Google AI Ultra Bot's sign-in has left here (Hermes's own CLI; every 3 h, hourly near the end)
  setTimeout(() => void import("./hermesSignIn").then((m) => m.hermesSignInTick()).catch(() => {}), 2 * 60_000);
  // rule 184: keep the Work home, primary and backup awake while plugged in
  setTimeout(() => void import("./keepAwake").then((m) => m.keepAwakeTick()).catch(() => {}), 20_000);
  setInterval(() => void import("./keepAwake").then((m) => m.keepAwakeTick()).catch((e: Error) => console.error(`[mission-control] keep awake: ${e.message}`)), 60_000);
  setInterval(() => void import("./hermesSignIn").then((m) => m.hermesSignInTick()).catch((e: Error) => console.error(`[mission-control] hermes sign-in: ${e.message}`)), 10 * 60_000);
  // rule 270: the master ticks off the morning brief's points as the day settles them (looks every 5 minutes, asks Claude at most every half hour)
  setInterval(() => void import("./briefCheck").then((m) => m.briefCheckTick()).catch((e: Error) => console.error(`[mission-control] brief: ${e.message}`)), 5 * 60_000);
  // rule 183: scheduled project reports (daily / weekly / monthly), made by the Work home only (one per 10 min inside)
  setInterval(() => void import("./projectReports").then((m) => m.projectReportsTick()).catch((e: Error) => console.error(`[mission-control] project reports: ${e.message}`)), 5 * 60_000);
  // rule 182: move Hermes from its retired dashboard to the gateway's Webapp (once; a failure again after 6 h)
  const webappPass = () => void import("./hermesWebapp").then((m) => m.hermesWebappTick()).catch((e: Error) => console.error(`[mission-control] hermes webapp: ${e.message}`));
  setTimeout(webappPass, 4 * 60_000);
  setInterval(webappPass, 60 * 60_000);
  // rule 203: the open line to Hermes's gateway (kept open on the front-door machine), and a gateway left running old code
  setTimeout(() => void import("./hermesGateway").then((m) => m.hermesGatewayTick()).catch(() => {}), 60_000);
  setInterval(() => void import("./hermesGateway").then((m) => m.hermesGatewayTick()).catch((e: Error) => console.error(`[mission-control] hermes gateway: ${e.message}`)), 60_000);
  // rule 206: can this machine's Hermes reach the Hermes phone app? (file times each minute; Hermes is asked only when a phone was paired or removed, else every 6 h)
  setInterval(() => void import("./hermesPush").then((m) => m.hermesPushTick()).catch((e: Error) => console.error(`[mission-control] hermes app: ${e.message}`)), 60_000);
  // Windows Security (rule 76): read Smart App Control / Controlled folder access and the week's blocks (no admin,
  // changes nothing) for Fleet → Setup: 2 minutes after start, then every 6 hours
  const winsec = () =>
    void import("./windowsSecurity")
      .then((m) => m.refreshWinSec())
      .then((w) => (w ? import("./machineSetup").then((s) => s.publishSetup(true)) : null))
      .catch(() => {});
  setTimeout(winsec, 2 * 60_000);
  setInterval(winsec, 6 * 60 * 60_000);
  // fleet agents (rule 50): the master starts scheduled ones; every machine settles the runs it started
  // rule 140: the website watcher, on the agents' home
  setInterval(() => void import("./mailAgent").then((m) => m.mailTick()).catch((e: Error) => console.error(`[mission-control] mail: ${e.message}`)), 60_000);
  setInterval(() => void import("./webWatch").then((m) => m.webWatchTick()).catch((e: Error) => console.error(`[mission-control] web watch: ${e.message}`)), 60_000);
  setInterval(() => void import("./siteHealth").then((m) => m.siteHealthTick()).catch((e: Error) => console.error(`[mission-control] site health: ${e.message}`)), 60_000);
  setInterval(() => void import("./meetings").then((m) => m.meetingsTick()).catch((e: Error) => console.error(`[mission-control] meetings: ${e.message}`)), 60_000);
  setInterval(() => void import("./spend").then((m) => m.spendTick()).catch((e: Error) => console.error(`[mission-control] spend: ${e.message}`)), 60_000);
  setInterval(() => void import("./community").then((m) => m.communityTick()).catch((e: Error) => console.error(`[mission-control] community: ${e.message}`)), 60_000);
  // rule 191: incidents follow their fixes, pull requests and notes (agents' home only)
  setInterval(() => void import("./incidents").then((m) => m.incidentsTick()).catch((e: Error) => console.error(`[mission-control] incidents: ${e.message}`)), 60_000);
  setInterval(() => void import("./tester").then((m) => m.testerTick()).catch((e: Error) => console.error(`[mission-control] tester: ${e.message}`)), 60_000);
  setInterval(() => void import("./clientPulse").then((m) => m.clientPulseTick()).catch((e: Error) => console.error(`[mission-control] client pulse: ${e.message}`)), 60_000);
  // rule 185: Teams updates (drafts on schedule, posts what the owner said Yes to), on the agents' home
  setInterval(() => void import("./teamsUpdates").then((m) => m.teamsUpdatesTick()).catch((e: Error) => console.error(`[mission-control] teams updates: ${e.message}`)), 60_000);
  setInterval(() => void fleetAgentsTick().catch((e: Error) => console.error(`[mission-control] agents: ${e.message}`)), 60_000);
  // the Work home keeps a fresh GitHub report even without its own GitHub sign-in (rule 48)
  setInterval(() => void borrowGithubReport().catch((e: Error) => console.error(`[mission-control] work home report: ${e.message}`)), 5 * 60_000);
  // Talos (rule 47): Telegram notifications + morning digest (the master sends), and Telegram failover on a standby
  setInterval(() => void talosNotifyTick().catch((e: Error) => console.error(`[mission-control] talos notify: ${e.message}`)), 60_000);
  // phone notifications for the Inbox (rule 86): the master only, and only once a browser has asked for them
  setInterval(() => void (async () => ((await (await import("./cluster")).isMasterNow().catch(() => false)) ? (await import("./push")).inboxPushTick() : undefined))().catch((e: Error) => console.error(`[mission-control] inbox push: ${e.message}`)), 60_000);
  setInterval(() => void failoverTick().catch((e: Error) => console.error(`[mission-control] telegram failover: ${e.message}`)), 60_000);
  // Environments (rule 62): a collection the page asked for, and the master's regular one; who is connected
  setInterval(() => void (async () => environmentsTick(await (await import("./cluster")).isMasterNow().catch(() => false)))().catch((e: Error) => console.error(`[mission-control] environments: ${e.message}`)), 20_000);
  setInterval(() => void peekTick().catch((e: Error) => console.error(`[mission-control] network peek: ${e.message}`)), 2_000);
  // rule 194: the files that start, restart and update Daedalus, put back from git when they go missing
  setTimeout(() => void import("./startupFiles").then((m) => m.startupFilesTick(true)).catch((e: Error) => console.error(`[mission-control] startup files: ${e.message}`)), 2 * 60_000);
  setInterval(() => void import("./startupFiles").then((m) => m.startupFilesTick()).catch((e: Error) => console.error(`[mission-control] startup files: ${e.message}`)), 60_000);
  // rule 196: llama.cpp's router switched on but stopped: start it again (looks every 2 minutes, a few starts an hour at most)
  setInterval(() => void import("./llamaCpp").then((m) => m.llamaKeepTick()).catch((e: Error) => console.error(`[mission-control] llama.cpp keep running: ${e.message}`)), 60_000);
  // the OneDrive client that syncs the vault's library: started again if it stopped (lib/machineUpkeep.ts)
  setInterval(() => void import("./machineUpkeep").then((m) => m.oneDriveTick()).catch(() => {}), 60_000);
  // Wake-on-LAN (rule 94): this machine's network cards and wake settings every 6 hours, everyone's remembered
  // rule 95: tell the owner when nothing has been master for 10 minutes (one machine speaks), and when one is back
  setInterval(() => void import("./masterWatch").then((m) => m.masterWatchTick()).catch((e: Error) => console.error(`[mission-control] master watch: ${e.message}`)), 60_000);
  // rule 167: the daily self-test of orchestration, shared memory, context and reporting (the master only)
  setInterval(() => void import("./selfTest").then((m) => m.selfTestTick()).catch((e: Error) => console.error(`[mission-control] self-test: ${e.message}`)), 30_000);
  // rule 218: a release installed by the network itself, when the owner switched that on (the master only)
  setInterval(() => void (async () => (await import("./autoUpdate")).autoUpdateTick(await (await import("./cluster")).isMasterNow().catch(() => false)))().catch((e: Error) => console.error(`[mission-control] releases by themselves: ${e.message}`)), 60_000);
  // rule 236: the AI tools at one version: a run started here is followed here; at night by itself when switched on
  setInterval(() => void import("./toolLevel").then((m) => m.levelTick()).catch((e: Error) => console.error(`[mission-control] AI tools: ${e.message}`)), 20_000);
  setInterval(() => void (async () => (await import("./toolLevel")).autoLevelTick(await (await import("./cluster")).isMasterNow().catch(() => false)))().catch((e: Error) => console.error(`[mission-control] AI tools by night: ${e.message}`)), 60_000);
  // rule 173: self-healing (the master only; it checks that itself)
  setInterval(() => void import("./selfHeal").then((m) => m.selfHealTick()).catch((e: Error) => console.error(`[mission-control] self-healing: ${e.message}`)), 60_000);
  setInterval(() => void import("./masterWatch").then((m) => m.pruneSlots()).catch(() => {}), 24 * 60 * 60_000);
  // rule 100: a watched machine (master, backup, or struggling when last heard) silent 15 minutes: tell the owner
  setInterval(() => void import("./quietWatch").then((m) => m.quietWatchTick()).catch((e: Error) => console.error(`[mission-control] quiet watch: ${e.message}`)), 60_000);
  // rule 220: Wi-Fi drops several machines had together point to the router; said once a day at most
  setInterval(() => void import("./wifiWatch").then((m) => m.wifiWatchTick()).catch((e: Error) => console.error(`[mission-control] Wi-Fi watch: ${e.message}`)), 5 * 60_000);
  // rule 131: this machine's restarts, shutdowns, crashes and sleep from its System log, carried by the heartbeat
  setTimeout(() => void import("./restarts").then((m) => m.powerTick()).catch(() => {}), 3_000);
  setInterval(() => void import("./restarts").then((m) => m.powerTick()).catch(() => {}), 60_000);
  setTimeout(() => void import("./wake").then((m) => m.wakeTick()).catch(() => {}), 45_000);
  setInterval(() => void import("./wake").then((m) => m.wakeTick()).catch(() => {}), 5 * 60_000);
  setInterval(() => void import("./wake").then((m) => m.wakeRequestTick()).catch(() => {}), 60_000);
  // the daemons' logs (Ollama's above all) are cut back once they pass 30 MB (lib/daemons.ts)
  setTimeout(() => void import("./daemons").then((m) => m.trimDaemonLogs()).catch(() => {}), 3 * 60_000);
  setInterval(() => void import("./daemons").then((m) => m.trimDaemonLogs()).catch(() => {}), 60 * 60_000);
  // copies of a list that a server stopped in the middle of a save left behind (rule 316)
  setTimeout(() => void Promise.all([import("./safeWrite"), import("./vault")]).then(async ([m, v]) => m.sweepAll((await v.vaultAvailable()) ? v.vaultInfo().base : undefined)).then((n) => n && console.log(`[mission-control] ${n} unfinished ${n === 1 ? "copy" : "copies"} from an earlier stop removed`), () => {}), 4 * 60_000);
  // after every install or update: the Daedalus panel in the Claude app (lib/machineUpkeep.ts), once per build
  setTimeout(() => void import("./machineUpkeep").then((m) => m.upkeepTick()).catch((e: Error) => console.error(`[mission-control] upkeep: ${e.message}`)), 90_000);
  // Machine backup (rule 65): this machine's sessions, Claude data and skills, nightly after the owner's hour or when asked
  setInterval(() => void import("./machineBackup").then((m) => m.backupTick()).catch((e: Error) => console.error(`[mission-control] machine backup: ${e.message}`)), 30_000);
  // Vault backup (rule 61): nightly, from the first machine that is on and signed in to GitHub as the repository's owner
  setTimeout(() => void vaultBackupTick().catch(() => {}), 90_000);
  setInterval(() => void vaultBackupTick().catch((e: Error) => console.error(`[mission-control] vault backup: ${e.message}`)), 30 * 60_000);
  // GitHub dashboard: a fresh report once a day where the GitHub CLI is signed in (held by the fleet pause)
  setInterval(() => void (isPaused() ? Promise.resolve() : githubDailyTick().then(sourcesTick)).catch(() => {}), 30 * 60_000);
  // Command -> Team: settle teammates' replies and send their hand-offs (only this instance does, rule 1)
  setInterval(() => void teamTick().catch((e: Error) => console.error(`[mission-control] team: ${e.message}`)), 15_000);
  // Project runs this machine drives: plan, hand tasks to sessions, review, deliver.
  // Every machine, not only the master - a run belongs to the machine that started it.
  setInterval(() => void runsTick().catch(() => {}), 20_000);
  setTimeout(() => void maybeRunHealth().catch(() => {}), 20_000);
  // CPU, memory, commit, GPU, biggest processes → data/load.json, carried by the heartbeat. When
  // memory crosses a line, Health runs at once (it warns before Windows runs out of commit).
  // The same for the fleet pause, set on any machine: Health shows it within a minute.
  let memLevel = "ok";
  let pausedSeen = isPaused();
  let loadTicks = 0;
  const loadTick = async () => {
    // rule 130: a machine in light mode samples every other minute (each sample starts two or three PowerShells)
    if (loadTicks++ % 2 === 1 && (await import("./lightMode").then((m) => m.backgroundSlow()).catch(() => false))) return;
    const p = memPressure(await sampleLoad().catch(() => null));
    // rule 96: unload an idle local model when memory is nearly full; keep the chosen one loaded
    void import("./modelMemory").then((m) => m.modelMemoryTick(p)).catch((e: Error) => console.error(`[mission-control] model memory: ${e.message}`));
    const level = p === undefined ? memLevel : p >= MEM_FULL ? "fail" : p >= MEM_WARN ? "warn" : "ok";
    const paused = isPaused();
    if (level !== memLevel || paused !== pausedSeen) {
      memLevel = level;
      pausedSeen = paused;
      void runHealthChecks().catch(() => {});
    }
  };
  setTimeout(() => void loadTick(), 8_000);
  setInterval(() => void loadTick(), 60_000);
  // LAN link to the other machines (peer endpoints only, on :3101)
  startPeerServer();
  // Session alerts: events the hook spooled while the server was down, keep the
  // hook installed per the shared setting, live state → vault for Off-LAN machines
  setTimeout(() => void maintainHooks(true).catch(() => {}), 15_000);
  setInterval(() => {
    void drainSpool().catch(() => {});
    void maintainHooks().catch(() => {});
    void publishLive().catch(() => {});
  }, 60_000);
  // Master-only duties are gated on holding the cluster lease. With clustering
  // off (default) clusterTick() returns true, so a lone machine runs as always.
  setInterval(async () => {
    const isMaster = await clusterTick().catch(() => true);
    // rule 95: a backup keeps a copy of the master's schedules, and puts it in place when it takes over
    await import("./masterWatch").then((m) => m.scheduleMirrorTick(isMaster)).catch((e: Error) => console.error(`[mission-control] schedule copy: ${e.message}`));
    if (!isMaster) return;
    nudgeStaleApprovals().catch(() => {});
    // Fleet → Pause (lib/fleetPause.ts): nothing below starts AI work while the fleet is paused.
    // Rule 166: nor while this machine's own update is building; what is due stays due and runs after the restart.
    if (!isPaused() && !updateHoldsWork()) {
      checkDueSchedules().catch(() => {});
      checkWatchers().catch(() => {});
      maybeRescan().catch(() => {}); // throttled to every 4h internally
      syncExecuting().catch(() => {}); // advance pipeline items whose builds finished
      syncApprovedMissions().catch(() => {}); // launch approvals resolved on ANY machine
      bridgeTick().catch(() => {}); // vault bridge for Claude Duet / OpenAI Dots (inbox, outbox, Status.md)
      maybeRefreshProfile().catch(() => {}); // throttled to weekly internally
    }
    void refreshScaffold(); // no-op unless the day rolled over
    void sessionsSnapshot()
      .then((snap) => mergeRemoteSessions(snap.sessions))
      .then((m) => alertsTick(m.sessions)) // Telegram pings for session alerts, when turned on
      .catch(() => {});
    maybeDailySummary().catch(() => {}); // yesterday's machines note, once after 6 AM
    maybeWeeklyRollup().catch(() => {}); // weekly notes + archive + conflict-copy sweep, every 6h
  }, 30_000);
  // catch anything already due shortly after boot
  setTimeout(async () => {
    const isMaster = await clusterTick().catch(() => true);
    if (!isMaster) return;
    if (!isPaused() && !updateHoldsWork()) {
      checkDueSchedules().catch(() => {});
      checkWatchers().catch(() => {});
    }
    void refreshScaffold();
  }, 5_000);
}
