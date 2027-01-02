<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

---

# Mission Control — agent context brief

You are working on **Mission Control**, Idris's local AI operating system: a
Next.js 16 + Tailwind v4 + Framer Motion dashboard that orchestrates a fleet
of AI agents with an Obsidian vault as its persistent brain. It runs locally
on port 3000, bound to 127.0.0.1 **only** — it can execute shell commands, so
it must never be exposed to the LAN or internet.

New machine? Human setup steps live in `SETUP-NEW-MACHINE.md`. The in-app user
manual is `/guide` (source: `lib/guideContent.ts`).

## The fleet

| Agent | Kind | How it runs |
| --- | --- | --- |
| Claude | CLI bridge | `app/api/claude/route.ts` spawns `claude -p --output-format stream-json`, relays NDJSON as SSE; prompt via stdin; MCP servers from `data/mcp.json` ride along |
| Talos (OpenClaw) | command agent | `openclaw agent … --message {input}`; also the Telegram gateway (bot pairing, approval replies). Only ONE machine may poll the bot, but it need NOT be the master — approvals are vault-shared |
| Hermes | command agent | Nous Hermes CLI, one-shot `-z {input}`; absolute path from `.env.local` |
| DeepSeek / any API LLM | OpenAI-compatible | `/api/llm` streaming agentic tool loop (`lib/llmTools.ts`: search_vault, read_note, save_memory, goals, journal, request_mission) |
| Llama | local LLM | Ollama at `http://localhost:11434/v1`, keyless (`isLocalEndpoint()` in `lib/registry.ts`) |
| Codex | command agent | `codex exec --skip-git-repo-check {input}` (needs one-time `codex login`) |
| Auto | virtual router | `lib/router.ts` picks a real agent by task tier, arena win-rate, cost, health; on an error climbs the cost ladder, Claude last (`/api/auto/drill` proves it) |

## Map of the code

- `app/api/*` — route handlers: agents, claude, llm, auto, missions, schedules,
  watchers, approvals, arena, evals, registry, mcp, memory, usage, vault
  (incl. `vault/notes` list/read + `vault/graph`), system, tasks,
  orchestrations, attention.
- `lib/` — the engine room: `missions.ts` (MoA/pipeline/debate/arena engine),
  `orchestrator.ts` (goal → plan → dispatch-to-auto-or-pinned-workers →
  review → ≤2 reworks → assemble; kanban + vault + Telegram lifecycle),
  `attention.ts` (blocked-on-owner aggregator + Telegram nudges),
  `tasks.ts` (vault-backed kanban: `Agentic OS/Tasks.md`, hand-edits adopted and kept, rule 388),
  `schedules.ts` + `scheduler.ts` (30s tick armed in `instrumentation.ts`),
  `watchers.ts`, `approvals.ts` (Telegram-answerable gates), `runners.ts`
  (non-streaming agent execution), `router.ts` (Auto), `retrieval.ts` +
  `vaultSearch.ts` (BM25) + `embeddings.ts` (optional semantic layer),
  `vault.ts` (Obsidian read/write + scaffold + the Rules note),
  `rollup.ts` (weekly roll-up notes + Archive, master duty),
  `conflictCopies.ts` (sweeps OneDrive copies of generated notes),
  `projectChecks.ts` (the per-machine list of commands a run may use as proof),
  `runs.ts` (project runs: plan → real sessions as workers → checks → review →
  escalate → deliver; state in the vault, advanced by the machine that
  started the run), `runPlacement.ts` (which machine a task runs on: pure
  rules, tested without a fleet), `runLessons.ts` (attempt notes → per-project
  lessons + the worker record, given to the next planner), `runGit.ts` (a
  branch per run, one commit per accepted edit task, the diff for reviewers),
  `nousModels.ts` (cheapest Nous model for a Hermes run),
  `updateWaits.ts` + `versionRules.ts` (an update for a machine that is off waits for it; rule 88),
  `daemons.ts` + `daemonRules.ts` (Ollama and the Hermes dashboard started in a console with no window; rule 89; one that isn't the server's: rule 315),
  `windowWatch.ts` + `windowWatchRules.ts` (Fleet -> Windows popping up?: scripts/window-watch.ps1 run on a machine; rule 89;
  which boxes are on its screen now, rule 252),
  `versionWatchRules.ts` (what an open page says while its machine updates, and when it reloads; rule 90),
  `scheduleHome.ts` + `scheduleRules.ts` (schedules run on the master: every other machine shows and changes the master's list; rule 91),
  `ollamaAdmin.ts` (Fleet -> Setup -> Local AI: add a model from Ollama's library, update Ollama through winget; rule 93),
  `wake.ts` + `wakeRules.ts` (Fleet -> Wake & power cuts: each machine's network cards in its heartbeat, the magic packet; rule 94),
  `modelMemory.ts` + `modelMemoryRules.ts` (unload an idle local model when memory is nearly full; the model a machine keeps loaded; rule 96; releasing one it pinned, rule 195),
  `startupFiles.ts` + `startupFilesRules.ts` (server.cmd, watchdog.ps1 and the other start / update files put back from git when they go missing; rule 194),
  `llamaCpp.ts` `llamaKeepTick` + `keepPlan` in `llamaCppRules.ts` (llama.cpp's router started again when it stops while switched on; rule 196),
  `alertRouteRules.ts` + `sendTelegram` in `telegram.ts` (alerts go to the phone, Telegram or both: the Inbox's "Alerts go to"; rule 197),
  `teamsUpdates.ts` + `teamsUpdatesRules.ts` (Teams & site updates; Draft now's recap / email-only choices: rule 198; when a draft rings: rule 290),
  `projectHomes.ts` + `projectHomesRules.ts` (Projects → Project homes: the machine and folders a project lives on; Work, Incidents, the Hub and Hermes send its work there: rule 199),
  `hermesModelRules.ts` (which model Hermes and its Bots run on each machine, for Fleet → Setup; rule 202),
  `controls.ts` + `controlRules.ts` + `hermesControls.ts` + `aiModels.ts` + `settingsIndex.ts` (Settings → Models & settings: Hermes's settings on every machine, the model of each of Daedalus's own jobs, Claude / Codex defaults, where every other setting is; rule 204),
  `toolLevel.ts` + `toolLevelRules.ts` (Claude Code, Codex and Hermes at one version on every machine, one machine first; rule 236),
  `hermesPush.ts` + `hermesPushRules.ts` (alerts to the Hermes phone app, what is left before Telegram can go; rule 206),
  `scripts/time-hub.mjs` (how long the Hub's Hermes takes on known questions at each thinking effort, run on the machine that answers; rule 209),
  `passageRules.ts` (how a note becomes search passages, which words count, and which passages are only echoes of the Hub; rules 207, 208),
  `answerFitRules.ts` (a long answer made shorter by its shape for whoever reads Daedalus for the owner: find, part; rule 233),
  `hermesGateway.ts` + `hermesGatewayRules.ts` (the open line to Hermes's gateway: fast front-door answers, a machine's model list, restarting an outdated gateway; rule 203; one that runs the old tools, rule 234),
  `signIns.ts` + `signInRules.ts` (a Claude sign-in that ran out on any machine, here or on a managed network: the "Sign in again" card; rule 200; one that is about to end, rule 256; one without an end date, rule 261),
  `standIn.ts` + `standInRules.ts` (another machine on the same sign-in writes Daedalus's own texts while this one's Claude is signed out; rule 261),
  `owedRunRules.ts` (a scheduled run that couldn't be done at its time: what it waits for, until when, what is said; rule 323),
  `claudeSignIn.ts` + `claudeSignInAsk.ts` + `claudeSignInRules.ts` (Claude Code signed in again from any browser: on the
  machine, the asking side, the words; rule 256), `components/hub/CardLink.tsx` (a card's link, also into another network),
  `masterWatch.ts` + `masterWatchRules.ts` (nothing is master: tell the owner; the backup's copy of the master's schedules; slot claims; rule 95),
  `quietWatch.ts` + `quietRules.ts` (a watched machine went quiet: master, backup, or struggling when last heard; rule 100),
  `updateWaits.ts` `noteOwedUpdate` + `selfPull` (an update sent by the vault is owed; the machine starts it itself; rule 102),
  `netLinkRules.ts` (cable or Wi-Fi, signal, drops a day: Health "Network connection", Fleet, the quiet alert; rule 101; whose fault a drop is, rule 220), `wifiWatch.ts`,
  `cluster.ts` `clusterStatus` (one shared answer to who is in the group, its reads together; rule 107),
  `notifyLog.ts` + `notifyLogRules.ts` (every phone notification and Telegram message, and whether it got through; rule 113),
  `autoMove.ts` + `hubFollowRules.ts` + `stuckRequests.ts` (a request a machine hasn't started: moved on, or waiting on the owner fleet-wide; rules 115-117),
  `closeIdle.ts` + `claudeLoadRules.ts` (a machine slowed by Claude sessions: the Board's "Close the idle sessions", the owner's tap; rules 98, 118),
  `buildShare.ts` + `buildShareRules.ts` (rules 124, 240: a machine takes the finished build from one that runs it already),
  `rollout.ts` + `rolloutRules.ts` (rule 128: Update all as a staged rollout, the biggest machine first),
  `buildNoticeRules.ts` + `buildNotices.ts` (has a failed build passed since; rule 338), components/useKeptLook.ts (the look stays when a page is drawn again; rule 337), components/hub/ShortRuns.tsx (the line that says how many small runs a list leaves out; rule 336), `workHoursRules.ts` (in which hours each session was at work, and what the fleet did: days, machines, projects, hours; rule 331; the page part is
  `components/FleetWork.tsx`),
  components/hub/MailRow.tsx (a row of the Email page; rule 335), `mailMatterRules.ts` (which emails are about one matter, and what settles what; rule 334; an all-clear is no alarm, rule 354),
  `siteLook.ts` + `siteLookRules.ts` (does the website an alert is about answer now? rule 355), `signInGroupRules.ts` + `components/hub/SignInsCard.tsx` (the same
  sign-in on several machines as one card; rule 356), `reportList.ts` + `components/ReportView.tsx` (the ready-made reports and one of them on its own),
  `appearanceSaysRules.ts` (how each part of Appearance is set), `skillText.ts` (what a skill says about itself); rule 357,
  `outageRules.ts` + `components/hub/MailKeepsDown.tsx` (a website that keeps going down, as one matter; rule 358),
  `scheduleChangeRules.ts` + `components/hub/ScheduleForm.tsx` (a schedule's time, day, place and text changed where it stands; rule 359),
  `watchWords.ts` (what a watcher waits for, in words), `components/ui/OnOff.tsx` (on or off in a list); rule 360,
  `mailNameRules.ts` (emails whose sender couldn't be read, and how their rows get it back; rule 330), `lookBack.ts` + `lookBackRules.ts` (Spend's
  Look back 12 months; rule 145),
  `mailAskRules.ts` (what the email agent asks the owner about, and how long an answer holds; rule 367),
  `missionLogRules.ts` + `components/MissionLog.tsx` (the Mission Log's rows), `hourWords.ts` (`dayTime`: a moment with its day); rule 368,
  `mailFilterRules.ts` (the owner's own rules for their mail: sender, recipient, subject, words; rule 243; what stays, what is listed and what is told: `mailRules.ts`, rule 244),
  `mailIdeas.ts` + `mailIdeaRules.ts` (what a mail rule could be: whole rules, words for its fields, folders to make; rule 328; the form is
  `components/hub/MailRuleForm.tsx` + `MailIdeas.tsx` + `useRuleIdeas.ts`, its styles app/mail-ideas.css),
  `mailFolderRules.ts` (every mailbox's folders to pick one from: which are offered, found, or new; rule 253),
  `mailHabits.ts` + `mailHabitRules.ts` (rules suggested from how the owner sorts their mail: the weekly look, and the counting; rule 245; many senders taken as one rule, rule 246),
  `drafts.ts` + `draftRules.ts` (words that go out in the owner's name: read whole, then Yes / Change it / No, in the Inbox's `DraftCard`; rule 247),
  `draftRewrite.ts` + `draftRewriteRules.ts` (a draft changed by saying what should change, and what the owner asked for "from now on"; rule 255),
  `autoUpdate.ts` + `autoUpdateRules.ts` (rule 218: a network installs releases by itself, when switched on),
  `updateAllRules.ts` (rule 217: what Update all says, one line per network, the message when it ends; one for all networks, rule 237),
  `safeWrite.ts` + `tellWhy.ts` + `hookSpool.ts` (how a list is read and saved without losing it, and how a refused change is told; rule 285; every save goes through it, rule 316),
  `noteMergeRules.ts` + `keptNotes.ts` + `noteKinds.ts` + `noteSaves.ts` + `components/ui/useKept.ts` + `components/KeptNotes.tsx` (Goals,
  Journal and Shared Memory while somebody else writes in the same note, the connection fails or the page is left; rule 319),
  `askFor.ts` (one request of a page, with a time limit and the server's own words when it fails; asked again until answered: `untilAnswered`),
  `readWatch.ts` + `components/CouldntRead.tsx` (a page that couldn't read something says so; rule 322), `pageNet.ts` (a page names the network it
  was opened for in every request; rule 320),
  `answerPartsRules.ts` + `answerParts.ts` (a page that looks again gets only the parts that changed; the page's side is components/hub/useParts.ts; rules 286, 386),
  `growingFile.ts` (a session's transcript is read on from where the last reading stopped; every reader of one goes through it; rule 287),
  `longFiles.ts` (bookmarks at the last steps of very long transcripts; rule 341),
  `sessionAddress.ts` + `threadStepsRules.ts` + `components/hub/SessionPage.tsx` + `ThreadEntries.tsx` + `useThread.ts` + `useEnd.ts` (a session's own
  page: its address, its steps folded, its conversation, and how it stays at the newest words; rule 343),
  `scheduleWeekRules.ts` + `components/hub/WeekAhead.tsx` (the seven days ahead on the Schedule page), `components/ui/HowItWorks.tsx`, `FewFirst.tsx` (rule 344),
  `directRules.ts` + `directTurns.ts` + `codexFile.ts` + `codexWindow.ts` + `geminiChats.ts` + `geminiChatRules.ts` + `zcodeSessions.ts` + `zcodeRules.ts` + `components/hub/Followed.tsx` (sessions run
  directly in Codex, Gemini CLI and ZCode; rule 361), `startMemory.ts` + `startMemoryRules.ts` (the line in those programs' settings that gives a new session the shared memory; rule 362),
  `plainAlertRules.ts` (what an alert says on a phone: no raw signs, cut at a word; rule 363),
  `fileLinkRules.ts` + `components/ui/FileLinks.tsx` (a file named in a session's words opens in the Workbench, at its line; rule 364),
  `clipRules.ts` + `rawFile.ts` + app/api/code/raw + components/workbench/MediaView.tsx (a clip, a sound, a PDF or a big picture played and shown
  there, and any file downloaded; rule 366),
  `llmImport.ts` + `geminiExportRules.ts` + `zipRead.ts` (/import: ChatGPT's, Claude.ai's and the Gemini app's conversations out of their exports; rules 66, 374),
  `threadPartsRules.ts` (the session page's conversation: what is folded away is left out, and only its blocks that changed travel; rule 318),
  `runQuiet.ts` + `onPath.ts` + `computerName.ts` (another program is run, or looked for, without the server waiting for it; rule 295),
  `plainStart.ts` (a program that is given someone's words gets them exactly as they are, with no shell in between; rule 314),
  `quickFindRules.ts` + `quickFindItems.ts` + `app/api/find` + `components/CommandPalette.tsx` (the quick search: a page, a setting, an answer, a
  conversation or a project from one's own words; rule 296),
  `stepWords.ts` (what a session is doing right now, in plain words; rule 288; a command line in words, PowerShell too: rule 365; what the usual ones are for: rule 370),
  `latelyRules.ts` + `components/hub/Lately.tsx` (what the sessions did lately, on the Overview), `agentVersion.ts` (a version in few words); rule 371,
  `morning.ts` + `morningRules.ts` + `morningOnce.ts` (one morning message with the written brief on top; what a brief and a weekly schedule are told; rule 238),
  `briefPointRules.ts` + `briefCheck.ts` + `components/BriefPoints.tsx` (the brief's points, ticked off during the day; rule 270),
  `autopilotRules.ts` + `autopilot.ts` + `autopilotViewRules.ts` + `autopilotFleet.ts` + `components/hub/Pilot.tsx` (Autopilot, also until the owner stops it; rules 155, 276, 278, 279;
  a machine that doesn't answer keeps its cards, and the owner's answers wait for it: rule 297),
  `deadlineRules.ts` + `components/hub/DueBy.tsx` (a question that has to be answered by a certain time: read from its words, first in the
  list, and one ring before; rule 299),
  `turnSoFarRules.ts` (what a turn that is still running has committed and written; rule 292),
  `midTurnRules.ts` (words for a session at work, and what the owner typed while it worked; rules 293, 294),
  `planUseRules.ts` + `planUse.ts` (how much of the Claude plan is used, in percent; rule 277),
  `snoozeRules.ts` + `snooze.ts` + `components/hub/SnoozeButton.tsx` (Inbox items put off until later; rule 275),
  `cpuLookRules.ts` + `cpuLook.ts` (who uses the processor, exactly; rule 272), `workBoardRules.ts` (Work's sections and numbers; rule 333), `testServerRules.ts` + `memoryWatch.ts` + `stopServer.ts` (projects' test
  servers that hold a machine's memory; rule 332; and their tests, rule 372), `giveWayRules.ts` + `giveWay.ts` (coding sessions run below normal priority; rule 273),
  `keepGoingRules.ts` ("Yes, and keep going": the owner's words that let a session take its next steps by itself, and how they
  are recognised again; rule 250),
  `liveReplyRules.ts` (what a session answered to a reply that went into its open window, rule 241; whether it has gone on
  since it asked, so a tapped answer comes too late, rule 242),
  `healthAlertRules.ts` (when a health check is worth a message, and when "healthy again" is true; rule 237),
  `netWaitsRules.ts` + `netWaits.ts` + `components/hub/OtherNetworks.tsx` (how much waits in the other networks, in numbers; rule 382),
  `cameOfRules.ts` (what came of a finished request, in a line or two, on Flow; rule 384),
  `hubTalkRules.ts` + `components/hub/hubTalk.ts` (the Hub's conversation, held outside the page; rule 385),
  `netAlerts.ts` + `netAlertRules.ts` (rule 216: a managed network's alerts reach the owner through their own network; the
  whole words sealed for the owner's devices, rule 257), `frontLinkRules.ts` (a link that opens one page of one network; rule 257),
  `menuGroups.ts` (the menu's groups, the number beside the Inbox) + `components/useWaiting.ts` (one shared count of what
  waits), `pageJumpRules.ts` + `components/PageJump.tsx` ("On this page"), `waitGroups.ts` (the Inbox's filter; what holds something up: `holdsUp` in `snoozeRules.ts`, rule 380),
  `components/hub/HubNow.tsx` (what waits and runs, on the Hub), `gotDoneRules.ts` + `gotDone.ts` + `components/hub/GotDone.tsx` (what got done there; rule 345), `components/ui/Choices.tsx` (one of a few); rule 260,
  `glyphRules.ts` + `components/ui/Glyph.tsx` (a card's picture), `labyrinthRules.ts` + `components/ui/Labyrinth.tsx` (a page's drawing),
  `fleetPictureRules.ts` + `components/hub/HubHero.tsx` (the fleet on the Hub), `components/ui/Nothing.tsx` (an empty place), app/vivid.css; rule 329,
  `asked.ts` + `askedRules.ts` (one session's question by itself, for whoever tapped its alert, or what became of it; rule 258),
  `oneByOneRules.ts` + `components/hub/OneByOne.tsx` (what waits, one card at a time; the offers of finished sessions; rule 262;
  each question an Autopilot run keeps: rule 301; its buttons, `quickAnswers` in needsYouRules.ts: rule 302; what the session would choose, `adviceIn` in autopilotRules.ts: rule 306;
  what was answered, changed or taken back, and what came of it: rule 307; an answer that holds for every question like it: rule 325),
  `holdCode.ts` (the running server loads all of its own code before an update replaces it; rule 327),
  `components/hub/ToTry.tsx` + `testerRules.ts` + `tester.ts` + `scripts/tester-browser.mjs` (what an Autopilot run said to try: by the tester,
  also while the run goes on, or by the owner; rules 157, 308; what is on that list, and in which order: rule 326),
  `pointRules.ts` + `components/PointAt.tsx` (point at anything on a page, Help says what it means there; rule 303),
  `waitLineRules.ts` (which message to a session goes before which, and what an open window holds up; rule 304;
  when an Autopilot run stands still because of one; rule 305),
  `lostPageRules.ts` + `components/LostPage.tsx` + `app/not-found.tsx` (an address that isn't a page; rule 300),
  `needsYouRules.ts` (does a reply wait on the owner, what it offers, the words it names as buttons; rules 68, 263),
  `missedRules.ts` (a session's missed approvals as one card, answered once; rule 310),
  `onlyReadsRules.ts` + `onlyReads.ts` (does a step only look at something? The mildest level of Bypass permissions; rule 311),
  `promptCardRules.ts` + `components/hub/PermissionPrompts.tsx` (the Allow / Deny cards that float over every page: which one shows,
  "not now", and when a tap counts; rule 312),
  `stopRules.ts` + `serverStops.ts` (when and why Daedalus's own server stopped by itself; rule 298; ended by a coding session's Git
  Bash, and the server's own scheduled task in watchdog.ps1 that makes that far less likely: rule 309),
  `restarts.ts` + `restartRules.ts` (rule 131: why a machine was gone: restarts, crashes, sleep from its System log),
  `lightMode.ts` (rule 130: a small machine's optional background work off),
  `buildRepair.ts` (rule 127: a build left incomplete by an update that died is noticed, said, and repaired by the machine itself),
  `selfUpdate.ts` (Fleet -> Versions: build stamp, how far each machine is behind
  GitHub, wait-until-idle, the detached `scripts/self-update.ps1` / `.sh`),
  `machineLoad.ts` + `cpuRules.ts` (CPU and what uses it (rule 122) / memory / commit / GPU / biggest processes each minute,
  carried by the heartbeat; feeds Health, run placement and Run somewhere),
  `fleetPause.ts` (one vault flag that holds every machine's autonomous work),
  `machineSetup.ts` (Fleet -> Setup: each machine's MCP servers, plugins, skills, CLI
  versions, Ollama models as names only; MCP server / plugin off-on through Claude's own CLI),
  `skillCopy.ts` (Fleet -> Setup -> copy one of your own skills to another machine: pack, check, stage, swap),
  `accountUsage.ts` (Fleet -> Accounts: meters added up per login fingerprint; Claude's
  "you've hit your limit" lines; `withAccountLimits` for placement and Run somewhere; pure, tested),
  `remoteLog.ts` + `remoteCheck.ts` (Fleet -> Remote actions: every cross-machine request logged on
  both ends, shared in the vault, cross-checked for requests the named sender never sent),
  `fallback.ts` + `fallbackPlan.ts` (a reply / new session whose plan hit its limit carries on with the
  next ready tool, conversation included; `fallBack` in sessionActions.ts; plan is pure, tested),
  `acpAgents.ts` / `acpPresets.ts` / `acpClient.ts` / `acpPolicy.ts` / `acpStore.ts` (Agent Client
  Protocol agents as session tool "acp": per-machine commands, the JSON-RPC client, what they may do,
  and Mission Control's own record of their threads), `localModel.ts` (the local model that is running),
  `runPlacement.ts` `pickLocalMachine` + job mode "local" (another machine's local model for a run's
  routine text task; rule 42),
  `github.ts` + `githubReport.ts` + `githubDocs.ts` (/github: every repository on the owner's GitHub
  accounts, changes, waiting-on-you and Claude-written reports; rule 44),
  `repoTasks.ts` + `repoTaskRules.ts` (/work: the tasks the repositories mention, assigned to the owner or
  the fleet and started from there; rule 45), `workHome.ts` (the one machine Work lives on; rule 48),
  `levelup.ts` + `levelupRules.ts` (LevelUp hand-offs: the owner's planning app hands tasks and projects to
  the fleet, approved before they run, filed by client / personal area; rule 46),
  `appearance.ts` (preset options as data-* attributes) + `lookCustom.ts` (the free-form look: any colour,
  installed font, zoom, radius, background picture, menu order / names / hidden, saved looks; its CSS builder is
  self-contained because the pre-paint boot script embeds its source; every value validated:
  scripts/test-look.mjs), `fleetLook.ts` (a look pushed to every machine: vault Cluster/look.json, served at /api/look,
  applied once per push by components/FleetLookSync.tsx unless the browser opted out; cleaned on both ends),
  `board.ts` (/city: one live list of everything, and the office view), `hubRoute.ts` (the Hub's Auto),
  `fleetAgents.ts` + `fleetAgentRules.ts` (/agents), `connections.ts` + `connectionRules.ts` (/connections, subscriptions; what it says: rule 346),
  `workbenchRules.ts` (which folders are projects, what the Workbench opens on, how its parts stand; rule 347; its layout app/workbench.css),
  `agentListRules.ts` + `components/hub/BuiltinAgents.tsx` (the standing agents as a list), `components/ui/RemoveButton.tsx` (the one button that takes something away: it asks first; rule 360); rule 348,
  `fleetSaysRules.ts` + `components/ui/folds.ts` (what each folded part of Fleet says about itself; rule 349), `FoldCard` in components/InboxParts.tsx (the Inbox's; rule 350),
  `githubViewRules.ts` (the order, names and words of the GitHub page), `components/ui/PhoneFold.tsx`, `FewFirst`'s `step` (long lists; rule 351),
  `settingsSaysRules.ts` + `components/settings/` + `components/ui/PartGroup.tsx` (Settings: what each part says, its rows, the field that finds a setting; rule 352),
  `commandSaysRules.ts` (Command: what is wrong on the other machines, what its parts say; rule 353),
  `toolsLibrary.ts` + `toolRules.ts` (/tools), `modules.ts` + `moduleList.ts` (/modules, /levelup); rules 49–53,
  `codeOps.ts` + `codeApi.ts` + `codeChecks.ts` + `sessionLimits.ts` (the Workbench: diff, files, git, undo points, checks,
  limits; rules 80-83), `people.ts` (assistants: names and roles; rule 84), `terminal.ts` (rule 85),
  `inboxRules.ts` + `push.ts` + `pushCrypto.ts` (the Inbox, brief and phone notifications; rule 86; when a question waits for
  whoever sits at its session, and which notifications are taken away: rule 259; `alertRing.ts`: when the phone last rang, so
  alerts close together ring once: rule 264),
  `peerWaitRules.ts` + `fleetAsk.ts` (no page waits for a machine that doesn't answer; one question to every machine; rule 265),
  `deltaRules.ts` (a page that looks again gets what changed; rule 266; one job by itself, rule 291),
  `codexSignIn.ts` + `codexSignInRules.ts` (is Codex's sign-in really good, and signing it in again from any browser; rule 267),
  `incidents.ts` + `incidentRules.ts` (/incidents: an app's failure alert → Autopilot fix → pull request → note to the people it hit; rule 191), `qr.ts` (the Inbox's Add your phone code; rule 119),
  `talos.ts` + `fleetSnapshot.ts` + `talosNotify.ts` + `telegramFailover.ts` (Talos on Telegram controls
  the whole fleet: snapshot, ask, get, confirm cards for any change, notifications, digest, failover; rule 47),
  `team.ts` + `teamParse.ts` (Command -> Team: named teammates in their own sessions, @mentions and
  "@Name: task" hand-offs, settled by the scheduler's `teamTick`),
  `sessionTools.ts` (the registry of session tools) + `sessions.ts` /
  `hermesSessions.ts` (readers) + `sessionActions.ts` (reply / new / stop,
  locally and on other machines),
  `registry.ts`, `usage.ts`,
  `arena.ts`, `evals.ts`, `llmTools.ts`, `telegram.ts`, `guideContent.ts`,
  `helpContent.ts` (the Help panel's per-page help, how-tos and glossary:
  give every new page an entry in `PAGE_HELP`; `components/HelpDrawer.tsx`
  renders it, `/api/help/ask` answers questions from the guide).
- Operator pages beyond chat: `/tasks` (kanban + Orchestrator panel),
  `/schedule` (what runs by itself, and the week ahead), `/library` (vault doc browser), `/graph`
  (canvas force-sim knowledge graph — hand-rolled, no graph lib).
- `components/` — UI: `store.tsx` (global chat/mission state, OS-verb
  harvesting), `Shell.tsx`, `ChatThread.tsx`, `SettingsSection.tsx`,
  `GuideSection.tsx`, `Markdown.tsx` ([[wikilinks]] → obsidian:// links).
- `data/*.json` — runtime state (git-ignored; registry.json holds plaintext
  API keys). The installers add the local chat model to it through
  `scripts/register-local-model.mjs` — parse and rewrite whole, never patch
  the file as text, and never overwrite one that will not parse. `.env.local` — machine config (`VAULT_DIR`, `EMBED_*`,
  `OPENCLAW_CMD`, `HERMES_BIN/CMD`).
- Vault: `VAULT_DIR` → app writes under `Agentic OS/` (Memory.md, Goals.md,
  Journal/, Chats/, Missions/, Agents/, Workspaces/<name>/, Guide.md, Home.md,
  Rules.md, Weekly/, Archive/).

## Hard-won rules — do not relearn these the painful way

1. **`data/*.json` is the source of truth. Never module-cache it.**
   `instrumentation.ts` (scheduler) and route handlers are *separate module
   instances*; an in-memory cache in one is invisible to the other. Missions
   use per-mission read-modify-write.
2. **Never cache a failed agent probe permanently.** Cold-booting CLIs time
   out; successes may be cached, failures get a 60s TTL (see `lib/system.ts`
   and the agents route).
3. **`ACCENTS.base` is a CSS var** (`var(--ac-*)`). Never string-concat alpha
   onto it — use `.border`/`.soft`/`.glow`. SVG colors from ACCENTS must go
   via `style={}`, not presentation attributes.
4. **Theme** = `data-theme` on `<html>`, applied by a pre-paint boot script in
   `layout.tsx` (`suppressHydrationWarning` there is intentional).
5. **When you add or change a feature, update `lib/guideContent.ts`** — it's
   the in-app manual *and* it's exported to the vault daily so agents can
   answer questions about the OS via RAG.
6. **OS verbs** (`<remember>`, `<goal>`, `<journal>`, `<mission>`) are
   harvested from chat replies only; mission outputs are never harvested
   (anti-recursion). `<mission>` goes through the approval gate.
7. **Approval protocol is mirrored in OpenClaw's workspace** —
   `~/.openclaw/workspace/TOOLS.md` teaches Talos the curl commands for
   Telegram approvals. If API ports/paths change, update that file too.
8. **Every CLI child gets `cleanEnv()` (lib/runners.ts), never `process.env`.**
   It strips `CLAUDE_*`/`ANTHROPIC_*` so a server launched from inside a Claude
   Code session doesn't poison CLI auth, and — subscription only, the default —
   every provider API key (`API_KEY_VARS`), so a key in `.env.local` for Studio
   can't switch Claude or Codex to per-token billing. `MC_ALLOW_API_KEYS=1`
   opts a machine out. A new spawn site that passes `process.env` reopens that.
9. `ChatThread.tsx` has contained a literal NBSP (U+00A0); if exact-match
   editing fails there, that's why.
10. Keyless endpoints: `hasKey` in the registry GET means "ready", which is
    true for localhost base URLs with no key. Authorization headers are only
    sent when a key exists.
11. **In-flight runs die with the server process.** Never rebuild-and-restart
    while a schedule/mission/orchestration is running — check the mission log
    and Ops Pulse queue first.
12. **Don't run concurrent arena battles with local/CLI fighters** (Ollama,
    Hermes) — simultaneous runs per agent make them error. Sequential battles
    only. Cloud APIs tolerate it.
13. Canvas/React traps (from /graph): a conditional *sibling* remounts a
    non-keyed canvas and orphans its animation loop — mount canvases
    unconditionally, overlay empty-states. And rAF is fully suspended in
    hidden tabs — pair every frame with a timer fallback if work must settle
    off-screen.
14. **A cap that fills in directory order is a silent blind spot.** The vault
    index once stopped at a global passage cap inside `Sessions/`; Missions,
    Journal, History, Chats and Agents contributed zero passages and search
    still "worked". The index is budgeted per folder, newest first
    (`FOLDER_BUDGETS` in `lib/vaultSearch.ts`); `GET /api/vault/rollup` reports
    passages per folder. Give any new high-volume folder its own budget.
15. **Agent behaviour lives in the vault, not in code.** `Agentic OS/Rules.md`
    is injected whole into every call (`readRules()` in `lib/vault.ts`); only the
    OS-verb tag syntax (`VERB_HINT`) stays in code, because the harvester parses
    it. Keep literal verb tags out of any default rules text — an agent quoting
    its rules in a chat reply would have the quoted tag executed.
16. **Never ask "is it Claude?" and treat everything else as Codex.** The
    session layer did that in ~50 places, plus four regexes that only accepted
    `claude:` / `codex:` keys, so a third tool would have been labelled,
    resumed and billed as Codex with no error. Tools live in ONE registry,
    `lib/sessionTools.ts` (client-safe): use `toolLabel` / `toolShort` /
    `toolRunsOn` / `resumeCommand` / `asSessionTool` / `SESSION_KEY_RE`, and
    capability flags (`canFork`, `canMove`) instead of naming a tool. Adding a
    tool = a registry entry, a session reader (`lib/hermesSessions.ts` is the
    pattern for a tool that keeps a database instead of files), and a branch in
    `execute()` in `lib/sessionActions.ts`.
17. **A CLI that cannot stop and ask must be limited by what it is given.**
    Hermes's non-interactive modes auto-approve, so access levels are enforced
    with `-t <toolsets>` (`HERMES_TOOLSETS`; an explicit list replaces the
    configured one — checked in Hermes's source, not assumed). Prompts go as an
    argument with `shell: false`: through cmd.exe a newline ends the command.
18. **Whoever judges or builds on a result must see all of it.** The first
    project run clipped a worker's output at 7,000 characters for the reviewer;
    the reviewer saw "…(shortened)", took it for the worker's own truncation and
    rejected good work. Pass results whole, or say in the prompt that the cut is
    the system's. And tell an assembler how each piece was checked — left out,
    it reported reviewed work as unreviewed.
19. **Cheap models need a leash, not just a lower price.** A free model given a
    research task made 66 web calls in nine minutes. Hermes workers get a
    turn cap (`HERMES_TURNS`) and every run task a time budget
    (`TIME_BUDGET_MS`); past it the worker is stopped and the task escalates.
20. **Auto must never reach for a pay-per-token model on its own.** Registry
    LLMs with a key are out of `routablePool()` unless `autoRoute` is set.
    Before this, one benched Claude left a single Grok API key as Auto's whole
    pool and every Auto task went to it.
21. **A run may name a check; only the machine may define one.** Check commands
    live in `data/project-checks.json` on each machine and are changed only
    through that machine's `/api/runs/checks`. Never read a command from the
    vault, a plan, a job or another machine's request: the vault is writable by
    anything that syncs it. `acceptRequest` refuses mode `check` outright.
22. **A headless Claude that asks permission waits ten minutes for an answer**
    (`HEADLESS_WAIT_MS`, lib/permissions.ts). A reviewer that tried to "just run
    the tests" sat there until its own five-minute limit. Planners and reviewers
    run with `readOnly` (`--disallowedTools Bash,…`) in the project folder: they
    read the real files and cannot stall. Timeouts must `killTree`, or the real
    process outlives the shell that was killed.
23. **Small local models read the shared brain; they do not write to it.**
    `WRITE_TOOLS` (lib/llmTools.ts) are withheld from local endpoints and
    refused at execution; the OS-verb hint is left out of their system prompt.
    As a project-run worker (`localWork` in lib/runs.ts) it gets one plain
    completion with `injectMemory: false` and no tools, only for routine
    answer-only tasks with no web or checks, once per task, and its failure
    does not use up an attempt. Keep its prompt short (`LOCAL_PROMPT_MAX`):
    Ollama sizes context from the machine's memory and cuts long prompts
    silently. Tell it plainly not to repeat itself — told to end with
    "RESULT: what you produced", gpt-oss pasted its whole answer twice and was
    rejected for it.
24. **The vault is a OneDrive folder: a rename can be refused.** While a file is
    being uploaded or read, `rename` onto it fails with EPERM/EBUSY for a moment.
    Use a retrying replace (`replaceFile` in lib/runs.ts) for anything rewritten
    often, or a step is silently lost.
25. **Send work only to a machine that says it can do it.** Reachable is not
    enough: a machine on older code accepts a job and silently drops fields it
    doesn't know, such as a run's model choice and turn cap, so a Hermes task
    there could run on a paid model with no leash. Run tasks go only to machines
    whose shared summary carries `runWorker` (`RUN_WORKER` in
    lib/sessionShare.ts); bump it when the contract a worker must honour grows.
26. **A protocol marker is not part of the deliverable.** Workers end with a
    "RESULT:" line; a reviewer read it as part of a four-line poem and rejected
    good work, twice. Reviewers are told the marker is ours. And a rework reply
    to an answer task REPLACES the old result (the rework prompt asks for the
    whole corrected answer); appending it showed the reviewer two copies. Only
    edit tasks append, because their real work is on disk.
27. **A run never commits the owner's own work.** A branch is made only on a
    clean working tree (lib/runGit.ts); nothing is pushed, merged, reset or
    deleted; hooks run. Edit tasks take turns in a folder, so each task's diff
    and commit hold only its own changes.
28. **A headless Claude starts every MCP server the owner has.** On Raider18
    that included two WanGP servers reserving ~3.9 GB of memory each, per
    `claude -p`. A planner, a worker and a reviewer at once pushed the PC to its
    commit limit and Mission Control and Ollama crashed (0xC0000409). Mission
    Control's own work passes `--strict-mcp-config` (`noMcp` in runAgentText,
    `isolated` jobs, Help); chats, missions and schedules keep the owner's
    servers because they may use them.
29. **A server that dies leaves its CLI children running.** On Windows the
    recorded pid is the shell, which dies too, while `claude` (its child) kept
    running for fifteen minutes in a project folder, allowed to edit files, with
    nobody to read its output. Jobs carry `serverPid`; a new server stops
    the ones an earlier process left running, found by parent id and checked by
    command line and start time (`orphanProcesses` in lib/sessionActions.ts).
30. **An update must outlive the server it replaces, and must not cut anything off.**
    Fleet -> Versions -> Update is a session job (mode `update`), so it travels and is
    re-checked like a reply. The target waits until `updateBlockers()` is empty (rule 11)
    and holds new jobs meanwhile; only the scheduler's module instance starts it, because
    only that instance can see project-run steps in flight. The work is a DETACHED script
    (it is what kills the server) that reports through `data/update-status.json`; the job
    is settled by the server that comes back, when it is serving the new commit
    (`data/running-build.json`, written at start from the build stamp
    `.next/mc-build.json`). Jobs of mode `update` are exempt from the orphan sweep. A
    request names no code, command or address: the target pulls its own branch from its
    own remote, and a failed build goes back with `git reset --keep`. Bump `SELF_UPDATE`
    when the contract changes. Testing tip: stepping a folder back past the commit that
    added a script removes the script too.
    New commits come in with `git fetch`, then `git merge --ff-only refs/remotes/origin/<branch>`, never with `git pull`: pull reads what
    it fetched back from .git/FETCH_HEAD, which every other fetch in that folder writes too, and the app looks at GitHub by itself.
    Both in one second ended Raider18's update with "Cannot fast-forward to multiple branches" (2026-12-31; measured in a race: 34 of 40
    pulls failed, 0 of 40 this way). Each step is tried three times. scripts/test-installer-code.mjs runs the real installers
    (`--sh`: the Mac's, through Git Bash) on throwaway copies and refuses a new `git pull` in lib, scripts or the installers.
31. **Memory on Windows means the COMMIT charge, and a missing number is not a full one.**
    Raider18 crashed at its commit limit with 20 GB of RAM free, so lib/machineLoad.ts
    measures commit (RAM + page file) from `Win32_PerfFormattedData_PerfOS_Memory`.
    `Win32_OperatingSystem.FreeVirtualMemorySize` came back EMPTY and read as "100% full"
    when the counters said 80%: treat a missing value as unknown, and cross-check a new
    system metric against a second source before acting on it. MEM_WARN / MEM_FULL live
    in the pure lib/runPlacement.ts so its test covers them; a load older than 5 minutes is
    unknown, never "avoid".
32. **The fleet pause holds work nobody is watching, not work someone just asked for.**
    `isPaused()` (lib/fleetPause.ts, a vault file read fresh each time) gates the master's
    AI-starting duties, `runsTick` (commands still apply) and, in the pump, ISOLATED jobs
    and checks (project-run work). Replies, new sessions, Run somewhere, chats and
    missions started by hand still run, and updates still run (pause -> update -> resume).
    A new background duty that starts AI work must check `isPaused()` too.
33. **Change another tool's configuration only through its own CLI, and share only names.**
    Claude Code rewrites ~/.claude.json constantly, so Fleet -> Setup never edits it:
    `claude mcp remove -s user` after saving the definition to data/mcp-parked.json, `claude
    mcp add-json -s user` to restore it exactly, `claude plugin disable/enable -s user` for
    plugins (a plugin-provided MCP server goes with its plugin). The shared inventory
    (Agentic OS/Cluster/setup/) carries names, kinds, command FILE names and versions:
    never args, env or headers, which hold keys. A setup change is a session job (mode
    `setup`) with access "edit": another machine may make it only when that machine allows
    file edits. Test with a throwaway server, not the owner's (verified: definition and
    env restored byte for byte).

34. **A login's limits are the account's, not the machine's.** Four machines on one Claude login share one
    allowance, so meters carry `account` (a 12-hex hash of the account id: `accountUuid` from
    ~/.claude.json, `tokens.account_id` from ~/.codex/auth.json, read alone; never an email or token)
    and `withAccountLimits` (lib/accountUsage.ts) makes a limit seen on one machine count on all of them
    for placement and Run somewhere. Claude Code records no usage figure, only the moment a limit is hit
    (an `"error":"rate_limit"` line with "resets 6:10pm (Zone)"), so that is what the Claude meter uses;
    the reset is the first such clock time AFTER the line. (Since rule 277 a headless run tells how much is used;
    this stays for a limit hit between two readings.) Test: scripts/test-account-usage.mjs.
35. **Log a cross-machine action on both ends, and trust neither end alone.** Requests can arrive through
    the vault, which anything syncing it can write. `acceptRequest` logs every request ("in", carried out
    or refused), `startJob` / `decideFleet` / the copy route log what was sent ("out"), and
    `crossCheck` (lib/remoteCheck.ts, pure, tested by scripts/test-remote-log.mjs) flags an "in" whose
    named sender's own log, recent and reaching back far enough, has no matching "out". The log is
    append-only JSON lines, and "changed since last shared" is the FILE's time, not a flag: route
    handlers write it, the scheduler's instance publishes it (rule 1). A new remote endpoint that acts
    must log too.
36. **A copied skill is untrusted input that may contain scripts.** It travels only as a setup job with
    access "edit" (the receiving machine must allow file edits), is checked on arrival (name pattern, no
    absolute paths, no "..", no links, file and size caps, SKILL.md present), written to a staging folder
    outside ~/.claude/skills and moved into place in one step. A different skill of the same name is
    replaced only when asked and kept in ~/.claude/skills-replaced (outside the skills folder, so Claude
    doesn't load it). The package rides on the request only and is never stored in the job store.

37. **A fallback carries the conversation, never the credentials, and never for a run's workers.** `execute()`
    in lib/sessionActions.ts calls `runTool`, and only an error that `isLimitError` (lib/fallbackPlan.ts)
    recognises moves a reply / new job to the next step of THIS machine's data/fallback.json order whose
    `stepReady` is true. The first message is `handoffPrompt` (who it replaces and why, the history newest
    first within a budget, saying what was cut: rule 18, then the message). `isolated` jobs (project-run
    workers) never fall back: runs place their own tasks. The local model only for answer-only jobs, with a
    6,000-character prompt and no memory written (rule 23). The job keeps its `tool`; `fellBack` says who
    answered, and travels in `resultOf` so the requesting machine sees it.
38. **"Send when free" waits on the machine that has the session, and only a machine that says it can.**
    `whenFree` replies stay "queued" with a `waitReason` until `waitReasons()` finds nothing ahead of them
    on the same key, the session ended, and its meter not limited; then they continue the session (no
    fork; a branch: rule 304). They expire after 24 hours, and the requester's 30-minute expiry is stretched for them. A remote
    target must advertise `queue` (QUEUE in lib/sessionShare.ts, rule 25): an older one would drop the
    field and fork at once. Bump QUEUE if the contract changes.
39. **An ACP agent is named by id; its command is the machine's own.** data/acp-agents.json is changed only
    through the machine's local /api/hub/agents-setup; other machines see `acpAgents` (id + label) and a
    request naming an id that isn't switched on is refused (rule 21's reasoning). Mission Control never
    calls ACP `authenticate` (Gemini offers a billed API key) and strips API keys and GOOGLE_CLOUD_PROJECT /
    GOOGLE_GENAI_USE_VERTEXAI from the agent's environment. Permission answers come from
    lib/acpPolicy.ts: allow ONCE only (an "always" may be saved in the agent's settings), commands /
    deletes / unknown kinds refused at every level, fs reads and writes inside the session folder only.
    Resolve the command to an absolute path (`resolveAcpCommand`): the server's PATH is not your
    terminal's, and `where gemini` also lists npm's extensionless script that cmd.exe can't run.
    And a CLI installed with `npm install -g` from a terminal INSIDE the Claude desktop app (MSIX) lives in
    that app's private %LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\npm: it works in Claude Code's
    shell and doesn't exist for the server (`fs.existsSync` false). Raider18's Gemini CLI is one.
    Test: scripts/test-fallback.mjs; a mock agent is the quickest end-to-end check.
40. **Team hand-offs are background work: one instance sends them, the pause holds them, a cap ends them.**
    Only the scheduler's `teamTick` settles teammates' jobs and sends hand-offs (rule 1: two instances would
    send one twice); hand-offs are held while `isPaused()` (rule 32) and stop after MAX_HOPS without the
    person; a teammate never hands to itself. Messages to a teammate with a session are `whenFree` replies,
    so they queue behind each other. A fallback moves the teammate to the new session (`fellBack`, not local).

41. **A Node crash on Windows leaves no trace by itself, so start the server bare and read exit codes.**
    libuv calls `SetErrorMode(SEM_NOGPFAULTERRORBOX)` in every Node process (src/win/core.c), so Windows
    Error Reporting is never invoked: no Application Error event, no WER entry, and LocalDumps (set for
    node.exe on Raider18, 2026-11-27) don't fire either; verified with a real 0xC00000FD test crash. And a
    child libuv spawns sits in a job with KILL_ON_JOB_CLOSE (src/win/process.c), so under `npm start`
    npm's death killed the server too. server.cmd therefore runs `node node_modules\next\dist\bin\next
    start` directly. Raider18's server died six times (2026-11-14..26) with 0xC0000409 (fail-fast),
    nothing logged, no Node report, memory fine, not tied to jobs or the watchdog; Node was 24.15.0
    (libuv 1.51.0), now 24.22.3 (libuv 1.52.1). A debugger is the only thing that sees such a crash, so
    when Sysinternals ProcDump is installed (%LOCALAPPDATA%\Programs\Sysinternals\procdump64.exe;
    Raider18 since 2026-11-27, licence accepted by the owner) `startCrashMonitor` in lib/serverLog.ts
    attaches it to the server at start (`-e -ma -n 1`, detached; dumps in %LOCALAPPDATA%\CrashDumps\node,
    newest 3 kept; the watchdog logs a fresh one). NEVER force-kill procdump64.exe: as a debugger, its
    death ends the server too (tested). Stop it with `procdump64 -cancel <server pid>`, or
    MC_NO_PROCDUMP=1. Editing server.cmd while it runs: cmd.exe reads a batch file live, so restart the
    server after changing it (once it ran the new line by itself).

42. **A local model is loaded only where it fits, and lent only by id-less request.** On Windows Ollama
    commits ~1.4x a model's size even with every layer on the GPU (gpt-oss:20b: 69% -> 94% commit on
    Raider18, 2026-11-27); inkling-2-mini (18.3 GB) would have crashed it. `localModelFits`
    (lib/localModel.ts) allows a load only if commit stays below MEM_FULL afterwards (or the model is
    loaded already), and EVERY place that loads one checks it: a run's own local worker, a "local" job
    (on acceptance and again before loading), the fallback's local step. Another machine's model is used
    through job mode "local": answer only, the target's OWN model choice (the request names none), no
    tools or memory (rule 23), one at a time per machine, held by the fleet pause. A machine advertises
    `localModel` {model, gb, fits} in its summary (that field is the capability: older versions don't
    send it); `pickLocalMachine` (lib/runPlacement.ts, tested) takes LAN first, then most free memory,
    never one at MEM_WARN, busy with a local task, saying it doesn't fit, or avoided. Spreading runs only.
    Chats (/api/llm) and Auto, missions and schedules (`runLlmText`, and Auto's pool) check it too (`localLoadRefusal`, 2026-12-01).

43. **Keep the owner's change write-up current.** docs/Mission-Control-Changes.docx is the owner's running
    summary of what changed and what is waiting on them. It is generated by docs/changes/build-changes-doc.mjs
    (all wording lives in that script; the commit appendix comes from git). When the owner asks for a change
    to the app, add it there (SECTIONS, WAITING, HISTORY, META.updated), run the script, and commit both
    files with the change. The repository is public: no emails, keys, tokens or account ids in it.

44. **The GitHub dashboard reads other people's words: the writer gets no tools, the data stays here.**
    lib/githubReport.ts collects with the GitHub CLI's own sign-ins (`gh auth token --user`, held in memory
    for one collection, never stored or logged; gh must be signed in from a NORMAL terminal, not the Claude
    app's). Commit messages, issues and documents may contain instructions, so the per-repository (Haiku) and
    overview (Sonnet) reports run with every Claude tool disallowed, MCP off and an empty working folder,
    with the data fenced as data; nothing they write is acted on. data/github-report.json is local only:
    private repositories never go to the vault. Without a sign-in only public repositories are listed and the
    overview must say details are missing (it once called a busy week "no activity"). Document reading
    (status-doc names, .docx text, "waiting on you" sections) is pure: scripts/test-github-docs.mjs.

45. **Work hands repository tasks to the fleet; Mission Control proposes, the owner (or a switch) starts.**
    lib/repoTasks.ts syncs tasks from each GitHub report (status-document items, GitHub's own owner signals,
    open issues) under stable ids (repository + source + normalized words), so status, assignee and notes
    survive re-syncs; one that leaves its document is flagged, never deleted. Assigning by rules
    (lib/repoTaskRules.ts, tested): an owner-only action must START with its verb ("Sign in…", "Paste…",
    "Merge #100 / … change"), or ask the owner to provide a secret, because the same words inside a feature
    ("Merge variable resolution… job changes", "password-policy section") are development work; a re-run
    redoes only Mission Control's own picks, never the owner's. Where a repository lives: this machine's
    folders by git remote, others' by folder/project name. Smart assign asks Claude with no tools. Starting
    is an ordinary session job or Team message (answer only unless set otherwise and allowed there);
    `workTick` (scheduler instance only) follows it to Review. Auto-start is off by default, one at a time,
    two running at most, held by the fleet pause. Local data only (private repository text).
    Fresh code before work: Raider18's usip folder was 636 commits behind GitHub and a task answered from it.
    `freshenFolder` (lib/gitFresh.ts, tested on throwaway repos: scripts/test-git-fresh.mjs) fetches and
    fast-forwards a folder on this machine before Start, ONLY when nothing local can be lost (no uncommitted
    tracked changes, no local-only commits); otherwise an edit task is refused and an answer task is told its
    copy may be old. Folders on other machines can't be checked from here: their prompt says to compare first.
    Git note: after `gh auth login` for two accounts, Git Credential Manager kept only the last one, so this
    repository has a local credential helper (`gh auth token --user igrant9679`) in .git/config.

46. **LevelUp hands work in; Mission Control calls out, and runs nothing the owner hasn't approved.** LevelUp
    (the owner's planning app, a cloud service; repo igrant9679/levelup-second-brain, its side in
    server/_core/fleet.ts) keeps each hand-off with a state. Mission Control stays on 127.0.0.1: the
    scheduler's `levelupTick` (lib/levelup.ts, every minute, only where data/levelup.json holds a key — a
    credential: never shared, logged or put in the vault) CALLS LevelUp's /api/fleet/v1 and moves items on
    with the pure rules in lib/levelupRules.ts (scripts/test-levelup.mjs): propose a plan → wait for approval
    (in LevelUp, or Work → Approve) → start it as a Work task (origin "levelup"; `startTask` refuses one
    without `approval: "approved"`; Start-all and auto-start skip them) → report the result → mirror accept /
    cancel / send back. Placement: a repository the task names (its best place), else the area's work folder
    (data/areas.json, chosen from folders the fleet already uses), else this machine's HOME FOLDER, ANSWER
    ONLY: with no folder chosen nothing may change files anywhere. Only the machine that claimed an item moves
    it on (LevelUp enforces it too). The fleet pause holds starts (a hand-off may be planned for a day nobody
    watches). Each pass also sends LevelUp the owner's Work items (to do / to review, with their area) for
    its Fleet panel: that is private repository text going to the owner's own LevelUp account, by design.
    Areas: LSI Media, CommunityForce, MeYouSocial (+ more in data/areas.json) and Personal; repositories get
    theirs from data/areas.json, else an obvious name match (`areaOfRepo`). A repository the task names is used
    only when it isn't another area's (planFor, `repoAreas`): an LSI Media hand-off once ran with edits in the
    MeYouSocial repository because its notes mentioned it (2026-11-29).
    Updates and the Overview (LevelUp build -298): while the Work home holds a hand-off it adds progress notes
    (`progressNote`, pure: "Still working: N min so far on …" after 10 min then every 30, "Held: the fleet is
    paused", "Waiting for its start day", "Saved in Fleet Outputs: …"; each said once per state, judged from the
    hand-off's own updates, so restarts don't repeat them); LevelUp notifies the owner by their setting. Every 4 h,
    or soon after the owner presses Refresh in LevelUp (`overviewAskedAt` on GET /items), it sends PUT /overview:
    `overviewFrom(buildSnapshot({peers:false}), …)` + `workCounts` + the hand-offs + the vault backup. Names,
    counts and short texts only (no keys, addresses or prompts); LevelUp cleans it again. An older LevelUp without
    /overview just logs a warning. Tests: scripts/test-levelup.mjs (16).

47. **Talos controls everything, through one door, and every change needs the owner's yes.** The owner wants
    full control of the fleet from Telegram, "as if using Mission Control directly", with a Telegram "yes" as
    the only confirmation (no PIN; Talos's own command access is NOT to be restricted). /api/talos
    (lib/talos.ts): `ask` (Claude, no tools, over `buildSnapshot`, lib/fleetSnapshot.ts), `get` (any GET
    endpoint, here or on another machine via peer GET /peer/talos-get), `act` (any POST/PUT/PATCH/DELETE →
    a confirm card: single-use, 10 minutes, nothing runs yet) and `confirm` (the owner's reply relayed word for
    word; only a plain yes runs it, `isYes`; claimed before running so it can't run twice). The manual
    (`buildManual`) is generated from app/api/**/route.ts: doc comments PLUS the body fields, actions and query
    parameters read from each handler's code, so a new endpoint is usable by Talos at once — keep route doc
    comments current. A card for another machine runs there through POST /peer/talos-call only where that
    machine allows edits from the fleet (remoteReplies "edit"), logged on both ends (kind "talos"). Cards can't
    call /api/talos itself. Local-only data (Work, the GitHub report, LevelUp link) is fetched from its machine
    over the LAN (`localPart`, GET /peer/talos-local) and never put in the vault. Notifications + morning digest:
    lib/talosNotify.ts (`talosNotifyTick`, master only, each event once, quiet hours held for the digest,
    approvals/health left to their existing alerts). Failover: lib/telegramFailover.ts (a standby starts its
    OpenClaw gateway only after the primary's heartbeat is `minutes` old, stops it as soon as it returns;
    never on the primary; the standby must be prepared by the owner with its gateway stopped). The primary's age is
    `primaryAgeMinutes`: a primary answering on the LAN is alive whatever its heartbeat says, and a standby whose own
    OneDrive stopped (`selfSyncStalled`) can't judge, so it does nothing (2026-12-01: WINAI5, the standby, had a stalled
    OneDrive and saw Legion7 as 14 hours quiet). Standby: WINAI5 (OpenClaw 2026.7.1, task "OpenClaw Gateway" with its
    logon trigger off so `gateway start` still works). Settings:
    data/talos.json. Pure parts tested: scripts/test-talos.mjs. Talos learns all this from
    ~/.openclaw/workspace/TOOLS.md on the Telegram machine ("Mission Control: full control").
    JARVIS (/jarvis) has the same control: `op: "command"` (`commandFleet`) turns any request in plain words into
    an answer or ONE confirm card (Claude, tools off, over the snapshot + manual, up to two rounds of 4 reads first); JARVIS
    reads the card out and a spoken or typed yes / no confirms or cancels it (anything else cancels it and is
    taken as a new request). Talos may use the same op instead of choosing endpoints itself.

48. **Work lives on ONE machine, the Work home (Legion7, the owner's choice: Raider18 is often off).** Before,
    every machine whose GitHub CLI was signed in kept its own copy of the same tasks and assigned them on its
    own (three copies on 2026-11-28). lib/workHome.ts: vault Cluster/work-home.json names the home; only it
    runs `workTick`, `afterGithubReport` (the Work sync) and `levelupTick`, and only its tasks are in the Talos
    snapshot. On every other machine /api/work is answered by the home over the LAN (peer GET/POST /peer/work;
    the home answers a forwarded request itself, header x-mc-work-proxied, so two machines can't bounce it), so
    Work, LevelUp's connect and the areas work from any machine, stored on the home. A POST there needs the home
    to allow edits from the fleet. Moving: Work → "move Work to…" on the current home packs data/repo-tasks.json,
    repo-tasks-settings.json, areas.json and the GitHub report to the new home (POST /peer/work-import; what was
    there kept in data/work-backup-<time>/; the LevelUp key stays put: connect again). Old copies elsewhere are
    left on disk, unused. The home keeps a fresh GitHub report even without its own GitHub sign-in: every
    30 minutes `borrowGithubReport` takes the newest report another machine made (LAN only) and syncs Work.
    Unset home = the old behaviour.

49. **The Studio look, the Hub and the Board are a new front, not new powers.** Look version 3 makes
    "Studio" the default (palette "iris", surface "studio", frame `data-shell="studio"`: TopBar.tsx, the menu
    on the side edge, plain titles, one accent); every browser is moved to it once (the boot script), and the
    older looks are presets built on `DECK_BASE` (lib/appearance.ts). Both frames render; CSS shows one
    (.studio-only / .deck-only), so there is no flash. "/" is the Hub (HubSection.tsx): one box whose Auto
    (lib/hubRoute.ts, pure, scripts/test-hub.mjs) sends a request to Fleet (commandFleet + confirm cards),
    Agent (an ordinary session job on a machine) or Chat (/api/auto, optional `agent`), and SAYS which before
    sending. The old Overview is /overview. The Board (/city, lib/board.ts) is one list of everything the
    fleet is doing or waiting on (Work, LevelUp, jobs, runs, missions, approvals, permission prompts, confirm
    cards) in five states; each item's buttons are plain calls to the API its own page already uses. The
    office view draws one room per MACHINE (the owner's choice), running work as bots at desks.
50. **A fleet agent is a saved prompt plus a place; its run is an ordinary job.** lib/fleetAgents.ts keeps the
    owner's standing agents (name, persona, task, tool, machine or Auto, access, web, schedule) in the vault
    (Cluster/fleet-agents.json). A run is `startJob` mode "new", so access levels, the target's own settings
    and logging all apply. Scheduled runs: the master only, never while paused, each slot once (claimed
    before starting) and only within six hours of its time. Auto placement that lands on a machine whose
    tool isn't signed in retries on the next-best machine, up to three (`isSignInFailure`): found on the
    first test, when Auto picked idle Sabine-1 and Claude there said "Not logged in". Pure rules:
    lib/fleetAgentRules.ts, scripts/test-fleet-agents.mjs. What an agent may use (mayFiles, mayCommands, web, access,
    subAgents) becomes `deniedTools` → job `denyTools` → Claude's `--disallowedTools` (checked against a fixed
    list in sessionActions.ts, `DENIABLE`; verified: with Read withheld, Claude says it can't read). Other engines
    get the limits only as words. A persona may be a vault note (Agents/Personas/<name>.md, `personaFile`, a plain
    name, read fresh at each run). The Hub's Agent mode on Auto retries the next machine on `isSignInFailure`.
51. **Connections shows; it does not hold.** lib/connections.ts gathers sign-ins per machine, models added by
    key (names only) and services from what other pages already know, and never returns a key's value.
    Subscriptions (cost, renewal day) are the owner's notes in the vault (Cluster/subscriptions.json).
    A fleet may MIX logins of the same tool (2026-11-28: two Claude accounts, two ChatGPT accounts). Each is
    its fingerprint (rule 34; Gemini's is a hash of the CLI's active Google address, read alone), has its own
    limit, and can be named by the owner (Cluster/account-names.json, `accountsFrom`). `rankMachines` takes
    `account` to keep a job on one login's machines; the Hub's Agent mode and a fleet agent can pick one.
    Work and project runs pin per TOOL ({ tool: fingerprint }): Work's setting (`accounts` in
    repo-tasks-settings.json) limits automatic assigning to machines on that login (`allowedPlaces`) and
    `startTask` refuses a machine that isn't on it; a run's `accounts` is checked by `blockedReason`
    (lib/runPlacement.ts, tested) on every machine INCLUDING the run's own, and creating a run refuses a
    home machine on another Claude account, because the no-placement fallback is Claude on that machine.
52. **A tool is a form that becomes a prompt.** lib/toolsLibrary.ts: built-in and owner-made tools
    (vault Cluster/tools.json; `fillTool`, lib/toolRules.ts, scripts/test-tools.mjs) are answered by a model
    with no tools of its own; a Claude skill runs as an answer-only Claude Code session on this machine.
    Results stay on the machine (data/tool-results.json).
53. **A module is pages plus, sometimes, a duty; off hides and stops, never deletes.** lib/moduleList.ts
    (client-safe) names them; the state is one vault file (Cluster/modules.json). The menu drops a switched-off
    module's pages, `ModuleGate` (components/useModules.tsx) replaces the page with a way back, and its
    background duty checks `moduleOn` (LevelUp's tick, the daily GitHub report). LevelUp is a module with its
    own page (/levelup) over the same Work tasks. A new optional feature should be a module.
54. **Abacus AI is a session tool paid in credits, so nothing chooses it by itself.** lib/abacusSessions.ts:
    the CLI ships inside Abacus AI Desktop (`abacusBin` finds it; it is NOT on PATH) or installs alone, signs in
    with `abacusai auth login` (the desktop app's sign-in doesn't count), and runs unattended as
    `abacusai -p --output-format json [--resume <id>]`, the prompt on stdin, one JSON result line out
    (`parseAbacusResult`, scripts/test-abacus.mjs). Answer-only = `--permission-mode plan`, edit = `auto`.
    Conversations are files under ~/.abacusai/projects (title, folder, credits, each turn's prompt); the
    replies stay on Abacus's servers, so a thread shows the prompts only. A one-line test cost 5.58 credits of
    the plan's monthly allowance: it is offered where the owner picks a tool (Hub, Agents, sessions) and is
    not in runs' tool order, the fallback ladder or Auto. Its API side (RouteLLM, a provider preset) is a
    model added by key on each machine, also off for Auto unless opted in. Its account fingerprint is a hash of
    the address and organisation `abacusai auth status` prints (asked once per sign-in, only the hash kept in
    data/abacus-account.json): the on-disk owner file differs per machine, so two machines on one login had
    shown as two accounts.
55. **The web front is a sign-in and a relay; every machine still decides for itself.** The owner wanted Mission
    Control from any browser, with everything on by default. front/server.mjs (its own package.json; deployed
    with railway.json; `node front/server.mjs`) serves this same build's PAGES to the signed-in owner and
    never runs its API routes: every /api request goes down a WebSocket that a MACHINE opened to it
    (lib/webFront.ts, started from the scheduler's instance; data/web-front.json holds the address and key: a
    credential, never in the vault or a log). So 127.0.0.1-only still holds: nothing calls in. Each request
    is checked on the machine by lib/webFrontRules.ts (pure, scripts/test-web-front.mjs): the machine's own
    switch (full, the default / view / off, read fresh each time), never /api/web-front itself, no changes to
    endpoints that take keys or set a machine's guard rails (registry, MCP, sharing, run checks, agent setup),
    no window-opening actions; then it is carried out against this machine's own server with header
    x-mc-web-front and streamed back. A changing request is logged (remote log, kind "web"). A new endpoint
    that takes a secret must be added to those lists. The front holds NO state: passkeys (public keys) and
    removals live on the machines and arrive with each connection; a one-time setup code made on a machine
    (15 minutes, single use) lets a browser register the first passkey. The front sends requests to the
    connected machine that says it is master, else the longest-connected one, so backups stand in; the
    connection is passed to other machines over the LAN only (POST /peer/web-front, edit access, logged).
    Trust: whoever controls the front's host or its two secrets can act as the owner within those rules;
    that is the trade the owner chose, and the per-machine switch is the brake. Passkeys are bound to the
    front's address: a new domain means registering again with a setup code.
56. **"Offline" by the vault is not "off": ask the LAN before saying so.** Idris-2-16gb showed offline on every
    machine for two hours (2026-11-28) with Mission Control running: its OneDrive had stopped, so its heartbeat
    file never left it, and from its side everyone else looked offline too. lib/vaultSync.ts pings (LAN, in
    the background, at most once a minute) only the machines whose heartbeat is older than SYNC_STALE_MS, and
    lib/vaultSyncRules.ts (pure, scripts/test-vault-sync.mjs) decides: old but answering = on with OneDrive
    stopped (`syncStalled`, counted as online, shown amber as "OneDrive not syncing"); every answering
    machine old, two or more, none fresh = THIS machine's OneDrive stopped (`selfSyncStalled`). Health check
    "vault-sync" reports both, and Talos says so once a day per machine instead of "offline". Off-LAN
    machines are never asked, so they still read as offline when their file is old.
    OneDrive's client for ONE account can exit while the others keep running (Raider18, 2026-11-30 20:58, as the first
    machine backup uploaded 6,900 files: eleven hours with no sync). `oneDriveTick` (lib/machineUpkeep.ts, scheduler
    instance, every 5 min, Windows) finds the account whose UserFolder holds the vault and, when no OneDrive.exe runs with
    /client=<it>, starts it (`/background`, at most every 30 min); Health's vault-sync check reports it.
    A heartbeat's time is the WRITER's clock: a CommunityForce PC a few minutes behind looked off to the other
    while running, and kept the master lease (6 min outlives the 3 min "off" line) (2026-11-30). readNodes
    (`freshTs`, lib/cluster.ts) also notes when THIS machine saw each node's stamp change and uses the later of the
    two; a stamp from the future is replaced by that moment; an offset over 3 minutes is `clockOffMin`, and Health's
    vault-sync check names the machine whose clock to fix.
    Two PCs with ONE computer name (two mini PCs keep the factory name NUCBOX_M7_Ultra: CommunityForce's WIN-AI3 and
    WIN-AI4, 2026-11-30) write one heartbeat file: OneDrive made a conflict copy a minute (46 "machines") and both
    held the master lease, which is keyed by computer name like everything else (os.hostname(), ~95 places). The
    cure is renaming one PC. readNodes now lists only real heartbeat files (a "<host>-<PC>.json" copy is not a
    machine); each install has `instance` (data/node-instance.txt) and `noticeClash` makes Health's vault-sync
    check fail with "Another PC uses this PC's computer name". The reverse, a PC that was RENAMED, leaves its old
    name's heartbeat behind (CommunityForce's WIN-AI1 showed twice in Versions, once as NUCBOX_M5Ultra, 2026-12-01):
    a heartbeat whose `instance` matches a newer one and is RENAMED_GAP_MS (1 h) older is a former name (`renamedHosts`,
    lib/vaultSyncRules.ts, tested), left out by readNodes, and the PC deletes its own (`sweepFormerNames`, hourly);
    two installs writing fresh heartbeats under one id (a copied data folder) both stay. A managed network's pages can be read on demand
    from here: POST /api/environments {action:"peek", env, path} (GET only, nothing kept; `peekTick` in the
    scheduler instance answers through the web front; local only: /api/environments is NO_CHANGES on the front).
57. **Every page must hold a phone's width.** The web front put the Studio pages on a phone, where the top bar,
    the Hub's wiring diagram and two grids pushed the page wide (2026-11-28). The phone rules are one block at
    the end of app/globals.css (max-width 700px): the top bar's controls become icons, a row of choices
    (.studio-seg) scrolls inside itself, grid cells get min-width 0, tables and the office drawing scroll in
    their own box, and inputs are 16px so iOS doesn't zoom on focus. A new page: check it at 440px wide and
    that the document isn't wider than the screen (scrollWidth == clientWidth). A phone held sideways
    (~850x390) is wider than 700px, so it gets the menu and the page beside it is phone-sized (2026-12-10: the
    Hub's machines ran off the right edge): a landscape block (orientation landscape, max-height 500px,
    max-width 1023px) narrows the menu to 13rem and applies the same guards, and the Hub's wiring diagram
    stacks by a container query on its own panel (.hub-wire-box, 680px), not by the screen. Check 852x393 too.
    Something that needs a set width of its own should do the same: stack by its container, not the screen.
    A page that isn't wider than the screen can still lose things: `.panel` hides what sticks out of it, so on Work, Runs, Fleet, Missions,
    Conversations and Watcher a field or a button ran past the edge where nobody could reach it, and the page measured fine (2026-12-31).
    `node scripts/phone-widths.mjs [address] [sizes] [pages]` opens every page of a running Daedalus at 390, 440 and 852 px, presses
    nothing, and names what is cut off, too wide or squeezed to a few letters' width, and a number with the wrong word ("1 runs": use
    `counted`, lib/countWords.ts). Run it when a page or a shared style changed. In a row that wraps, a text that takes what is left
    (`min-w-0 flex-1`) gets 10rem on a phone before the rest goes to the next line (app/globals.css); without that it never wraps.
58. **The Claude app panel ships with the app and is installed by Claude's own installer, per machine.**
    claude-mods/ is a plugin marketplace folder (claude-mods/.claude-plugin/marketplace.json, one plugin:
    claude-mods/daedalus, a hooks module for the Claude app: a pane fed every 15 s from this machine's
    /api/board, its items' own action buttons, pending confirm cards with Yes / No; plus a small stdio MCP
    server, claude-mods/daedalus/mcp/server.mjs, named in the plugin's .mcp.json, with tools `ask` (/api/talos
    op "command") and `status`. A tool registered from the hooks module ($.tool.register) connected but its
    tools/list failed in Claude Code 2.1.330-332, so the tools are a plain MCP server instead: one more small
    node process per Claude session on that machine (rule 28 still keeps it out of Mission Control's own
    isolated work). The model can propose a change through `ask` but there is NO tool to confirm
    one: only a button the person presses does (the same rule as Talos, rule 47). It calls 127.0.0.1:3000
    only; links are written with `localhost` because the desktop app draws no link for any other http host.
    Setup actions "panel-on" / "panel-off" (lib/machineSetup.ts) run `claude plugin marketplace add
    <this machine's claude-mods>` and `claude plugin install daedalus@daedalus-local -s user` (rule 33: never
    edit Claude's settings file); a request names no folder and carries no code. The folder is read in place,
    so an app update updates the panel; it shows the next time the Claude app starts a session. The module is
    not Node or DOM code: tsconfig excludes claude-mods and front; check it with `claude plugin validate`.
59. **A reply to an OPEN session goes into its own window, not into a second Claude.** The owner replies to
    sessions from the app and does not want a new session, a branch, or a wait each time. Continuing an open
    session headlessly (`claude -p --resume`) made two strands: the window that was open never saw the
    question or the answer (2026-11-28, this very project's session). The panel that ships with the app
    (rule 58) runs inside every Claude session on the machine, so it does the delivery: every 5 s it asks
    GET /api/hub/inbox?session=<its id> (lib/sessionInbox.ts) and submits what it gets with
    `$.prompt.submit({ text, asUser: true })`, which waits for the session to be idle by itself. That asking
    is also the signal that the session is open and listening (40 s). `runTool` puts a Claude reply into the
    inbox instead of running it when the session is listening and the owner did not tick "as a new branch"
    (`forkAsked`; a fork forced because the session is mid-reply is ignored, and `waitReasons` no longer makes
    a "when it's free" reply wait for the window to close). The job is settled at once with `live: true`; the
    answer is read from the session's own thread. What the reply may do is the WINDOW's permission mode,
    not the job's access. No panel in that session (older Claude, panel not installed, session closed) =
    the old behaviour. One file per message and a rename to claim it, because two module instances touch
    the inbox (rule 1). Never through the web front.
    The panel also loads inside Daedalus's OWN unattended `claude -p` runs and asks for that session's inbox while
    the turn lasts, so every unattended session looked "open and listening" for 40 s after its turn ended, and a
    reply sent in that time was "sent into the open session": a window that doesn't exist. Never delivered, and
    nothing said so (2026-12-05, found by the first test of "Ask it to fix this"). `drivenUnattended`
    (lib/sessionInbox.ts, pure, scripts/test-session-inbox.mjs): a session a non-live new / reply job on this
    machine is running, or finished under 50 s ago, is not listening, and its asking gets no mark and no messages.
    And a safety net for every other way a window can vanish: a message no window took within a minute
    (`takeUnclaimed`) puts its job back in line with `noWindow`, and it continues the session the ordinary way
    (`rerunUnclaimed` in the jobs tick). A reply handed to a window is never the last thing that happens to it.
60. **Project outputs go to ONE folder in the synced SharePoint library, written by whichever machine did the
    work.** The owner wants every result in one place across the fleet. Every machine already syncs the library
    that holds the vault, so lib/outputs.ts writes into the machine's OWN copy and the sync carries it (no LAN
    transfer, works off-LAN). The library's path differs per machine, so the setting (vault
    Cluster/outputs.json) is stored RELATIVE TO THE VAULT ROOT and resolved locally; saving refuses a folder
    outside the library (`libraryRoot`). Jobs started with `collect: true` (Work tasks and LevelUp hand-offs
    in startTask, fleet agents, the Hub's Agent mode) are copied when they finish "done" (not a reply handed to
    an open window): README.md (what was asked, the answer) plus files/… — the files Claude wrote in its folder,
    taken from its Write/Edit tool calls (`written`), only inside the job's folder, no dependency or build
    folders, capped by the owner's limits (`limits` in the same file, `cleanLimits`: 1-500 files, 1-500 MB a
    file, 1-5000 MB a job; over-limit files are named in the README as not copied) (lib/outputsRules.ts, scripts/test-outputs.mjs). Into
    <folder>/<job.project: the client for a hand-off, the repository for a Work task, the agent's name>/
    <date time> <title>/. Other tools' files aren't known, so only their answer is copied. Project runs and
    Tools results are copied too (2026-11-29, `saveResultOutput`, never throws): a run's Delivery.md plus the
    files its done tasks' local jobs wrote in the run's folder, under its client (title, else the folder's name
    rules, else the project); a form tool's prompt and answer under Tools; a skill run is a collect job (Tools). The FIRST RUN (lib/outputsBackfill.ts; Project outputs → Copy the last 80
    days' documents; POST /api/outputs backfill-all → each machine's POST /peer/outputs-backfill) copies, never
    moves, the DOCUMENTS (`docFiles`: md, docx, pdf, pptx, xlsx, csv, html, images, media; no code, no agent
    instruction files, nothing under the vault, the outputs folder, ~/.claude or AppData) that each machine's own
    Claude sessions wrote, read from their transcripts' Write/Edit calls; one folder per session under its
    client (name match) or project; each session once (data/outputs-backfill.json). A request names no files.
    Filing by client: a title that names ONE client (`clientInText`: LSI / LSI Media, CommunityForce, MeYouSocial /
    MYS) wins over the folder it was made in; a Work task goes under its REPOSITORY'S client (`outputsGroup`, from
    the owner's Repositories by area, else `areaOfRepo`), titled with the task. Refile (POST /api/outputs refile)
    moves session folders already there into their client's folder, inside the outputs folder only, and removes
    only a group folder THAT run emptied: the first version removed the owner's four empty folders (AI Tech,
    Education, Health, Personal Development, 2026-11-29; recreated at once).
61. **The vault is backed up to a PRIVATE GitHub repository nightly, and keys never go with it.** OneDrive keeps
    one current copy; a bad sync or an agent's mistake spreads to every machine. lib/vaultBackup.ts keeps the
    git history OUTSIDE the vault (data/vault-backup.git, core.bare false, work tree = the vault root, so no .git
    ever syncs through OneDrive) and before each copy resets the index to the repository's main (`reset --mixed`,
    the working tree untouched), so copies from different machines form one history. Never copied: the whole
    Agentic OS/Cluster folder (the shared network key, the Telegram token, coordination files) and temp /
    conflict files (BACKUP_EXCLUDE); every staged file is also scanned (`secretIn`, lib/vaultBackupRules.ts,
    scripts/test-vault-backup.mjs) and one that looks like it holds a key, token or password is unstaged and
    named in the result. Setup refuses a PUBLIC repository. Pushing uses the GitHub CLI's own sign-in as the
    repository's owner (credential helper `gh auth token --user <owner>`, nothing stored); any machine where
    that works may make the night's copy, the first one on after the hour (Cluster/vault-backup.json: repo,
    hour, last copy; a try is claimed for 20 minutes so two machines don't race; since rule 254 the repository itself says
    whether the night's copy exists). Not master-only: Raider18 was
    the only machine signed in to GitHub when it was built.
    Two gaps, found by reading it again (2027-01-01), closed with real copies in a made-up repository (scripts/test-vault-copy.mjs): a note
    that got another name and a key the same night was "renamed" to git and wasn't looked at (`--no-renames`, and every change but a deletion
    counts); and a copy that was committed here but couldn't be sent read "No changes since the last copy" at the next try without a
    connection, which ended that night for every machine. When the newest copy on GitHub can't be read, nothing is copied and nothing is
    counted; only a repository that answers and is empty (`ls-remote --exit-code` = 2) starts anew.
62. **Other fleets are managed through the web front, and their data stays theirs.** The owner wants to run
    CommunityForce's machines from here without mixing data. An environment is a separate fleet (its own install,
    vault, cluster, settings). lib/environments.ts keeps, in THIS vault, Cluster/environments.json (id, name, the
    key's SHA-256 only) and Cluster/environments/<id>.json (its latest summary). Its machines connect to the owner's
    web front with an environment key `mce_<id>_<secret>` (shown once; Fleet → Web front on their side). The front
    (front/server.mjs, tested for real: scripts/test-front-envs.mjs) accepts an environment machine only while a
    HOME machine (relay key) vouches for that id and fingerprint (`envs` in hello/status), and drops it at once when
    the owner removes the environment or makes a new key. Environment machines hold no passkeys, answer no setup
    codes and get no passkey lists (lib/webFront.ts ignores them when its key is an environment key). The signed-in
    owner picks an environment (cookie `mcenv`, the switcher FrontFlag draws on the front, or a /_front/env/<id>
    link) and the relay sends their requests to that environment's machines, which apply THEIR OWN rules and switch
    (full / view / off) and log the requests as from a managing fleet. Reports: a home machine may ask an
    environment for a GET only (`ereq` → `eres`, `envFetch`), GET /api/environment/summary (the same overview as
    LevelUp's: names, counts, short texts). The master collects every `everyHours` (default 6; `environmentsTick`,
    the scheduler instance, which holds the connection: the page asks through data/env-collect-request.json, rule
    1). This fleet's own row is the MASTER's summary (it runs the schedules; another machine's schedule copies sit
    idle with old results). A written report (Claude, tools off, data fenced) goes to the vault Reports/Environments.
    Adding an environment or a new key makes a key: /api/environments is in NO_CHANGES (web front) except collect
    and report. It is a module ("environments"). Pure parts: lib/environmentsRules.ts, scripts/test-environments.mjs.
    Work: dismissed or done tasks can be archived (data/repo-tasks-archive.json, restorable) or deleted for good
    (ids kept in data/repo-tasks-deleted.json); a GitHub sync never brings either back; open tasks are never
    touched (scripts/test-work-archive.mjs).
    The owner's word is NETWORK (2026-11-30): every visible label says Networks / network (the page, menu, module,
    help, reports in Reports/Networks); code, routes (/environments, /api/environments) and ids keep "environment".
    The switcher is components/NetworkSwitcher.tsx at the top left under the logo (Studio frame; in the phone
    drawer): on the web front it switches (POST /_front/api/env), on a machine it opens the front on that network
    in a new tab; amber while away from your own. FrontFlag no longer draws one.

63. **Setup steps that used to be manual run themselves; the ones that need an administrator ask once.** The owner
    asked (2026-11-30) for the Claude app panel, the firewall rule "and any other manual steps" to be part of
    install/update, after doing them by hand on CommunityForce's PCs. lib/machineUpkeep.ts: once per build (the
    scheduler instance, 90 s after start: so after every install and update) the panel is installed through
    Claude's own CLI (rule 58's setup action) unless the owner took it off on that machine (`panelOff`, set by the
    panel-off action, data/upkeep.json). An update runs unattended and Windows' approval can't be given for it, so
    the administrator steps (scripts/admin-fixes.ps1: the LAN link's firewall rule, Windows Time + "Set time
    automatically" unless in a domain, a sync now; writes data/admin-fixes.json) run from the installer's
    Auto-start step (one approval) or from Health's **Fix with administrator approval** button (HealthCheck
    `action`, POST /api/health {action:"admin-fix"}, Start-Process -Verb RunAs on THAT machine; refused through the
    web front and hidden there, .machine-only). Health's "clock" check compares this PC with two internet Date
    headers (msftconnecttest.com, google.com/generate_204) and says nothing when they disagree (rule 31): a machine
    can't see its own wrong clock from heartbeats, only the others "behind". Sign-ins stay manual (they are the
    owner's accounts).

64. **A fleet-wide question needs a fleet-wide source, filtered where the data is.** Asked on the Hub for "an inventory
    of all the chats/sessions, across all of the machines, that have been dormant for 6 months" (2026-11-30), Daedalus
    said it couldn't: every read was cut at 20,000 characters, the shared session copies hold each machine's newest 500,
    this machine's own sessions were in none of them, and nothing filtered by date. GET /api/inventory (lib/inventory.ts,
    pure parts lib/inventoryRules.ts, scripts/test-inventory.mjs) asks every online machine for its FULL list over the
    LAN (its own /api/inventory?local=1 through the peer read door), filters there (idle / active / before / after,
    machine, tool, words), falls back to the shared copy only for a machine it can't ask and says so in `coverage`, adds
    the vault's chats, and returns counts plus compact rows. commandFleet is told to use it for any session / chat
    question; its reads hold 45,000 characters each and 90,000 together, and a longer one is shortened by its shape, never
    cut (rule 233). The Hub asks with `screen: true`: Markdown lists up to 60 items instead of four spoken sentences.

65. **Each machine backs up its own sessions, Claude data and skills; sign-ins never travel.** The owner asked for it
    (2026-11-30). lib/machineBackup.ts (pure parts lib/machineBackupRules.ts, scripts/test-machine-backup.mjs): one
    setting in the vault (Cluster/machine-backup.json: folder relative to the vault root, inside the synced library like
    Project outputs; hour; categories; per-file cap), each machine copying into <folder>/<its label>/ in its OWN copy,
    so a network's backups stay in its own library. Categories: Claude Code projects (transcripts + memory) and prompt
    history; setup (settings and ~/.claude.json written REDACTED: env / headers / key-named / key-looking values
    blanked, account and project history dropped); skills (~/.claude, ~/.codex, ~/.agents); the Claude app's Code and
    Cowork sessions (its data folder differs per install: %LOCALAPPDATA%\Claude-Data\claude_*, %APPDATA%\Claude, the
    MSIX package; caches and the 13 GB vm_bundles skipped); Codex (sessions, index, config.toml redacted, no sqlite,
    no auth.json); Daedalus data/*.json minus key files and any file `secretIn` flags. Never copied by name: credential,
    token, cookie, key and .env files. Only new or changed files (size / mtime, kept on the copy); nothing in the backup
    is deleted. Only the scheduler's instance runs it (rule 1): nightly after the hour, or a request file left by
    "Back up now"; POST /peer/machine-backup asks another machine (answer access is enough: it only copies its own files;
    logged, kind "backup"). Restore copies only files a machine doesn't have, never over one, at the machine only
    (refused through the web front: it adds skills). Transcripts are copied as they are, so the folder must stay private.
    SharePoint refuses paths over 400 characters and OneDrive then shows every machine an error (the Claude app nests a
    200-character project name in three ids; 2026-12-01): `shortRel` keeps a path inside a machine's folder to MAX_REL (180)
    characters by shortening its longest names (first 12 characters + ~ + a hash), the same way each time; long-paths.json in
    the machine's folder maps them back for Restore, and a run first moves files an older version wrote under long paths.
    The library is kept "always on this device" for the vault, so every machine downloaded every other machine's backup in
    full (16,000 files, 4.8 GB queued on Raider18 after the first night, the vault's heartbeats stuck behind them): on
    Windows the backup folder is marked online-only (`attrib +U -P`, `keepOnlineOnly`, hourly and after each run).
    Every run also removes EMPTY folders in the machine's backup (`pruneEmpty`): an older version left empty folders
    with over-long paths, and OneDrive showed a "path is too long" box for those too (WINAI5, 2026-12-01). POST
    /api/machine-backup {action:"run-all", host} asks just one machine.

66. **The fleet remembers every session: a complete record per machine, and a note of each, written with no tools.**
    The owner asked how to make the Fleet "much smarter about the sessions that have occurred" (2026-12-01) after a
    session question came back with a 404 and "the vault copy is trimmed": a machine that was off or on older code gave
    nothing, the shared copy holds each machine's newest 500 (MAX_SESSIONS) as titles only, and nothing knew what a
    session did. lib/sessionIndex.ts (pure parts lib/sessionIndexRules.ts, scripts/test-session-index.mjs):
    - The RECORD: each machine writes Agentic OS/Session Index/<host>/<YYYY-MM>.json (month the session started) with
      every session, no cap, from each sharing pass (`publishIndex` in shareNow). A session gone from disk stays, marked
      `goneAt`, and only when the session list was read in full. A month file that won't parse (mid-sync) is never
      overwritten: that pass writes nothing. Writes go through one in-process lock (route instance + scheduler instance,
      one process) and a retried rename (rule 24). Status is left out on purpose (it churns and says nothing later).
    - NOTES: the scheduler instance's `notesTick` (every 2 min, one at a time) asks Claude with every tool off
      (`claudeNoTools`, Haiku by default) for {summary, done, open, outcome, topics} from the conversation (turns
      without tool traffic, redacted, opening + end within 24,000 characters, the cut said to be Mission Control's:
      rule 18), plus the files it wrote and commits it made (read from the transcript, streamed) and the jobs that ran
      in it. A session is noted once quiet `idleMinutes` (45) and again after 2+ more prompts; MC's own internal
      background runs are skipped, but a headless session a job of the owner's ran in (Hub Agent mode, Work, LevelUp,
      fleet agents, replies) is marked `viaJob` in the record and IS noted (found on the first run: those were 72 of
      Raider18's November sessions, all "background"); a failure waits 6 h; a limit or missing sign-in pauses the machine, not the session. Held by the
      fleet pause (rule 32), memory at MEM_WARN, and `perDay` (40 per machine); settings in vault
      Cluster/session-notes.json (Fleet → Session notes, POST /api/session-index settings). Notes never come from a
      local model (rule 23). Output is redacted and a note `secretIn` still flags is not kept.
    - SEARCH: the notes are also Agentic OS/Session Notes/<label>/<YYYY-MM>.md (newest first; split into "part N"
      files under 180 KB because vault search skips notes over 200 KB), with their own FOLDER_BUDGETS entry.
      GET /api/session-index?q=… returns full notes from every machine's record; /api/inventory falls back to a
      machine's record (source "session record", complete) before its 500-capped shared copy, matches words against
      notes, takes open=1, and returns `needsUpdate` for machines whose summary lacks `sessionIndex` (SESSION_INDEX in
      lib/sessionShare.ts, rule 25) instead of failing quietly.
    - OFF MACHINES: the master notes a machine offline 6 h+ from its nightly backup (`backupTranscriptFile`, through
      long-paths.json), into Session Index/<host>/from-backup.json + Session Notes/<label>/From backup.md, written by the
      master only; the machine adopts those notes into its own record when it is back and removes both files.
      /api/hub/conversation reads a session from the backup when there is no digest, and finds sessions that are only
      in a record.
    - THE HUB: Auto sends past-work phrasing ("what did we do…", "where did I leave off", "still open", "continue my…")
      to Fleet (lib/hubRoute.ts `PAST`); commandFleet reads the notes in up to two rounds of 4 reads and answers in
      detail, or proposes a card to START a session (POST /api/hub/sessions new, machine and folder from the record) or
      CONTINUE one (reply with whenFree). Notes and the record go to the private vault backup on GitHub (rule 61), never
      to this public repository; transcripts stay on the machine and in its SharePoint backup.
    - Notes spend the allowance on real work: sessions with 2+ prompts are picked first, and a one-prompt session with
      under 1,200 characters is recorded as it is (`plainNote`, no model, not counted). Scratch / temp files are left
      out of a note's files (`keepFile`).
    - REPORTS: Reports → "Sessions & Work" (lib/sessionReportRules.ts, pure, scripts/test-session-reports.mjs): Session
      Insights, What Got Done, Open Loops, Project Pulse, Machine Activity, Topics & Trends, Web Chats; each takes days
      7 / 30 / 90 / 180 (`cleanDays`; over 45 days the activity chart is weekly). Any report can get written insights
      (lib/reportInsights.ts: Claude Sonnet, no tools, the report fenced as data, cached 24 h per report + period in
      data/report-insights.json, carried into exports). What the fleet did, by the hour: rule 331.
    - WEB CHATS: ChatGPT / Claude.ai conversations come only from their data exports (no API reads consumer chat
      history). `autoImportTick` (lib/llmImport.ts, every 30 min) copies an export zip it recognises by NAME from
      Downloads into the exports folder, scans it, and distills 40 (a new export at once, an older backlog once a day),
      held by the fleet pause. /api/vault/search takes folder=history|sessions|notes|…; commandFleet searches web chats
      next to the session notes and names the source of each finding.
    - WHAT WAS SAID: every commandFleet call first runs `recallPassages` (vault BM25 over Sessions, Session Notes,
      History, Chats; no model; ~12,000 characters, each passage led by its path) and is told to answer content questions
      from it with sources; hubRoute's `PAST` also catches "what did I say / did we discuss / talked about / in my chats".
      Verified: "what did we decide about the Publisher trial cap" came back with the decision, figures, commit, open
      steps and three named sources.
    - CHARTS (components/ReportCharts.tsx): a chart's `kind` picks trend (area + 2px line, peak and end labelled,
      crosshair), columns (cycle; peak emphasised, its label positioned outside the column so it doesn't shorten it),
      share (tall segmented bar, ≤6 parts, the rest "Other") or ranked bars; one hue per chart (--page-accent stepped),
      text in ink tokens, hover on every mark. Old reports get a kind from their chart titles (`kindOf`). Reports count a
      session copied between machines once (`dedupeRows`), and project charts leave out "Unsorted".

67. **OneDrive carries notes; the web front carries the fleet's own traffic; Daedalus searches by meaning.** Asked whether
    to "move from OneDrive to Obsidian" (2026-12-02): Obsidian is the vault's format, not its sync, and most OneDrive pain
    was machine-to-machine traffic (heartbeats every 30 s, the lease, job files), which no file sync carries well.
    - FLEET LINK (lib/webFront.ts, front/server.mjs, lib/cluster.ts, lib/peer.ts): every machine sends its heartbeat
      (`heartbeatNow`) over its front connection every 20 s ("beat"); the front passes the list ("nodes") to the
      machines of THAT network only (envs never mix; tested for real in scripts/test-front-envs.mjs). readNodes merges
      it (`mergeFrontNodes`): ts = when this machine received it (its own clock), `vaultTs` = the file's time, which
      the OneDrive check (lib/vaultSync.ts, `frontUp`) still judges, so "OneDrive not syncing" stays visible. (It didn't until 2026-12-17: `syncPicture` returned "all fine"
      whenever no stale machine needed a LAN ask, and a machine heard on the front is never asked, so Legion7, the master,
      uploaded nothing for 4.5 hours while every Health said "current". The verdict is now `pictureVerdict` in the pure
      rules, tested, and the warning's "last synced" uses `vaultTs`.) peerFetch
      falls back to the front ("preq"/"pres": one JSON answer) when the LAN can't reach a machine, except /peer/summary
      and /peer/event (fetched every few seconds from every machine and covered by the vault copy: megabytes a minute
      through the host) and /peer/web-front (the front's own key travels over the LAN only, rule 55). The target runs
      the same handlers (`handlePeerOverFront`), so its own settings and logs apply; the front names the real sender.
      A machine won't claim an expired lease while the front hears another master (`frontMaster`). The link is kept
      process-wide (globalThis) so route handlers can use it (rule 1).
    - MEANING SEARCH (lib/semanticIndex.ts): a vector index of the word index's passages (`indexPassages`) with a local
      Ollama embedding model found by itself (nomic-embed-text: Legion7, Raider18, Area51; "search_document:"/
      "search_query:" prefixes), built 384 a minute, held in memory and rewritten at most every 5 minutes while catching
      up (data/semantic/meta.json + vectors.bin). searchVault fuses word and meaning ranks (RRF, k 60). A machine
      without the model asks the one advertising the most passages (`semantic` in its summary; GET /peer/semantic,
      gated like other reads); plain word search remains when none answers. Query embeds time out at 8 s.
    - PROJECT PAGES (lib/projectPages.ts, pure lib/projectPagesRules.ts, scripts/test-project-pages.mjs): the MASTER keeps
      Agentic OS/Project Pages/<project>.md from the session notes (projects with 2+ noted real sessions; never Unsorted
      or scratch), one revision per 10 minutes, 30 a day, Claude Sonnet with tools off, the previous page + only newer
      notes in (frontmatter `through`), sections checked (`cleanPage`), secrets redacted. GET /api/project-pages; the
      Hub reads the page first for project questions; recall searches it first.
    - FULL TRANSCRIPTS (lib/transcriptIndex.ts): each machine's word index of its OWN transcripts (data/transcript-index.json,
      never shared), so /api/hub/search (searchLocal on each machine, via LAN or front) considers every session at once
      and opens only those holding every query word; unindexed sessions are still scanned within the budget.
    - ONEDRIVE WATCH FIX: OneDrive's main account runs WITHOUT a /client= switch ("OneDrive.exe /updateInstalled
      /background"), so `oneDriveTick` also counts the account as running when its log folder
      (%LOCALAPPDATA%\Microsoft\OneDrive\logs\<account>) was written in the last 15 minutes. Before, Idris-2 and Sabine-1
      were "restarted" ~47 times each while syncing fine, and Health and the morning briefing reported a failure.

68. **"Idle" is not "done": a reply that asks the owner for something leaves the session waiting on them.** Claude Code
    marks a session waiting only at a permission prompt, so a turn that ENDED with "the WordPress sign-in has expired…
    once you're signed in, I'll…" read as idle, and nothing anywhere said it waited (2026-12-02). The Stop hook
    (`ingestHook`, lib/sessionEvents.ts) runs `asksOwner` (lib/needsYouRules.ts, pure, client-safe,
    scripts/test-needs-you.mjs) over the turn's last text: a sign-in, an approval, a real closing question or an action
    asked of the owner makes the event kind "waiting" with `ask` (its reason) and the asking sentence as its message,
    instead of "finished". Optional offers ("Want me to also…?", "If you'd like…") and reports that nothing waits are
    not waits. It then flows where waiting events already go (Command → Needs you, Telegram waiting alerts) plus the
    Board (kind "session", "Waiting on you"; Dismiss goes through the Board's vault-shared dismissals) and the Projects
    page (an amber line under the session, and an amber WAITING row at the end of the thread, judged client-side from
    the thread's last entry). It clears when the session moves on (its next event) or after `waitLasts` (rule 258: 72 h for
    a question a turn ended on, 6 h for a notice from the middle of one).
    Tested on the last 189 real session endings on Raider18: 16 flagged, incl. CLI "OAuth session expired" errors (a
    real sign-in need).
    A question can also live in a TOOL's input, not the reply: the Claude app ends a turn with mcp__ccd_turn__wrap_up
    { recap, ask?, actions: [{ label }] } and draws `ask` as a card with buttons, and AskUserQuestion carries
    { questions: [{ question, options }] }. The ACF JV session's "Is acfjvllc.com the domain this site will move to?"
    showed in Daedalus only as a TOOL row (2026-12-02). `askFromTool` reads both; the Stop hook prefers it over the reply
    text (options appended to the message), the thread draws such calls as an amber QUESTION row with the options (shown
    even with tool calls hidden), and `turnAsk` judges the last turn from the owner's last message on.
    The Claude app's other cards are tools too, asked MID-turn: mcp__ccd_directory__propose_branch { suggested } ("Work
    on a separate branch?"), mcp__ccd_directory__request_directory, and ExitPlanMode. They arrive as a Notification
    worded "Claude needs your permission to use Propose Branch", never reach the permission hook, and the Board used to
    drop every permission-worded notice as a duplicate of an Allow/Deny prompt, so the LevelUp branch card showed
    nowhere (2026-12-02). Now a "permission to use X" Notification reads the pending call and records it as that
    question, and the Board skips a permission notice only when that machine lists a real Allow/Deny prompt. A tool
    whose RESULT is the owner's answer (all but wrap_up: `answeredByResult`) stops counting once its result arrives.
    An OFFER at the end of finished work is not a wait, but the owner wants to see it (2026-12-03: "If you want the
    plan…, I can start a Claude session on Idris-2… Tell me the folder, or I'll use the MeYouSocial repository." read
    as finished, correctly, and showed nowhere). `suggestsNext` (same file, same tests) turns it into `suggest`
    { text, prompt } on the finished event ("Want me to also update the docs?" → "Update the docs"; bare "anything
    else?" / "Want either?" are not suggestions). eventsView returns `suggestions` (each session's latest event when it
    is a finished one with a suggestion, under a day old); Sessions shows a grey "↪ Suggested next" line that opens
    the thread with the prompt in the reply box (Composer `prefill`; also /sessions?session=<key>&prompt=), and the
    Board lists it as kind "session", state "done", kindLabel "Suggested next", id next:<event id>. Never make a
    suggestion count as waiting: that is what asksOwner decides.
    A question that offered CHOICES can be answered in one tap (2026-12-05): a waiting event carries `options` when
    the turn ended on the Claude app's wrap-up card, whose answer is simply the next message. Never for a card asked
    mid-turn (AskUserQuestion, the branch and plan cards: a tool waiting for its own result, which a message can't
    answer). The Board turns each into an action that sends exactly its words as a `whenFree` reply, so the Inbox,
    the Board and the Claude app panel all show them. `answerOptions` (lib/needsYouRules.ts, tested) is run where
    the event is made AND where the buttons are made, because events also arrive from other machines and through
    the vault: plain one-line text, 60 characters at most (a longer choice is left out, never shortened: what the
    button says is what is sent), no duplicates, none that reads like one of Daedalus's own buttons, six at most.
    The other side of that: a wait that came from Claude's Notification is in the MIDDLE of a turn (`windowOnly`
    on the event and the Board item). The Inbox used to offer its reply box for those too, and a typed answer sat
    in line until someone answered the card in the window, then arrived as a stray message. Now it shows no box
    and no choice buttons, and says the question is answered in the session's own window on that machine.
    And a wait the owner has answered leaves the Board at once (`answeredSince`, lib/inboxRules.ts, tested): a
    reply to that session, sent after it started waiting and not failed. Before, the card stayed until the
    session's next event, and a second tap sent the answer twice. A failed reply brings the card back.

69. **A question about one task must be able to find it, finished or not.** Asked on the Hub "Where can I see the last
    task's output? The one titled Daedalus Enhancements?" (2026-12-03), Daedalus couldn't answer: Auto sent it to Chat
    (hubRoute had no words for a task's output or a task by title), and even Fleet couldn't have, because the snapshot
    lists only OPEN Work tasks and the vault holds none. GET /api/work/find?q= (lib/workFindRules.ts, pure,
    scripts/test-work-find.mjs) matches every Work task and LevelUp hand-off of every status, archived included, by
    title words, and returns its result, the session that did it and `where`: plain words for where the output is, or
    that it never ran (the Daedalus hand-off was marked done three minutes after it arrived, before approval, and never
    ran). hubRoute sends "task's output / result / status", "the task titled X", "output of that hand-off" to Fleet, and
    commandFleet is told to use the lookup for any question about one task.

70. **Every request has one trail, and Flow shows them all.** "I want to see where a request is in the queue, where
    it lands, which machine services it, and the result" (2026-12-03). A request was spread over a LevelUp hand-off,
    a Work task, a job on one machine (and its copy on the machine that asked) and a session, each with its own id.
    lib/flowRules.ts (pure, client-safe, scripts/test-flow.mjs) joins them: `dedupeJobs` keeps the copy from the
    machine that runs it, a Work task and its job (task.job.id) are one request, and `toRequest` gives each a stage
    (held / queued / running / done / failed), its place in its machine's line (queued, oldest first: #1 next), what
    it waits for, `source` (where it was asked), `why` (why that machine) and the steps Asked → Routed → Held →
    Queued → Running → Result. lib/flowData.ts gathers this machine's jobs (`localFlowJobs`), every other machine's
    over the LAN (GET /peer/flow; a machine that can't be read shows as far as this one knows its jobs), Work from
    the Work home and the live sessions; GET /api/flow (?upkeep=1 adds fleet updates, setup changes and checks,
    hidden by default because they swamp the rest; ?track=job:<id>|work:<id> gives one trail). Jobs carry `origin`
    ("you" from the app, "talos" when callLocal / the Hub / Telegram asked: the x-mc-origin header on
    /api/hub/sessions; "run", "team"). Pages: /flow (lanes; click a chip for its trail; ?track= preselects) and the
    Board's Track on job and Work cards (components/hub/RequestTrail.tsx, shared). New job kinds should set
    `origin` or a `dispatch` that says where they came from.

71. **The app is called "Daedalus - AI Control Center" everywhere, and that is not a setting.** The owner's rule
    (2026-12-03): the same name on every machine in every network, CommunityForce included, never customized. It
    used to come from each network's settings file (appName / appTagline / productName, Settings → Network), so
    networks could differ. Now lib/netSettings.ts APP_NAME / APP_SUBTITLE / APP_TITLE (and the same constants in
    components/useNetSettings.ts for the browser) are used for the tab title, the sidebar, the classic header,
    the deck, the Hub and running text (`brandText` turns "Mission Control" in help text into "Daedalus");
    `effectiveNetSettings` ignores any stored name and a save clears it; the settings panel has no name fields;
    the web front's name is fixed too (front/server.mjs). Never add a way to rename the app.

72. **A Hermes Bot is a Hermes profile, named by its name, run with `-p` on the machine that has it.** The owner asked
    (2026-12-03) whether Hermes's new Bots and group chats can be used inside Daedalus. A Bot (Hermes's Bot Mode) is a
    profile: <hermes home>/profiles/<name>/ (Windows: %LOCALAPPDATA%\hermes) with its own model, persona (SOUL.md),
    memory, skills and state.db. lib/hermesBots.ts lists them (a folder counts only when it holds an identity file;
    names match ^[a-z0-9][a-z0-9_-]{0,63}$; title from profile.yaml ui_meta.hermes-bots.title or display_name, the model
    from config.yaml model.default) and reads NOTHING else: never .env or auth.json (rule 33). Machines share the names
    (`hermesBots` in the shared summary, `cleanBots` on arrival). A job carries `bot`; Hermes runs `hermes -p <bot> chat
    -q …` (-p FIRST: Hermes pre-parses it, verified on 0.18.2). The bot is checked on the TARGET (`findHermesBot`), and a
    requester refuses a machine whose summary has no `hermesBots` ("runs an older version") instead of letting it drop
    the field and answer as the default profile (rule 25). Sessions from every profile are read (`hermesProfiles`,
    each profile's own state.db); a session's `bot` resumes it with -p. Bots appear wherever a tool is picked (Hub,
    Agents, Team, Sessions, Run somewhere: `hermes:<bot>` choices; `rankMachines({bot})` keeps only machines that have
    it). NOT adopted from Hermes: its rooms as the orchestrator, its vault, and its unrestricted cross-device actions:
    Daedalus keeps its own routing, access levels and logs. Fleet → Setup's Hermes chip updates Hermes through its own
    CLI (setup action "hermes-update": `hermes update --yes`, run in the background, profiles and sign-ins kept); the
    version is read from Hermes's own "Hermes Agent vX" line (Legion7 had shown its Python's 3.14). Hermes 0.23+
    has its own launcher, %LOCALAPPDATA%\hermes\bin\hermes.exe, that starts it on the Python its packages were
    built for; the old hermes-agent\venv\Scripts\hermes.exe still answers but on the old Python (a warning line,
    older packages). `preferHermesLauncher` (lib/hermesBin.ts) switches HERMES_BIN / HERMES_CMD to it at server
    start and after "hermes-update", only from the venv path or an unset one; install.ps1's Find-Hermes prefers it.
    The Microsoft Store's Hermes Agent is a third way in: its command is an app execution alias,
    %LOCALAPPDATA%\Microsoft\WindowsApps\hermes.exe, that runs fine but that `fs.existsSync` calls MISSING (stat can't
    follow the link). SabineDell runs it (its old bin\hermes.exe was left locked: "Access is denied"), and every "is
    Hermes there" check said no: no version, no dashboard, Hermes out of the fallback, "Hermes · glm" refused
    (2026-12-17). Check a program file with `exeExists` (lib/exeExists.ts: existsSync, else lstat sees the link).
    Work's coding jobs can go to ONE Hermes Bot (2026-12-12: "neon", Gemini 4 Neon on the owner's Google AI Ultra plan,
    on Legion7 and WINAI5). Work → "coding jobs go to" saves `coder` {tool "hermes", bot} in repo-tasks-settings.json
    (`cleanCoder`); `fleetPlaces` then offers that Bot as a place on every machine that lists it (shared `hermesBots`),
    and automatic / smart assigning and LevelUp's planner pick from those places when one has the repository's folder
    (`preferCoder`, lib/repoTaskRules.ts, scripts/test-repo-tasks.mjs), else the usual rules. The job carries `bot`. The
    Ultra sign-in is Hermes's own (first time: `hermes -p neon model` → Google → Sign in with Google (AI Ultra); to RENEW:
    `hermes -p neon auth add google-ai-ultra --force-consent`, because `model` skips the sign-in while the old one still works
    and a repeat sign-in without --force-consent keeps the old end date, 2026-12-23), done AT each machine
    (device-bound, Windows Credential Manager), and lasts 7 days with no silent renewal; Hermes before December 2026 has no
    such provider. Plan requests fall under Google's UNPAID Gemini API terms (prompts and code may be logged and reviewed).
    The 7-day end is watched (2026-12-12, lib/hermesSignIn.ts + the pure lib/hermesSignInRules.ts,
    scripts/test-hermes-signin.mjs): each machine asks Hermes's own CLI, `hermes -p <bot> auth status google-ai-ultra`, for
    every Bot whose config.yaml model.provider is google-ai-ultra (no provider named: a gemini-4 model), every 3 hours and
    hourly within 3 days of the end (`hermesSignInTick`, scheduler instance), and keeps ONLY the state and the hours left
    (data/hermes-signin.json): the report also names the Google account, which is never kept, logged or shared. "~6d" is a
    lower bound (whole days), counted down between checks by `currentState`; only Hermes's own words make it "expired".
    Unreadable output is "unknown" and keeps the last answer. The Bot list carries `provider` and `signIn` in the shared
    summary (cleaned on arrival), so: Health "Hermes Bots: Google AI Ultra sign-in" (warn under 2 days, fail when run out or
    signed out, so Telegram alerts), a Board / Inbox card "Sign in again" for any machine (so the phone is told), Work's
    line under "coding jobs go to", and `fleetPlaces` drops a Bot whose sign-in ran out (`signInUsable`) so its coding
    jobs go elsewhere until the owner signs in again (a button since rule 222).
73. **A request can name its machines, and one request can run on several at once.** lib/machineTargets.ts (pure,
    scripts/test-machine-targets.mjs) reads "@legion7 …", a leading "on Legion7 and WINAI5: …" / "on all machines: …",
    or a trailing "… on Area51"; aliases come from each machine's label and computer name (Idris/Desktop/LSI/WIN
    prefixes dropped, CamelCase and digit parts, a letters-only form), and an alias two machines share is dropped
    rather than guessed. The Hub resolves targets BEFORE hubRoute (which takes them precomputed, so it stays pure): one
    machine → Agent on it; several → fan-out; a trailing form that is a question stays with Fleet. Fan-out
    (lib/fanout.ts, POST /api/hub/sessions {action:"fanout", hosts | all, tool, prompt, access, bot?}) ranks the named
    machines with `rankMachines`, starts one ordinary job per machine that can take it (cap FANOUT_MAX 16), and names
    each one it skipped and why; the jobs share `group` / `groupSize` / `groupTitle`, Flow draws them as one request
    ("Sent to several machines", `FlowGroup` in lib/flowRules.ts) and the trail links its siblings. Every job is still
    an ordinary job: the target's own settings, access levels and logs apply.

74. **GLM is Claude Code on Z.ai's Coding Plan, in a config folder of its own, never Claude's.** The owner asked
    (2026-12-04) to add their Z.ai GLM Coding Plan (Pro) to the fleet, both as a chat model and for real work. Z.ai's
    own setup writes its address and key into ~/.claude/settings.json: that would move every Claude session on the
    machine to GLM, and, tested against a stand-in server, Claude Code signed in to a Claude subscription sends its
    OWN sign-in token (not ANTHROPIC_AUTH_TOKEN) to a custom ANTHROPIC_BASE_URL. So session tool "glm"
    (lib/glm.ts) runs `claude -p` with CLAUDE_CONFIG_DIR = data/glm-claude (no Claude sign-in, MCP servers or hooks
    there; verified only the Z.ai key arrives), ANTHROPIC_BASE_URL https://api.z.ai/api/anthropic, the key and the
    model slots (opus/sonnet glm-5.4, haiku glm-5.3-flash), all added AFTER cleanEnv() for that child only (rule 8
    still holds for everything else). The key is THIS machine's Settings model whose base URL is the Coding Plan's
    (https://api.z.ai/api/coding/paas/v4). It travels only when the owner presses Copy (Fleet → Agents & fallback,
    POST /api/glm share; the owner's choice, 2026-12-04): `shareGlmKey` sends it over the LAN only (POST /peer/glm-key
    is in NOT_VIA_FRONT, like the web front's key, rule 55; never the vault, OneDrive, the GitHub backup or the front),
    each target stores it only when it allows changes from the fleet (remoteReplies "edit"), both ends log it (kind
    "setup"), and /api/glm is NO_CHANGES on the web front. Machines share a "glm" meter (status, tokens, a
    sha-256 fingerprint of the key): no meter = an older version, refused before sending (it would read "glm" as
    Claude, rule 25); not_set_up = no key. GLM transcripts live under data/glm-claude/projects, are read with the
    Claude parser (`claudeTranscript(tool)` in lib/sessionTools.ts: threads, search, notes, live, digests) under keys
    "glm:<id>", and their limit lines count on the GLM meter, never the Claude account's (rule 34). It is offered
    where a tool is picked (Hub, Agents, Team, Sessions, Run somewhere), and the owner chose (2026-12-04) to let
    Daedalus use it by itself, an exception to rule 20 because it is a flat plan: the Coding Plan chat model is in
    Auto's pool unless its autoRoute is false (`autoOk` in lib/router.ts, cost rank 1), and step "glm" is in the
    fallback's DEFAULT_ORDER after Codex, added once to orders saved before it (`glmSeen` in data/fallback.json, so
    taking it out sticks); `stepReady` keeps it out where there is no key or its meter is limited. A GLM session can't be continued with a plain
    `claude --resume` (it needs Z.ai's settings), so it has no resume command; replies go through Daedalus.

    HERMES (2026-12-16, the owner asked to add the plan to Hermes too): setup action "hermes-glm" (Fleet → Setup's
    "Hermes · glm" chip, slow, travels, edit access, logged) makes the Hermes Bot "glm" (rule 72) with Hermes's own CLI
    (rule 33): `hermes profile create glm --no-alias`; `hermes -p glm auth remove zai daedalus`, then `auth add zai
    --type api-key --label daedalus --api-key <THIS machine's key>` (the request carries no key; the key is passed only
    straight to hermes.exe, never through cmd.exe, and blanked from any output); `config set model.provider zai`, THEN
    `model.base_url https://api.z.ai/api/coding/paas/v4` (setting the provider clears base_url, and Z.AI's generic
    address bills the wallet, not the plan), then `model.default glm-5.4`. A "glm" Bot on another provider is left
    alone. Verified on Raider18 by hand: answered as glm-5.4 (provider zai) in 33 s.
75. **Shared keys have a primary machine, the Work home (Legion7), which hands them out over the LAN.** The owner
    asked (2026-12-04) that Legion7, already the Work home because it is always on, be the primary machine "even for
    the share keys". lib/keyHome.ts: `keyHome()` is the Work home (rule 48: move Work and the primary moves with
    it), else the current master: CommunityForce has no Work home, and its key, added on one machine, went nowhere
    (2026-12-04). A machine holding a GLM key the primary lacks (fingerprint null) gives it to the primary on its
    own pass, so a key added anywhere ends up everywhere. Every summary carries `keys` {glm, front, frontOptOut}: 12-hex
    fingerprints only, never a key. The primary's `keySharingTick` (scheduler instance, every 10 minutes, and at once
    through `keyChanged()` when a key changes there) sends each machine it reaches on the LAN (`via: "lan"`) whose
    fingerprint differs the GLM key (POST /peer/glm-key) and the web front connection (POST /peer/web-front), both in
    NOT_VIA_FRONT; the connection only while the primary is itself connected (a stale key must not replace good ones)
    and never a managed network's environment key, and never to a machine disconnected on purpose
    (`optOut`, set by disconnectFront, cleared by connectFront). Each target still needs edit access and both ends
    log it; a refusal waits an hour per machine and kind. Saving the GLM key on another machine also sends it to the
    primary, which passes it on. Machines without `keys` (older versions) are left alone. Networks never mix: the
    primary only knows its own network's machines, so CommunityForce needs its key entered on one of its machines.
    EVERY model key works this way (the owner, 2026-12-04: "separate keys for everything except Anthropic and
    OpenAI"): `shareable` = a remote https endpoint with a key whose host and provider are not Anthropic's / OpenAI's /
    Claude's (`excludedEndpoint`; those tools run on subscriptions only, rule 8). A key is known by its endpoint
    (`endpointId`, a hash of the base URL; every model on one URL gets the same key); summaries carry
    `keys.models` {endpointId: key fingerprint}. POST /peer/model-key (NOT_VIA_FRONT, edit access, logged) gives the
    key to the target's models on that URL, or adds the model as the sender has it (name, provider, model, colour,
    autoRoute as the owner set it there: rule 20 still holds). Saving or changing a key in Settings (registry POST /
    PATCH) calls `modelKeySaved`: share now on the primary, else send it to the primary. data/key-share.json on the
    primary marks a key first seen there as a BASELINE: machines that already hold a different key for that service
    keep it (it may be on purpose); once the key changes on the primary it goes to every machine whose key differs.
    Removing a model is not shared. Connections shows it, a line a key since rule 346 (`keysView`: rows per endpoint + the web front, cells
    same / different / missing / opted-out / unknown against the primary's fingerprint, else the most common one);
    other machines ask the primary for it (`keysViewFromPrimary`, GET /api/connections?keys=1 through the peer read
    door) because "away" must mean away from the machine that hands keys out. Summaries carry `keys.labels` (names).
76. **Windows Security changes for Claude are pushed from Fleet → Setup, and each one needs a Yes on that machine's
    screen.** The owner asked (2026-12-05) to "push it centrally" after Idris-2's "Windows blocked" notices turned out
    to be Smart App Control blocking claude-mem's unsigned claude-mem.exe. scripts/windows-security-allow.ps1 does
    the work: `-ReportOnly` (no admin, changes nothing; lib/windowsSecurity.ts `refreshWinSec`, scheduler instance
    2 minutes after start and every 6 hours, and on Setup's Re-read) writes data/windows-security.json (Smart App
    Control 0/1/2, Controlled folder access, the week's blocked files by count, hints such as claude-mem / Nahimic /
    Norton; `capped` when a log held more than the 200 events read, so counts show "+"), which the setup summary carries as `winsec`, published at once after each check. Setup actions `winsec-allow` (Controlled folder access
    allow-list for Claude CLI + desktop app, Node, Git + its Bash tools, Codex, Ollama; Defender skips the Daedalus
    folder only; Unblock-File) and `winsec-sac-off` (Smart App Control off, nothing else) run the script elevated
    on the target (`runWinSecChange`: Start-Process -Verb RunAs, waits 5 minutes for the prompt, then for the
    result). Nothing may approve the prompt for the owner, and the web front refuses /api/hub/setup changes
    (NO_CHANGES). Smart App Control can't allow one file and Windows only switches it back on with a PC reset, so
    `winsec-sac-off` is per machine, behind a warning saying so, never in bulk. "Allow" never switches any
    protection off. Windows PowerShell 5.1 trap: Get-ChildItem on a MISSING folder with -Recurse searches its parent,
    so the script checks every folder first.
77. **A thread shows the pictures Claude saw, read from the session file when the page shows them.** The owner asked
    (2026-12-05) for "the various images and screenshots that are appearing in the claude window as it's doing its
    work". A Claude transcript holds them as base64 blocks (a tool's result, or a message the owner pasted a picture
    into). `claudeThread` (lib/sessionThread.ts) gives a tool / user entry `images`: REFERENCES only
    ("<line>.<block>[.<part>]", where the picture sits in the file), so a thread stays small. GET
    /api/hub/session-image?key=&ref=[&host=] reads one (`readThreadImage`: streams to that line, base64 image blocks
    only, 12 MB cap, png/jpeg/webp/gif) from this machine, or from the machine that owns the session over the LAN
    (GET /peer/image, the same gate as a thread). Nothing is copied, cached or put in the vault; a thread fetched
    through the vault says how many pictures it has instead. The endpoint was in the web front's NEVER list
    (megabytes a picture through the relay) until rule 136: now up to 6 MB a picture. UI: components/hub/ThreadImages.tsx (thumbnails under the tool row
    even when it is closed, click to enlarge, and "What it is looking at": the newest picture of a session that is
    working, above its thread). It shows what Claude SAW, not the machine's screen.
78. **Prove once per Claude Code version that an unattended call still uses the sign-in.** Everything Daedalus runs
    by itself is `claude -p` on the subscription. Claude Code's headless documentation (read 2026-12-05) says bare
    mode, in which "OAuth and keychain are never read", "will become the default for `-p` in a future release".
    The day an update does that, `claude auth status` still says signed in and every reply, agent, schedule and
    note fails. Health's "Claude Code, unattended" check (`checkClaudeHeadless`, lib/health.ts) makes one tiny real
    call (`claudeNoTools`, Haiku) per CLI version per machine, in the background, keeps the answer in
    data/claude-headless.json, retries a failure after 6 hours, and records nothing for a plan limit or a
    signed-out CLI (the login check covers that). A proof is about one sign-in too: when the login check says it stopped
    working the proof is marked `lost`, one over 30 days old doesn't count, and the next sign-in gets a call of its own
    (`proofStands`, lib/signInRules.ts; WIN-04 showed a 24-day-old proof right after a new sign-in, 2026-12-29). So this
    check waits for the login check's answer. It alerts like any failing check. When it fails for a sign-in
    reason, the fix is in the CLI's own flags at that time (read `claude --help`; today `--bare` is opt-in and
    Daedalus never passes it): do not guess a flag from memory.
79. **A new project is a NAME in the machine's own projects folder; a template is a first message, not files.**
    The owner's team should never need the Claude app or a terminal to start an app. Before, a session could only
    start in a folder an earlier session had used. lib/projectFolders.ts: each machine has a projects folder
    (data/project-folders.json `root`, default ~/Projects, changed at the machine only) and setup action
    "project-new" (a slow setup job, so it travels, needs edit access from another machine and is logged like any
    setup change) makes <root>/<name>: `git init -b main`, or a clone of "owner/repository" from github.com
    (`gh repo clone` when the GitHub CLI is there, for private repositories; else git over https; prompts
    disabled so it fails instead of waiting). A request names only the name and the repository (PROJECT_NAME_RE,
    GITHUB_REPO_RE): never a path, URL or command, and the folder must not exist. The job ends with `madeFolder`.
    Folders made this way count as places a session may start (`isProjectFolder`, checked on the requester from
    the target's shared `projects` and again on the target). A machine without `projects` in its summary is an
    older version and is refused before sending (rule 25). Templates (lib/projectTemplates.ts, client-safe) are
    the first session's prompt: the agent builds the starter with that machine's own tools, non-interactively,
    checks it and makes the first commit. UI: Projects → + New project (components/hub/NewProject.tsx);
    /api/projects.
    The first session may run commands (`permit: "auto"`, a tick box that is on by default): a starter is built
    by installing and running things, and without it the session stopped at its first command.
    Removing one (setup actions "project-remove" / "project-restore", POST /api/projects remove | restore, the
    owner's alone) is by NAME too, only for a folder THAT machine recorded when it made the project, never while a
    job runs or waits in it, and nothing is deleted: the folder is renamed into <its parent>/.removed/<name>-<time>
    and "Put back" renames it back (refused when the name is taken again). A dot name can't be a project's, and
    the holding folder is not a place a session or the Workbench may use. Machines advertise `projects.remove`
    (and the removed NAMES); one without it is refused before sending (rule 25). UI: the Workbench's Remove
    project, and Removed projects under New project.
    "project-purge" (action purge) is the one thing that deletes: the newest REMOVED project of that name, a
    folder that machine's own record says it moved into .removed, checked again by path (parent named .removed,
    name starting <name>-, not a link). A project still on the list is never deleted: it must be removed first,
    so deleting takes two deliberate steps and a confirmation that says it cannot be undone.
    A project's accepted checks are for THAT project's contents. They were kept by path, so a project deleted for
    good left its commands behind, and a new project given the same name (a copy of someone's repository, say)
    would have had them run by themselves after a turn without anyone accepting them for it (2026-12-05, found
    cleaning up a test). `dropChecks` (lib/projectChecks.ts): project-new forgets any checks recorded for the
    path before making the folder, and project-purge forgets them unless something else has the name now or an
    older removed copy could still be put back. Remove alone keeps them: Put back returns the same project.

80. **The Workbench is one project on one page; it adds a view, not powers.** The owner wants assistants to build
    apps from a browser with no Claude app and no terminal (2026-12-05). /workbench?folder=&host=&session=
    (components/workbench/): the session (the same SessionDetail / NewSessionPanel as Projects), what changed
    (DiffView: our own renderer over `git diff`, a note per line, sent back to the session as one message), the
    files (read-only, secrets hidden), and Save & share + Proof. Everything goes through /api/code
    (lib/codeApi.ts → lib/codeOps.ts): READ_OPS need the target's answer access, WRITE_OPS its edit access, another
    machine is reached over GET/POST /peer/code and applies its own settings. `resolveFolder` refuses a home
    folder, a drive root and anything that isn't a folder a session used or a project folder (rule 79), and file
    reads stay inside it. A "second opinion" session is never taken for the working session (`isReview`): the
    newest session in the folder used to take over, and "send the findings to the session" would have gone to
    the reviewer. Diff parsing trap: a section's last newline makes an empty last piece; drop it or every hunk
    ends with a phantom context line.
    A machine that can't be reached says which of three things it is (`explainUnreachable`, lib/peer.ts; words in
    the pure lib/reachRules.ts, scripts/test-reach.mjs): off; on but away from the home network and not on the
    web front (its connection travels over the LAN only, rule 55, so a machine that left before it was handed out
    has none: Area51, 2026-12-05); or just not answering.
81. **What a session may do is three levels, and its limits are the machine's.** A reply / new session carries
    `access` (answer | edit) and `permit`: "plan" (Claude's plan mode: reads, proposes, changes nothing, whatever
    access was picked) or "auto" (with edit access: may also run commands, Claude Code's auto mode, which works
    headless on the subscription; checked on CLI 2.1.332). Attachments are uploaded to the machine first
    (kept under data/, passed with `--add-dir`), a skill is a first line, a model is one of the registry's ids.
    lib/sessionLimits.ts (data/session-limits.json, changed at the machine only: Fleet → Coding sessions on this
    machine) holds how many run at once, the time after which a turn is stopped, whether commands are allowed at
    all there, and `autoChecks`. A request can never raise them.
82. **Git from the browser never loses work and never pushes the main branch by accident.** lib/codeOps.ts:
    start a branch (task/<slug>), commit (hooks run; a non-owner's commit gets a "Requested-by: <name>" trailer),
    push / pull (fast-forward only), a pull request through the machine's own GitHub CLI sign-in, discard one
    file, and undo points. An undo point is a commit object on refs/daedalus/checkpoints/<id> made from a
    temporary index, so it holds tracked AND untracked files without touching the branch, the index or the
    stash; one is saved before every turn that may change files (`checkpoint` on the job), before a restore and
    before a discard. Restore puts the tree back and says what it replaced. Pushing the base branch needs
    `allowBase` and the owner; nothing force-pushes, resets a branch or deletes one. The PR form warns when
    checks are failing. Not verified here: a real pull request (the test remote was a local bare repository).
83. **Checks are run by name; a review reads the diff as data.** lib/codeChecks.ts extends rule 21 to the
    Workbench: commands stay in each machine's data/project-checks.json; `suggestChecks` proposes them from the
    project's own package.json and only the machine's own screen can accept them; other machines get names and
    may run one by name (`check-run`). After a done, non-live, non-isolated edit turn, `checksAfterTurn` runs
    them once if the tree changed since that turn's undo point and `autoChecks` is on. "Second opinion" is a
    fresh answer-only Claude session given the on-screen diff fenced as data (70,000 characters; the cut is said
    to be Daedalus's, rule 18) whose reply must start "VERDICT: ready" or "VERDICT: needs work"; its findings go
    to the working session only when the person sends them.
    A check that ran by itself and FAILED leaves its session waiting on the owner (2026-12-05: it showed only as a
    finished job named "check: test", and nowhere on a phone). The check job carries `follows` (the turn's session
    key, set by `checksAfterTurn` only); `recordCheckResult` (lib/sessionEvents.ts) records a "waiting" event with
    ask "check" and the line that says what broke (`checkFailureText`, lib/needsYouRules.ts, tested), so it goes
    where waiting sessions go (rule 68): the Board and Inbox on every machine, with **Ask it to fix this** (a
    `whenFree` reply) and a link to the Workbench, Telegram and the phone. It closes when the session moves on, or
    when the check next passes (a "finished" event). A check the person started by hand reports nothing.
    Verified end to end on Raider18: changed files → ran once and passed; no change → no run; broken → failed.
84. **A person is a name and a role on the owner's sign-ins, enforced where the request comes in.** The owner's
    assistants act strictly on the owner's behalf, on the owner's subscriptions (2026-12-05). lib/people.ts keeps
    the list in the vault (Cluster/people.json): owner / member (the work: sessions, projects, Workbench, Inbox) /
    viewer (read only); off or unknown = viewer. A person registers their OWN passkey on the web front with a
    one-time code made at a machine; the passkey is bound to that person and the binding never changes. The
    front sends `person` with each relayed request, and the machine's relay (lib/webFront.ts) decides with
    `roleAllows`, reading the list fresh, then sets x-mc-person so routes can name the work (`actorOf`: jobs'
    `by`, commit trailers, logs). A person's requests go only to machines that advertise `people: 1`: an older
    one would drop the field and treat them as the owner (rule 25), so the front refuses instead. A person
    stays on the home network. There is NO Next `proxy.ts`: in Next 16 it buffers every request body (10 MB cap)
    and would break large uploads fleet-wide, so roles are enforced for sign-ins through the front and in routes
    that call `actorOf`; "who uses this machine's own screen" only names the work and cannot restrain someone
    at the PC (the UI says so; it is set before the owner check so the owner can't be locked out).
    A member or viewer is SHOWN only the work (`pageShown`, WORK_PAGES in lib/peopleRules.ts: Projects, Workbench,
    Inbox, Work, Sessions, Board, Flow, Tools, GitHub, Guide): the menu and the command palette list those, "/"
    takes them to Projects, the network switcher is hidden, and any other page shows "This page is the owner's"
    (`PersonGate` in components/hub/PeoplePanel.tsx, around ModuleGate in Shell). That is tidiness, never the
    protection: `roleAllows` on the machine is. `useMe` shares one /api/people?me=1 request per page load; until
    it answers nothing is hidden, because the owner is the usual case.
    Tests: scripts/test-people.mjs, scripts/test-front-envs.mjs.
85. **The terminal runs the owner's commands on the machine in front of them, and nowhere else.** lib/terminal.ts,
    /api/terminal, the Workbench's Terminal and Preview tabs. It is the most direct power in the app, so: this
    machine only (no peer endpoint; the tabs say so for a project elsewhere), never through the web front
    (since rule 136: only when the owner switches it on at the machine, with a fresh passkey; the preview never), only Daedalus's own
    page (an Origin that isn't this server's host is refused, and POSTs must be JSON, so neither another site
    open in the browser nor the previewed app's own page can call it), typed commands are the owner's, one line,
    in a project folder (`resolveFolder`), every one logged to data/terminal-log.jsonl, four running at most,
    stopped after 30 minutes. It is not a real terminal (no native module, so it installs wherever the app
    does): a command runs, its output shows, a prompt can be answered, the command stopped (`killTree`).
    A preview is the project's own dev server (`devCommand`: the dev / start / serve script of its
    package.json, manage.py, or a static folder), one per folder, eight hours at most; a member may start it
    because they choose no command (a typed one is the owner's). Its port is read from what the server prints
    and the page is shown from http://localhost:<port>, so only in a browser on that machine.
    The one other way in is the owner's own door (rule 47): Talos / JARVIS can propose POST /api/terminal as a
    confirm card like any other endpoint, and it runs only on the owner's yes; that is the owner's standing choice.
86. **The Inbox is the Board's waiting list for a phone; notifications are sent by the machine, calling out.**
    /inbox (components/InboxSection.tsx, GET /api/inbox): one column, the Board's own items and action buttons
    (no new powers), a reply box on a session's question (a `whenFree` reply), and the brief
    (`briefFrom`, lib/inboxRules.ts, pure: the last 16 hours, counts and titles, no model; updates and checks
    that worked are counted, not listed). Notifications are Web Push written with Node's crypto
    (lib/pushCrypto.ts: RFC 8291 encryption, RFC 8292 VAPID; no package, so nothing new to install on an
    update; checked against http_ece, jws and web-push in a scratch folder, and by scripts/test-inbox.mjs).
    The network's signing key and the subscribed browsers live in the vault (Cluster/push.json, with the other
    shared credentials, never in the GitHub backup); the MASTER's `inboxPushTick` (every minute, nothing while no
    browser subscribed) sends one notification when something starts waiting (several = one, counted), holds
    them through Talos's quiet hours, and sends the morning brief at the digest time. Only the browser makers'
    push services are ever called (`pushEndpointOk`: a subscription is an address WE call, so anything else is
    refused), the message is encrypted for that one browser. The worker (public/inbox-sw.js) only shows it and opens what
    it is about, in the network it is about (rule 257); app/manifest.ts lets a phone install the app (an iPhone
    delivers notifications only to an installed one). One browser follows one network (a subscription is tied
    to one key). WHO GETS WHAT (2026-12-21): every alert used to go to every device, so an assistant's phone got the
    owner's email, spend, meeting, incident and fleet alerts and the owner's whole Board in the waiting notes and
    brief. Now `sendPush` with no device named reaches the OWNER's devices only; other audiences only when the caller
    names them (`to`), and only `inboxPushTick` does. A device signed up by anyone but the owner (actor id not
    "owner", whatever the role) carries `pid` and `person` (older ones the name only), and `audienceOf`
    (lib/inboxRules.ts, pure, scripts/test-inbox.mjs) judges it by the people list AT SENDING TIME: switched off,
    removed or unknown = nothing; a role changed = what the new role gets (`mayTell`). The tick tells a member what
    starts waiting in a member's Inbox (`boardFor(board, "member")`, its own `seenMember` list, seeded so nothing old
    arrives) and sends members and viewers that view's brief (no agents: they are the owner's, rule 147); a viewer
    can't answer, so gets no waiting notes. Health's "Notifications reach you" and `ownerPhones` count the owner's
    devices only (`ownerDevices`). A new alert needs nothing: it is the owner's by default. Missed approvals: a headless run's permission request that nobody answered in ten minutes
    (rule 22) used to be refused for good. It now stays as "Missed approval" (`missedLocal`, 48 hours);
    **Approve and carry on** (`reviveFleet` → the session's machine, POST /peer/permission behavior "revive")
    marks a one-hour, one-use grant and sends the session a reply saying so; when it asks for the same thing
    (`sameAsk`: a command's own text, any other tool's input minus its description; same session or folder) the
    hook is answered "allow" at once. Not verified here: delivery to a real phone (the built-in browser has
    notifications blocked; the owner switches it on and presses Send a test).
    "Didn't finish" means still not done: `supersededFailures` (lib/inboxRules.ts, pure, tested) drops from the
    Board, Inbox and brief a failed UPDATE that a later update to the same machine completed, and a failed CHECK
    that the same check in the same folder later passed; the Board also drops a failed check whose project folder
    this machine no longer has. Three "No answer came back" updates to Idris-2 had sat there for a day after the
    fourth worked (2026-12-05). Only updates and checks: a failed reply is never put right by a different one.
    The job itself is untouched (Flow and the job list still show it failed). Setup changes too (2026-12-06):
    the same `setupAction` + `setupTarget` on the same machine working later settles the earlier failure.
    And a failed update is not listed while a NEWER update to that machine is still on its way (sent, queued or running):
    the newer one stands for it and shows itself if it fails too (2026-12-08: "No answer came back; a new update was sent.").
    So does an update OWED to a machine that is off (rule 88's wait for that host): it is sent when the machine is back,
    and Versions says so (2026-12-11: Area51's unanswered update sat under Didn't finish for hours while its wait stood).

87. **A result that travels through OneDrive may never arrive: ask the machine that has it.** A job sent through the
    vault (the LAN didn't answer at that moment) gets its progress and result as files OneDrive carries back. Idris-2's
    update twice read "Getting the new code" on Raider18 for half an hour after it had finished, was then marked "No
    answer came back", and the NEXT update to it was refused as "one is running" (2026-12-05). `collectOne`
    (lib/sessionActions.ts) now also asks the machine itself (GET /peer/job: LAN, else the web front) while the vault
    has no final answer, and takes the direct answer when it is final or newer. A machine that doesn't know the job
    yet (the request is still syncing) answers 404 and the vault's answer stands.

88. **An update for a machine that is off is a note that it is owed one, not a request left lying.** A request lives
    30 minutes, so a machine that is off can't be sent an update: the owner updated CommunityForce with WIN-04 off, it
    was skipped, and nothing would have reminded anyone (2026-12-05). lib/updateWaits.ts keeps one small file per
    machine (vault Cluster/update-waits, or data/update-waits with no group): who is owed an update, asked when and
    where. No code, no command. `updateWaitsTick` (scheduler instance, each minute) has ONE machine send an ordinary
    update request once the target is on again: the master, or the machine that was asked when there is no master or
    the master is the one being waited for (`looksAfter`). The target checks it like any update (rule 30). The wait
    ends when that update is done, when the machine is already on GitHub's commit, on Cancel, or after 30 days; a
    failed or unanswered update keeps it and retries after 10 minutes. POST /api/hub/updates update-when-back |
    cancel-wait; "Update all" includes machines that are off. Two more things Versions now says: a machine behind
    only by files under docs/ (`docsOnly`; the changes write-up is committed by itself) reads "up to date" and is
    not offered an update, and a build made with local changes names the files (the stamp's `dirtyFiles`, names only,
    cleaned on arrival by `cleanBuild`). Pure parts: lib/versionRules.ts, scripts/test-versions.mjs.
89. **A background program needs a console, just not a window.** For weeks every machine showed stacks of blank
    windows that came and went about once a minute (the owner, 2026-12-06). They were Windows Terminal windows
    for Ollama's `llama-server.exe` helpers, which newer Ollama starts each time it loads or unloads a model and
    checks the graphics card. lib/daemons.ts started Ollama with `detached: true`, which on Windows means NO
    console (DETACHED_PROCESS; `windowsHide` changes nothing then), and Windows gives every console program such
    a process starts a new, VISIBLE console, which the default terminal draws as a window. Found by recording
    process starts and new top-level windows side by side, not by reading code: every spawn in this app already
    had `windowsHide`. Now `launch` runs `cmd.exe /d /s /c "start "" /b <daemon>"` with `windowsHide` and
    WITHOUT `detached`: cmd is born with a windowless console, `start /b` puts the daemon in it with our log
    handles, cmd exits, and the daemon outlives the server because libuv's job lets a child's children go (rule
    29's other face). Its helpers share that console: three helper starts, no window (verified on Raider18).
    (That console was the SERVER'S until rule 315: a starter in between gives the daemon one of its own.)
    `launchLine` (lib/daemonRules.ts, pure, scripts/test-daemons.mjs) refuses to write a line holding anything
    cmd.exe would read as its own, a batch file, or a program that is not a FULL PATH; that launch goes the old
    way. The full path matters: the first version passed the bare name "ollama", and on a machine without
    Ollama `start` answered with a "Windows cannot find 'ollama'" box on the owner's screen, minutes after the
    rollout, where the old launch had failed silently. `resolveBin` finds the file first (`where`, then
    Ollama's own install folder); a daemon whose program isn't there is not installed: never started, and no
    longer listed by Health as "installed but not answering". And a launcher that is still there after ten
    seconds is ended (`endIfStuck`): started with `windowsHide`, the box Windows shows for a failed `start`
    is HIDDEN too (measured on Raider18: a #32770 window, not visible, cmd.exe waiting behind it for good), so
    "no box on screen" proves nothing. The launcher has exited long before when the program did start, so
    nothing that runs is ended. scripts/window-watch.ps1 records new windows and program starts side by side
    and names such launchers: run it before reading code the next time something flashes on screen. Whether a
    screenshot shows THIS machine matters: the owner works on Raider18 with remote-desktop windows of other
    machines open, and the box that started this was most likely Idris-2's. The recorder is also in the app:
    Fleet -> "Windows popping up?" (lib/windowWatch.ts, /api/window-watch, GET/POST /peer/window-watch) runs it
    on this machine or asks another to run its own copy, so nobody needs a Claude session on a machine to
    find out what opens windows there (that is how Idris-2 and Sabine-1 were checked the first night);
    "Every machine that is on" (?all=1, all:true) asks them all at once, each answering for itself. A
    request names a number of seconds and nothing else; the script reads and changes nothing, so a machine
    that answers the fleet at all will run it, and logs it (kind "check"). The report (program names, the
    first 110 characters of command lines, key-like strings blanked) stays in data/ on the machine that
    made it, never the vault, and is the owner's alone: the route refuses a member or viewer even for a
    read, because `roleAllows` lets every GET through. Nothing in a report is trusted on arrival
    (`cleanReport`), and `verdict` never blames the programs that start with every console program
    (conhost, backgroundTaskHost...): scripts/test-window-watch.mjs. The script is a direct child of the
    server, so a restart ends it; `watchPhase` then says "didn't finish", never "running". A daemon an older version
    started is restarted ONCE at server start (`reconsole`, Ollama only: `helpers`): the listener on its port
    whose parent is gone or a node (`looksOldLaunch`; one started by Ollama's own app or from a terminal keeps
    its parent and is left alone), not the one data/daemon-console.json says we started the new way, and only
    when nobody is using it (`quietEnough`: nothing but an embedding model loaded, or the same models and unload
    times as ten minutes ago). So an update fixes every machine by itself within minutes; while one waits,
    Health's Ollama line says so (level info, never an alert) and since when, and "out of sight" once done
    (`consoleState`: reads data/daemon-console.json, starts nothing). A NEW long-lived
    program this app starts on Windows must go through `launch`, never `detached: true` by itself: the crash
    monitor (procdump) and OneDrive are fine only because they start no console programs.
    The onset was this app's own change: meaning search (rule 67, 2026-12-02) makes Ollama load its search model
    every few minutes, and each load and unload starts helpers. A daemon's log (data/<id>.log) is written
    through the handle it was started with for as long as it runs, and Ollama's grew 25 MB in four days:
    `trimDaemonLogs` (hourly) keeps the newest 3 MB as <id>.log.1 once it passes 30 MB and cuts the live file;
    the handle is append-only, so the daemon carries on at the new end (tested).
    The update script had the same flaw from the other side: a detached cmd starting PowerShell makes PowerShell
    open a console, and with Windows Terminal as the default terminal an empty Terminal window stayed on screen
    for the WHOLE update on every machine, `-WindowStyle Hidden` or not (measured). `launchUpdate` now uses
    `launchLine` too. Proved by a real update of Raider18 from one commit back, not only a stand-in script:
    whoever changes how the update is launched must do the same, because a launcher that fails strands every
    machine on a version that cannot update itself (update.cmd by hand on each).
90. **An open page outlives the build it came from, so it asks which build is running.** An update builds in
    place while the server runs: for a few minutes the files the running server and its open pages still need
    are replaced under them (server.log: "Failed to load chunk…", "client reference manifest… does not exist";
    background duties whose code wasn't loaded yet fail the same way until the restart). Building into a side
    folder and swapping it in does NOT work: Next writes the build folder's name into every route's server
    code (`distDir:".next-new"` in 167 files, measured 2026-12-06), and a custom distDir makes each build
    rewrite tsconfig.json and next-env.d.ts, which would leave every machine with local changes. So the page
    copes instead: components/VersionWatch.tsx (in Shell) asks GET /api/build every 20 s (three small files: the running build
    with its start time, the build on disk, the update script's report) and lib/versionWatchRules.ts (pure,
    scripts/test-version-watch.mjs) decides: "updating" while the script is at work (a report older than 30
    minutes is a dead script), "pending" when the build on disk isn't the one being served, "restarting" for a
    missed answer right after either (the first real test lost the notice there), "down" after two
    missed answers, and "reload" when a NEW PROCESS serves a DIFFERENT build. The page then reloads by itself,
    once per build (sessionStorage), never while someone is typing in a field (they get a Reload button), and
    never judged from a build without a start time: that is the stamp on disk standing in, and it changes
    before the restart. A new page that must survive an update needs nothing: the watcher is in the Shell.
    On the WEB FRONT the pages are the front's own build, replaced on every push, so a page there asks the
    front, never a machine: GET /_front/api/build (front/server.mjs, signed-in only, the same shape, from the
    stamp of its own build and its own start time; a host that builds without git leaves the commit empty,
    so the build time is what tells two deploys apart). The watcher must know which it is before it asks: FrontFlag
    says so (`data-where` on <html>: only the front answers under /_front, a machine says 404, and any other
    failure proves nothing), and the watcher asks /_front itself if that never arrived. Judging a front
    page by a machine's build would reload it every time a machine updates. A 401 from the front is a
    sign-in that ran out, not a front that is down. `versionSay(..., "front")` then knows two things only: "reload" after a redeploy
    and "isn't answering" (worded as a connection problem: a phone loses its network all the time, and the
    watcher asks nothing while the browser says it is offline). Never show a machine's update report on
    the front: the machine that answers there is not where the page came from. Timers stop while a phone
    has the page in the background, so the watcher also asks when the page is shown again. A request from
    another machine that fails because the build replaced the handler's code is answered in words
    (`midUpdateError`, 503 `updating: true`, in both peer listeners), not with "Failed to load chunk…".
    A page that CRASHED is beyond the watcher: the framework's own "This page couldn't load" replaced the
    whole app, Shell and watcher included, and waited for a click (the owner found a window like that after
    a morning of updates, 2026-12-06). app/error.tsx (inside the Shell) and app/global-error.tsx (replaces
    it: own <html>, plain CSS, imports nothing that may be what broke) use components/CrashRecover.tsx,
    which asks the same question (lib/buildAsk.ts, shared with the watcher) and `crashSay` decides: a
    different build or a restarted server since the page loaded, or a "chunk/module failed to load" error,
    → reload at once; an update still at work, or no answer → say so and keep asking every 3 s, then reload
    when the wait ends; otherwise it is the page's own fault and is shown, with Try again. The watcher
    leaves what it learned at load in `window.__mcBuild` for the error screens, because the Shell is gone
    by then. Never a loop: one automatic reload per build per minute (sessionStorage `mc-crash-reload`).
    The error screens' title is the fixed app name typed out, because lib/netSettings.ts imports `fs`.
91. **Schedules run on the master, so every other machine shows the master's list, never its own.**
    data/schedules.json is per machine and only the master fires its own (checkDueSchedules is behind
    clusterTick). When the master moved from Raider18 to Legion7 in November, Raider18 kept four enabled
    schedules that never ran again: /schedule showed them with countdown rings to runs a month in the past,
    Needs attention carried four "last run failed" items that could never clear, and a schedule created
    there would silently never have fired (found 2026-12-06; Health had already learned this, the pages
    had not). lib/scheduleHome.ts: `scheduleHome()` says whether this machine runs them and which machine
    does; `schedulesThere()` reads the master's list (GET /peer/talos-get of /api/schedules?local=1, cleaned
    field by field by `cleanRemoteSchedules`, kept 30 s; a failure 12 s); `changeScheduleThere()` sends a
    change the way a confirmed Talos card travels (POST /peer/talos-call: the master applies its own
    "changes from my other machines" setting, both ends log it), and only to the machine that is the master
    at that moment: if it moved since the page loaded, nothing is sent. GET /api/schedules answers
    { schedules, home, there }; POST / PATCH take `host`, DELETE `?host=`; `?local=1` is a machine's own
    list and nothing else. Pages never read `.schedules` directly: `shownSchedules()` (lib/scheduleRules.ts,
    pure, scripts/test-schedule-home.mjs) picks the list, the machine a change goes to and the sentence
    to show. When the master can't be read the list is EMPTY with the reason, never the local leftovers
    standing in. The leftovers are kept (the machine may be the master again), counted in the note and
    shown on request. `scheduleFailures()` raises the master's failures on every machine, named, and never
    a non-master's own; reports and the fleet snapshot use `runningSchedules()`. Anything new that reads
    schedules for a person must use one of those, not `listSchedules()`; code that RUNS them (the
    scheduler, the bridge's status note, the ops digest) runs on the master and reads its own list.
    Watchers are per machine in the same way and still shown as the local list.
92. **A JSX text that runs over several lines and contains an entity loses the space in front of it.** Next
    16.2's compiler drops the LEADING space of a JSX text when the text spans lines AND has an HTML entity in
    it (`&apos;`, `&quot;`, `&amp;`…): `{n} request{s} carried out … doesn&apos;t⏎ match` renders
    "requestscarried out". One line, or no entity, is fine; the trailing space is kept (measured with the
    compiler itself, 2026-12-06: nine places in the app had run-together words, e.g. "Missionspage launcher"
    on /schedule). `node scripts/check-jsx-space.mjs` finds every such text and `--fix` moves the space into
    `{" "}`, which nothing drops. Run it with the tests before a commit that touches a .tsx file. It is
    deliberately NOT part of `npm run build`: a build runs on every machine during an update, and a typo
    must not be able to stop the fleet updating. When writing such a sentence, prefer one template string
    in an expression, or `{" "}`.
93. **A model is added by its library NAME, and Ollama is updated by its own installer, as setup jobs.** The owner
    asked (2026-12-06) to run Qwen 4 on Legion7 and Raider18 and to be able to add models from Daedalus. Setup
    actions "model-add" and "ollama-update" (lib/machineSetup.ts, both SLOW: run in the background by
    `finishSetup`, so they travel, need edit access from another machine and are logged like any setup change)
    call lib/ollamaAdmin.ts. A request names only a model from Ollama's own library (`LIBRARY_MODEL_RE`: name or
    name:tag; never a "user/model" community upload, an hf.co or other address, or anything with a path): the
    target pulls it through its own Ollama API (POST /api/pull, streamed over node:http with NO silence limit:
    after downloading, Ollama checks the whole file and sends nothing meanwhile, and fetch's 5-minute body
    timeout cut Legion7's 36 GB pull off at 99% with "terminated", 2026-12-06; a cut connection is then judged
    by Ollama's own model list, `hasModel`), writes progress to
    data/model-pull.json (shown in the setup summary as `modelPull`; a "running" file older than 5 minutes is a
    dead pull) and into the job's `progress`, then registers it with scripts/register-local-model.mjs (rule:
    parse and rewrite whole). Its reply says whether the model fits the graphics card (from `readLoad` gpus and
    memory) because Ollama runs what doesn't fit on the processor; loading is still gated by `localModelFits`
    (rule 42). Qwen 4 (`qwen4` = 35b-a3b, ~36 GB) needs Ollama 0.40.21+, and an older Ollama answers the pull
    with "requires ollama version…": `neededVersion` turns that into "update Ollama first". "ollama-update"
    runs `winget upgrade --id Ollama.Ollama` silently (per-user install, no administrator prompt), refuses while
    a pull is running, stops Ollama first (the installer can't replace a running exe), stops the tray app the
    installer leaves running when none ran before (so Ollama stays out of sight, rule 89) and starts Ollama again
    through `startDaemon`. The new exe can take over a minute to answer after an update (Legion7, 2026-12-06:
    the first report said "is 0.40.19" while 0.40.21 was installed and pulling Qwen 4), so `settledVersion`
    waits up to 3 minutes while nothing answers (30 s while the OLD version answers, then one more restart), and
    with still no answer the installed file's own `--version` decides. A report that the version didn't change
    quotes winget's last lines and names the running ollama.exe paths, so the cause shows from here. Those two jobs may run 8 hours
    (orphan / timeout limit) because a 36 GB download takes that long on a slow line. Restarting the server
    mid-pull orphans the job; adding the same model again resumes the download (Ollama keeps the parts).
    **Test this model** (click a model chip; setup action "model-test", `testModel`): one short question through
    Ollama's /api/generate on that machine (node:http, no time limit, job limit 30 min), answered with how long it
    took, the load time, tokens a second and the answer (`testText`, pure). A model nobody had loaded is asked with
    keep_alive 0 so it is unloaded straight after (a 36 GB model left loaded took Raider18's commit to 98%); one
    already loaded is left as it was. While a change is under way, Fleet → Setup polls every 10 s.
    Tests: scripts/test-ollama-admin.mjs.
94. **A machine that is off is woken by a machine on its network, from the cards it recorded while it was on.**
    A power cut (2026-12-06) left Legion7 (master, Work home, key primary, Telegram), Sabine-1, WINAI5 (the
    Telegram standby) and Idris-2 off with nobody home; the router came back, they didn't, and no machine had
    ever recorded their network card addresses, so nothing could wake them. Raider18 stayed up (a laptop), but
    as a workstation it never takes the lease, so nothing was master either. lib/wake.ts: each machine reads its
    own cards and settings every 6 hours (scheduler instance, PowerShell WITHOUT an administrator:
    Get-NetAdapter -Physical, the driver's advanced settings "Wake on Magic Packet" / "Shutdown Wake-On-Lan",
    Fast startup and AutoAdminLogon from the registry; Get-NetAdapterPowerManagement needs an administrator, so
    it isn't used) into data/wake-info.json, and its heartbeat carries `wake`. A heartbeat file outlives its
    machine in the vault; every machine also keeps the last `wake` it saw per machine (data/wake-known.json) in
    case that file goes. Nothing in a `wake` is trusted on arrival (`cleanWake`, lib/wakeRules.ts, pure,
    scripts/test-wake.mjs). POST /api/wake {host} names a MACHINE only: the addresses come from the sender's own
    records. Sent from here (UDP to 255.255.255.255 and each own network's broadcast, ports 9 and 7, three
    rounds) when the target's LAN address is on one of this machine's networks; otherwise relayed to an online
    machine nearest it (POST /peer/wake, which decides with ITS records and never relays again; through the
    web front when the LAN can't reach it), so Area51 or the web front can wake a desktop at home while one
    machine there is on. Logged on both ends (kind "wake"). `wakeAdvice` says, for Health ("Wake from Daedalus,
    power cuts", never above info) and Fleet → Wake & power cuts: Wi-Fi only can't wake a PC that is off; a
    wired card with wake off; Fast startup; no automatic sign-in (Daedalus starts only after someone signs in:
    the Watchdog task is a logon trigger); and the BIOS "Restore on AC power loss" line, which Windows can't read.
    Changing BIOS, Windows sign-in or a machine's role is the owner's: Daedalus only says what to change. Not
    verified here: waking a real machine (none had recorded cards yet when it was built).
    Through the vault: Area51 is on another network and not connected to the web front, so no peer call reaches
    the machines at home (and the front's key may not travel through the vault). When neither the LAN nor the
    front reaches a machine on the target's network, wakeMachine leaves vault Cluster/wake-requests/<host>.json
    {host, by, at} (a machine NAME only) and `wakeRequestTick` (every machine, each minute) carries it out on a
    machine on the target's network: once (sentBy/sentAt/message written back), within 20 minutes, logged "in"
    via "vault"; requests older than a day go.
95. **When nothing is master the owner is told, and a backup takes the master's schedules with it.**
    The same power cut: Legion7 (master) was off about three hours and every machine still on was a
    workstation, so nothing ran schedules, notifications or Talos on Telegram, and nothing said so. lib/masterWatch.ts
    (pure rules in lib/masterWatchRules.ts, scripts/test-master-watch.mjs): `masterWatchTick` runs every minute on
    every machine (scheduler instance). `masterGap` is judged from clusterStatus (which now carries `leaseHolder`,
    the last holder even after its lease ran out) and never by a machine whose own OneDrive has stopped or while
    the web front hears a master. Vault Cluster/no-master.json keeps the gap {since, holder, alertedAt, alertedBy,
    resolvedAt}; after NO_MASTER_ALERT_MS (10 min, longer than a backup takes to step in) ONE machine, the first
    that is on by computer name (`isAnnouncer`), sends a phone notification (sendPush, tag "no-master") and a
    Telegram message from its own settings, and says so again once a master is back. Health "Machine group" names
    since when, who had it and which backup should be taking over (and, while all is well, which machine is the
    backup or that none is; on the backup itself, how many schedules its copy holds, how old it is (warn past 30 min
    or none) and whether it has a Telegram bot of its own, `mirrorSummary`); the Board shows a "Fleet" item. A backup that isn't master copies the master's list
    every 5 minutes (data/schedules-mirror.json, via /peer/talos-get of /api/schedules?local=1, cleaned by
    `cleanRemoteSchedules(raw, {full: true})`: the full prompt, synthesizerId, createdAt); the tick that finds it
    master puts the copy in place as data/schedules.json once per takeover (`mirrorPlan`; its own list is kept
    once as data/schedules-own.json). Every schedule run claims its slot (the time it was due) in vault
    Cluster/schedule-runs/<id>--<slot>.json with flag "wx" (`claimSlot`), so a primary that comes back doesn't run
    a slot its backup ran: that schedule just says "ran on <machine> while this one was off". A vault that can't be
    written never blocks a run; claims older than 30 days go. Limit: a backup sends Telegram with its own bot settings. Which machine is the backup is the owner's choice (WINAI5 from 6 Dec 2026).
    Taking back: the takeover stores fingerprints of what it took over (`base`, `scheduleHash` over the defining
    fields, not run times) and the backup's GET /api/schedules?local=1 carries `takeover` {from, adoptedAt, base}.
    A master that isn't a backup asks each backup that is on, every 2 minutes (`takeBackTick`), and once per
    takeover (data/schedules-handback.json `seen`) applies `handBack`: schedules the backup added, changed or
    deleted since it took over; untouched ones keep the primary's own next run and gain the backup's later last
    run; a changed time is worked out again. Health on the master says what was taken back for a day.
96. **An idle local model is unloaded when memory is nearly full; a machine may keep one model loaded.**
    Qwen 4 (37 GB) left loaded took Raider18's commit charge to 98% on 2026-12-06 (the number that crashed it on
    2026-11-25), and on Legion7 every cold start of it costs about 70 seconds of loading. lib/modelMemory.ts
    (pure rules in lib/modelMemoryRules.ts, scripts/test-model-memory.mjs): `modelMemoryTick` runs every minute on
    every machine right after the load sample (scheduler instance) through Ollama's own API on localhost (/api/ps).
    A model is IDLE when its expires_at hasn't moved since the last look (each use moves it); at memPressure >=
    GUARD_AT (92%) the biggest idle model over 1.5 GB is unloaded (POST /api/generate {model, keep_alive: 0}, no
    prompt), one per minute, recorded in data/model-memory.json (last 20; Health → Memory and Fleet → Setup show
    the last day's). A model answering is never idle, so nothing is cut off mid-answer. Keeping one loaded: setup
    action "model-warm" (target a library model name or "off"; Fleet → Setup → Local AI → click the model → Keep it
    loaded) stores `warm`; the tick loads it with keep_alive -1 while memory is below WARM_BELOW (80%), and puts
    keep_alive -1 back when someone's request shortened it (expiring within the hour). The guard still unloads the
    kept model when it is idle and memory is nearly full, and it isn't loaded again for 2 hours. "off" hands the
    model back to Ollama's usual 5 minutes rather than unloading it. Setup reports carry `warmModel` and
    `modelUnloads`. Not verified on a real memory squeeze (pushing Raider18 to 92% on purpose risks the crash it
    guards against).
97. **A request that went by the vault is handed over again on the LAN, and an update under way says why it's slow.**
    Idris-2, 2026-12-06: updates that couldn't be handed over on the LAN at that moment went by the vault, and
    OneDrive took 18 to 39 minutes to carry them (three expired unseen earlier that day), while Fleet → Versions
    only said "Sent". `collectOne` (lib/sessionActions.ts): while a job sent by the vault is still "sent" and the
    machine hasn't seen it (no result, no /peer/job answer), after a minute `redeliverOverLan` posts the stored
    request (requests/<host>/<id>.json, still there until the machine takes it) to /peer/request with force, at
    most every 2 minutes; on success the job continues "via lan". acceptRequest ignores an id it already has, so
    the vault copy arriving later is harmless. Not for thread/export/import or anything carrying a package or
    attachments. `liveUpdateText` (lib/versionRules.ts, pure, scripts/test-versions.mjs): "Sent through the vault
    N min ago…" (amber past 20 min), "building for N min: a busy machine builds slowly" past 8 min (longer than
    usual past 30), and how long a "Waiting for …" has lasted past 10 min. /api/hub/updates jobs carry via and startedAt.
    The first handover (startJob → /peer/request) is also sent with force: a background ping that had just failed sent
    Idris-2's updates by the vault without trying the LAN, which answered.
98. **Health says when a machine runs more Claude processes than it carries comfortably, and names the idle sessions.**
    Idris-2 (16 GB), 2026-12-06: 18 Claude processes at 100% CPU; builds took twice as long and Daedalus there
    answered slowly. Health check "claude-load" (lib/health.ts `checkClaudeLoad`, verdict `claudeLoad` in
    lib/claudeLoadRules.ts, pure, scripts/test-claude-load.mjs): the claude process count and memory from the load
    sample (top processes), the comfortable limit `claudeLimit` (half a process per GB, at least 6); over it is
    info, over it while CPU >= 90% or memory pressure >= MEM_WARN is a warning. Open sessions with no activity for
    2 hours (Claude's own live records, lib/sessions.ts liveClaudeProcesses: not busy, not waiting on the owner)
    are named, oldest first. Daedalus never closes them by itself: which sessions to keep is the owner's (rule 118: their button).
    Count Claude CODE only: the Claude desktop app's own processes are named Claude.exe too (window, GPU, network,
    renderers: 16 on Raider18, 2026-12-08), and Idris-2's "15 Claude processes" with no idle session was mostly the app.
    `isClaudeDesktop` (lib/claudeLoadRules.ts, tested: a --type= child, or the WindowsApps\Claude_* / AnthropicClaude /
    Claude.app executable; with no command line the file name's case) makes the load sample label them "Claude app".
99. **Health says whether this machine is on the web front, and why not.** Area51 (another network) was set up on
    the front on 2026-12-06, the front counted 5 home machines without it, and nothing on Area51 said why.
    `checkWebFront` (lib/health.ts): not set up in a group of more than one machine → info (a machine off the front hears
    nobody there, so the group decides; signing in to the front in a browser doesn't connect the machine); turned off or
    disconnected on purpose → skip; connected → ok (warn when the key is a network key mce_…, which joins as a
    managed network's machine, not one of the owner's); not connected for over 2 minutes → warn with the front's
    close reason (data/web-front-state.json `note`). The front's own GET /_front/health says how many home
    machines it holds (no sign-in needed; counts only).
100. **A machine that goes quiet is news only when it mattered: the master, the backup, or one that was struggling.**
    Idris-2 (12-18 Claude processes, CPU 100%, memory 91%) stopped checking in on 2026-12-06 and nothing said so for
    an hour. Machines are switched off all the time (Raider18 often is), so silence alone is no news. lib/quietWatch.ts
    (pure rules lib/quietRules.ts, scripts/test-quiet.mjs): `quietWatchTick` runs every minute on every machine
    (scheduler instance); only rule 95's announcer speaks, never a machine whose own OneDrive stopped (it sees everyone
    as quiet). `quietStep` picks machines silent QUIET_ALERT_MS (15 min; an update's restart takes ~2) but not over
    QUIET_MAX_MS (6 h: switched off long before anyone looked) whose `watchReason` is master (lease holder or role
    primary), backup, or strained in the LAST load it sent (`strainOf`: memory pressure >= MEM_WARN, CPU >= 90%, more
    Claude processes than rule 98's limit). Vault Cluster/quiet.json {host: {since, alertedAt, alertedBy}} keeps it to
    once per silence (claimed before sending), and "back" is said once when it is on again. Before telling, the
    announcer asks whether its LAN addresses answer, only when they are on THIS machine's network (`networkOf`): a ping,
    then the neighbour table (Get-NetNeighbor "Reachable" after a ping, three tries), because Windows' firewall blocks
    pings by default (Sabine-1 and WINAI5 never answer one) while the network card answers ARP whatever the firewall
    says and even while Windows is frozen. So the message can say "still answers: Windows is up, Daedalus isn't" or
    "doesn't answer: off, asleep or its connection dropped" (and that Wake can try, when its cards are recorded); a
    blocked ping alone, or off-network, is no guess. Several machines silent within TOGETHER_MS (5 min)
    are one message: a power cut or the network. Push (tag "machine-quiet") + Telegram; the Board shows a Fleet item
    per quiet machine (`quietNow`). Daedalus restarts nothing: what to do with the machine is the owner's.

101. **Every machine says how it is connected: a cable, or Wi-Fi with its signal and how often it dropped.** Idris-2,
    2026-12-07: it kept going quiet and its updates never arrived; only a hand investigation found Wi-Fi whose card
    answered on and off, with its cable port unused (Raider18 turned out to be on Wi-Fi too, 86%). lib/machineLoad.ts
    `sampleLink` (every 5 min, inside the 1-minute load sample, so it travels in the heartbeat as `load.link`): physical
    adapters only (Get-NetAdapter -Physical; a VPN or virtual switch is not how it is connected); a wired adapter Up =
    "wired" with its speed; else Wi-Fi Up = "wifi" with signal/band/receive rate from `netsh wlan show interfaces`
    (parsed by `parseNetsh` and dropped: the network's name and addresses never leave the machine; English labels only,
    other languages or a build that wants location access give "unknown", never 0%) and drops = WLAN-AutoConfig event
    8003 in the last 24 h; `cableFree` = a wired port with no cable. Pure rules lib/netLinkRules.ts
    (scripts/test-net-link.mjs): `linkVerdict` is info below WEAK_SIGNAL (70%) or at DROPS_SOME (3) drops a day, warn
    below POOR_SIGNAL (50%) or at DROPS_BAD (6); a cable is always ok; nothing known says nothing alarming. Health
    "Network connection" (`checkNetLink`); Fleet's load line adds the link in amber/rose only when it is a problem
    (always in the tooltip); rule 100's message adds "It was on unsteady Wi-Fi (…), so its connection may simply have
    dropped" (`wifiHint`, inlined in quietRules.ts for the strip-types test; same 70 and 3). A reading that fails says why in
    Health (`linkProblem`: timed out, Windows' first error line, or the exit code and length; never the probe's output,
    which can name the network): Legion7 gave no reading on the first rollout.

102. **An update that had to go by the vault becomes a note that the machine is owed one, and the machine starts it itself.**
    Idris-2, 2026-12-07: too busy (CPU 97%, memory 96%) to answer a request within 10 seconds on the LAN or through
    the web front, while OneDrive took 18-30 minutes to carry the vault copy, which expires at 30: every update was
    lost. Now when startJob's update falls back to the vault, `noteOwedUpdate` (lib/updateWaits.ts) writes rule 88's
    wait for that machine (unless one exists) recording the request just sent (jobId/sentBy/lastTry), so nothing goes
    twice and `looksAfter`'s machine resends after it expires. And the machine itself reads its own note in
    `updateWaitsTick` (`selfPull`): pure `selfPullStep` (lib/versionRules.ts, scripts/test-versions.mjs) starts a
    local update (startJob mode update, checked like any update: rule 30) when it is behind GitHub (`originInfo`,
    fetched again when the note is newer than the last fetch), its own Fleet → Versions setting allows updates from
    other machines, none is under way, the note is 2 min old (SELF_PULL_AFTER_MS: the direct request first) and its
    last own try is 20 min back (SELF_PULL_EVERY_MS); already on GitHub's commit = it removes the note. Nothing new
    is trusted: the note carries no code or command and only the owner's Update creates one.

103. **A machine too busy to answer is not a machine whose listener stopped, and the app's own processes have names.**
    Idris-2, 2026-12-07: Health said "LAN listener isn't running" because a 1.5-second ping to itself timed out (the
    whole check took 16 minutes), and its load list showed a 3.9 GB bare "node" that could have been Daedalus, a build
    or anything else. lib/peer.ts keeps the listener's state on globalThis (shared by Next's module instances):
    `peerListening` trusts it and pings the port (5 s) only when nothing is recorded; a listener that fails or closes
    starts again after a minute (before, it stayed down until the next restart) and Health names the error
    (`peerListenError`). lib/machineLoad.ts `nextLabel`: "node ...\next\dist\bin\next start|build|dev" is
    "<product> server|build|dev" when its command line holds this install's folder, else "next start" etc. Still only
    labels leave the machine, never command lines.

104. **Each Health check has 90 seconds; the report goes out without the ones that run over.** Idris-2, 2026-12-07:
    one run took 16 minutes (CPU 100%, memory 96%), so Health showed nothing new for that long while its checks added
    to the load. lib/health.ts runHealthChecks wraps every check in `timed(id, label, fn)` (CHECK_BUDGET_MS): a check
    that runs over keeps the last run's result for its id(s) ("id|id2" for one check that reports several, and any
    "id-*"), marked "From the last check: this one didn't finish..." (not stacked run after run; same level, so no
    Telegram alert flips on a timeout); with no earlier result it is "skip, not known yet". A check that throws is a
    warn naming the error instead of sinking the whole report. The report keeps `slowest` (checks over 5 s, top 4),
    published to the vault with it; the Health panel says "took N s" when a run took over a minute, slowest in the tooltip. Those timings showed OpenClaw's
    `channels status` (44 s on Legion7) as the slowest check everywhere: its answer is kept 30 min on globalThis
    (OPENCLAW_STATUS_TTL_MS; a slow or empty one isn't kept), and Re-check (`runHealthChecks({ fresh: true })`) asks fresh.

105. **The fleet's announcer is the master when it is on, then the backup, then the first by name.** Rules 95 and 100
    let one machine speak (`isAnnouncer`, lib/masterWatchRules.ts): it was the first machine on by name, which put
    Sabine-1 (6 GB, half-hour builds at 93% memory) in charge and, while it still counted as on, Idris-2 itself. Idris-2
    went silent at 11:08 on 2026-12-07 and its quiet alert came at 11:58, two minutes after Sabine-1 restarted from an
    update (15 minutes was meant). Now `isAnnouncer(nodes, self, master)` ranks the online machines: the master (lease
    holder, or `isMaster`), a backup, a primary, then by name. The no-master alert passes no master (the backup speaks);
    "a master again" and the quiet alert pass the current one. scripts/test-master-watch.mjs.

106. **An answer that can take minutes starts at once and keeps the line open.** The web front gives a machine 150
    seconds to START answering (front/server.mjs relay; once the headers arrive it waits as long as chunks keep coming).
    A Hub question about past sessions (Talos recall + a model) took longer, so on the owner's phone it always ended
    "Legion7 took too long to answer" (2026-12-07) while it worked at the machine. lib/slowJson.ts `slowJson(work)`
    sends the headers and a space at once, a space every 15 s, then the JSON (whitespace before a value is valid JSON,
    so `res.json()` is unchanged; an error is `{ error }` with status 200, as every caller reads it). Used by
    /api/talos ops ask and command and POST /api/auto. Measured on Raider18: headers 49 ms, answer 70 s, parsed fine.
    Use it for any new endpoint that can run past a minute.
107. **"Who is in the group" is read once per moment and shared, and the server gets 16 file threads.** Idris-2 (16 GB,
    overloaded, OneDrive behind) answered nobody: its Health run spent 156 s in each of the four checks that call
    `clusterStatus()` while the others took seconds (2026-12-07). That lookup made about a dozen vault reads ONE AFTER
    ANOTHER, every one of its 50+ callers made its own (Health alone six at once), and Node has 4 file-reading threads, so
    on a busy machine each read waited its turn behind OneDrive (~13 s a read). Now (lib/cluster.ts): the reads are asked
    for together (readNodes reads every heartbeat at once; config, lease, heartbeats and the vault check in parallel);
    one answer is shared process-wide on globalThis (route handlers and the scheduler instance, rule 1) for 5 s, callers
    asking at the same moment share one reading, a reading slower than 8 s hands back the last answer up to 10 min old
    (`stale: true`, `asOf`) while it carries on, and every write in cluster.ts (lease, config, heartbeat, forget) drops
    the answer so a change shows at once. Anything that DECIDES the lease reads the files itself (clusterTick / elect),
    never this answer. The watchdog, the update script and update.cmd start the server with UV_THREADPOOL_SIZE=16
    (Health reports `threads`); a server started by double-clicking server.cmd still has 4. server.cmd is not edited
    for it: cmd.exe reads a running batch file live (rule 41), and the update replaces it under the running server.
108. **Sharing never waits for a perfect session index, and a newer copy beats an older one.** Idris-2's shared copy
    (Agentic OS/Sessions/<host>.json: sessions, version, capabilities) stopped at 08:24 and was still unchanged at 15:00
    (2026-12-07), while the machine ran and its heartbeat was current, through a restart at 14:29; it shared again
    within a minute of running rule 107's build (15:10), so the cause was the starved file reads, and which step they
    held up was not caught. Two ways it could stop for good are closed: a pass waited until EVERY session file had
    been read (`indexing.done < total` skipped it; a file that can't be read never gets a cache entry, and a skipped
    pass writes no state), and a pass that never settles kept `sharing` set, so every later call returned it.
    Every machine meanwhile read Idris-2's version,
    capabilities (rule 25) and sessions from the morning, and Fleet → Versions flipped between its real version (LAN
    answer) and the old one (vault copy) as its Wi-Fi came and went. Now `shareNow` (lib/sessionShare.ts) shares what
    is read once the server has run 15 minutes and the last pass is 15 minutes old (unread files left out,
    `publishIndex(..., complete: false)` so the session record marks nothing gone, ShareResult `partial`, which Health's
    Session sharing line names); a pass running over 10 minutes is replaced by a fresh one (`PASS_STUCK_MS`; the old
    one, ending late, doesn't clear the new). `lanSummary` keeps a machine's last LAN answer up to 30 minutes without its live state,
    events or "lan" mark, and readRemoteSessions keeps whichever copy was published later.
109. **A slow Health check that answered well may be reused; a warning is always asked again.** After rule 107 four
    machines ran Health in ~4 s, but Legion7 still took 23 s and Sabine-1 21 s: the firewall rule, the watchdog task
    and Hermes's sign-in each start a program (PowerShell, Python) on every run, ~20 s each on Legion7 (2026-12-07).
    `keepGood` (lib/health.ts, globalThis) reuses an answer only when it was GOOD (rule present 6 h; watchdog registered,
    enabled, last run fine 30 min; Hermes signed in 30 min), never in a run someone pressed Re-check for (`freshRun`),
    and drops it on any other answer. A watchdog paused by an update that is running (data/update-status.json state
    not done/failed, under an hour old) is info "Paused by the update that is running", not a warning.
110. **Builds keep Turbopack's cache between updates, and a small machine's build is told to stay small.** An update
    builds on every machine (rule 30). Raider18 builds in about a minute; Sabine-1 (6 GB, 85% used before it starts)
    took 31 to 45 minutes and fell behind every rollout (2026-12-07). next.config.ts: `turbopackFileSystemCacheForBuild`
    (experimental for builds in Next 16; MC_BUILD_CACHE=0 switches it off on a machine) keeps .next/cache/turbopack
    (~1.6 GB), so an update rebuilds what changed (Raider18: 59 s plain, 82 s the first time with the cache, 25 s after
    a one-file change); under 12 GB of memory `turbopackMemoryLimit` is a third of it. scripts/self-update.ps1 deletes
    that folder before its one retry, so a damaged cache can't fail both attempts and strand a machine. The 31 build
    warnings ("whole project was traced", from process.cwd() file paths) were there before and are unrelated.
    (Since rule 239 EVERY machine builds with webpack; what follows is how that began.)
    A machine with under 24 GB builds with WEBPACK (2026-12-11, scripts/next-build.mjs + scripts/lib/bundler.mjs, tested by
    scripts/test-bundler.mjs; MC_BUILD_BUNDLER=webpack|turbopack decides by hand). Measured on Raider18, cold: Turbopack's
    `next build` process peaks at 19.4-20.3 GB whatever it is told: turbopackMemoryLimit 6 GB or unset, cache on or off,
    TOKIO_WORKER_THREADS=4, the trace scoped (so the old under-12-GB limit is gone); the TypeScript step is not it (memory
    peaks while compiling). Webpack builds the same app in 2.6 GB, 92 s against 80 s. Idris-2 (16 GB) had spent 100+
    minutes in its page file on one Turbopack build. Either output runs the same under `next start` and passes
    buildRepair and the hand-over's pack check, so a small machine may still take a big one's Turbopack build (rule 124).
    Raider18 ran on a webpack build: pages, the Hub's routing hint, APIs and the scheduler all worked. The file trace is
    scoped with outputFileTracingExcludes (`next start` never reads it): 24 "whole project" warnings became 1, and a cold
    build went from ~110 s to 75 s. The update script's retry clears both bundlers' caches.
    The first real updates with it failed six times on Idris-2: "Multiple bundler flags set: TURBOPACK=1, --webpack". The
    RUNNING server sets TURBOPACK in its own environment (next/dist/server/next.js: `TURBOPACK ??= '1' | 'auto'`), the update
    script it starts inherits it, and Next counts that as a second bundler choice. A build run from a terminal has no such
    variable, so the test on Raider18 passed. `buildEnv` (scripts/lib/bundler.mjs, tested) gives `next build` an environment
    without any of Next's bundler variables and `buildArgs` always names the bundler (--webpack | --turbopack). Test a build
    step the way an update runs it: with the server's environment, not a clean shell's.
111. **Bypass permissions is a machine's own switch, and a few commands always ask.** The owner asked (2026-12-07) for a
    setting so permission popups stop for runs they started (a run on Area51 sat 9 minutes on `railway link …`).
    lib/permissionBypass.ts: data/permission-bypass.json {level: off | reads (rule 311) | runs | all}, per machine, off by default, NOT in
    the vault (rule 21: a vault file is writable by anything that syncs it, and this removes a guard). `askPermission`
    (lib/permissions.ts) records the request and allows it at once when `bypassApplies` (runs = headless, Daedalus's own
    runs; all = terminal sessions sent to the app too), decidedBy "Bypass permissions (this machine's setting)", unless
    `neverBypass` (lib/permissionBypassRules.ts, pure, scripts/test-permission-bypass.mjs) names it: rm -r / Remove-Item
    -Recurse / rd /s on a drive root or a home folder, format / diskpart / mkfs / dd to a disk, git push --force / -f /
    +ref, git reset --hard, git clean -f, shutdown / restart, registry deletes; those wait as before, with the reason in
    the summary. What a run may do is still the job's (answer-only tools withheld, agents' --disallowedTools), so the
    hook never sees those. Changed at the machine (Fleet → Session alerts → Bypass permissions, owner only) or from
    another machine (POST /api/hub/permissions {action:"bypass", host, level} → POST /peer/permission-bypass) only where
    that machine allows changes from the fleet (remoteReplies "edit"), logged on both ends (kind "permission"). Never
    through the web front (NO_ACTIONS); shown there read-only. Summaries carry `permBypass`; a machine without it is an
    older version and is refused before sending (rule 25). Also here: a no-master record whose gap ended before anyone
    was told is now closed quietly (lib/masterWatch.ts), so a later gap without a lease time can't inherit its start.
112. **A request that draws on sessions goes to Fleet; Auto never picks a machine that is updating or at 90% CPU.** Asked
    on the Hub "Please review the latest active sessions (within the last 8 days) that have to do with Levelup, Velocity,
    Publisher, and Producer Studio. Make a list of all of the API keys, settings and variables (that I still need to add
    to railway)" (2026-12-07), Daedalus gave no useful answer: "review" + "API" read as work on code (DO + CODE), so it
    went to Agent on ONE machine, first Idris-2 (92% CPU, mid-update: no answer in 30 minutes), then Area51, which
    doesn't hold those projects' sessions and said it couldn't build the list. hubRoute's `SESSIONS` (latest / recent /
    past / active / my … sessions, chats or conversations; sessions from the last …; across my sessions) now sends such
    requests to Fleet, which reads every machine's session notes and project pages (rule 66), checked before DO + CODE
    (scripts/test-hub.mjs). rankMachines (lib/dispatch.ts) blocks a machine with an update job sent / queued / running in
    the last hour ("updating Daedalus right now") and adds 1.5 to the score of one whose heartbeat says CPU >= 90%.

113. **Every notification is recorded where it is sent, with whether it got through.** The owner couldn't be told whether the
    11:58 "Idris-2 went quiet" alert (2026-12-07) reached the phone or Telegram: the alert's vault record (Cluster/quiet.json) is
    cleared once the machine is back, and nothing else kept it. lib/notifyLog.ts: `sendPush` (lib/push.ts) and `sendTelegram`
    (lib/telegram.ts) record every send, so every sender is covered, including one that reached nobody ("nobody has phone
    notifications switched on", `phoneDetail`) and Telegram's own error (lastError is cleared per send; an OpenClaw timeout now
    sets it). Append-only JSON lines (data/notify-log.jsonl, rule 1: both instances send), text clipped to 160 characters and
    dropped when `secretIn` flags it; the scheduler instance shares the newest 200 in vault Cluster/notify-log/<host>.json within
    2 minutes of a send (Cluster: never in the GitHub backup). GET /api/notify-log (owner only; span, channel, failed, q, local)
    merges this machine live with the others' copies (`mergeNotify`, lib/notifyLogRules.ts, pure, scripts/test-notify-log.mjs:
    a copy from another machine is checked field by field, `cleanShared`). Inbox → What you were told shows it; hubRoute's
    `NOTIFIED` ("did the alert reach my phone", "was I sent a Telegram", "why didn't I get a notification") goes to Fleet,
    and commandFleet is told to read the log. A new way of telling the owner must go through sendPush or sendTelegram, or log
    itself with `logNotify`.

114. **Health says when alerts can't reach the owner.** Rule 113's first test showed the only device signed up for phone
    notifications was a Windows browser: every phone alert of the day before had reached no phone, and nothing said so.
    `checkNotifyReach` (lib/health.ts, the MASTER only, so the fleet has one answer; others return nothing) judges with
    `notifyHealth` (lib/notifyLogRules.ts, pure, scripts/test-notify-log.mjs) from the signed-up devices (labels: iPhone /
    iPad / Android count as phones) and the last day of every machine's sends: the latest Telegram message failed, or the latest
    real phone notification was refused by every device = warn; no device, no phone, no Telegram chat for the network, or an older
    Telegram failure the latest put right = info. Test sends are not judged. Never "fail": a failing check is what makes Health
    send a Telegram message, and this check is often about Telegram itself.

115. **A Hub request a machine hasn't started in 4 minutes is moved on (Auto) or explained (a chosen machine).** The owner's
    sessions question sat "sent" on Idris-2 for 30 minutes with nothing said (2026-12-07). The Hub's followJob
    (components/HubSection.tsx) applies `stallStep` (lib/hubFollowRules.ts, pure, scripts/test-hub-follow.mjs): a reply / new
    still sent or queued after STALL_MS (4 min) on Auto is taken back (POST /api/hub/sessions {action:"withdraw", jobId, why})
    and sent to the next machine (MAX_TRIES 3, the tried ones left out); a machine the owner chose keeps it and the Hub says once
    why it waits (`stallWhy`). `withdrawJob` (lib/sessionActions.ts) never takes back a running job: a vault request still in
    its folder is removed (never seen); otherwise it ASKS the machine first (GET /peer/job) because this machine's copy of a LAN
    job reads "sent" while the machine is already running it (the first version's stop ended a running job in testing), and
    then sends a stop with `onlyQueued` (carried by acceptRequest; stopLocal refuses a running run with "It has started.") and
    waits up to 15 s for its answer. Not confirmed = left where it is (`markNoMove`: never asked again for that job).
    The MOVE is the server's, so it happens with the page closed (the owner's phone): the Hub sends `autoMove` {tried, account}
    on a "new" job when Auto picked the machine; `autoMoveTick` (lib/autoMove.ts, scheduler instance, every 30 s, on the machine
    that SENT it) picks the next machine FIRST (`rankMachines` + `pickNext`, so nothing is taken back with nowhere to go), then
    withdraws and starts the same prompt / tool / access / model there with `movedFrom`; the old job gets `movedTo` (`noteMoved`).
    The Hub follows `movedTo` and only speaks if 90 s more pass with no move. Verified on Legion7: started = refused, the job
    finished; and on Sabine-1 mid-update (2026-12-08): held "sent" 4.5 min, moved to Raider18, answered there, and Sabine-1's
    stop said "Cancelled before it started" (ran once). Testing trap: POST /api/hub/sessions wants the COMPUTER name as host (DESKTOP-M484Q7B), not the label; a label
    reads as "doesn't accept requests from other machines".
116. **A request nothing is going to start is the owner's: it waits on them, with "Send to another machine".** After rule 115 a
    request sent to a machine the owner CHOSE (or an Auto one out of tries, or one the mover found nowhere to send) still sat
    "pending" on the Board with only Stop, and only an open Hub page said anything (2026-12-08). `stuckForOwner`
    (lib/hubFollowRules.ts, tested): a new session or reply THIS machine sent (not a `requestedBy` copy), still sent / queued
    after STALL_MS, not `whenFree` (that waits for its session on purpose), not moved; an Auto one with tries left gets
    MOVE_GRACE_MS (2 min) more for the mover first. lib/board.ts then lists it as `stuck:<job id>`, kind "job", kindLabel
    "Not started", state WAITING, the reason from `stallWhy`, buttons **Send to another machine** (new sessions only: a reply
    belongs to its session's machine) and Stop. Waiting means it is in the Inbox and, on the master, the phone notification
    (`inboxPushTick`). Limit: push is the MASTER's Board, so a request sent from another machine shows on that machine's
    Board and Inbox only. The button is POST /api/hub/sessions {action:"relocate", jobId} (not "move": that renames sessions'
    project) → `moveJob` (lib/autoMove.ts, the mover's own code, `manual`: no try limit, never `markNoMove`): next machine
    first, then withdraw (rule 115's checks: never a running one), then start; 409 {error} says why not.
    A moved request is not a failure: the Board skips jobs with `movedTo`, Flow drops the id on every copy (the target's copy
    only says "Cancelled", `dedupeJobs`), and a withdrawn copy reads "Cancelled: taken back by X to send to another machine".
    The Board leaves out errors starting "Cancelled" as well as "Stopped": a stop the owner asked for is not something that
    didn't finish. Before, each move put a "failed" line in the Board and the morning brief for a day.
    Same day: an update to Idris-2 "expired" (its answer never came back through the vault) while Idris-2 had updated itself
    (rule 102), and it sat under "didn't finish". `supersededFailures(jobs, builtAt)` also settles a failed UPDATE when that
    machine's shared build (summary `build.builtAt`) was made after the request; the Board reads the summaries only when a
    failed update from the last day is on the list (cached 15 s per machine).
117. **A stuck request is listed on every machine's Board, so the master's phone notification covers all of them.** Rule 116's
    items came only from the Board's OWN jobs, and the phone is told by the MASTER's Board, so a request sent from Raider18 that
    stuck never reached the phone. lib/stuckRequests.ts, the same shape as permissions' `pendingFleet`: each machine answers for
    the requests it sent (GET /peer/stuck → `stuckLocal`, gate: replies not off); `stuckFleet` gathers them (LAN or web front,
    2 s timeout, an older machine's 404 ignored, cached 10 s); `cleanStuck` (lib/hubFollowRules.ts, tested) keeps a well-formed id
    and short texts and sets `from` to the machine that ANSWERED. Items keep the id `stuck:<job id>` (so a push goes out once)
    and say "Sent from X" when elsewhere. Both buttons are POST /api/hub/sessions {action:"relocate", jobId, host: <sender>, stop?}
    → `actOnStuck`: this machine runs `actLocal` (only its own, unstarted request; moveJob or a stop), another machine gets POST
    /peer/stuck {id, action, by}, which runs the same `actLocal` there; logged on both ends (kind "new" / "stop"). The move
    re-sends the request the owner made on that machine, so it needs no more than replies being on there; the machine it moves
    TO applies its own access rules as for any request. The answer's `said` is shown by the Board and Inbox buttons.
    Stop takes the request BACK first (`withdrawJob`: a vault request still in its folder is removed), because the machine it
    waits on is often the one not answering, and only then sends a stop; the first version sent a stop to that machine, which
    failed for exactly the requests the button is for. Verified: a vault request file removed, the job "Stopped by you before it started."
118. **A machine slowed down by Claude sessions offers to close the idle ones, and only the owner's tap closes them.** Idris-2
    (16 GB), 2026-12-08: 16 Claude processes at 100% CPU all afternoon; its update and every question to it timed out, and
    Health (rule 98) named the idle sessions, but closing them meant finding each by hand on that machine. Each load sample
    now carries `idleClaude` (session id, name, last activity; 12 at most, oldest first: `idleOf`, lib/claudeLoadRules.ts),
    so the heartbeat takes it to every machine (vault and web front). The Board on every machine (`overloadItem`, pure,
    scripts/test-claude-load.mjs, `cleanIdle` on arrival) shows one item per machine, id `fleet:claude-load:<host>:<since>`, state
    waiting (so the master's phone notification covers it, once per spell: the load's `slowBy` (`slowSpell`, over after six hours
    without) is in the card's id, because a phone rings once per id), only when Health's verdict is the WARNING
    (over its limit AND strained) and something is idle. Its button is POST /api/hub/sessions {action:"close-idle", host, ids}
    (owner only: a member or viewer gets 403) → lib/closeIdle.ts: this machine runs `closeIdleLocal`, another gets POST
    /peer/close-idle {ids, by} (gate: replies not off; 60 s, a strained machine answers slowly), logged on both ends (kind
    "stop"). The machine that has the sessions judges each id again (still open per Claude's own records, `isIdleSession`:
    not busy or waiting and idle 2 h+, no running or queued job in it) and stops only that session's process (`killTree`,
    as Sessions → Stop does); the transcript stays, so the conversation can be opened again. The answer says what was
    closed and what was left open and why. Never by a timer or a rule: Daedalus does not decide which sessions to keep.
119. **A phone is added by scanning one code on a machine's Inbox.** Rule 113's log showed the only device signed up for
    notifications is a Windows browser, so every alert of rules 113-118 reached no phone; a phone needs three things (the
    web front, a passkey of its own, then Switch on in the Inbox), and the setup code had to be typed on it. The Inbox's
    Notifications card (owner, `.machine-only`, only while no device whose label is iPhone / iPad / Android is signed up)
    has **Add your phone**: POST /api/web-front {action:"setup-code"} (the ordinary one-time code, 15 minutes, one slot:
    a new code replaces a pending one; refused through the web front) and a QR code of
    `<front>/_front/login#setup=<code>&next=/inbox`. The code rides in the FRAGMENT, which never reaches the front's server
    or its logs, and front/login.html takes it off the address bar at once (history.replaceState), fills it in, names the
    device, and after registering or signing in goes to `next` (only a path on the front itself: one leading "/", then letters, digits, "_", "-" and "/", 60 at most; else "/").
    lib/qr.ts is our own encoder (byte mode, level M, versions 1-15; no package, rule 86's reasoning).
    scripts/test-qr.mjs checks its structure, and with a scratch install of jsQR passed as its argument decodes every version
    (the project doesn't depend on it). Verified: the code drawn on the Inbox decodes to the front's sign-in link. Not
    verified here: a real phone scanning it (the owner's step).
120. **An update builds below normal priority, so the machine it runs on stays responsive.** Idris-2 (16 GB) sat at 100%
    CPU for the 20+ minutes of every build (2026-12-08: three pushes in an hour kept it building most of the evening):
    its heartbeat stopped and it read as off, Health and questions to it timed out, its sessions crawled.
    scripts/self-update.ps1 `Set-Quiet`: the script lowers its OWN priority class to BelowNormal before the install and
    the build, and Windows gives each process it starts that class (verified two levels down, as npm then node), so the
    build only takes what the machine's own work leaves. `Restart-Server` sets Normal first, and the server raises
    itself to normal at start (rule 121: the scheduled task starts it below normal) (the rollback's rebuild stays quiet too, its restart is
    Normal). MC_BUILD_NORMAL=1 in the server's environment opts a machine out. A detached update runs the script that
    was on disk when it STARTED, so a change here takes effect from the update after the one that delivers it; it was
    proved by a real update of Raider18 from a commit that has it. self-update.sh (Mac) is unchanged: update.sh
    restarts the server itself, which would inherit a nice level.
121. **The server runs at normal priority, whatever started it.** Task Scheduler starts a task at priority 7 (below normal)
    unless told otherwise, and the watchdog is a scheduled task, so EVERY machine's server had run below normal since it
    was installed (found 2026-12-08: rule 120's test restart came back BelowNormal; Settings.Priority of "Mission Control
    Watchdog" is 7). On a busy machine the owner's programs, all at normal, came first: Idris-2 with 13 Claude processes at
    100% CPU answered slowly or timed out. `normalPriority` (lib/serverLog.ts, at start) raises the process to normal
    (no administrator needed; logged to data/server-events.log). The task itself is left as it is (rule 63: no admin
    step for this). What the server starts from then on (jobs, Ollama through `launch`) gets normal too, as from a
    terminal; only an update's install and build run below normal (rule 120).
122. **Each machine says what is using its processor, and Health warns after 10 minutes at 90%.** Idris-2 sat at 99-100%
    CPU for hours (2026-12-08): updates to it expired, questions timed out, and nothing could say why, because the load
    sample listed the biggest processes by MEMORY only, through one slow WMI query (Win32_Process with command lines)
    that timed out on the busy machine and left the list empty. lib/machineLoad.ts now also runs a quick Get-Process
    (`PS_QUICK`: pid, name, processor seconds, private bytes; 20 s) beside it. `cpuShares` (lib/cpuRules.ts, pure,
    scripts/test-cpu.mjs) compares it with the previous reading (kept on globalThis by the scheduler instance; pid AND
    name, a new process counts its total capped at the interval) and gives `cpuTop`: % of the whole machine per
    program, labelled like `top` (command lines from the WMI read when it answered: "Daedalus build", "Claude app").
    `busySince` carries when the processor reached 90%. When WMI times out, `top` is built from the quick read instead,
    so a busy machine no longer reports an empty list. Health "Processor" (`cpuVerdict`): ok / info with what is using
    it; warn at 90%+ for 10 minutes, naming it, with a fix that fits (Claude sessions, a build). Windows only; both
    travel in the heartbeat's load.
123. **An offline machine says what its last report showed.** Idris-2 went offline at 10:24 PM (2026-12-08) and the
    Fleet said only "offline", which reads as switched off; its last heartbeat showed the processor at 100%, so it was on
    and too busy to report, and waking it does nothing. `quietReason` / `quietLine` (lib/cpuRules.ts, pure,
    scripts/test-cpu.mjs) read the last shared load: processor at 90%+ (with how long, from `busySince` to the sample, and
    `cpuTop` names), memory (commit, else RAM) at 90%+, 3+ Claude sessions idle 2 h. Strained: "still on but too busy
    to report: close what it doesn't need at the machine, or restart it"; normal: "switched off, asleep or lost its
    network". Shown in the Fleet row (QuietLine, only when strained), Health "Machine group" offline detail, the snapshot's
    `whyOffline` (the Hub and Talos) and Talos's offline notification. Older versions share no `busySince`/`cpuTop`: the
    line then says only the percentage.
124. **A small machine takes the finished build from a big one instead of building it.** Every update built the app
    on every machine: Raider18 (63 GB) in about a minute, Sabine-1 (6 GB) in 30-45 minutes at 92% commit even after rule
    110, Idris-2 (16 GB) at 100% CPU for 20+ minutes, unreachable meanwhile (2026-12-08). The output is the same
    everywhere (same commit + package-lock) and holds no machine's name or folder: Raider18's .next copied into another
    folder started in 96 ms and served every page, in a browser with no console errors (with Turbopack only
    required-server-files.json named the build folder; with webpack the pages' manifests do too, as labels: rule 240). lib/buildShareRules.ts (pure, scripts/test-build-share.mjs):
    under `TAKE_BELOW_GB` (24) a machine takes and waits for one (bigger ones take too since rule 240); MC_PEER_BUILD=0
    never, =1 the way a small one does. lib/buildShare.ts: the GIVER packs only
    the build it serves and never mid-update (`giveProblem`), once per commit, with Windows' tar at below-normal priority
    into data/build-share/<commit>.tgz (excluding `PACK_EXCLUDE`: the 20 GB cache, dev, traces, types; 116 MB, 12 s on
    Raider18), and streams it with its SHA-256 from the peer listener's one non-JSON endpoint, GET /peer/build-pack
    (after the key check; logged "in", kind update). GET /peer/build-has says what a machine serves. The TAKER:
    scripts/self-update.ps1 `Take-Build` (after packages, before the build) asks the still-running old server
    POST /api/build-take {commit, jobId} (only the update running there, by its job id; on the web front's NEVER list);
    `check: true` first, so big machines show no "looking" step. `takeBuild` asks every online machine, takes from the
    biggest that serves the commit (`peerOrder`; small machines never give), or waits up to 12 min while a big one is
    still updating; `peerDownload` is LAN only (never the web front), checks size and hash; unpacked into .next-incoming,
    `packProblem` checks stamp, BUILD_ID, server/app, static; then everything in .next but `KEEP_ON_SWAP` (cache, dev)
    goes and the new parts move in, the stamp removed first and placed last, so a cut-off swap never reads as the new
    build. Anything else: ok:false and the script builds here as before (and still rolls back on a failed build). The
    first update that brings this still builds (old script, old server); the one after takes.
    Its first real chance failed silently (Idris-2, 2026-12-09 09:18, a3c23bb served by Raider18, Legion7 and Area51):
    no "take" step, a 25-minute local build. Take-Build probed the server through /api/system with a 10-second limit
    (12 s measured on Idris-2 at 99% CPU) and every way out wrote only to data/update.log. Now it asks /api/build-take
    itself, three times with 60 s each, and every reason it builds here after all goes into the steps (`Note`), so
    Fleet -> Versions shows it. And GET /api/build?log=1 returns the last 150 lines of data/update.log (colour codes off,
    `redactSecrets`), so a machine's update log is readable from any other: POST /api/talos {op:"get",
    path:"/api/build?log=1", host}. Every "its log is data/update.log on that machine" can now be followed up.
    A slow download is not a stuck one (2026-12-10, 48af85c): Idris-2, its processor at 90-100% for an hour (OneDrive,
    DeskIn, the server), was still receiving Legion7's build when ONE 15-minute limit on the whole fetch cut it off
    ("The operation was aborted due to timeout"; Legion7 logged "the download was cut off"), so it built on that same busy
    processor for 40+ minutes. `peerDownload` now takes {stallMs, maxMs}: it gives up only after 3 minutes with no
    answer or no bytes arriving (each chunk resets it), within a 60-minute cap, and says which.
    A build of its own has a time limit too (2026-12-11): the same machine then built 48af85c for 100+ minutes at 86%
    commit and 100% CPU (the build alone 16.7 GB), and the staged rollout waited on it. On a machine that takes builds
    (the server's check said `take`), scripts/self-update.ps1 runs `npm run build` through `RunCapped`: after
    MC_BUILD_CAP_MIN minutes (45; 0 = no limit) the whole build tree is stopped (taskkill /T on the cmd it started,
    nothing else), the Turbopack cache is dropped (rule 110), a note says why, and the build is asked for again; only
    when no machine can give it does it build here, with no limit, as before. Big machines and the rollback build
    are never limited. Tested alone (an exit code comes back; a long command is stopped at the limit with its
    children); not yet seen in a real update.
    **Stop update** (Fleet → Versions; POST /api/hub/updates {action:"stop-update", host}): a stop job for the running update
    job; on the target `stopLocal` hands it to `stopUpdateHere` (lib/selfUpdate.ts), because an update's process is the detached
    script, not the job's pid. Only at step build or take (`stoppableStep`, lib/versionRules.ts, tested): a git stopped
    mid-pull can leave a lock, and a half npm install is not redone when the commit is the same. It ends the script's tree
    (rule 127's pid), writes "failed" with why, lifts data/watchdog.pause and leaves the server alone; rule 127 repairs a
    part-written build. Needs the target's "Updates from my other machines" and update contract 2 (SELF_UPDATE; older
    machines aren't offered it: their generic stop would only hit the launcher).
    The Board's Stop on a running update goes the same way and is offered only for machines with contract 2. Verified
    live on Raider18 (2026-12-11): an update of 475d12a stopped 12 s into its build; both build processes and the script
    ended, the report read "Stopped while building", the server kept serving 0d402e8 and the watchdog hold was gone;
    rule 127 then saw the part-written build, waited its 10 minutes and repaired it with an update to 475d12a (try 1).
    The update log is readable while a step runs: `Run` writes through a FileStream shared ReadWrite (Add-Content
    held it locked, so GET /api/build?log=1 said EBUSY through the whole two-hour build), and RunCapped's cmd >> shares too.
125. **The build cache is cleared when it passes 6 GB.** Rule 110's Turbopack cache only grows: on Raider18 it reached
    24 GB (410 files) in a day and a half of updates (2026-12-07/08), and by then it made builds slower than none at all,
    measured on the same commit: compile 2.3 min with the 24 GB cache, 70 s from nothing, 5 s on the fresh 1.8 GB cache it
    left (and 5.5 s after a one-line change, +0.1 GB). scripts/trim-build-cache.mjs runs first in `npm run build`
    (package.json), so every build is covered, by hand or by an update: over MC_BUILD_CACHE_MAX_GB (default 6) it deletes
    .next/cache/turbopack and says so in the build output; that one build starts fresh. It never fails a build. Machines
    that take their builds (rule 124) don't grow one. Since rule 239 the cache is webpack's: cleared past 3 GB.
126. **No devDependencies: every machine builds, so everything the build needs is a dependency.** The update script
    inherits the server's NODE_ENV=production (`next start` sets it; cleanEnv keeps it), and `npm install` under it
    leaves out devDependencies. Rule 125's package.json change was the first to make updates run npm install since that
    mattered: it removed @tailwindcss/postcss and typescript on Area51, WINAI5 and Legion7, and the build AND the rollback
    failed there ("Cannot find module '@tailwindcss/postcss'"; 2026-12-09, servers left running the old build). Verified
    in a scratch folder: NODE_ENV=production npm install with the old package.json leaves both out, with the new one
    installs them. So package.json has no devDependencies (moved into dependencies; the lock has nothing marked dev),
    which also lets a machine still running an OLD update script repair itself on its next update, and
    scripts/self-update.ps1 removes NODE_ENV first and installs with --include=dev. Never add a devDependencies section.
127. **A build left incomplete by an update that died is noticed, said, and repaired by the machine itself.** An update
    builds in place (rule 90). When the script dies mid-build (Sabine-1, 6 GB, 2026-12-09 00:18) or the build and the
    rollback both fail, the old server keeps running over a half-replaced .next: it beats, answers what it had loaded,
    and every request needing code it hadn't loaded fails. midUpdateError told every such request "in the middle of
    updating… a few minutes" for EIGHT hours, the requester's job said "stopped reporting at build", and the fix was
    already on GitHub. `buildDamaged` (lib/versionRules.ts, pure, scripts/test-versions.mjs): a stamped build running,
    no stamp on disk (a build removes it first, writes it last), and no update at work (`updateAtWork`: report
    "running" and under 45 min old, the requester's own stall limit). A newer WHOLE stamp on disk is a pending restart,
    not damage. lib/buildRepair.ts (`buildRepairTick`, scheduler instance, each minute, data/build-repair.json):
    after 10 minutes it starts an ordinary update of itself (`startJob({mode: "update"})`, so every update rule
    applies), at most twice per GitHub commit six hours apart (`repairStep`), then waits for a newer commit: a build
    that fails on a commit fails again, and a 6 GB machine must not rebuild all day. Not with updates from other
    machines switched off (it reports and waits for the owner). The summary carries `buildDamaged` {since, note}
    (`cleanDamage` on arrival): Fleet → Versions shows it in rose with Update, the Talos snapshot as
    `buildDamagedSince`. Both peer listeners pass `updateRunning()` (the status file read with fs: in a damaged
    build a dynamic import may be the very thing that fails) to midUpdateError, which then says the build was left
    incomplete. The update script repairs it whatever its age: with no stamp, `BuiltCommit` is empty, so even the
    same commit is rebuilt.
    "At work" means the SCRIPT IS ALIVE, not "reported lately": Sabine-1's repair build ran past 45 minutes printing
    nothing, its job was marked "stopped reporting" while it still built, and on this code rule 127 would then have
    started a second update on top of it. The script writes its own `pid` into data/update-status.json and saves a
    sign of life at most once a minute while a step prints; `scriptAlive` (process.kill(pid, 0)) feeds
    `updateAtWork(status, now, alive)`: alive = at work up to UPDATE_MAX_MS (6 h, against a reused id), gone = dead at
    once ("ended without finishing"), no pid (an older script) = the 45-minute age rule. updateJobsTick never launches a
    script while one for an EARLIER job is still at work (that job may have been given up on): the new job waits.
128. **Update all is a staged rollout: one machine first, the rest once it serves the new commit.** Version c4581d0
    went to every machine at once (2026-12-09) and its build and rollback failed on Area51, WINAI5 and Legion7
    together (rule 126). POST /api/hub/updates {action: "update-all"} (lib/rollout.ts, pure lib/rolloutRules.ts,
    scripts/test-rollout.mjs): `planRollout` takes every machine that can be sent an update (`updatable`: the panel's
    own rules) and is behind; one alone, or only machines that are off, are simply sent. Otherwise the TEST machine is
    the biggest that is on (memory from the heartbeat; a tie goes to another machine than this one), so it builds in a
    minute and small machines can take its build (rule 124); the rest follow on first, this machine last (updating it
    restarts the server that runs the rollout), machines that are off as "update when back on". data/rollout.json on
    the machine where it was pressed; its scheduler instance's `rolloutTick` (each minute, rule 1) follows the test
    job: settled done or serving GitHub's commit → the rest are sent; error / expired / lost → HELD, the rest keep
    their version and Versions says why, with rollout-continue (send anyway) and rollout-cancel. Every update is an
    ordinary update job, so every update rule still applies. A single row's Update is unchanged. The commit a rollout
    is "of" is GitHub's when it began; one started while another is testing or sending is refused.
    A machine whose update couldn't be SENT (the send threw) is `unsent` on the rollout, named in the finished line, and
    left as an update wait (rule 88) that sends it again: before, it counted as finished and nothing said so (Idris-2,
    rollout of 6bd4e45, 2026-12-17).
    A machine whose heartbeat shows "Daedalus build" among its busiest programs counts as updating and is left out:
    an older version marked Sabine-1's live 50-minute build failed, and the first rollout of e69462c listed it for a
    second update beside the running one (taken out by hand, 2026-12-09).
     Only a rollout still TRYING its test machine refuses a new Update all (`blocksNewRollout`): one in "rest" waits
     only for updates already sent, which carry on by themselves, so a new Update all closes it ("Followed by…") and
     plans around the machines still updating. Before, Idris-2's two-hour build of 48af85c refused Update all all that
     time (2026-12-10).
     A request that went unanswered is not "didn't update" when the machine runs the new version anyway (it updated
     itself, rule 102): `updatedAnyway` (lib/versionRules.ts, tested) turns Versions' red error into "Updated to X by itself",
     and the finished rollout line leaves out every machine that runs its commit (2026-12-18: Idris-2, at 98% processor,
     answered the LAN too slowly, its request went through OneDrive and expired, and it updated itself 25 minutes later).
129. **The Board is built once at a time and shared; a small machine's CPU is mostly ours to save.** Asked (2026-12-09)
    what in Daedalus can be turned off to spare Idris-2 (16 GB) and Sabine-1 (6 GB). Measured: building the board takes
    ~9 s (it asks every machine; ~10 s on Idris-2), app/api/board cached it for 4 s, and calls during a build each
    started their own, while the Claude app panel in EVERY open session (claude-mods/daedalus, rule 58) asks for it
    every 15 s. Now one build is in flight at most and every caller shares it: under 4 s served as is, up to 60 s
    served at once and rebuilt once in the background when 15 s old, older ones wait for the build. GET ?fresh=1
    (the Board page, 0.6 s after an action) waits for a build started after the call, so a button's effect shows.
    The biggest single load, the update build, is now taken from a big machine (rule 124, confirmed 9 Dec).
130. **Light mode switches off a small machine's optional background work; it never touches what someone asked for.**
    The owner's follow-up to rule 129 (2026-12-09, Idris-2 and Sabine-1). lib/lightMode.ts: data/light-mode.json, read
    fresh on every call (rule 1), set only by setup actions "light-on" / "light-off" (target "daedalus"; a setup job, so
    another machine needs edit access and it is logged; refused through the web front like every setup change). While on:
    `notesTick` (rule 66, incl. the master's notes of off machines), `transcriptIndexTick`, `autoImportTick` and
    `semanticTick` return at once; `localSemanticHits` returns nothing, so neither the index nor the embedding model is
    loaded and `semanticHits` asks another machine; the summary's `semantic` count is 0 so nobody asks it, and it carries
    `light: true`; `loadTick` samples every other minute (each sample is two or three PowerShells; a load is "unknown"
    only past 5 minutes, so placement is unaffected); `maybeShare` waits 10 minutes instead of 5 (the session record is
    still written by sharing, so notes catch up after). NOT gated: heartbeats, jobs, updates, Health, backups, the master's
    duties, model memory guard. The setup summary's `light` (boolean) is the capability (rule 25): Fleet → Setup shows the
    switch only for a machine that sends it. A new optional background duty should check `lightMode()` too.
131. **A machine that comes back says why it was gone, from its own System log.** Idris-2 and Sabine-1 both went silent at
    09:58 on 2026-12-09; Idris-2 had restarted, found only by asking its uptime by hand, and nothing said why.
    lib/restarts.ts reads THIS machine's System log (no administrator; each source filtered by its own provider name,
    because event id 1 alone is a dozen sources; ~1.3 s): User32 1074 (a planned restart / power off: the program, the
    reason, the user, by field position, never the localized message), Kernel-General 12 / 13 (start / clean stop),
    Kernel-Power 41 (at the next start after a stop without shutting down: field 0 the stop code, field 6 the power
    button), WER 1001 (a crash's stop code), Kernel-Power 42 + Power-Troubleshooter 1 (sleep / wake), plus
    LastBootUpTime. `downsFrom` (lib/restartRules.ts, pure, scripts/test-restarts.mjs) turns them into downs: restart,
    shutdown, unexpected (no 13 before a 12), crash, sleep. Written to data/power-info.json at start, every 10 minutes (30
    in light mode) and at once after a late minute tick (the machine slept); the heartbeat carries it as `power`
    (`cleanPower` on use). Uses: the quiet watch's "is back" (rule 100) adds `explainGap`: the down inside the silence,
    or, when the machine's own read came after the silence began and found none, "Windows kept running" (its network
    or Daedalus stopped answering); a machine that just came back may not have read yet, so its "is back" waits up to
    5 minutes (`backSeenAt` in vault Cluster/quiet.json; the save check compares contents, or that wait never ends).
    Health "Restarts and sleep" (warn on a crash or a stop without shutting down in 7 days). The Hub snapshot's machines
    carry `lastDown` and `runningSince`. Windows Update is named from its programs (TrustedInstaller, MoUsoCoreWorker…).
132. **A request that joins another keeps its own id, and "unknown job" is not a failure at once.** The rollout of rule 131
    (2026-12-09) was held because Legion7 "couldn't update: unknown job" while it was updating fine: Raider18's request
    went by the vault (which also leaves the owed-update note, rule 102), Legion7 started the update itself from the note,
    then the same request arrived on the LAN (rule 97) and the "update" case of acceptRequest returned the local job, under
    ITS id. The asker asked for its own id and got a 404, and collectOne took ANY error answer over the LAN as the job's
    end. Now: a joining request's id goes in the job's `joined` (acceptRequest, /peer/job and vault results answer to it,
    `isJob`); `jobAnswerFinal` (lib/reachRules.ts, pure, scripts/test-reach.mjs) keeps waiting on a 503 or `updating`
    answer, and on a 404 for LOST_JOB_GRACE_MS (15 min); peerFetch errors carry `peerStatus`. And the job file is never
    written from a failed read: `mutate` reads with `listJobsSure` (retries, then refuses; listJobs answers [] on a
    failed read, so one bad read would have saved a list holding only that change). Any other place that merges two
    requests into one job must record the merged id the same way.
133. **A search (embedding) model is never a chat engine.** Fleet → Setup's "Add a model" (rule 93) ran
    register-local-model.mjs for every pull, so nomic-embed-text (pulled for meaning search, rule 67) became
    "Local (nomic-embed-text)" in Raider18's registry and the Hub offered it as an engine (2026-12-10). One test,
    `isEmbeddingModel` (lib/modelKind.ts, pure; scripts/test-ollama-admin.mjs), is used by the Hub's engine list,
    servedLocalModel (lib/localModel.ts, so routine work never picks it), Hermes's model list, and addModel (no agent
    for a search model); register-local-model.mjs carries the same pattern inline and refuses. An existing entry is
    hidden, not deleted: the owner can delete it in Settings. Any new list of chat models filters with it (`chatLlms`, rule 368).
134. **A task gets its own copy of the project; merging and removing it never lose work.** Several sessions in one
    repository used to edit the same files (2026-12-10, the owner asked for Paseo's worktree-per-agent). lib/worktrees.ts
    (pure parts lib/worktreeRules.ts, scripts/test-worktrees.mjs, which also runs real git): a copy is a git worktree at
    <parent>/.daedalus-copies/<project>/<task> on the branch task/<task>, made from the main folder's branch's last
    commit (its uncommitted changes stay there), listed in data/task-copies.json (`isCopyFolder`: resolveFolder and a
    new session accept it; the shared summary's `projects.copies` lets other machines start one there, and a path
    shaped like a copy of a known project is let through to the target, which checks its own list). /api/code ops
    `copies` (read) and `copy-new` / `copy-merge` / `copy-sync` / `copy-remove` (write, edit access like rule 82).
    Merge: both the copy and the main folder must have nothing uncommitted, the main folder gets an undo point, then
    `git merge --no-ff`; a conflict is `git merge --abort`ed and named (both left as they were). "Bring in <main>" is
    the same the other way. Remove: nothing uncommitted and nothing working there, `git worktree remove` (never
    --force), the branch is always kept. A copy's undo points are its own: refs/worktree/daedalus-checkpoints/ (git
    keeps refs/worktree/ per working copy), the main folder keeps refs/daedalus/checkpoints/ (`cpPrefix`).
    UI: Workbench → Task copies (components/workbench/CopiesPanel.tsx); a copy is a place of its own in the list.
    Removing a PROJECT (rule 79) is refused while it has task copies: a copy points at the project's .git by path,
    and moving the project into .removed stranded one in the first test (2026-12-10). Merge or remove them first.
135. **Voice input is turned into text on the owner's own machines, never by a speech service.** The microphone button
    (components/MicButton.tsx, on every page that had it plus the Hub's Ask box, session replies and Inbox answers)
    records in the browser (lib/useLocalVoice.ts; webm/opus, or mp4 on an iPhone; 2 minutes at most) and POSTs it
    base64 to /api/voice (lib/voice.ts, pure parts lib/voiceRules.ts, scripts/test-voice.mjs). A machine transcribes
    when its Python has faster_whisper and a faster-whisper model is ALREADY in its Hugging Face cache (nothing is
    downloaded by a recording); it says `voice: 1` in its shared summary, and a machine that can't sends the recording
    to one that can (POST /peer/voice). One Python process holds the model (CPU, int8), stopped after 10 minutes
    unused; Light mode (rule 130) never transcribes. Only when no machine can does the button fall back to the
    browser's own speech recognition. Fleet → Setup → "Set up voice" (setup action voice-setup, at the owner's press)
    runs `pip install --user faster-whisper` with the SERVER's Python and fetches small.en once. MSIX trap again: a
    package pip-installed from a shell inside the Claude app goes to the app's private AppData and the server can't
    import it (Raider18, 2026-12-10).
136. **The terminal and session pictures reach the phone, on the owner's terms.** Rule 85 kept the terminal at the
    machine; the owner asked for it on the phone (2026-12-10). /api/terminal and /api/hub/session-image left the
    web front's NEVER list; the terminal route decides (`frontTerminalDenied`, lib/terminalFront.ts, tested in
    scripts/test-terminal-front.mjs): off unless switched on AT THAT MACHINE (Workbench → Terminal → "Allow from my
    phone", POST /api/terminal op front-setting, refused through the front; data/terminal-front.json), the owner's
    own sign-in only (never a person's, never a network managed from another one: the relay sends
    `x-mc-front-auth-at` only then), a passkey used in the last 10 minutes (the front's sign-in cookie now carries
    `a`, when the passkey was last used, and sends it with each request; an older cookie has none and is asked
    again: "Confirm with passkey" opens /_front/login#again=1&next=<page>), never the preview, and every command from
    the front is logged as "the owner, from the web front" and sent to the owner's phones and Telegram. Pictures go
    through up to 6 MB each.
137. **Daedalus is an app on the phone's home screen.** app/manifest.ts: 192/512 PNG icons and maskable ones (made by
    scripts/make-app-icons.mjs from app/icon.svg; Android won't offer to install without them), shortcuts (Inbox,
    Hub, Workbench, Sessions), standalone. The service worker (public/inbox-sw.js, the same one notifications use,
    now registered on every page by components/AppChrome.tsx) shows public/offline.html when a page can't load and
    caches nothing else. A phone gets a tab bar along the bottom (Hub, Inbox, Workbench, Sessions, Menu, which opens
    the menu drawer; a person sees only their pages) and "Install app" where the browser offers it. The web front
    serves the icons and the offline page without a sign-in (nothing private in them). A store app (App Store, Play)
    needs the owner's developer accounts and, for an iPhone, a Mac: not done.
138. **One cross-machine request has ONE id on both ends.** Fleet -> Remote actions flagged 23 of the owner's own
    requests as "not sent" (2026-12-10): an update that joined one already waiting there came back under the
    target's id and the sender took it (`resultOf` carries `id`; the LAN path now keeps `id: job.id`, and the
    target answers it through `joined`, rule 132); a build hand-off was logged only by the giver (the taker now
    logs "out" and sends `rid`, which the giver uses); close-idle made an id on each end (the sender's travels in
    the body now). A new endpoint that logs on both ends must carry the sender's id. Records from before
    `IDS_FIXED_AT` are matched by kind, machine and time within 2 minutes, and old build hand-offs aren't judged
    (`legacyMatch`, lib/remoteCheck.ts, scripts/test-remote-log.mjs).
139. **A new Claude Code session is told what earlier sessions did in its project; claude-mem is not needed.** The
    owner asked (2026-12-10) whether the claude-mem plugin (Idris-2, Sabine-1 only) is still needed. claude-mem
    remembers one machine's sessions in a local database and puts them into each new session; Daedalus already kept
    the fleet's record and notes (rule 66) and project pages (rule 67) but only answered when asked. Now Daedalus's
    own hook set (lib/hooks.ts) includes SessionStart: scripts/mc-hook.mjs "context" asks GET /api/hub/session-context
    (lib/sessionContext.ts; pure lib/sessionContextRules.ts, scripts/test-session-context.mjs) and prints
    `hookSpecificOutput.additionalContext`: the project page's Where it stands / Open / Decisions and the five newest
    noted sessions of that project from EVERY machine (same folder, or the project those sessions name, or a known
    project with the folder's own name), 6,000 characters at most, labelled background-not-instructions. No model, no
    writes, a 4 s limit (the hook never blocks a session). Nothing for MC_HEADLESS runs (Daedalus's own), for
    resumed or compacted sessions (source must be startup or clear), for background rows without `viaJob`, or for a
    folder too general to be one project (drive root, home, Documents, Desktop, Downloads). Adding the event makes
    every machine's hook status "outdated", so each reinstalls by itself after its update (where session alerts are
    on). Fleet → Session notes → "New Claude Code sessions are told past work" switches it off fleet-wide (`startContext` in the
    vault's session-notes settings). claude-mem itself is switched off only through Claude's own CLI (rule 33).
140. **The website watcher reads public pages, judges changes in the owner's words, and never bids, pays or beats a
    robot check.** The owner asked (2026-12-10) for a watcher of pages they name, "particularly bidding and auction
    sites", that notifies them and in some cases sends messages and emails; their choice: notify + one tap, changeable
    per watch. lib/webWatch.ts (pure lib/webWatchRules.ts, scripts/test-web-watch.mjs), /api/web-watch, /watch, module
    "webwatch". Watches live on the agents' home (`keyHome`: the Work home, else the master), read by its scheduler
    instance each minute (at most 4 due a minute, one at a time); other machines' /api/web-watch is answered there
    through /peer/talos-get and /peer/talos-call (the home's own "changes from the fleet" setting applies; logged).
    A watch names a public http(s) address only (`privateHost` refuses localhost, LAN ranges, single-label and .local
    names, at entry and on every redirect), 5 minutes to a week apart, "fast" (fetch, 3 MB, 5 redirects) or "browser"
    (Edge/Chrome headless --dump-dom in data/web-watch/browser-profile, never the owner's profile, 60 s). The text is
    compared by line after dropping clocks / "N minutes ago" / copyright lines (`stableLines`); the first read is only
    a baseline. A change is judged by Claude Haiku with every tool off, the page fenced as data (`judgePrompt`), against
    the owner's "tell me when"; not while the fleet is paused (rule 32: then any change matters only if no condition was
    set). A change that matters is a phone notification + Telegram. With an action the judge drafts an email or message
    (never promising payment, placing a bid or agreeing to terms); policy "ask" (default) waits for the owner's Yes (/watch, Inbox),
    "auto" sends emails only; a "message" through a site is always the owner's to send (Copy). Email goes through
    lib/mailSend.ts, the owner's own connected account (the email agent); until one is connected, Send says so. A robot
    check, 401/403 or 429 pauses the watch and says so (`looksBlocked`); nothing solves or evades such a check. Page
    text stays in data/web-watch on the home, never in the vault.

141. **The email agent sorts the owner's mail by the owner's policy; mail is data, deletion is Trash, sign-ins stay home.**
    The owner asked (2026-12-10) for an agent over their Gmail, two Office 365, Hotmail and Apple mailboxes that files
    mail into folders, reports what was paid, is due and was asked of them, unsubscribes, deletes junk, and reports
    daily; their choice: start mixed, changeable later. lib/mailAgent.ts (pure lib/mailRules.ts, scripts/test-mail.mjs),
    /api/mail, /mail, module "mail". It runs on the agents' home (`keyHome`), which alone holds data/mail-accounts.json
    (app passwords, Microsoft refresh tokens: credentials, never in the vault, a log, the backup or the web front);
    other machines' /api/mail goes to the home over the LAN only (`lanOnly`), and an app password is refused through
    the web front. No npm package (an update installs on every machine): lib/mailImap.ts is a small IMAP client (TLS
    993; LOGIN, LIST, SELECT, UID SEARCH/FETCH with BODY.PEEK so nothing is marked read, CREATE, MOVE or COPY+EXPUNGE),
    lib/mailSmtp.ts sends (465 TLS / 587 STARTTLS), lib/mailCert.ts + mailCertRules.ts name the antivirus that stands in
    for the mail server (30 Dec 2026: Norton's email scanning signs ports 993 and 465 with its own "Untrusted Root"; certificates
    stay checked, never accept that one: the password would go through an unchecked line), lib/mailGraph.ts is Microsoft Graph with a device-code sign-in
    through the owner's own free Entra app (public client; Microsoft refuses passwords from apps). Each pass (every
    `everyMinutes`, 15) reads new inbox mail since the last one, oldest first (rule 244; first time: 2 days; "Sort the last 30 days" on
    request), classifies batches of 20 with Claude Haiku, every tool off, the mail fenced as DATA (`classifyPrompt`,
    `parseVerdicts` drops anything unknown), and `planFor` decides per message from the policy (file / trashJunk /
    unsubscribe: auto | ask | off; DEFAULT_POLICY file+junk auto, unsubscribe ask; below `minSure` 0.8 always asked;
    security mail and protected senders never touched). Deterministic code does the acting. Junk goes to the
    mailbox's own Trash / Deleted Items, never a permanent delete. Unsubscribing uses only the List-Unsubscribe header
    (RFC 8058 one-click POST to a public https address with redirects not followed, or the mailto), never a body link;
    a link-only sender is reported for the owner. Paid / due / asked become follow-ups (Done / Dismiss). Held by the
    fleet pause (rule 32). The daily report (`reportHour`, 7) is a phone notification + Telegram listing every message
    moved to Trash. lib/mailSend.ts (`sendAsOwner`) is how the website watcher's drafts are sent. LevelUp task
    creation waits for the owner's LevelUp MCP (FollowUp.levelup is reserved for it).
    "Asked of you" means people the owner deals with (2026-12-20: cold pitches for leads and investors sat on the
    Board as asks). The classifier marks an unprompted pitch `cold` and `parseVerdicts` turns a cold "asked" into
    "work" (stays in the inbox, no follow-up). And each pass first reads the To / Cc lines of that mailbox's SENT mail
    (`refreshWroteTo`: headers only, last year, up to 1,000, every 6 h per mailbox; IMAP's \Sent folder or Graph's
    sentitems), kept in data/mail-state.json on the home only. `knownSender` (pure, tested): an ask counts only from an
    address the owner wrote to, someone at an organisation they wrote to (not a webmail domain), their own
    organisation, or a protected sender; others are kept as `stranger` (listed on /mail as "new sender", never on the
    Board or in the morning report), and open asks are re-judged on each read. Sent mail that can't be read leaves
    the classifier to decide alone.
    IMPORTANT MAIL (2026-12-20, the owner asked for "let me know of important emails"): the classifier may mark a
    message `important` + `why` (deadline, money owed, contract / legal / tax, account trouble, a person who needs the
    owner); `parseVerdicts` drops it for newsletter / promo / social / junk and cold pitches. `alertFor` (pure, tested)
    alerts for a VIP (settings `vips`, addresses or @domains, `cleanVips`) unless junk, else only an important message
    from a KNOWN sender, a protected sender or a security notice: a stranger's "urgent" is how scams are worded (it stays in the inbox and is listed: rule 244). An
    alert is kept in state `important` and the message is NOT filed, trashed or unsubscribed (one of the owner's own rules may file it: rule 243). `tellImportant` (in
    mailTick, after the pass) sends one push + one Telegram for every untold one, held through Talos's quiet hours,
    never for mail over a day old or found by a look-back (`toldAt: 0`), and only while `alerts` is on. Board items
    "Important email" (Done / Dismiss → action "important"), the brief counts them, the report leads with them.
    MARKETING CLEAR-OUT: /mail's "Clear out marketing" tab. `cleanoutScan` reads HEADERS only (IMAP `headers()`:
    From, Subject, the List-* and ESP headers; Graph `inboxHeaders`), up to 3,000 messages over 7-730 days, and
    `bulkSenders` (pure, tested) lists senders with an unsubscribe or bulk header (`looksBulk`), by count, never one the
    owner wrote to, protects or marks VIP. `cleanoutApply` (the owner's ticks): each sender unsubscribed once through
    its List-Unsubscribe header (`doAction`, a link-only sender gets its link shown for the owner to open), then every
    INBOX message from exactly that address (IMAP FROM search is a substring match: re-checked by header) moved to the
    Promotions folder, never deleted; `cleanoutPutBack` moves one sender's mail back from that folder. Both run in the
    background, one at a time (`cleaning`), progress in data/mail-cleanout.json: its OWN file, because the 15-minute
    pass holds and rewrites the state file for its whole run (rule 1's reasoning applies to two writers of one file).
    SENDER RULES (2026-12-20, the owner: "can I specify this when I give my consent?"): a suggestion is answered Yes
    (this email only), Always (do it now, do the same to that sender's other waiting mail of the same kind in that
    mailbox, and save a rule), No, or Never (drop that sender's waiting mail and save a "leave" rule). "leave" means never
    touched and never asked. Since rule 243 these are ordinary rules in the owner's list (/mail → Rules). An "Always" to unsubscribe saves a file-to-Promotions rule: an unsubscribe is per message, not a rule.
    MEETING INVITES: an iTIP REQUEST / CANCEL is read before classification (IMAP: `calendarHint` from the content type
    and first 8 KB, then `fetchRaw` and `findCalendar`; Graph: `@odata.type` eventMessageRequest, `inviteEvent` with
    Prefer UTC). lib/inviteRules.ts (pure, scripts/test-invites.mjs) parses it (TZID through `WIN_ZONES` / IANA, an
    unknown zone is read as UTC and SAID: `unknownZone`). State `invites` (300): a CANCEL marks the open one cancelled, an
    update replaces it, a past or look-back invite is never told. `tellInvites` sends one push + Telegram per new invite
    (quiet hours, the `alerts` setting). Answering is the OWNER'S TAP ONLY (it sends mail as them), never automatic:
    POST /api/mail {action:"invite", id, answer accept | decline | dismiss | levelup, levelup?}. A Microsoft mailbox
    signed in after this change has Calendars.ReadWrite (`scopes: 2`) and answers with POST /me/events/{id}/accept |
    decline (the event is in their own calendar); an older one keeps refreshing with GRAPH_SCOPES_V1 (asking a refresh
    for a scope the grant lacks fails, so the scope is per account) and, like Gmail / iCloud, answers with an iTIP REPLY
    (`replyIcs`: METHOD:REPLY, only SAFE_LINE lines echoed) by SMTP or Graph raw-MIME sendMail. Dismiss tells nobody.
    The Entra app needs Calendars.ReadWrite (delegated) and each Microsoft mailbox signed in again to get it.
    LEVELUP (tasks, events, payments): through the LevelUp key on the mail home (data/levelup.json, the Work home:
    rule 46), lib/levelup.ts `levelupCapture` (POST /api/fleet/v1/capture, LevelUp -346; it dedupes by `ref`, and an
    event already on that day's synced calendar isn't added twice) and `levelupMoney` (PUT /money). "Add to LevelUp" on
    important / asked / due items and invites makes a task (`ref` mail:<kind>:<id>) or an event (mail:inv:<hash>);
    accepting an invite adds the event unless "Accept only". Payments (settings `money.levelup`, on by default):
    `syncLevelupMoney` (mailTick, not while paused) makes a reminder task for each open "due" under 45 days old and not
    past (`paymentTask`, pure: due that day, reminder 09:00 the day before, "X will charge" when autopay; 10 a pass,
    5 tries, `levelupError` shown on /mail), and sends the money list (dues 120 days + payments 90 days, `dueRow` /
    `paidRow`, amounts by `moneyOf`, days by `dayOf` seen from the mail's date: "Jan 5" in a December mail is next year,
    "5 January 2027" never reads the year as the day) at most every 10 minutes when it changed. LevelUp shows it on
    Money → Bills, "From your email", matched to the owner's bills; NOTHING there changes by itself: the owner taps
    Mark paid or Add as bill. Board: "Meeting invite" items (Accept + add to LevelUp / Accept only / Decline /
    Dismiss), "Add to LevelUp" on important and asked items, Just this once / Always / No / Never on a single pending.

142. **Claude talks to Daedalus through a connector on the web front; it can ask and propose, never confirm.** The owner
    asked (2026-12-10) to speak to Daedalus from Claude Duet. front/connector.mjs (tests: scripts/test-connector.mjs, for
    real) makes the web front a remote MCP server at <front>/mcp (Streamable HTTP, JSON answers) with OAuth 2.1 for
    Claude's custom connectors: discovery (/.well-known/oauth-protected-resource, -authorization-server), dynamic client
    registration, authorization code + PKCE S256, refresh. The front stays STATELESS (rule 55): client ids, codes and
    tokens are signed with SESSION_SECRET, not stored (only codes already used and sign-ins in progress are kept in memory).
    Only Claude's own callbacks (https claude.ai / claude.com) and loopback (Claude Code) can register (`redirectOk`). The
    consent page is the owner's alone (never an assistant's sign-in, rule 84) and needs a passkey used in the last 10
    minutes (`RECENT_AUTH_MS`; the login page's #again=1). Two tools: `ask_daedalus` (POST /api/talos {op:"command"},
    the same door as JARVIS and the Hub: an answer, or ONE confirm card that waits for the owner's Yes in the Inbox, Board or
    phone) and `daedalus_status` (GET /api/inbox). The front sends connector requests (frame `connector: true`) only to a
    machine whose hello says `connector: 1` (rule 25), and THE MACHINE checks them again (`connectorAllows`,
    lib/webFrontRules.ts: GET /api/inbox, GET /api/board, POST /api/talos op "command" with no card id; anything else,
    above all op "confirm", is refused), logs them as from "Claude (connector…)" and refuses them when switched off there
    (Fleet → Web front, `connectorOff`). Revocation: each machine reports `connectorEpoch`; tokens carry the highest
    epoch at issue and die when any machine's **Sign Claude out** raises it (within its 20 s status beat). Managed
    networks never get connector requests (until rule 162). The local stdio MCP server in claude-mods (rule 58) stays for the Claude app
    on the machines themselves.
143. **Site health reads the owner's websites like a visitor and never submits anything.** The owner asked (2026-12-10)
    for a daily check of meyousocial.com and lsi-media.com. lib/siteHealth.ts (pure parts lib/siteHealthRules.ts,
    scripts/test-site-health.mjs) runs on the agents' home (lib/agentHome.ts: `keyHome`, the Work home, else the master;
    every other machine's /api/site-health is answered there over the LAN only, through /peer/talos-get and
    /peer/talos-call, so the home's own edit setting applies and both ends log changes). Each site (data/site-health.json,
    the two seeded on first read; 30 at most) is read every `everyHours` (24) up to `maxPages` (40, ≤200) pages of the
    same site, breadth first, one site at a time, by the scheduler instance (rule 1: "Check now" only sets `requested`;
    progress is its own file, data/site-health-progress.json, so it never races the results). Found: a site down, pages
    over SLOW_MS (3 s), broken links and assets, external links (optional, low), insecure http resources, the TLS
    certificate's days left, WordPress core and plugin versions (from the page, against wordpress.org's API), and form
    actions: only whether the address ANSWERS a plain GET (404 / 5xx / no answer = high). Forms are never submitted
    (that would send the owner mail). Private and local addresses are refused, redirects are followed by hand and
    checked each hop. Statuses that only mean "robots not welcome" (401/403/405/406/429/999) are never called broken.
    Issue keys are stable, so `diffIssues` tells new and fixed apart; the first check of a site reports only high ones.
    New high/medium issues: phone + Telegram once. Module "sitehealth", page /sites.
144. **Meeting prep reads calendars as data and drafts; only the owner sends.** The owner asked (2026-12-10) for a brief
    before each meeting and a follow-up after. lib/meetings.ts (pure parts lib/meetingRules.ts, scripts/test-meetings.mjs)
    on the agents' home. Sources: the email agent's Microsoft mailboxes (Graph calendarView, Calendars.Read added to the
    sign-in: a mailbox signed in before needs signing in again, and says so), and secret iCal addresses (Google's
    "Secret address in iCal format", Outlook.com's published ICS, iCloud public links). Such an address is a credential:
    kept only in data/meeting-calendars.json on the home, never returned (the page sees the host), and added only at a
    machine's own screen (`atMachineOnly` "calendar-add": refused through the web front; it travels to the home over the
    LAN only). The reader is our own (no package): unfolding, escapes, TZID with IANA names, Mozilla-style paths and
    Windows names (`WINDOWS_TZ`), UTC and floating times, all-day, DURATION, RRULE (DAILY / WEEKLY BYDAY / MONTHLY BYDAY
    incl. -1FR and BYMONTHDAY / YEARLY, INTERVAL, COUNT, UNTIL), EXDATE, RECURRENCE-ID overrides, STATUS:CANCELLED.
    Events for the next 36 hours are read every 10 minutes. A brief is written `leadMinutes` (60) before a timed meeting
    under 8 hours with someone else in it or a call link (`wantsBrief`, and what is no meeting: rule 321; `othersIn` drops the owner's own addresses and
    resource calendars), one per minute, 20 a day at most, held by the fleet pause. Context: `mailAbout` (the email
    agent's notes on those addresses), `searchNotes` and `recallPassages` (exported from lib/talos.ts), Work items for the
    client (`clientInText` over title, names and domains). Claude Sonnet with tools off, everything fenced; the brief
    names its sources and must not invent. Sent by phone + Telegram. Ten minutes after the meeting ends (within 6 h) a
    follow-up draft is made from the brief and the OWNER'S NOTES only: undecided points are [placeholders], and Send
    refuses while any remain. Send is the owner's (`sendAsOwner`, now with several recipients over SMTP and Graph).
    Module "meetings", page /meetings.
145. **Spend is read from receipts the email agent already classified; nothing is paid or cancelled.** The owner asked
    (2026-12-10) for subscriptions and spend from the email agent's data. The classifier's "paid" verdict now carries
    `recurring` and a currency; lib/mailAgent.ts keeps a payment ledger (`payments`, 730 days / 6,000) and, per sender
    domain, when non-receipt mail last came (`domains`), so "only receipts" can be judged. lib/spend.ts (pure parts
    lib/spendRules.ts, scripts/test-spend.mjs) on the agents' home, no model of its own: `parseAmount` (symbols, codes,
    European decimals), `merchantKey` (a payment processor's name gives way to the sender's domain), `cadenceOf` (the
    median gap names a rhythm, and two thirds of the gaps must agree, a missed month counting: irregular shopping is not
    a subscription), `findSubscriptions` (one charge per day per merchant; a single receipt counts only when it says it
    renews), `monthlyTotals` per currency and company (rule 377), `flagsFor` (renews within 4 days, 21 for yearly; a price rise; a bill due within
    7 days; receipts only for 90+ days unless marked Keep). Each flag is told once (phone + Telegram); last month's total
    on the 1st after 9:00. **Look back 12 months** is a request (rule 1) that the same instance as the mail tick runs, one step a
    minute (`lookBackStep`, lib/lookBack.ts): first every mailbox is looked through, the whole year, in every folder but Trash, Spam,
    Sent and Drafts, by sender and subject alone (`looksLikeMoney`, lib/lookBackRules.ts: an advert counts only when it speaks of
    something paid); then what looks like money is read newest first, 80 at a time (`noteMoney` in lib/mailAgent.ts), 1,500 at most,
    and what is left is said. It records the ledger and acts on nothing. New mail goes first (`busy`), and no warning is told while it
    runs: half a year read makes prices "go up" that didn't. A restart makes it look again and go on (six times at most); an email counts
    as read by its Message-ID (`ledgerSeen`), or when a payment with its time and sender is known, in whatever folder it lies by then.
    Until 2027-01-01 it took the newest 2,000 emails of each inbox, filtered those and called it a year: on the owner's mailboxes it
    reached back two months, and nothing said so. Who cuts a list must say what was cut (rule 18), also in a job's own result. Tests:
    scripts/test-look-back.mjs; scripts/test-gmail-order.mjs with the real mail agent, Gmail's, a plain and an Outlook mailbox.
    Keep / To cancel are notes (data/spend.json). Module "spend", page /spend.
146. **Client pulse drafts from facts and stays on the Work home; the owner sends.** The owner asked (2026-12-10) for a
    weekly status draft per client. lib/clientPulse.ts (pure parts lib/clientPulseRules.ts, scripts/test-client-pulse.mjs)
    on the agents' home (the Work home, which holds Work and a fresh GitHub report, rule 48). On the owner's day and hour
    (Friday 16:00; `pulseDue` by ISO week), for each chosen client (none = every area but Personal): the last 7 days of
    the GitHub report's repositories whose area is that client (`areaOfRepo` + the owner's Repositories by area),
    Work tasks and LevelUp hand-offs filed under it (done this week, doing, review, to do), and session notes whose title,
    project or folder name it (`clientInText`). Nothing moved = a "quiet week" note, no model. Otherwise Claude Sonnet with
    tools off, the facts fenced, writes Summary / Done this week / In progress / Next / Needs from you, client-facing, no
    repository names, paths or anything private; a draft that contains a key-looking string is refused. Drafts are private
    repository text: data/client-pulse.json on that machine only (12 per client), never the vault (rule 44). Edit, Copy,
    or Email it (`sendAsOwner`, Markdown bold stripped) to the client's saved recipients: always the owner's press. The
    address a draft was emailed to becomes that client's saved recipient (2026-12-20, the owner: no typing it each
    week), so the next week's draft has it filled in (read whole, then sent: rule 247). Held
    by the fleet pause. Module "clientpulse", page /pulse.
147. **What the agents wait on the owner for is on the Board, the owner's eyes only, and never notified twice.** After
    rules 140-146 a follow-up draft, a client update or a mail OK waited only on its own page (2026-12-10). lib/agentWaiting.ts
    gathers each agent's own data on the agents' home (modules that are on only) and lib/agentWaitingRules.ts (pure,
    scripts/test-agent-waiting.mjs) turns it into Board items of kind "agent": emails waiting for an OK (one item; Yes / No
    only when there is one), the newest five "asked of you", watcher drafts, meeting follow-ups, spend warnings, a site with
    serious problems (Check again), client drafts not sent. Drafted words have no button that sends: they are opened, read and
    answered in the Inbox (rule 247). Every button is the agent's own API, passed to the home
    by `agentRoute`; other dismissals use the Board's shared ones. Another machine reads them from the home
    (GET /api/agent-waiting?local=1 over the LAN, 8 s, kept 60 s / 20 s on failure, process-wide) so the Board never waits
    long on it. They are the owner's (mail subjects, client text): `boardFor` removes them from /api/board and /api/inbox for
    a member or viewer, and /api/agent-waiting is owner-only. Each agent already notifies the owner, so items carry `told`
    and the Inbox push (`freshWaiting`) skips them.
148. **The built-in agents are agents on the Agents page, not menu pages.** The owner (2026-12-10, after rules 143-146 each got
    a menu entry): "I wanted these as agents, not necessarily sub pages." /agents now opens with **Your standing agents**
    (components/hub/BuiltinAgents.tsx over /api/builtin-agents, lib/builtinAgents.ts on the agents' home via `agentRoute`):
    email, website watcher, site health, meeting prep, spend, client pulse, each with its job, a status line, what it needs
    to start, how many items wait on the owner (rule 147), on/off (its module, POST /api/modules: vault-shared, any machine),
    a Run now where running makes sense (read mail, check all sites, read calendars, draft all; the watcher and spend run by
    themselves), **Ask** (a question answered from that agent's own records only: Claude Sonnet with no tools, records fenced,
    cut at 60,000 characters and the cut said to be Daedalus's, rule 18; it can't change anything and says which button does)
    and **Open**: the agent's own page, kept for settings and detail with a "← All agents" link. The four new agents' menu
    entries were removed, and Email's and Watcher's too at the owner's word the same evening; the pages, the palette entries and the modules stay.
    On 2026-12-19 the owner asked for **Email** (/mail) and **Community** (/feedback) back in the menu, short menu included
    (lib/coreMenu.ts, scripts/test-core-menu.mjs): the owner couldn't find either while setting up report emails and the AI team account.
    The owner's own agents (rule 50) follow under **Agents you made**.
    An older machine can be on EITHER side. `homeError` (lib/agentHome.ts) covers a new machine asking an older home; the
    pages cover the other side, where the machine answering the PAGE is older (on the web front, the master) and has no such
    route, so Next sends its whole 404 page and `r.json()` showed "Unexpected token '<'" (Email and Watcher, 2026-12-11).
    Agent pages read answers with `readAnswer` (lib/apiAnswer.ts, pure, scripts/test-api-answer.mjs), never `r.json()`.
149. **The standing agents answer from anywhere, through the one door.** Ask is a READ: GET /api/builtin-agents?ask=<mail|watch|
    sites|meetings|spend|pulse>&q=<question> → { agent, answer } (`askAgent`, lib/builtinAgents.ts: the card's Ask, the same
    prompt, plus the agent's "not set up yet" line so an empty answer says why). Because it is a GET, commandFleet (rule 47) can
    use it without a confirm card, so the Hub's Fleet, Talos on Telegram, JARVIS and Claude through the connector (rule 142) all
    reach it; commandFleet's hint list (lib/talos.ts) says which agent takes which topic. The Hub's Auto sends such questions to
    Fleet (`AGENTS` in lib/hubRoute.ts, scripts/test-hub.mjs: "what renews this month?", "any problems on lsi-media.com?",
    "when is my next meeting?", "what did the email agent do today?"), after code work ("fix the broken links in the levelup
    repo" stays Agent). A forwarded ask waits 100 s for the agents' home (`homeGet` timeout), not the usual 30: it is a model
    call. Owner-only like every agent read (`agentRoute`); nothing an agent answers is acted on.
150. **The morning brief says what the agents see for today.** `agentDay` (lib/agentWaitingRules.ts, pure, no model,
    scripts/test-agent-waiting.mjs) turns the agents' facts (rule 147's, plus the calendar's coming events) into a few lines:
    today's meetings still to come (tomorrow's after 17:00 once today's are over), bills / renewals due and price rises
    (spend's own flags), sites with serious problems (else one quiet "checked, nothing serious"), and what is drafted or
    waiting for an OK; `short` is one phrase for a notification. `agentDayView` (lib/agentWaiting.ts) computes it on the
    agents' home or asks it (GET /api/agent-waiting?local=1&day=1, kept 5 minutes, 10 s limit; an older home = no section).
    It goes into the Telegram digest (`digestText(snap, agents)`, "Today from your agents:"), the phone's morning brief
    (`briefNote` adds "Today: …") and the Inbox's brief card (owner only: `brief.agents` is null for anyone else).
    Times are the agents' home's clock.
151. **Anything the email agent moves can be put back, and a new mailbox starts on trial.** Before the owner connects a real
    mailbox (2026-12-10): every move records WHERE the message went (`where` on the activity: the IMAP UID from the
    server's COPYUID answer, `copyUids` in lib/mailRules.ts; Microsoft's new message id, which `moveTo` now returns) and
    its Message-ID (IMAP header; Graph `internetMessageId`). **Put back** (POST /api/mail put-back {id, keepSender?},
    `putBack`) finds it again (Message-ID search in that folder first, the UID second), moves it to the inbox, marks the
    row `undone`, logs a "restored" row, and adds the Message-ID to `keep`: runMail skips kept messages entirely (a moved
    message has a new UID / id, so it would otherwise be classified and moved again). `keepSender` also adds the sender
    to protectedSenders. Offered within PUT_BACK_DAYS (30, the Trash's own life) when `canPutBack` (pure, tested in
    scripts/test-mail.mjs). TRIAL: new mailboxes are saved with `trial: true`; while on trial every action the policy
    would take by itself becomes a pending question marked `trial` (Yes / No on the Mail page, the Board and Inbox: rule
    147); **Let it act on its own** (POST /api/mail trust {id}) ends it. Rows from before this rule carry no `where` and
    can't be put back (the Trash still can).
152. **A free certificate that hasn't renewed by 25 days is a warning, not news at 14.** meyousocial.com showed 29 days left
    (2026-12-10) and nothing flagged it: the old rule warned at 14. Let's Encrypt, ZeroSSL, Google Trust Services,
    Cloudflare, cPanel AutoSSL and Amazon certificates renew themselves at about 30 days left (`autoRenews` by issuer
    organisation, lib/siteHealthRules.ts). Now: 26-30 days = low ("should clear by itself within days"; any other issuer:
    "make sure it is set to renew"), an auto-renewing one at 25 or fewer = medium ("its automatic renewal may be failing:
    check the host's SSL / AutoSSL"), 14 or fewer = medium for all, 5 or fewer high. Results keep `certIssuer`. A medium or
    high certificate issue goes to the Board / Inbox (kind label "Certificate", rule 147's `cert` fact) and the morning
    brief (🔒 line, rule 150) even though medium issues otherwise don't. Tests: scripts/test-site-health.mjs,
    scripts/test-agent-waiting.mjs.
153. **"Fix with Claude" writes the request; the owner sends it.** Each site health problem (not other sites' links) has a
    Fix with Claude link: /?mode=agent&ask=<`fixPrompt`> (lib/siteHealthRules.ts, pure, tested): the site, the problem,
    its address and page, what to do for that kind (certificate: why it hasn't renewed; http content: change it to https
    where the site sets it; updates: changelog first), and "ask me before publishing anything on the live site". The Hub
    reads ?ask (4,000 characters) and ?mode once on load, fills the box, and clears the address, so a reload doesn't fill
    it again. Nothing is sent until Send; the machine, tool and access are the Hub's usual choices. Any page may open the
    Hub this way.
154. **Suggested watches watch the fleet's own footing.** lib/watchSuggestions.ts (client-safe) lists one-tap watches for the
    website watcher (rule 140), shown on its page until added (matched by address): the Claude Code changelog (raw
    CHANGELOG.md, every 6 h) and its headless documentation (focus "Start faster with bare mode"), which is where rule 78's
    risk would show first; Claude and ChatGPT plan pages; Z.ai's Coding Plan documentation (z.ai's own pricing page is
    drawn by script: 281 characters to the fast reader); Ollama and Next.js releases. Each has a `notifyWhen` so the judge
    tells only what matters. Every address was checked to load and to give the fast reader real text (2026-12-10);
    scripts/test-watch-suggestions.mjs checks each passes `cleanWatch` uncut. Change an address only after the same check.
155. **Autopilot keeps a session going until its goal is met, on the project's own machine.** lib/autopilotRules.ts
    (pure, scripts/test-autopilot.mjs) decides each step; lib/autopilot.ts keeps runs in data/autopilot.json on the machine
    that has the folder and moves them on every 20 s (scheduler). Workbench → Autopilot starts one (goal, optional "done
    means", at most 30 turns / 4 hours by default, caps 90 / 24) through the /api/code ops `autopilot` (read),
    `autopilot-start`, `autopilot-stop`, `autopilot-test`, so another machine's project works over /peer/code like every
    Workbench op. Start / stop are the owner's (peopleRules). Each turn is that machine's own reply job, `same` +
    `whenFree` with edit access (and `permit: "auto"` only when ticked and the machine allows commands), so it never talks
    over a session the owner has open: it waits instead (the panel shows why). After a turn it waits for the checks that
    run by themselves (rule 83): a failure (or a test the owner/tester marked failed, sent once via `sentAt`) becomes a
    fix turn; three failing turns in a row stop it. Otherwise it sends the session's own offer (suggestsNext; never one
    that is the owner's to say, `ownersWord`, rule 263) or the next
    of the owner's usual nudges ("What's next?", "How could this be improved?", "Make it better", "Keep going", a review).
    Every message ends with the standing footer: goal, work alone, commit to the current branch, never push/deploy/
    merge, end with `TESTS:` and, when finished, `AUTOPILOT: DONE` on its own line (quoting it doesn't count). It stops
    on DONE, on asksOwner (a question / sign-in / approval: needs-you), a plan limit at once, two errored turns, a cap,
    or Stop; a fleet pause holds it. Stopping writes a session event via `recordSessionNote` (needs-you / stopped =
    "waiting", so it reaches the Board, Inbox, Telegram and phone; done = "finished"). It starts an `autopilot/<words>`
    branch when the folder is on its main line. Never let it push, merge or answer for the owner.
156. **Community intake reads MeYouSocial's queue and forums; it never posts, decides or ships.** lib/communityRules.ts
    (pure, scripts/test-community.mjs) and lib/community.ts run on the agents' home (module `community`, agent card
    "Community", page /feedback, GET/POST /api/community through `agentRoute`). Every 10 minutes it reads the Community
    Queue plugin's public JSON feed (GET /wp-json/mysq/v1/feed, added in plugin 0.8.0: only what a visitor sees, and
    only when the queue's "Who sees it" is Everyone; a 404 means the plugin is older, shown as setup) and the five
    product forums' RSS (/forums/forum/<slug>/feed/, 10 newest posts each). No account, no key. New queue threads and
    forum posts newer than the agent's start are triaged by Claude with no tools (claudeNoTools), the member's words
    fenced in <member_post> as DATA. Board items (agentWaiting `community`): first reply due (no steward reply yet, one
    business day), decision due within two days, testers found a problem, forum posts that belong in the queue, and
    "Build it" / "Fix it" for a Planned problem or Confirmed bug. Build it is the owner's tap (the steward's status
    alone never starts work): it starts Autopilot (rule 155) via codeCall on a machine whose folder has the product's
    repository (fleetPlaces; Settings map product → repo: levelup → igrant9679/levelup-second-brain, velocity →
    igrant9679/usip, publisher → sgrant5724/spark, producer-studio → igrant9679/producer-studio) and records a Work task
    (origin `community`, brief = buildBrief) that moves to Review when the run ends (followBuilds). The suggested first
    reply is shown for the owner to post on the site; Daedalus never writes to the site. SUPERSEDED 2026-12-14 by rule
    169: the owner decided Daedalus SHOULD post in the forums and the queue as the site's AI team account.
157. **The tester checks what Autopilot said to test; it reads and clicks, never edits, and never sees a password.**
    lib/testerRules.ts (pure, scripts/test-tester.mjs), lib/tester.ts, lib/testerLogins.ts, scripts/tester-browser.mjs;
    module `tester`, agent card "Tester", page /tester (machine picker), GET/POST /api/tester (`host` = another machine
    through /peer/talos-get|talos-call). PER MACHINE, because Autopilot runs (data/autopilot.json) and folders are. The
    scheduler's `testerTick` (every minute, module on, not paused, settings.auto, one batch at a time, `perDay` 12) tests
    a run that stopped within 3 days with things not tried yet, or one that goes on (`dueRuns`, rule 308), and re-tests a run's
    tester-failed items once a reply to its session finished after the last batch (the owner's "Ask it to fix this").
    A batch is ONE `claude -p` (Sonnet by default) in the project folder with `--strict-mcp-config` and only our MCP
    server, `--allowedTools mcp__tester`, and Bash/PowerShell/Edit/Write/MultiEdit/NotebookEdit/WebFetch/WebSearch/Task
    disallowed (no command, no edit, no permission wait: rule 22). Where it tests (`appFor`): an app the owner named
    whose `match` is the folder's repository (owner/name) or folder name, else the project's dev server through the
    Workbench preview (started for it and stopped after; setting `preview`), else reading the code. The prompt fences
    pages and files as data and asks for `TESTER-RESULTS` + JSON; `parseResults` keeps only the ids it was given; the
    verdicts go on the run's list via autopilotTest (by "tester"). A failure on a stopped run is a waiting session event
    (ask "check", message "The tester found…"), so the Board shows "The tester found a problem" with Ask it to fix this
    (its own fix prompt in checkFixPrompt). Screenshots stay in data/tester/shots/<batch>/ (GET ?shot=, local only).
    THE BROWSER (scripts/tester-browser.mjs, stdio MCP, no dependencies): headless Edge/Chrome over CDP in a fresh temp
    profile (never the owner's), Node's global WebSocket; tools open (http/https only), read (text + numbered items),
    click, type, press, scroll, back, wait, screenshot, login. There is deliberately NO tool that runs model-chosen
    JavaScript. SIGN-INS (lib/testerLogins.ts): typed by the owner on THAT machine's own screen (`fromOwnScreen`: no
    x-mc-web-front / x-mc-origin / x-mc-connector / x-mc-person header; also NO_ACTIONS on the web front; a POST naming
    another host is refused), encrypted at once with Windows DPAPI (CurrentUser) through PowerShell, the plain text on
    stdin as base64 (never argv; base64 out, because PowerShell 5.1's console codepage mangles non-ASCII), stored in
    data/tester-logins.json (MC_DATA_SKIP: never backed up; never in a summary, the vault, a log or a reply). Only the
    browser script decrypts, inside `login`, for the ONE sign-in the batch's app names (TESTER_LOGIN), and only when the
    page's origin equals the sign-in's origin (two-step forms re-checked after the first step). Password boxes are read
    as "(hidden)", `type` refuses the filled box, and every read / screenshot first masks the filled box (type
    password + -webkit-text-security) so a "show password" button can't reveal it. Verified with a local app: the
    password is in no transcript, log or data file. Limit, said on the page: any program running as the owner on that PC
    can unlock DPAPI, so it must be a non-admin TEST account, on staging where there is one. Escaping trap found
    building it: this shell turns a doubled backslash before b in a heredoc into a backspace (0x08) inside generated code; write regexes with
    the Edit tool or String.fromCharCode(92), and grep for 0x08 after a scripted edit.
158. **The Hub keeps what was asked and answered, on the machine that answered.**
    lib/hubHistoryRules.ts (pure, scripts/test-hub-history.mjs), lib/hubHistory.ts, GET/POST /api/hub/history,
    components/hub/HubHistory.tsx (the Hub's "Recent questions"). Before, only Agent requests survived (as sessions);
    Fleet and Chat answers lived in the page's state and were lost on reload. Now the Hub POSTs {action:"add", q, route}
    when a question is sent and the turn carries that id (`hid`); an effect patches the latest Daedalus turn for each id
    (answer, via, card + its state, job, group) 0.7 s after it changes, and while a job runs only its state is sent, not
    every progress line. An Agent answer that arrives after the page closed is filled in from the job list
    (`fillFromJobs`, following movedTo) when the history is next read. data/hub-history.json: newest 600 entries, a
    year at most, written whole through a tmp file, one change at a time. A team member's entries carry `by` and
    they see and change only their own (rule 145); viewers can't add; the owner may Forget any. It is the machine's own
    data: never shared to the vault or other machines (a question can quote anything). Fleet reads it for "what did I
    ask about X / the answer you gave me" (`ASKED` in lib/hubRoute.ts routes those to Fleet; commandFleet's prompt
    names /api/hub/history). "Continue from here" puts a past question and answer back into the conversation as
    context; "Ask again" only fills the box. (Rule 159 added Telegram, JARVIS and the connector.)
159. **What is asked of Daedalus anywhere goes in the same history, marked by where it was asked.**
    /api/talos keeps op "ask" and "command" itself (`kept` in app/api/talos/route.ts, after the answer, never in its
    way; an error is kept as "I couldn't do that"). Where (`askedFrom`): x-mc-connector → connector; from:"jarvis" (the
    JARVIS page) → jarvis; from:"hub" → not kept there (the Hub keeps its own, rule 158); anything else asking in plain
    words → telegram (Talos). Entries carry `channel`; GET /api/hub/history &from=hub|telegram|jarvis|connector; the
    Recent list shows the channel as its chip and has an "Asked from" picker. A confirm card answered anywhere (op
    confirm) updates every entry that showed it (`withCardState`, noteCardState). Kept on the machine that answered,
    like rule 158: Talos and JARVIS live on the machine that runs them; the connector's questions on the machine the
    web front sends them to. (Rule 160 reads them all together.)
160. **The Hub's history is read across every machine, over the LAN, and copied nowhere.**
    GET /api/hub/history now returns every machine's (fleetHistoryView in lib/hubHistory.ts): this machine's, plus each
    cluster machine that is on, asked through /peer/talos-get with `/api/hub/history?local=1&…` (lanOnly; the other
    machine's "replies from my other machines" setting applies), merged by mergeHistories (each host|id once, ranked as
    one search), each entry tagged host + machine, and `machines` (HistoryCoverage) naming any machine that is off,
    unreachable, set not to answer, or on a version without the history. local=1 = this machine only (what peers ask
    for, so no loop). Forget with `host` of another machine goes there by homePost (/peer/talos-call, logged in Remote
    actions), the owner's only. Why read, not sync: a question can quote anything, so it stays on the machine that
    answered, and the web front (which talks to the master) and Fleet's recall still see all of it. A machine that is
    off is missing from the list until it is on again; the Recent list says so.
161. **Work's coding jobs follow the owner's rules first, and a Hermes Bot may pick, with its tools off.** The owner asked
    (2026-12-12) to change the coding Bots, send certain jobs to certain models and/or machines, and let Hermes help pick.
    Work → "Coding jobs: Bots, who picks, and your rules" (components/hub/WorkRouting.tsx). RULES (`routes` in
    repo-tasks-settings.json, `cleanRoutes` / `routeMatches` / `applyRoutes` in lib/repoTaskRules.ts, tested by
    scripts/test-repo-tasks.mjs): each matches by repository, area and any one word (every part it has must hold; none =
    matches nothing) and sends to a tool / Hermes Bot / model / machine; tried in order BEFORE the coding Bot; a rule
    whose target has no place for that repository is skipped. Auto assign, Smart assign and LevelUp's planner (`pickFor`,
    the item's title, area and instructions; `pick(ps, repo)`) all apply them. Every Bot a rule names becomes a place
    (`routeBots`; a lapsed Ultra sign-in still excludes it). MODELS: an assignee carries `model` (a NAME, MODEL_NAME_RE,
    checked again on POST /api/work update), startTask passes it to the job (Claude --model, Codex/Hermes -m);
    `modelMenu` offers Claude opus/sonnet/haiku, a Bot on the Ultra plan its five Gemini models (ULTRA_MODELS from
    Hermes's Google guide), any other Bot its own model, other tools their default. A Bot's DEFAULT model is changed on
    every machine that has it by setup action "hermes-bot-model" (target "<bot>@<model>": setup targets can't hold
    spaces), `hermes -p <bot> config set model.default <model>` (rule 33), same provider and sign-in, never the default
    profile; it checks the change took. THE PICKER (`picker` {tool "hermes", bot}): Smart assign asks that Bot on the
    Work home with `-t todo` only (no web, files or commands: the task texts are untrusted, rule 44's reasoning; an
    explicit -t replaces the configured list, rule 17), shown each task's OWN places and each place's models; its
    answer is checked (`checkPick`: a place not offered or a model not on that place is dropped). The owner's rules still
    win over its place (its model is kept only when the rule names none and the place offers it). If the Bot can't
    answer (not on the Work home, sign-in ran out, allowance used up), Claude picks and the task's note says so. With a Hermes picker Smart assign runs in the BACKGROUND on the Work home (`startSmartAssign`, one at a
    time; data/work-smart-last.json, GET /api/work `smartLast`): its first live run took about four minutes for 60 tasks,
    longer than the relay from another machine waits (115 s), so the button had reported the home "can't be reached".
    PROJECT RUNS too (2026-12-12, "let Hermes pick models for project runs too"): a run may carry `picker` {bot} (Runs →
    "Models picked by"; the NETWORK's default is vault Cluster/run-picker.json {bot|null}, `readRunPicker` / `saveRunPicker`,
    POST /api/runs set-picker, falling back to a machine's old `picker` in data/worker-models.json; runs from the web front
    land on the master, so a per-machine default missed them; create takes `picker`, null = none). After planning, `pickWorkers` (lib/runs.ts) asks the Bot through
    `askPicker` (lib/hermesPicker.ts: `-t todo` here, else an answer-only, no-web, three-turn job on a machine that has
    the Bot) to choose from `pickOptions` (lib/runPickRules.ts, pure, scripts/test-run-picks.mjs: Claude opus/sonnet/
    haiku, Codex, free Hermes, every usable Bot × its models); `readRunPicks` keeps only offered options a task can use
    (`pickFits`: answer-only + readsFolder can't be Hermes). Picks go into the plan's summary, the Telegram message and the
    note BEFORE approval. `chooseWorker` uses a pick only while `pickApplies` (first attempt at the planned tier): the
    pick's tool goes first (`orderWithPick`), a Bot pick needs a machine whose `bots` lists it (`blockedReason`,
    lib/runPlacement.ts, signed-in Bots only), else the usual order places the task. The job carries `bot`; a model
    other than the Bot's default goes as `-m`, plus `--provider google-ai-ultra` when the Bot's config names no provider.
    The picker failing never stops a run: the note says so and the usual rules place everything.
162. **The Claude connector reaches all of Daedalus, every network and machine; it reads, asks and proposes, and only the
    owner confirms.** The owner asked (2026-12-12) for "full access to and control over ALL functions", owner-only like the
    LevelUp connector, changes still confirmed, then "all networks and machines also". Same connector, address and sign-in
    as rule 142 (OAuth, passkey within 10 minutes, owner only, Sign Claude out = epoch). front/connectorTools.mjs holds the
    31 tools: named reads (networks, machines, overview = Talos snapshot, health, board, versions, sessions = /api/inventory,
    session thread, session notes, work, find task, runs, flow, schedules, agents, vault search / note), `daedalus_api`
    (the generated manual, filtered), `daedalus_read` (any GET via POST /api/talos op "get", `host` for one machine, up to
    60,000 characters for the connector), named changes (start / reply / stop a session, Work task actions, schedule,
    update, pause) and `daedalus_propose` (any change); every change is op "act", a Talos confirm card whose summary
    starts "Claude asks:" (Board label "Confirm (Claude)"), 10 minutes, the owner's Yes in Inbox / Board / phone;
    `daedalus_proposal` reads it back (GET /api/talos?what=card&id=, result included). `planTool` (pure) turns a call into a
    read, a direct GET or an act; tests in scripts/test-connector.mjs (for real, with a managed network). The MACHINE decides
    (`connectorAllows`, lib/webFrontRules.ts): GET /api/inbox, /api/board, /api/talos?what=manual|snapshot|cards|guide|card;
    POST /api/talos op command | ask | get | act, nothing else (never confirm or settings). A read must pass
    `frontAllows("full", "GET")` (so never /api/web-front, phone, hermes config, the session inbox) and never the vault's
    Cluster folder through /api/vault/notes (the network key, push keys); a proposal must pass `frontAllows("full", method)`
    (no keys, no guard rails, no machine-screen actions) and not touch /api/people (a person's sign-in code would come back
    in the card's result, which the connector reads). NETWORKS: tools take `network` (name or id; default home); the front's
    `machineCall(…, net)` sends to that network's master, else its longest-connected machine, that says `connector: 1`.
    Managed machines now say so too and no longer refuse connector requests: they apply their own `connectorAllows`,
    their own switch (Fleet → Web front shows "Switch off here" there; Sign Claude out stays home-only, the epoch is
    home's), log it as "Claude (connector…)", and their cards wait in THAT network's Inbox. Rule 47's cards on another
    machine still need that machine's edit access from the fleet.
163. **Hermes uses Daedalus through a local door: routine work runs at once, everything else still asks.** The owner
    decided (2026-12-13, vault note "Daedalus re-architecture", stage 1) that Hermes is what they talk to and Daedalus is
    the fleet layer under it, and that routine work needs no confirm. scripts/daedalus-mcp.mjs is an MCP server over
    stdio with no packages, added to Hermes through Hermes's own CLI (rule 33: `hermes mcp add daedalus -- node
    <folder>/scripts/daedalus-mcp.mjs`). Its tools ARE the Claude connector's: it imports TOOL_DEFS and planTool from
    front/connectorTools.mjs (and the result texts from front/connector.mjs), so the two doors can't drift. (Since rule
    234 the tools are in scripts/daedalus-door.mjs, which that program runs and reloads after an update.) It talks only
    to 127.0.0.1 (DAEDALUS_PORT for tests) and has no tool that confirms a card. Reads → POST /api/talos {op:"get"};
    a change → {op:"do"} first, and when the MACHINE answers 409 {card: true} → {op:"act"}: a confirm card ("Hermes
    asks: …") and the tool result says a confirmation is waiting. The script holds no list of its own: lib/routineRules.ts
    (pure, scripts/test-routine.mjs) decides. `routineAllows(method, path, body)`: POST /api/hub/sessions action new /
    reply / stop / fanout / withdraw / relocate (never openTerminal); POST /api/work action start / update / approve /
    start-all / sync / auto-assign / smart-assign / archive / restore; PATCH /api/schedules with exactly {id, runNow:
    true[, host]}. The path must be the endpoint itself, no query. Deletes, /api/hub/updates, the pause, settings,
    sharing, permissions, keys, people, vault writes and everything unlisted are NOT routine: a new endpoint asks until
    it is added there. `localDoor(headers)`: op "do" is taken only from a program on this machine: none of the headers
    a relay sets (x-mc-web-front, x-mc-connector, x-mc-person, x-mc-origin: Talos / a card / a peer's call,
    x-mc-peer-*, x-mc-work-proxied, forwarded-for), no Origin or Sec-Fetch-Site (so no page in a browser can use it),
    and Host 127.0.0.1 / localhost. `connectorAllows` (rule 162) still refuses op "do" and "door", so the Claude
    connector keeps confirm cards for every change; scripts/test-connector.mjs is unchanged. `doRoutine`
    (lib/talos.ts) runs it like a confirmed card: logged in Fleet → Remote actions on this machine, and on both
    machines when `host` names another (POST /peer/talos-call with origin "hermes", so that machine's own "Replies
    from my other machines" = edit still decides), as "Hermes (no confirm): …"; the call carries x-mc-origin "hermes",
    so the jobs it starts show in Flow as "Hermes (local door)". The switch is per machine, on by default:
    data/local-door.json, read fresh (rule 1), GET /api/talos?what=door, POST {op:"door", routine} from the machine's
    own screen only, the owner's (Fleet → Talos panel → "Hermes on this machine"). Off = every change becomes a card.
    Questions asked through the door (ask_daedalus, from:"hermes", believed only when local) are kept in the Hub's
    history as channel "hermes" (rule 159), and its reads may be as long as the connector's. A failed routine change is
    reported, never turned into a card. Tests: scripts/test-daedalus-mcp.mjs (the real script over stdio against a fake
    Daedalus that applies the real rules to the headers and bodies that arrive). scripts/test-talos.mjs had failed
    since rule 123 (lib/fleetSnapshot.ts imports ./cpuRules without an extension, which plain Node can't resolve); the
    test now registers a resolver that tries ".ts". The web front's tests need front's own packages (`npm ci` in
    front/) in a fresh clone.
    The first live test (Hermes on Legion7, 13 Dec) had every routine change refused: `localDoor` took the PRESENCE
    of x-forwarded-for / x-forwarded-host as a relay, and Next sets both itself on every request (the socket's
    address, the Host header), so a direct call to 127.0.0.1 looked relayed. Only a value that is not this machine
    counts now (`relayed`). The stand-in Daedalus in the tests never added those headers: a check on request headers
    must be tried against the real server before it is released.
    scripts/connect-hermes.ps1 is the per-machine installer (run on the machine): finds Daedalus, installs Hermes
    with Hermes's own installer if missing (asks first), adds the door to every Hermes profile through Hermes's CLI
    (`mcp add daedalus --command node --args <door>`), tests it; `-Remove` takes it out again. Hermes asks "Enable
    all tools? [Y/n]" and saves nothing without an answer; the answer goes in through cmd's `echo Y|`, because
    PowerShell's own pipe made Hermes read it as "no" (measured on 0.23 and 1.0). It never signs in (`hermes model`
    is the owner's) and servers are per profile.
    The second live test got through the door and was refused by the target as "doesn't accept requests from other
    machines": Hermes named the machine by its LABEL (what daedalus_machines shows), startJob keys machines by computer
    name, and an unknown name read as sharing off. `machineHost` (lib/machineTargets.ts, tested) turns a label into
    the computer name in startJob and fan-out, and an unknown machine is now said to be unknown. The Claude connector
    had the same flaw since rule 162.

164. **One release a day, through one script, with every test green.** The owner found Daedalus "buggy, cludgy and
    unreliable" (2026-12-13): 111 commits in 7 days went straight to `main`, which every machine and the web front run,
    and 171 of the last 200 cross-machine requests were Daedalus updating itself. Now development happens on a branch
    (`rearchitecture` while that work lasts) and reaches `main` only through `node scripts/release.mjs --go`
    (scripts/test-release.mjs runs it on a throwaway repository). It refuses when the tree has uncommitted changes,
    when origin/main has commits the branch lacks (nothing is force-pushed), when a release already went out today, or
    when any check fails: tsc, check-jsx-space and EVERY scripts/test-*.mjs (two had been failing unnoticed for days:
    test-session-index since rule 139, test-transcript-index since its imports lost their extensions). A release
    stamps the file RELEASE (time + commit) and commits it, so the release time is the push, not when the work was
    written. `--fix` is one exception: a repair of that day's release, said as such in the commit. `--owner` is the other
    (2026-12-14: "send out tomorrow's release now"): only when the owner asked for another release that day in their
    own words, never on an agent's judgment; the stamp and the commit say so. `--autopilot` is the third (rule 280): a
    session the owner let go on with "Live too" (rule 276) puts a finished step live, at least an hour after the release
    before it; steps finished sooner go out together. Without
    `--go` it only checks. It updates no machine: Update all does that, biggest machine first (rule 128).
    Fleet -> Versions says when the last release was and that the next waits until tomorrow (`releaseNote`,
    lib/versionRules.ts, tested; `releaseAt` on the origin info: the RELEASE stamp, else the newest commit outside
    docs/). A stand-in test is not proof for anything that reads request headers or machine names: try it against a
    real server before release (rule 163 needed three releases in one day for exactly that).
165. **Hermes answers the Hub, through one front door; the menu shows the fleet layer.** Re-architecture stage 3: the
    owner talks to Hermes, and Daedalus is the fleet layer under it (rule 163).
    - THE FRONT DOOR is ONE Hermes Bot on ONE machine per network: the owner's choice (vault Cluster/front-door.json: a
      computer name and a Bot name, POST /api/hub/front-door, the owner only), else the machine that hands out shared
      keys (`keyHome`: the Work home, else the master; always on) and its Bot that has the door, a named Bot before the
      default profile, never one whose sign-in ran out. `pickFrontDoor` (lib/frontDoorRules.ts, pure,
      scripts/test-front-door.mjs) returns it or the reason it isn't ready; lib/frontDoor.ts gathers the machines.
    - WHICH BOT HAS THE DOOR is read from the profile's own config.yaml: the MCP server NAMED `daedalus` under
      `mcp_servers`, not switched off (`hasDoor`; the name only, never its command, args or env: rule 33). It travels
      as `door` on the Bot in the shared summary, which is also the capability (rule 25): a machine that doesn't send it
      is never the front door.
    - THE MESSAGE is an ordinary session job (tool hermes, mode new, answer access) with `door: true`. The runner adds
      the toolset `mcp-daedalus` to Hermes's explicit `-t` list (rule 17: an explicit list replaces the configured
      one, so without that name a run has NO Daedalus tools; checked on Hermes 1.0.3, where `daedalus` is an alias).
      Never for an `isolated` job. `resume` carries the Hermes session id on, so the Hub's conversation is one Hermes
      session (`--resume`). With the door Hermes can do routine work as the owner (rule 163), so: the route takes
      `door` from the OWNER only (a member or viewer gets 403), and `acceptRequest` takes it from another machine only
      where this one lets that machine change things (remoteReplies "edit"), judging the Bot's door from its OWN Hermes.
    - THE HUB (components/HubSection.tsx): on Auto a question goes to Hermes whenever the door is ready; a request that
      names a machine or asks for work on code still starts its own session. **Hermes** is also a mode of its own, and
      **Fleet** / **Chat** stay as the answers Daedalus gave before. The turn shows who answers, on which machine and
      a running count of seconds. If Hermes can't be started or its job fails, the old answer is given in its place
      and says so; nothing is lost. Hermes costs about 28 s before the model starts (every `hermes chat` is a new
      process: measured on Legion7), so a simple answer is ~40 s and a wide one minutes. A long-lived connection
      (`hermes gateway attach`: a WebSocket and a single-use ticket) is the faster path, not built.
    - `--no-restore-cwd` is no longer passed on a reply: Hermes 1.0.3 runs `chat` through its gateway and refuses it
      ("Unsupported gateway CLI options", exit 2), so every reply to a Hermes session failed there. Hermes 1.0+ also
      keeps the toolsets a session was STARTED with: a resume whose `-t` differs is refused ("Resume retains gateway
      session policy"). A reply to a session Daedalus started at the same access level passes the same list and
      works; one to a session started otherwise (in Hermes itself, at another level, or the Hub's door session) is
      refused by Hermes and the job says so in plain words. Never resume without `-t` to get round it: that runs
      with the session's own tools, which may be more than the reply's access allows (rule 17). The Hub carries its
      door session on with a NEW door job + `resume`, which names the same list.
    - TELEGRAM reaches the same Hermes through POST /api/talos { op: "hermes", text } (`askFrontDoor`, lib/frontDoor.ts):
      a door job started and waited for (180 s by default), one Hermes session per channel for an hour
      (data/front-door-talk.json, this machine's), the answer as { say, by, seconds }. When Hermes made a confirm card
      while answering (a change that isn't routine), the card is handed on as `card` (`doorCard`: the newest waiting
      one whose summary starts "Hermes asks:", made since the message; only when the door is this machine), so the
      owner's yes on Telegram confirms it the usual way. If the door isn't ready, fails or is too slow, `commandFleet`
      answers as before and the answer says `fellBack`. It is a NEW op on purpose: `command` is also what the Claude
      app panel and JARVIS call, and sending those to Hermes would give them routine work without a button (rule 58).
      Like "do" it is taken only from a program on this machine, and never from Hermes (it would ask itself). Talos
      uses it once its notes on the Telegram machine say so (~/.openclaw/workspace: rule 47); until then nothing changes.
    - A confirm card nobody answered reads "expired" once its ten minutes are over (`asItIs`, lib/talos.ts); it used to
      read "waiting" for a week unless someone tried to confirm it.
    - The agents tool (front/connectorTools.mjs, shared by the Claude connector and Hermes's door) names each built-in
      agent's endpoint: without it Hermes took 28 tool calls and 185 s to find the community queue.
    - THE SHORT MENU (lib/coreMenu.ts, pure, scripts/test-core-menu.mjs; components/useMenuAll.ts): the menu lists
      CORE_PAGES only (Hub, Board, Inbox, Sessions, Flow, Projects, Work, Agents, Fleet, Networks, Reports,
      Connections, Settings, Appearance, Guide) plus the page that is open, until **Show everything** at its foot
      (this browser's choice, localStorage `mc-menu-all`). Hidden means left out of the menu: every page still opens by
      address, from the command palette and from links, nothing is gated, and no duty stops (Modules switch duties,
      never the menu). A new page that belongs to the fleet layer goes in CORE_PAGES; anything else needs nothing.
    - THE STANDBY (stage 5): when the usual machine can't answer (off, an older version, Hermes not installed, not
      connected, or its sign-in ran out) `pickFrontDoor` tries the others: the ones named in `standby` first (the
      master, then the backups: `clusterStatus`), then the rest by computer name, and returns the first whose Hermes has
      the door and a usable sign-in, with `from: "standby"` and `insteadOf` (the usual machine's reason, shown in the
      Hub). It takes its OWN Bot, never a Bot name set for the usual machine. Never over the owner's own choice of
      machine (a chosen machine that can't answer says why and Daedalus answers, as before), and never when no usual
      machine exists at all (no Work home and no master: the owner picks one). A Hermes session lives on one machine's
      one Bot, so a conversation doesn't follow the door: the Hub keeps its session id WITH the machine and Bot it
      belongs to (`hermesSid` { sid, on }) and `askFrontDoor` keys its talk by host + Bot, so a standby starts a new
      session and the usual machine's is picked up again when it is back (within the hour). Each machine's Hermes is
      connected by the owner's own `scripts\connect-hermes.ps1` and signed in at that machine: nothing is copied.
166. **Scheduled work waits while its own machine's update builds.** An update builds in place under the running
    server (rule 90), so code a run hasn't loaded yet can be gone from disk. On 2026-12-14 Legion7's update began at
    07:59 and the 08:00 "Chief of Staff" briefing died with "Failed to load chunk…"; a schedule takes its slot BEFORE
    it runs, so the day's briefing was lost until it was run by hand. `updateBlockers` only looks at what is running
    when the update starts, not at what comes due during the build. Now `holdForUpdate` (lib/versionRules.ts, pure,
    scripts/test-versions.mjs) says whether this machine's update script is at work, and while it is the scheduler
    starts no schedules, watchers or bridge work and `fleetAgentsTick` claims no slot (`updateHoldsWork`,
    lib/selfUpdate.ts: a STATIC import in both, because a dynamic import is exactly what fails mid-build). What was
    due stays due and runs on the first tick of the new server, a few minutes late. Never longer than
    UPDATE_HOLD_MS (45 min) from the update's start, and not at all once the script's process is gone: a hung
    update must not hold the day's schedules. A new duty that claims a slot before it runs must check it too.
167. **Once a day Daedalus proves the four things it is for, and says so only when one fails.** Re-architecture stage 4
    (the owner, 2026-12-13: "I really thought this tool could be used for Orchestration and for Shared Memory,
    Context and Centralized management and reporting"). The master's `selfTestTick` (lib/selfTest.ts, scheduler
    instance, every 30 s; pure rules lib/selfTestRules.ts, scripts/test-self-test.mjs) runs one test a day after the
    set hour (06:00 by default, within six hours of it, not in a server's first five minutes), held by the fleet
    pause (rule 32) and by this machine's update (rule 166). On every machine that is on:
    - ORCHESTRATION: an ordinary fan-out (rule 73) of one tiny answer-only Claude task each (`isolated`, so no MCP
      servers: rule 28; Haiku), which must come back with the day's word. A machine it could not be sent to fails
      with the reason, unless the reason is that it is busy or short of memory just then (not judged). 12 minutes.
    - SHARED MEMORY: the master writes the note Agentic OS/Self-test/Marker.md with the day's word, and every other
      machine's own Daedalus must read it back (GET /api/vault/notes through the peer read door). It waits up to
      20 minutes because OneDrive carries it; a machine whose OneDrive stopped fails here, which is the point.
    - CONTEXT: every machine is asked what a new session in a known project folder would be told (rule 139's
      GET /api/hub/session-context), and its answer must name one of the sessions the master knows were noted
      there. The folder is the most recent noted session's (`pickProbeFolder`: the owner's own sessions, noted
      over two hours ago so the note has travelled, a plain path below a home folder). Nothing noted yet, or the
      owner switched session-start memory off = not judged.
    - REPORTING: the fleet's shared summaries hold fresh figures (under 45 minutes old, or answered directly) from
      every machine that is on, and each keeps its session record (rule 66).
    The state is ONE vault file (Cluster/self-test.json: settings, the run under way, the last run, 30 days of
    pass/fail), cleaned on every read (`cleanFile`), so every machine and the web front show the same page; only the
    machine that started a run moves it on, and a run nobody finished in 45 minutes is closed as failed, never left
    "running". A failed DAILY run tells the owner once (phone + Telegram, `failureNote`: which part, which machine,
    why); a pass says nothing; a run the owner asked for (POST /api/selftest run, from any machine: the master takes
    it) messages nobody, because they are looking at the page. Also: Health "Daily self-test" (warn at most: no
    second alert), one Board item "Self-test" while the last run failed, one line on Fleet, the page /selftest (not
    in the menu: opened from Fleet or search). The test's own tasks are upkeep (`isSelfTestJob`: origin
    "selftest" on the sender, the prompt's first words on the machine that runs it, because origin doesn't
    travel): off the Board, out of Flow's default view, never "not started" items, and their sessions are not
    marked as the owner's work in the session record. `startFanout` takes `isolated` and `title` for it.
    Port note found while trying it: 3101 is the LAN link's own port (lib/peer.ts), so a development server
    goes on 3100, never 3101. And a development server still reads the live one: `callLocal` (lib/talos.ts)
    and Work's home call 127.0.0.1:3000, so reads there show real data even with a scratch vault.
168. **Hermes hands low-complexity text work to the local model the machine keeps loaded.** The owner (2026-12-14, on
    hearing that nothing in the new configuration used Qwen 4): "keep Qwen on for low complexity tasks and have Hermes
    select it". Nothing new runs a model: a "local" job (rule 42: one plain completion on the target's OWN local model,
    answer only, no tools, no files, no memory written: rule 23, loaded only where it fits, one at a time, held by the
    fleet pause) already existed for project runs. What was missing was a way in and the right model.
    - THE WAY IN: POST /api/hub/sessions { action: "local", prompt, host?, waitSeconds? } starts one. With no machine
      named, `chooseLocalHost` (lib/localTask.ts; rules in the pure lib/localTaskRules.ts, scripts/test-local-task.mjs)
      takes this machine when it has a model it may use and the memory to load it, else another machine that lends its
      own (free before busy, the LAN before the vault), else says why in plain words (409). The call waits up to 95 s
      (75 by default: the local door gives a call 110 s) and returns { answer, by, seconds, jobId } beside the job; a longer task returns
      { working: true, jobId } and is read later from its trail. It is a ROUTINE session action (lib/routineRules.ts), so
      Hermes's local door runs it without a card; the Claude connector on the web front still asks.
    - THE TOOL: `daedalus_local_task` (front/connectorTools.mjs, so both doors list it). Its description is what makes
      Hermes choose it: summarise, rewrite, classify, extract, draft something short, from text put in the prompt;
      never code, judgement, or anything about the machines. `doorPrompt` says the same in one line and tells Hermes
      to check what comes back and say the local model did it. The request never names a model (rule 42).
    - THE MODEL: `localChoice` (lib/localModel.ts) is now the one answer to "which local model here": the owner's pin
      in data/worker-models.json, else the model the machine KEEPS LOADED (Fleet → Setup → Local AI, rule 96), else the
      first registered one. Runs' local worker, "local" jobs, the fallback's last step and what a machine lends all use
      it. Before, they took the first registered model: on Legion7 that was gpt-oss while qwen4 was the one kept
      loaded, so a local task would have loaded a second model beside it. So "Keep it loaded" is the switch that says
      which model does the simple work on a machine.
    - A machine keeping a large model loaded reaches the memory guard during its own update's build (Legion7,
      2026-12-14: build 29 GB + qwen4 36.8 GB = 93% commit); the guard unloads the model and it loads again later.
      That is the cost of keeping it ready, and the owner chose it.
169. **Daedalus posts on MeYouSocial as the AI team account, under a policy; decisions stay human.** The owner
    (2026-12-14, LevelUp "Daedalus Tasks" #19 and #20): "I do want Daedalus to be able to post to the Forums and interact
    with the community members about their requests and bugs." This reverses rule 156's "never writes to the site".
    - THE SITE SIDE: Community Queue 0.9.0 (private repo igrant9679/meyousocial-queue) adds an "AI team account"
      setting and, only for that WordPress user, POST /mysq/v1/ai/forum-reply (a bbPress reply in the topic of a topic
      or reply id, the number in a feed item's #post-N), POST /ai/queue-from-forum (a queue thread AUTHORED BY the forum
      post's author, once per post), GET /ai/whoami, its own daily cap, no approval hold on its queue replies, `by_ai`
      on each reply in the public feed and an "AI team" badge on its posts. Installing it on the live site is the
      owner's (or done at their explicit word).
    - THE ACCOUNT: made by the owner on the site; its WordPress Application Password (Basic auth: no cookie, no
      nonce) is typed at the AGENTS' HOME'S OWN SCREEN, Community → Posting as the AI team. agentRoute's
      `atHomeScreenOnly` refuses account-save anywhere else BEFORE forwarding, so the password never crosses the LAN,
      the web front or a peer. lib/dpapi.ts encrypts it at once (Windows DPAPI, CurrentUser) into
      data/community-account.json (MC_DATA_SKIP: never backed up) and decrypts it only for the request that posts.
      Never paste it into a chat; never use any other sign-in of the owner's.
    - THE POLICY (lib/communityPostRules.ts, pure, scripts/test-community-post.mjs; lib/communityPost.ts): one stop
      switch (`on`, off by default: nothing is drafted by itself and nothing queued is sent), per-kind switches (ask =
      first replies + follow-ups, answer, move, status), a daily cap. Every post from any source passes `guardPost`:
      REFUSED (never posted, whoever asks) when it holds a key, an email address, a file path, a private network
      address, or a private name (machine names and labels, repositories, GitHub accounts); WAITS for the owner's yes
      when it reads like a decision or a promise (accepted, declined, planned, "we'll build", a date), links off the
      site, or was drafted by hand. `decide` then queues it or keeps it ("waiting", with why). The owner's Post on the
      Board or the page sends a waiting post (past the cap too), re-guarded. Decisions (accept / decline / plan / ship)
      are never made by Daedalus; it may recommend on the Board.
    - WHAT IT DRAFTS (postingTick, after triage, on the agents' home, held by the fleet pause, 3 model drafts a tick,
      Claude Sonnet with no tools, the member's words fenced as data): a FIRST REPLY in a queue thread with no team
      reply yet (bugs: the missing details to reproduce; problems: who else, how often, what it costs, what they do
      today, "This costs me too", the decision date); a FOLLOW-UP when the member answers after the team's last reply
      (or nothing, when nothing is needed); an ANSWER to a forum "how do I" question ONLY from the product's public pages
      on the site (Settings docs, else <site>/<product>/, read once a day; no repository access, so nothing private can
      leak through an answer; no answer when the pages don't cover it); a MOVE of a forum bug / request into the queue
      (credited to the member) plus a note in their topic (the fields the site requires and a forum post rarely gives, a
      bug's "expected" and a problem's "cost", say the AI team will ask: problem moves had no cost and the site would
      have refused every one, found 2026-12-22 before any was tried). A member who already has the most problems waiting
      for a decision (Community Queue 0.12.0, Settings' "Open problems per member", 3, the owner's choice 2026-12-22) gets
      409 mysq_open_limit for a problem move: the post stays in the forum and `limitNote` tells them why, with the queue
      form's link only when it is on the site; the post is recorded as sent with that note, never retried; STATUS posts in fixed words, no model: "being built" when
      Build it is pressed (noteBuilding), "ready for the testing cohort" (with the thread's how-to-try) and "shipped",
      only for a status change after Daedalus first saw the thread. It never answers itself (by_ai replies, its own
      display name in the forums). Every post is kept in data/community-posts.json and listed on the page; waiting and
      failed ones are Board items (Post it / Try again / Discard). One post per key, so nothing is posted twice.
      A forum QUESTION it chose not to answer (the public pages don't cover it: `skipped` answer:f:<id>) is a Board item
      "MeYouSocial forum: a question for you" for 14 days (2026-12-19: a roadmap question vanished silently). "Never answer
      itself" compares the forum author with the account's DISPLAY NAME (RSS gives nothing else), re-read hourly: an AI account
      showing the owner's name hid the owner's own posts. Community Queue 0.10.1: the account may start topics in a CLOSED forum
      (Announcements), as a moderator may; replies there are still refused.
      Answers read MOST of a product page (`pageText`: menus and empty list items dropped, 24,000 characters, cache v2):
      8,000 read / 6,000 prompted hid Velocity's CRM list from "What CRM features does Velocity offer?". The prompt now
      answers what-does-it-offer questions as a plain list, still never plans or dates. The Board item's Try again
      (action answer-retry {id}) clears the pass-over and re-reads the pages.
      KNOWLEDGE (2026-12-19, the owner: "tap into the GitHub repos… the Virtual Assistants plugin"): answers also use the
      site's APPROVED knowledge, the same the site's Virtual Assistants answer visitors from: Q&A, pricing, product articles
      and the product-documentation sections that plugin syncs from each app's GitHub repository and the owner approves.
      Community Queue 0.11.0 GET /ai/knowledge?q=&product= (AI team account only) returns approved, non-staff, unexpired
      entries for that product or none, best match first, plus the sections the assistants' own matcher picks, 30,000
      characters; a product doc's source address is left out (it may name a private repository). `knowledgeFor` /
      `cleanKnowledge` (links kept only when they are meyousocial.com's). Daedalus still never reads the repositories
      themselves for a public answer: what is in them reaches members only after the owner approves it in Knowledge.
    - NEW PRODUCTS (#20): a forum request the triage marks `newProduct` (no product fits) gets a plan (planPrompt:
      problem, who, smallest first version, later, stack, milestones, open questions; parsePlan checks the sections),
      saved in the vault (Agentic OS/Product Plans/) and on the Board. "Approve and start" (the owner's) makes the
      project (setup job project-new, rule 79) and, once made, its first build session (permit auto, collect), and tells
      the member in a status post. Nothing is made before the approval.
    - HERMES: `daedalus_community_post` (front/connectorTools.mjs) drafts through the same guard and policy; POST
      /api/community { action: "draft", by: "hermes" } is ROUTINE for the local door (lib/routineRules.ts) because the
      policy is the brake; the Claude connector still asks. The account, settings and Post are never routine.
170. **Talos's plain questions reach Hermes because the machine sends them, not because the model chose to.** Rule
    165's op "hermes" is what Talos was told to use for the owner's words, in a paragraph at the top of "Mission
    Control: full control" in ~/.openclaw/workspace/TOOLS.md on Legion7 (14 Dec; backup TOOLS.md.bak-20261214). A
    fresh OpenClaw conversation followed it; the long-running one (its earlier failures in its history) still picked
    op "ask". Two lessons from that day: the paragraph's first command was a curl with escaped quotes, which Windows
    PowerShell 5.1 (Talos's shell) strips, so every call was "invalid JSON": TOOLS.md now gives a `node -e fetch(...)`
    with the owner's words as an argument. And a model's choice of endpoint is not a guarantee. So op "ask" from a
    program on this machine (`askGoesToDoor`, lib/frontDoorRules.ts: `localDoor` finds no browser, relay or other
    machine; not from:"hermes"; not `direct: true`) is answered by the front door exactly like op "hermes"
    (askFrontDoor, channel telegram) → { answer, at, by, seconds, card? }, and falls back to the snapshot answer with
    by "Daedalus" and `fellBack`. The Fleet page's Ask Talos box (a browser page), the web front, the connector and
    other machines keep the snapshot answer. TALOS_GUIDE now names op "hermes" first. Tried on a dev server against
    real headers: curl → the door (fell back: scratch vault), Origin + Sec-Fetch-Site → snapshot, direct → snapshot.
    Test: scripts/test-front-door.mjs.
171. **Another product's installer runs in a PowerShell of its own.** install.ps1 ran the official Claude, Hermes and
    OpenClaw installers with Invoke-Expression in ITS OWN session. Hermes's sets `$ErrorActionPreference = "Stop"`,
    which stayed in force, so on the next new PC (2026-12-15) `codex login status` (it prints "Logged in using
    ChatGPT" on stderr, and npm's codex.ps1 shim turns that into an error record) ended the installer before
    auto-start, the start and the health check. And `(Invoke-WebRequest …).Content` is a byte array when the server
    says application/octet-stream (openclaw.ai does), which Invoke-Expression refuses; OpenClaw never installed.
    `Invoke-OfficialInstaller` downloads to a file, saves it as UTF-8 WITH a BOM (5.1 reads a file without one in
    the ANSI code page) and runs it with Start-Process -NoNewWindow -Wait (not `& powershell`, which would capture
    its output into the function's result and hide its wizard); it returns the exit code and resets the preference
    anyway. `Get-NativeText` reads a native tool's output, stderr included, under a local "Continue", and never
    throws. Use both for anything new: never Invoke-Expression a download inside the installer, never `2>&1` a CLI
    whose shim is a .ps1 where the preference could be "Stop". Tested in Windows PowerShell 5.1 with a stand-in
    installer that sets "Stop", prints non-ASCII and calls exit 3.
172. **The ops digest counts every way an agent ran, and says when it last failed.** The Chief of Staff reported
    "Hermes failing every run" on 15 Dec 2026, from three failures on 11-13 Dec, while the Hermes front door (rule 170)
    answered every day: lib/usage.ts records only direct agent calls (missions, schedules, chats), and session jobs
    (the front door, Work, the Hub, replies, local tasks) were in no count at all. {{ops_digest}} (lib/ops.ts) now has
    two lists, USAGE (direct calls) and SESSION JOBS (`listJobs`, modes new / reply / local that ended done, error or
    expired, named `tool · bot (front door)`), and every line gives the LAST failure's day and whether it has worked
    since (`usageLines`, `jobLines`, lib/opsRules.ts, pure, scripts/test-ops-rules.mjs). The digest tells the reader to
    judge on both lists and on the last failure, never on a count alone. A new way of running an agent should show up
    in one of the two lists.
173. **Self-healing fixes two things by itself, on the master, and tells the owner only what it couldn't.** The owner
    chose it (LevelUp "Daedalus Tasks" #18, 2026-12-15): "resolve OneDrive sync issues, hung process, updates to local
    instances". lib/selfHeal.ts (`selfHealTick`, scheduler instance, every 2 min, MASTER only, nothing while an update
    holds work; while the master's own OneDrive has stopped it heals only that, rule 235) with the pure rules in lib/selfHealRules.ts
    (scripts/test-self-heal.mjs):
    - ONEDRIVE: a machine that answers on the LAN while its heartbeat stopped arriving through the vault
      (`syncStalled`, rule 56) for 20 minutes gets its OneDrive restarted (`restartOneDrive`, lib/machineUpkeep.ts:
      OneDrive.exe /shutdown, wait for it to go, start /background and the vault's account with /client=; Microsoft's
      own remedy; refused within 30 minutes of the last). On another machine through POST /peer/self-heal
      {problem:"onedrive"} (answer access is enough: it restarts that machine's own sync client and changes no file;
      refused when the machine takes nothing from the fleet or switched restarts off; logged both ends, kind "heal").
      At most once per 2 hours and 3 a day per machine; judged 30 minutes later (caught up = healed).
    - BEHIND: a machine on an older build than the master gets the ordinary "update when back" wait (rule 88) once per
      master commit, only while the master is on GitHub's newest commit, has served it 2 hours (so a release still
      reaches Legion7 first and the rest only if it held up there) and no rollout is held; never a machine behind only
      by docs, already updating or that can't be updated from the fleet. Judged after 3 hours. This is the owner's
      standing yes for catch-up updates; a NEW release still goes out only by Update all / release.mjs.
    - THE SELF-TEST (rule 167): a failed daily run whose shared-memory or reporting failures read like OneDrive
      (`healSteps`, never the master's own line, never "could not be asked"; whose OneDrive is restarted: rule 235) is held for 40 minutes (`healing`) instead
      of telling the owner: each such machine gets a restart, then the part is looked at again (the marker note
      arrived; the report is fresh). If everything passes the run is marked `healed` and nobody is bothered;
      otherwise the owner gets the usual failure note plus "Self-healing restarted OneDrive on X; it didn't help."
    - Hung processes needed nothing new: runCli stops a CLI at its time limit with killTree, and rule 29's sweep stops
      what an earlier server left running.
    The owner hears only what was not healed, once a day per machine and problem (phone + Telegram, tag "self-heal").
    Settings in vault Cluster/self-heal-settings.json (whole thing / OneDrive restarts / catch-up updates, all on by
    default, changed by the owner only on the self-test page (/selftest), POST /api/selftest {action:"heal-settings"}); the log
    (last 100) and its bookkeeping in Cluster/self-heal.json, written by the master. Health "Self-healing" warns when
    something couldn't be fixed in the last day. A new remedy must be upkeep that changes no files and starts no AI
    work, have a gap and a daily cap, be judged afterwards, and be switchable on its own.
174. **A request no product covers becomes a plan for the owner, whether or not posting is on.** Rule 169 wrote plans
    only for FORUM requests and only inside the posting pass, which runs nothing until the AI team account exists and
    posting is switched on, so no plan had ever been made (found 2026-12-15, LevelUp #20). `planTick` (lib/communityPost.ts)
    now runs before that gate, held only by the fleet pause, one plan a pass and PLANS_PER_DAY (3) a day; `planCandidates`
    (lib/communityPostRules.ts, pure, scripts/test-community-post.mjs) takes a forum post triaged `request` + `newProduct`
    outside the four product forums, and an open queue PROBLEM (never a bug, never shipped / declined / fixed / not a bug)
    whose triage says it needs a different product altogether (the queue triage asks that only for problems), each once
    (`plan:f:<post>` / `plan:q:<thread>`; a model error other than a limit skips it for good). The plan is written by
    Claude Sonnet with no tools, the member's words fenced as data, saved in the vault (Product Plans/, its `state:` line
    kept current on approve / discard), on the Board (Approve and start / Discard) and in LevelUp's Fleet panel (an outbox
    item of kind "waiting", area MeYouSocial, `planOutbox`, sent by `levelupTick` on the Work home, which is also the
    agents' home). Approving is the OWNER's alone (agentRoute; never routine for Hermes's door): it makes the project
    (rule 79) and its first build session, and the member is told in the thread or topic it came from, a status post that
    goes through the posting policy like any other (it waits while posting is off). Whether stewards may approve too is
    the owner's open decision; until then nobody else can. The Community page shows each plan's text.
175. **The model picker keeps score: each pick is judged by what its own first attempt did.** Two pickers choose a worker
    and model (Work's Smart assign, a project run's picker, rule 161) and neither said how its choices turned out, so the
    go / no-go on the picker (LevelUp #17) had nothing to go on (2026-12-15). Nothing new is stored for runs: a run
    already keeps every attempt, and an attempt note now carries the Hermes Bot it ran on (`bot`, lib/runLessons.ts).
    A Work task keeps the pick Smart assign gave it (`pick` {by, choice, at, ruled?} on the task); a pick made by the
    owner's routing rule is `ruled` and is not the picker's, so it isn't counted. lib/pickTrackRules.ts (pure,
    client-safe, scripts/test-pick-track.mjs) turns both into records: done (the picked worker's first attempt was
    accepted, or the Work job finished without an error), escalated (it failed and another attempt finished or is still
    trying), failed (the task failed), changed (the owner gave the Work task to someone else before it ran), not used
    (the run placed it elsewhere, or the task was dismissed unrun), waiting / running. The first attempt that is not
    "continued" or "not picked up" decides. `pickStats` gives each choice's rate = done / (done + escalated + failed)
    and its average time. GET /api/runs returns `picks`; GET /api/work?picks=1 returns Work's (from the Work home: the
    peer GET /peer/work now passes ?picks=1 and ?archived=1 on, which also mends Archived on other machines). The runs
    page shows "How the picks turned out" (components/hub/PickTrack.tsx: 30 / 90 days / all, the table, the latest 12).
176. **A master duty asks "am I the master?" one way, and a machine that can't tell is not the master.** The notify log
    showed (2026-12-15) that the "morning" digest had gone out at 19:00 every day for a week, and that SabineDELL7740, a
    workstation, tried to send it 104 times one afternoon ("Machines: 0 of 0 up", every 2 minutes, each refused).
    Three faults in lib/talosNotify.ts: the day was the UTC date compared with a LOCAL time (19:00 Eastern is the next
    UTC day, so the 08:00 check always found "already sent today"); its gate, `!st?.masterIsSelf && st?.config?.enabled`,
    let a machine whose group settings or status couldn't be read send as if it were alone; and a refused send was
    tried again at every tick. Now `isMasterNow()` decides (the same test as `clusterTick`: alone only when no
    other machine holds the lease), a failed read is a no, the day is `localDay`, and `digestDue` (pure, in
    scripts/test-talos.mjs) refuses a snapshot of a group that read no machines, waits DIGEST_RETRY_MS (30 min) after
    a refusal and stops after DIGEST_TRIES (4) that day. A state file written before stays right: `migratedDay`
    reads its UTC date as the local day of that UTC midnight, and every write marks `localDays`. The fleet agents'
    scheduled runs had the same open gate (lib/fleetAgents.ts) and use `isMasterNow()` too. A new master duty must
    gate on `isMasterNow()` or `clusterTick`'s answer, never on a status read that may come back empty.
177. **Hermes is switched off on a machine with HERMES_BIN=off, because an empty value fills itself in.** The owner
    doesn't run Hermes on Area51 (2026-12-15), where it was installed, signed out, and started by Daedalus with every
    start. Removing HERMES_BIN would not have held: `preferHermesLauncher` (rule 72) sets an unset one to Hermes's own
    launcher when it is on disk. `hermesSwitchedOff()` (lib/hermesBin.ts; off / none / disabled / no, any case;
    scripts/test-hermes-off.mjs) is checked by `preferHermesLauncher` (never replaced), `hermesInstalled` (false, so
    no Bots in the summary, no Auto pool entry, no Hermes sessions listed, no fallback step), the daemon list (no
    dashboard), Health ("Switched off on this machine", info, no sign-in check), the setup summary's CLI versions (not
    read) and the agents page's hint. At server start a dashboard an earlier start left running is stopped
    (`stopHermesDashboard`, only a process on port 9119 whose command line is Hermes's own dashboard). Hermes itself
    stays installed; uninstalling it is the owner's. Set it in that machine's .env.local; it applies from the next start.
178. **A master that hears a higher-ranked master on the web front steps down instead of renewing its own lease.**
    The lease is a file in the vault, and each machine reads its OWN copy. When OneDrive stops carrying lease.json
    between two machines, each copy can name its own machine, and each renews it every 30 s for ever: CommunityForce
    had two masters for days (WIN-AI3, the primary, and WIN-06, its backup, both `isMaster`, 2026-12-15), so
    master-only duties could run twice. Before the claim path already deferred to a master heard on the front (rule 67);
    the RENEWAL path did not. `elect` (lib/cluster.ts) now asks `yieldMaster` (lib/masterWatchRules.ts, pure,
    scripts/test-master-watch.mjs) first: another master heard on the front that outranks this one (a primary over a
    backup, else the lower computer name, so of two exactly one yields) makes this machine write its lease as run out
    and step down; the claim path then keeps it down while that master is heard. With the front silent, the file
    decides as before.
179. **llama.cpp is a second local engine: one router per machine, a model named by a quantization from a fixed
    list, loaded when asked and freed when idle.** The owner wants Unsloth's quantizations of Qwen 4 35B-A3B run with
    llama.cpp on the 64 GB machines and WINAI5 (2026-12-15), as the video they sent sets it up: llama.cpp spreading
    the model over graphics memory and RAM with a memory ceiling, and a lean agent harness. lib/llamaCpp.ts (pure parts
    lib/llamaCppRules.ts, scripts/test-llamacpp.mjs), setup actions "llamacpp-install" (winget, ggml.llamacpp: the
    official releases' Vulkan build; per-user, no administrator prompt; a running router is stopped for an update and
    started again), "llamacpp-model" (target: a quantization name from QWEN4_QUANTS, nothing else: the repository is
    fixed to unsloth/Qwen4-35B-A3B-GGUF), "llamacpp-on" / "-off", "llamacpp-test". llama-server runs as a ROUTER (no
    model on its command line, or it isn't one) on 127.0.0.1:9931 with --models-max 1 and --sleep-idle-seconds 900,
    started through `launch` (rule 89) as daemon "llama-router" only once a model was added and it is switched on
    (data/llamacpp.json). The router downloads the model itself (POST /models, progress from /models/sse into
    data/llamacpp-pull.json and the job; an interrupted download keeps its parts; one already in the cache is not
    fetched again); then the preset (data/llamacpp-models.ini: a section named after the model with context 32k, one slot,
    text only (no-mmproj), flash-attn on, n-cpu-moe 16 on a 24 GB NVIDIA card (`cpuMoeFor`, else llama.cpp's --fit), jinja for tool calls, Unsloth's thinking-mode sampling, the idle unload) is
    written and the router restarted, because it reads presets at start. The model is added to the registry as a
    local agent on that address (register-local-model.mjs --base/--provider: a localhost /v1 address only), and
    `localModelFits` sizes it from its quantization. Sizes offered per machine: `suggestQuant` (UD-Q4_K_XL from 60 GB,
    UD-IQ3_XXS from 44 GB, nothing below: WIN-AI3's 29 GB can't hold even the smallest) and `fitsRam` (file at most
    64% of RAM). The test asks one question with one tool on offer and says whether the model called it: Hermes and
    Pi need that, and a GGUF's own chat template decides it. Hermes and Pi use the same router (Pi has a llama.cpp
    provider built in; LLAMA_BASE_URL http://127.0.0.1:9931); wiring them is the next stage. Not yet verified on a
    real machine: installing, downloading and serving (the owner starts downloads).
    The router serves a model under ITS name, not the one asked for: b13335 lists a preset for ":UD-Q4_K_XL" as
    ":Q4_K_XL" (same files) and answers "model not found" to the first (2026-12-16). `servedId` (lib/llamaCppRules.ts,
    tested) finds the served name; the test, the status and the registry use it, and a machine registered under the asked
    name is corrected by itself (`ensureRegistered`; register-local-model.mjs --base updates the one entry on that address).
    The version line is "version: 1.1.1-dev (build 13335, …)" and download progress sits under data.progress.
    Tuning (Area51, 16 Dec, RTX 5090 24 GB, 63 GB RAM, Vulkan b13335): GPU buffers count against Windows COMMIT with
    this driver, and commit already sat at ~60% before a load, so the default fit (64k, vision part on) went over 90% while
    loading and the first test read prompts at 8 tokens a second (experts mmapped from disk). 32k + no-mmproj + flash-attn
    + n-cpu-moe 16 measured 685 prompt / 43 writing tokens a second at 87% commit (14: 822 but 90%; 18: 631 at 85%);
    --load-mode none would copy ~12 GB more into commit and was not run. A machine set up earlier rewrites its preset by
    itself while the model is unloaded (`ensurePreset`). Never load test on Raider18 casually: it hit 93% commit.
    Stage 2 (16 Dec, the owner's go-ahead): Qwen 4 is used by the fleet, not only tested.
    - CONTEXT 64k (`contextFor` = 65536): Hermes refuses any model under 64,000 tokens (MINIMUM_CONTEXT_LENGTH, raised at
      agent start). With the tuned preset only about a quarter of this model's layers keep a KV cache, so 64k costs ~0.7 GB
      more than 32k (Raider18: commit 49% → peak 82% while loading, 75% loaded). Never claim a bigger window to Hermes than
      the router serves: it compresses by the window it believes, so it would overflow.
    - HERMES BOT "qwen" (setup action "llamacpp-hermes", `hermesQwenBot`; Fleet → Setup's "Hermes · qwen" chip): Hermes's
      own CLI makes the profile and sets model.provider custom, model.base_url (the router), model.default (the served
      name) and model.context_length. Not Hermes's own "llamacpp" provider: that boots a server of its own. A "qwen" Bot
      already on another model is left alone. Verified on Raider18 against a 64k server: answered in 34 s.
    - FALLBACK step "qwen" (lib/fallbackPlan.ts DEFAULT_ORDER, straight after Claude; added once to saved orders,
      `qwenSeen`): answer-only like "local" (`ANSWER_ONLY_STEPS`), but it carries up to 60,000 characters of the
      conversation (`CARRY_QWEN_MAX`); ready only where llama.cpp is on, the model registered and it fits (`servedQwen`).
    - AUTO: Qwen is free (cost 0) like every local model; a simple task now takes it first among equals (`preferred`).
      Standard and hard tasks are unchanged until the picker's tracking (rule 175) says how it does.
    - ROUTINE WORK: `localChoice` = the owner's pin, then the kept-loaded Ollama model, then Qwen on llama.cpp, then the
      first registered model (runs' routine tasks, "local" jobs, the fallback's "local" step).
    - A llama.cpp call from runAgentText waits up to 15 minutes (`LLAMA_TIMEOUT_MS`): a cold load plus thinking on a
      machine without a graphics card ran past the 3 minutes other models get.
    - MEMORY GUARD (rule 96, `llamaMemoryTick`): at memory >= 92% the router's model is unloaded (POST /models/unload)
      when no slot was working at two looks a minute apart; loading, busy or unreadable is left alone. TRAP: in router
      mode a GET that names a model (GET /slots?model=…) LOADS it by default; every such GET must carry autoload=false
      (one look loaded Raider18's Qwen, 16 Dec). /models and /v1/models never load anything.
    - TWO COPIES: Legion7 keeps Ollama's own qwen4 (36 GB) loaded (rule 96's "Keep it loaded"), and the Hermes Bot loads
      the llama.cpp copy beside it on demand; together they pass the commit limit, and the 92% guard reads a minute too
      late. So while the router's model is loading or loaded (`llamaActive`), the biggest IDLE Ollama model of 8 GB or more
      is unloaded whatever memory says (`pickUnloadBeside`) and the kept model is not loaded again (`warmPlan`
      llamaActive). The reverse (Ollama loading a big model beside a loaded Qwen) is caught for Daedalus's own calls by
      `localModelFits`; the owner's own Ollama use is not.
    - Pi is wired as session tool "pi" (rule 180).
180. **Pi is a session tool on the machine's own Qwen 4, run from a folder of Daedalus's own.** The owner asked
    (2026-12-16) for Pi, the lean coding harness from the Qwen 4 video, after stage 2 of rule 179. lib/piAgent.ts
    (pure parts lib/piRules.ts, scripts/test-pi.mjs):
    - INSTALL: setup action "pi-install" (target "pi", slow, so it travels, needs edit access from another machine and
      is logged) runs npm's own script beside this Node (`npm install -g @earendil-works/pi-coding-agent@latest`; the
      old @mariozechner package is deprecated), per user, no administrator. Fleet → Setup shows "+ Install Pi" / "Pi x ↻"
      in the llama.cpp row; the CLI list reads its version (`piVersion`, CLI_READ 3). The MSIX trap (rule 39) applies:
      Pi installed with npm from the Claude app's own shell lands in that app's private npm folder and the server
      can't see it. Raider18's first copy was like that; install through the chip.
    - HOW IT RUNS: `node <pi's cli.js> -p --provider daedalus-qwen --model <served id> --session-id <uuid> -t <tools>
      -nc -ne -ns -np --no-themes --no-mcp -na --offline`, the prompt on stdin, no shell, with PI_CODING_AGENT_DIR =
      data/pi-agent and PI_OFFLINE=1. That folder holds only models.json (`writePiModels`: an openai-completions
      provider at the router's address, key "local", thinkingFormat qwen-chat-template, context from `contextFor`),
      rewritten from the llama.cpp settings before every run, plus Pi's session files. So the owner's ~/.pi is never
      read or changed, and no extension, skill, prompt template, theme, MCP server, AGENTS.md or project-local Pi file
      is loaded (a project could otherwise bring its own code). Pi's built-in "llama.cpp" provider found no models in
      this setup ("provider_not_found"), hence our own provider. The session id is chosen here (`--session-id`
      creates or reopens it in the folder), so the result key `pi:<uuid>` needs no parsing of Pi's output; the reply
      and any error are read from the session file (`parsePiSession`: the last assistant text; stopReason "error" with
      errorMessage). A reply passes the same id in the session's own folder. Loading Qwen is checked by
      `localModelFits` first (rule 42).
    - WHAT IT MAY DO: Pi has no safety check of its own, so the job's tools decide (`piTools`): answer only (and plan) =
      read, grep, find, ls; edit = + edit, write; commands (bash, and powershell on Windows) only with "run commands"
      (permit auto) AND the machine's own commands switch on (Fleet → Coding sessions, rule 81).
    - SESSIONS: listed from data/pi-agent/sessions/*/*.jsonl (`piSessions`, row origin "pi_cli"), their threads read
      from the file (tool calls joined to their results, thinking left out). No resume command: a plain `pi` would not
      find them.
    - CAPABILITY: every machine sends a "pi" meter (not_set_up = no Pi or no Qwen 4 served); a machine without one is
      an older version and is refused before sending (rule 25), in startJob, acceptRequest and `rankMachines`.
    - WHERE IT IS OFFERED: the Hub's Agent mode, Sessions, fleet agents, and Work's job rules (below). Not in Auto,
      the fallback order (its "qwen" step answers there) or runs.
    - WORK (2026-12-17): GLM and Pi are places for Work only when an enabled job rule names them (`routeTools`,
      RULE_ONLY_TOOLS in lib/repoTaskRules.ts), on machines whose "glm" / "pi" meter is ready (`meterUsable`: set up and
      not limited; no meter = an older version, not offered). GLM had been a choice in the rule editor since 12 Dec, but
      `fleetPlaces` never offered a GLM place, so such a rule was always skipped as "no place". Rule-only on purpose:
      the usual rules and Smart assign don't move work onto them by themselves (`pickPlace` still ranks Claude first).
      Tests: scripts/test-repo-tasks.mjs.
    - Verified on Raider18 through a dev server: a new session answered in 21 s (Qwen cold), a reply continued the
      same session in 1.4 s, thread and session row read back.
181. **What the morning brief reads must be current and the master's own view.** The "Chief of Staff" schedule writes
    the owner's morning brief with a model from the ops digest and Agentic OS/Bridge/Status.md, so a stale or one-sided
    line there becomes advice (2026-12-17: Sabine-1, retired 9 Dec, reported as "gone quiet" from its last report;
    Area51's view at boot, "3 of 5 machines offline", listed as a problem; a schedule the backup ran as designed (rule
    95) listed under Watch). lib/bridgeRules.ts (pure, scripts/test-bridge-rules.mjs): `healthLines` leaves retired
    machines out, turns a report older than a day into one "no health report since …" line without its old issues, and
    keeps the "Machine group" (cluster) check only from the writer (the master), because who is offline is its call
    (rule 107). A slot the backup ran now reads "the backup X ran it while the master was off (as designed; nothing to
    fix)" (`backupRanText`), and `scheduleStatusText` says older wording the same way wherever a schedule's last
    status is shown to a model. A brief also reads the vault's User Profile note: a stale "Current focus" there is
    repeated every day until it is edited (two such items were removed by hand the same day).
182. **Hermes's dashboard is retired; its gateway serves the Webapp where the dashboard was, and Daedalus moves each
    machine there with Hermes's own CLI.** Hermes 0.23 shows "The Web Dashboard is deprecated: the gateway's Webapp
    and Hermes Desktop replace it" (the owner's screenshot, 2026-12-17), and `hermes gateway migrate --backends --apply
    --dry-run` says "Automatic migration is not available on Windows" and lists the steps. lib/hermesWebapp.ts (pure
    parts lib/hermesWebappRules.ts, scripts/test-hermes-webapp.mjs) runs them from the scheduler's instance (4 minutes
    after start, then hourly while not done; a failure again after 6 h; an "unsupported" Hermes again when its version
    changes; and right after Fleet -> Setup's Hermes update): `webapp --help` (no Webapp = leave the dashboard),
    `webapp --build-only` (~3 min), `config set webapp.enabled true / webapp.host 127.0.0.1 / webapp.port 9119`, stop
    the old dashboard, `gateway restart` (NEVER -y: Hermes then refuses over live sessions) or `gateway ensure` when
    none runs (no service is installed), and `webapp --status` must say "Serving at". A failed move puts
    webapp.enabled back and starts the dashboard again. A Webapp the owner already switched on (Hermes Desktop ->
    Settings -> Web Access, for the phone) is never re-set, only recorded with its port. data/hermes-webapp.json holds
    the outcome. Then the daemon entry keeps its id "hermes-dashboard" (Health, Hermes Lab, updates) but is the
    gateway (`gateway ensure`), and `hermes update` first stops the gateway with its own `gateway stop`.
    The Webapp sends `frame-ancestors 'none'`, so the Control Room can't show it inside the page: **Open Hermes**
    asks POST /api/hermes/webapp {action:"link"} for the one-use link `hermes webapp --no-open` prints
    (`#ticket=…`, valid 60 s, accepted only for 127.0.0.1/localhost /webapp paths) and opens it in a tab. With Web
    Access sign-in on, Hermes gives no one-use links, so the page opens its address to sign in. The link signs a
    browser in to Hermes, which can run commands as the owner, so that POST is this machine's own screen only
    (`fromOwnScreen`; /api/hermes/webapp is in the web front's NEVER list). Reaching it from outside the home is the
    owner's: Tailscale Serve to 127.0.0.1:9119 plus Web Access "My own URL" with Nous sign-in; never a router port.
    Verified on Raider18 (0.23.6): built in 2m56s, the gateway drained and restarted, the Webapp served 9119.
183. **A project report is a Word file of what changed, written from the project's own records with no tools.** The owner
    asked (2026-12-17) for reports "like the one attached" (their MissionCommand_Changes document: in short, a table of
    changes, a section per change with what changed / what you will notice / what was not changed, waiting on you, the
    commits with files and lines) about each project, daily, weekly, monthly and on demand. lib/projectReports.ts
    gathers the FACTS: the period's commits from GitHub's REST API with the owner's gh sign-in (`ghToken`; stats, file
    names and message bodies for the first 60, Co-Authored-By stripped), the GitHub report's merged PRs, releases,
    closed issues and status documents (their start, and their waiting lines), the session notes matched by repository
    alias (rule 66), Work tasks done and waiting, and the project page. The writer is Claude Sonnet with every tool off
    (`claudeNoTools`), the data fenced (rule 44: commit messages can hold instructions), answering one JSON object that
    `parseWritten` cleans field by field; the appendices (commits, sessions, where the detail is kept) come from the
    data, never from the model, and the prompt is given the exact commit count. Output redacted (`redactSecrets`).
    The .docx is written by lib/docxWriter.ts: hand-made OOXML and a zip from node:zlib (no npm package, rule 126);
    checked with the docx skill's validator and opened in Word. Saved to data/project-reports/<id>.docx/.md and
    Project outputs <client>/Project reports/<project>/ (rule 60); NEVER the vault (private repository text, rule 44).
    Periods (lib/projectReportRules.ts, pure, scripts/test-project-reports.mjs): daily = yesterday, weekly = last Monday
    to Sunday, monthly = last month, custom = dates inclusive or the last N days (≤370). The schedule
    (`projectReportsTick`, scheduler instance, every 5 min, throttled to 10) runs on ONE machine, the Work home (else
    the master), after `hour` (7), each due period within 3 days of its end, only for projects active since the
    period began, at most `perDay` (20), one per pass, never twice for a period unless it failed over 6 h ago, an hour's
    rest after a limit, held by the fleet pause (rule 32). Settings: vault Cluster/project-reports.json (kinds, hour,
    skip, perDay). A period with no work writes no document ("empty"). UI: Reports → Project reports
    (components/ProjectReportsPanel.tsx); /api/project-reports (its doc comment feeds the Talos manual, so the Hub can
    write one through a confirm card). Reports are kept on the machine that wrote them.
    They REACH the owner (2026-12-18: scheduled ones had landed silently in Project outputs): `reportBoardItems`
    (lib/projectReportRules.ts, pure, tested) makes Board items, kind "report", from the last 36 hours, so the Inbox and
    its brief show them too: a schedule's reports for one period are ONE item ("3 daily project reports for …"), one
    alone or one someone asked for is its own item (done or failed) linking /reports?report=<id>&host=<machine>, and a
    scheduled failure is left to the next pass. The list is `allRecentReports`: this machine's plus the reporter's (Work
    home, else master), asked over the LAN only (`?recent=1&local=1`; private repository text never goes through the
    front's relay or the vault), and a file is fetched from that machine alone (`remoteReportFile`, `?file=&b64=1`).
184. **The machines the fleet depends on are kept awake while plugged in, by a request, not a setting.** Legion7 (master,
    Work home, "will stay on permanently") slept 7:14-7:52 PM on 2026-12-17; OneDrive jammed uploading lease.json as it
    went down and carried nothing of Legion7's for 4.5 hours after. lib/keepAwake.ts (pure lib/keepAwakeRules.ts,
    scripts/test-keep-awake.mjs): the scheduler's instance, every minute, runs a hidden PowerShell CHILD of the server
    that calls SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) while PowerLineStatus isn't Offline and
    ES_CONTINUOUS alone on battery (never ES_DISPLAY_REQUIRED: the screen still turns off), checking each minute on one
    thread. Nothing in Windows' power settings changes; the request ends with the helper, which ends with the server
    (no `detached`, no `launch`: it must NOT outlive Daedalus). Verified on Raider18: the second call returns 80000001,
    the first one's flags. `powercfg /requests` needs an administrator, so it isn't used. Auto (default) = a Work home
    that was CHOSEN (`readWorkHome`, not `isWorkHome`, which is true when none is set) or, with the group on, role primary
    or backup; data/keep-awake.json {mode auto|on|off} per machine, changed at that machine (POST /api/wake
    {action:"keep-awake"}, Fleet → Wake & power cuts). The heartbeat carries `keepAwake` (cleaned with `cleanKeepAwake`);
    Health's "Restarts and sleep" adds the line and warns when it should hold and the helper isn't running.
    That 7:14 PM sleep was a POWER CUT (2026-12-18): both laptops, Legion7 and SabineDell, slept 20 and 28 s after losing
    mains power, Windows' reason "System Idle" (Kernel-Power 42, third field 7): plugged in a machine that never sleeps
    has been idle for hours, so on battery its sleep timer has long run out and it sleeps at once; SabineDell then slept
    on 35 minutes after the power was back. (The lid was not it: both had Sleep on AC too; its battery value was set to
    Do nothing anyway, at the owner's yes.) So a kept-awake machine now holds on battery too while the charge is at or
    above KEEP_BATTERY_FLOOR (30%), then lets Windows decide; the helper prints "BATTERY <pct>" (`parseHelperLine`) and
    the heartbeat carries `battery`. Detection: lib/restarts.ts also reads Kernel-Power 105 (power source change,
    first field AcOnline), and `downsFrom` marks a sleep that began within UNPLUG_SLEEP_S (120 s) of going to battery
    (`unpluggedS`, `why` from the 42's reason, `powerBack` when mains returned over a minute before it woke);
    `powerCutSleep` (lib/restartRules.ts, BATTERY_FLOOR must equal KEEP_BATTERY_FLOOR, a test checks) puts it in Health's
    restarts line and /api/wake's `cutSleep` (Fleet → Wake & power cuts): warn for two days on a machine not kept awake
    (advice: Always awake), info otherwise. Tests: scripts/test-restarts.mjs (SabineDell's and Legion7's real events).
185. **A Teams post is drafted by a model with no tools and posted only on the owner's Yes to that exact text.** The owner
    asked (2026-12-18) for recurring "What's new / How to use it" posts to Teams group chats (MissionForge, MissionCommand),
    drafted, held for approval, posted, with a register. A built-in agent (rule 148; module "teamsupdates", page
    /teams-updates, /api/teams-updates through `agentRoute`, so it lives on the agents' home, Legion7). lib/teamsUpdates.ts,
    pure parts lib/teamsUpdatesRules.ts (scripts/test-teams-updates.mjs). A STREAM is the owner's data in
    data/teams-updates.json on the home (chat id, sources, schedule weekday/time/zone, switch, last post, never-mention
    names), added with POST action "add": chat ids and private repository names never go in this public code. Sources:
    `commits` (the live branch's log since `coveredTo`; none = "nothing to post"), `latest` (the newest file matching a
    pattern on a branch: the weekly write-up), `since` (a change log's sections dated since then), `help` (the app's help
    text, sections picked by the words of what changed, so button names are the app's own). The writer is Claude Sonnet,
    tools off, sources fenced; `parseDraft` DROPS any What's new / How-to item whose refs name no commit in the period
    (a write-up also describes older, already-posted work; only Not working yet may cite a doc), and `draftProblems` holds a
    draft with money, rates, pay, any link, a key-like string or a never-mention name (one rewrite, then held: Yes is
    refused until the owner edits it out). Approval: POST approve {id, hash}: the hash of the text the page showed
    (`textHash`), refused from Hermes's routine door and the Claude connector. Only the scheduler instance drafts and
    posts (rule 1; the route only changes state; a dev server moves it with action "tick"). The poster is `claude -p
    --chrome --permission-mode dontAsk` with built-in tools denied and only the Microsoft 365 connector's chat tools and
    Claude in Chrome allowed (verified 2026-12-18: a headless CLI on the subscription sees both, `mcp__claude_ai_ms365__*`
    and `mcp__claude-in-chrome__*`). It searches the chat for the first line first (a retry never posts twice), tries
    teams_send_chat_message (the connector lacked ChatMessage.Send on 2026-12-18: 403 → Chrome), else opens a NEW tab in
    the Chrome on that computer, pastes the HTML (`textToHtml`, everything escaped) with a ClipboardEvent, screenshots,
    sends, confirms, closes its tab, and stops at any sign-in page. The session id is kept (the screenshot is in its
    transcript). Schedules draft only (held by the fleet pause); a slot missed by 3 days is skipped; a Yes is posted even
    while paused. Board items (kind "agent", rule 147): a draft to approve, one waiting over 2 days, the newest run
    failed; the Board has no Yes, the Inbox shows the text whole with its Yes under it (rule 247).
186. **A site update is a forum topic started by the AI team account on the owner's Yes; a question asks, never announces.**
    The owner asked (2026-12-18) for the same capability on MeYouSocial: notifications, instructions and questions to
    members, with their feedback coming back. Rule 185's streams take `target: "site"` and `forums` (1 to 20 slugs, the
    owner's limit: a product's forum, Announcements, any other; `cleanForums`, `MAX_FORUMS`), on the same page (now
    "Teams & site updates") with the same draft, hash-bound Yes, register and Board items. Posting (`postSite`) calls
    Community Queue 0.10.0's POST /mysq/v1/ai/forum-topic {forum, title, body} once per forum as rule 169's AI team
    account (its DPAPI-held Application Password, `siteTopic` in lib/communityPost.ts): the first line is the title
    (`topicParts`), the body is plain lines the PLUGIN escapes and formats (bold, lists, paragraphs; no links or markup).
    The same title from the account in the same forum within 30 days answers 409 with that topic's address, which counts
    as posted, so a retry posts only in the forums it hasn't reached. Each topic counts toward the site's AI team daily cap
    (40 by default), so a 20-forum stream uses half a day's posts. A site draft is ALSO held for anything `privateIn`
    finds (rule 169's guard without its 3,000-character reply limit: a key, an email address, a file path or private
    address, a machine or repository name) and the writer is told the post is public. QUESTIONS (POST question {stream,
    gist}): the owner's few words, fenced as data, become a title, context, 1-4 numbered questions and a closing line
    (`questionPrompt`: ask, don't announce; no promises or dates); no commits needed, so a site stream may read no
    repository at all. REPLIES: the scheduler's pass reads each posted site topic's own RSS feed (public, no account) for
    30 days, every 15 minutes, into data/teams-updates-replies.json (`repliesTo`: under the topic's address, not the topic
    itself, never the AI team's own); a question's new replies are a Board item ("Members answered", id changes with the
    count so a dismissal doesn't hide later ones), and **Sum up the answers** has Claude (tools off, replies fenced) sum
    them up. The Community agent (rule 156) reads the stream forums too (`siteStreamForums`), so members' replies there
    are triaged and answered under rule 169's policy like any forum post. Plugin: igrant9679/meyousocial-queue 0.10.0
    (da4c4f2, local, dev/e2e-ai.php +20 checks); installing it on the live site is the owner's.
187. **Where an area's updates go is the owner's rule, enforced at every step, not a habit.** The owner (2026-12-18):
    "For CommunityForce activities, I want you to post to Teams chats. For LSI Media activities, I want you to post to
    Forums on the MYS website." The store keeps `routes` {area: "teams" | "site"} (`DEFAULT_ROUTES`: CommunityForce →
    teams, LSI Media → site; changed only on the page, POST routes, `cleanRoutes`). A stream's area is its own `area`
    (the card's Area select) else the first of its repositories that has one (`streamArea`: the Work home's
    Repositories by area, `areaOfRepo`). `routeProblem` refuses, with the rule in words, adding a stream on the wrong
    side, changing its area to one, drafting (the run fails "Not drafted: …") and approving ("Not approved: …"), so a
    rule changed after a draft was made still stops it. An area with no rule, or a stream with no area, may go either
    way. Areas come from the clients list (lib/levelupRules.ts) plus data/areas.json. Tests: scripts/test-teams-updates.mjs
    17.
    STREAMS FROM THE PAGE (same day, the owner: "Let me specify and be able to change the streams/locations for
    posting"): **+ Add a stream** and each card's **Change where it posts** take plain words: a name (the id is made
    from it, `streamIdFrom`), the area (picking one with a rule sets "Posts to"), a Teams chat's LINK or id
    (`chatIdFrom`: Teams → ⋯ → Copy link, URL-encoded), its name, or 1-20 forum slugs, and repositories as
    owner/name[@branch] lines (`repoSources`). A change (POST stream {name, target, chat, chatName, forums, repos}) is
    applied by `editStream` and the WHOLE stream is checked again by cleanStream and the routing rule; its switch,
    schedule, last post and Never mention stay; its write-up / help sources stay while their repository is listed.
    **Remove this stream** (confirmed) drops the definition only: its runs stay in the register. Tests: 18.

188. **Background work has three levels per machine: Full, Gentle (night window, or a quiet processor) and Light (off).**
    The owner (2026-12-18), after Idris-2 at 98% processor missed an update: "a less disruptive setting … beside OFF",
    work "scheduled for the middle of the night or CPU throttling". lib/backgroundRules.ts (pure, scripts/test-background.mjs):
    data/light-mode.json gains `level`, `from` / `to` (local whole hours, may wrap midnight; default 1-6) and `quietCpu`
    (default 40, 10-90); rule 130's `{on: true}` still reads as Light. `backgroundWaits()` (lib/lightMode.ts) gates the
    optional heavy duties (`notesTick`, `transcriptIndexTick`, `autoImportTick`, `semanticTick`'s building): Light =
    always wait; Gentle = run inside the window, outside it only when this machine's own last load sample (at most 5
    minutes old; unknown is not quiet) is under `quietCpu`; Full = never wait. `backgroundSlow()` gives the slower load
    sampling and sharing pace (Light always, Gentle outside the window). What stays LIGHT-only: no meaning-search index
    here (`localSemanticHits`, the summary's `semantic` 0) and no voice; a Gentle machine still answers searches. Setup
    action "gentle-on" with target `night-HH-HH-CC` (`gentleTarget` / `parseGentleTarget`, rule 33's name pattern;
    "daedalus" = the defaults), "light-on" / "light-off" (= Full) as before. The setup summary's `background` is the
    capability (rule 25): Fleet → Setup shows the three-level control (`BgControl`) only for a machine that sends it,
    else rule 130's button. NOT done on purpose: lowering the server's priority (rule 121: below normal made a busy
    machine answer too slowly, the very failure that started this). A new optional heavy duty should check
    `backgroundWaits()`.
189. **A late OneDrive is not news, and a damaged job list is set aside, not obeyed forever.** The owner (2026-12-19): "how
    do we still get OneDrive sync is stopped messages on Telegram". Since rule 67's 17 Dec fix a machine heard on the
    front whose heartbeat FILE is 6+ minutes old is `syncStalled`, and Talos's event fired on the first such moment, once a
    day per machine, worded "stopped syncing 0 minutes ago" (`lastSeenMinutesAgo` is the FRONT's time). Busy machines lag
    that much and catch up by themselves: every machine got one every day or two. The snapshot now carries `syncLagMinutes`
    (from `vaultTs`) and the Telegram event waits for `SYNC_ALERT_MIN` (30) with the real figure (lib/talosNotify.ts,
    scripts/test-talos.mjs). Health and the amber Fleet state still show any lag at once. Same day: every setup change to
    Idris-2 came back "couldn't read this machine's job list just now" after a stop without shutting down. `listJobsSure`
    (rule 132) refuses to write after five failed reads, correctly for a file caught mid-write, but a file that is damaged
    stays unreadable for good and so refused every job. Now, when every read failed to PARSE and the file's time stayed the
    same and over a minute old (`brokenForGood`, lib/jobListRules.ts, scripts/test-job-list.mjs), it is renamed to
    session-jobs.broken-<time>.json (kept, never deleted) and a new list starts. Other read errors (a lock) still refuse,
    and the error now names the cause.
190. **A finished project report is emailed to the owner, formatted, with its Word file, from the owner's own mailbox.**
    The owner (2026-12-19): "just me, automatically, attach the Word file and embed formatted in the email", then "also
    include" one more address. makeReport writes data/project-reports/<id>.html (`reportHtml`, lib/projectReportRules.ts:
    inline styles only, every word ESCAPED, so nothing the model wrote becomes markup) and `emailReport` sends it through
    the email agent's mailbox (rule 141, `sendAsOwner` with `toSelf`: the account's own address, so the owner's address is
    stored nowhere new), then once to each of `email.extra` (settings in vault Cluster/project-reports.json, which the
    GitHub backup never copies; `cleanExtra`: plain addresses, 10 at most). Body = HTML with the Markdown as the plain
    alternative; the .docx attached when under 2.8 MB (Graph's sendMail takes ~4 MB), else the email says where it is.
    MIME is built by lib/mimeRules.ts (pure; multipart/mixed around multipart/alternative, header-safe file names, dot
    stuffing) for SMTP; Graph gets HTML + fileAttachment. With no mailbox yet, or a refusal, the entry keeps
    `emailError`, and `emailDue` retries hourly for 3 days, 6 tries, from the reporter's tick. The mailbox lives on the
    agents' home and reports on the Work home: both are Legion7; if they part, emailing fails with "no mail account"
    on the reporter, said on the entry. Reports → Project reports → Schedule: the switch (on by default) and the extra
    addresses; each report: "Email it" / "Email again". Tests: scripts/test-mime.mjs.
    ONE EMAIL A DAY is the default (the owner, same day, after hearing daily reports would mean ~10 emails a day):
    `email.mode` "digest" | "each". The digest (`sendDigest`) holds every done, unemailed report of the last 3 days, a
    table + each one's "In short" (`inShortOf`, from the .md) as escaped HTML (`digestHtml`), and the Word files attached
    up to 2.8 MB together (the rest named with where they are). `digestNow` (pure, tested) sends it after the report hour,
    once a day (data/project-reports-digest.json), when the schedule has nothing left to write today or at DIGEST_LATE_HOUR
    (18), retrying hourly after a failure. POST {action:"digest"} sends what's waiting now. "each" keeps per-report emails.
191. **An app's failure is ONE incident followed to the end; fixing is automatic, anything shipped or sent is the owner's tap.**
    The owner (2026-12-20) pasted an app's "is failing for people using …" email they had handed to a Claude session by
    hand, plus that session's draft to the customer, and asked for the whole thing to be driven from Daedalus across the
    fleet. lib/incidents.ts (agents' home only, module `incidents`, `agentRoute` /api/incidents, page /incidents; pure parts
    lib/incidentRules.ts, scripts/test-incidents.mjs; data/incidents.json, local only: it holds customer names).
    - IN: the email agent's pass (`takeMailAlert` in runMail, before classifying; a taken message is marked read and not
      filed) takes an app's own failure notice (`looksLikeAlert`: "X is failing for people using App", "What went wrong:",
      Sentry and other monitors' senders), site health's high-severity findings for a site on the map (`fromSite`), and
      GitHub issues labelled as bugs from the GitHub report every 30 min (`fromGithub`). The paste box takes one by hand.
      Repeats join one incident (`incidentKey`: app + normalized error); the same failure after it went live is the SAME
      incident "came back ×N" within 30 days.
    - THE MAP (Project map on the page): app → network ("here" or another network's id), repository, senders, words,
      sites, `auto`. An app not on it asks "which project?" (unplaced, with suggestions from Work's repositories); an
      app of ANOTHER network is "elsewhere": its card links to that network's /incidents through the web front
      (`/_front/env/<id>?to=/incidents#report=<base64url>`: the front's `?to=` takes only a plain page path, and the
      fragment never reaches a server), where the paste box is filled in from it (`readHandoff`). Network data never
      mixes: each network runs its own. A tap on Investigate teaches the alert's sender (`learnableSender`: never a
      webmail or monitor address), so the next alert from it starts by itself.
    - FIX: Autopilot (rule 155, `autopilot-start` with `branch: true`) on the machine whose Claude may edit the
      repository's folder (fleetPlaces, local first), its goal from `fixGoal`: the alert FENCED as data (<alert>), the
      owner's note in <owner_note>, "find the cause, fix it, add a test, end with CAUSE: / FIX:". Starting by itself only
      when the app is mapped with a repository, `auto` is on, the alert is from the app's own senders, the source isn't a
      GitHub issue, the fleet isn't paused (rule 32) and fewer than `perDay` (6) started today; else it waits for the tap.
      The incident is also a Work task (id incident-<id>, origin "incident"; made only when a fix starts) and the Tester
      (rule 157) tests the run's list. No machine with the folder = said, nothing started.
    - SHIP = a pull request the owner opens with one tap ("Ship it (pull request)") (`codeCall pr`, the PR text from `prText`); nothing merges or
      pushes the main branch. `follow` watches pr-status every 5 min; MERGED → live, then `watchDays` (7) for the
      failure coming back.
    - TELL: once live (`wantsNote`) a note to the people it hit is DRAFTED (Claude, no tools, JSON out,
      `cleanNote` refuses anything key-like; signed with the settings' signature) and shown on the card. Put in my
      Drafts (`draftAsOwner`: Graph createDraft, or IMAP APPEND to the Drafts folder), Send (`sendAsOwner`), or "I sent
      it myself". Nothing is sent to a customer without the owner's tap on that draft (from the Inbox: read first, rule 247).
    - Board / Inbox / brief: `incidentItems` (each state's own buttons; quiet hours hold the phone and Telegram);
      Hub routes "incidents" to Fleet; Talos/JARVIS know the endpoint.
    Not verified here: a real alert mailbox, IMAP APPEND / Graph drafts against a real account, a real Autopilot fix
    (the dev test stopped at "No machine has … checked out", as it should).
192. **"Post an update when that session is done" is a watch on the session, and its draft still waits for the Yes.** The
    owner (2026-12-20): updates being made in a MissionForge session on a CommunityForce machine should become a post in
    the MissionForge Teams chat, with instructions, once done. A stream (rule 185) takes ONE watch at a time
    (data/teams-updates.json `watches`, `cleanWatch`; POST watch {stream, key, env?, quietMin?, machine?, title?} /
    unwatch {id} / live {env?} for the page's picker; **Draft when a session finishes** on the stream's card). The home's
    pass (`watchTick`, every 2 minutes per watch, the scheduler instance: it holds the web front connection) reads the
    session from its network's live list: this network's `fleetLive`, a managed network's GET /api/hub/live through
    `envFetch` (its own rules apply; envFetch and askPeek now accept %-encoded queries for session keys). `watchStep`
    (pure, tested): running or waiting on the owner = not finished; idle or gone from the list for `quietMin` (default 30,
    10-240) = draft (by "session"), with the session's closing words (`lastReplies`: the replies after the owner's last
    message in /api/hub/conversation, redacted, 8,000 characters) fenced as <session> in the writer's prompt: it leads
    What's new and How to use it, but every item still needs a commit ref (uncommitted work isn't live). More work before
    the Yes replaces the draft once quiet again (the old one declined by "Daedalus", only after the new one is a draft);
    nothing new = no second try; the owner's Yes or No, Stop, or 3 days end it. Not held by the fleet pause (the owner
    armed it, like Draft now). A CommunityForce session's words reach the stream's home only as the writer's prompt;
    nothing of them is kept but the draft. Verified on a dev server: armed on a running session ("working now"), then on a
    closed one, which drafted a 57-commit MissionForge update by itself (never posted).
193. **Updates are ongoing on the owner's switch, and the Yes covers who gets them by email.** The owner (2026-12-20): "I
    like these updates to be ongoing and automatic (with an approval step)" for the products and the sessions they pick,
    on Teams or the MeYouSocial forums, "and select email/recipients with a check box". A stream's `auto` {on, quietMin
    60, gapHours 24} (`cleanAuto`; the card's **Draft by itself when new work lands**): every 10 minutes per stream the
    home asks GitHub for the newest commit since its last post (`newestCommit`) and `autoDue` (pure, tested) drafts (by
    "work") once that commit is `quietMin` old, at most once per `gapHours`, never for commits a run already looked at (or the
    owner said No to: rule 247), and
    replaces a waiting draft only for NEWER work. Held by the fleet pause (rule 32). A stream's `email` {account, people:
    [{address, name, on}]} (`cleanEmail`, up to 50; the card's **Email each post to**, ticked = by default, and which of
    the owner's mailboxes sends it): a draft snapshots the ticked addresses (`emailTo`), its own ticks change with POST
    email-to {id, to} (only addresses on the stream's list: `pickRecipients`), and approve must carry the ticks it showed
    (`sameRecipients`, like the text's hash), so the Yes is to the text AND its recipients. After the post lands
    (`emailRun`) each person gets one email from the owner's mailbox (`sendAsOwner`: subject = the first line, HTML from
    `textToHtml`), recorded in `emailed`; a failure notifies and **Send the emails again** (email-retry) tries only those.
    Addresses live in data/teams-updates.json on the home only (rule 44), never in this repository.
194. **The files that start and update Daedalus are put back from git when they go missing.** On 2026-12-21 server.cmd and
    watchdog.ps1 vanished from Legion7's install between one evening's update (which restarted through them, so they were
    there) and the next morning; no session, update or Daedalus code removed them (every transcript in its backup was read,
    and nothing here deletes them), and Norton and Malwarebytes both run there, so antivirus quarantine is the likely cause.
    The running server carried on until it hung; the reboot then started nothing, because the sign-in start and the
    watchdog both run server.cmd, and the master and Work home was dark until the owner found it. lib/startupFiles.ts: every
    5 minutes (scheduler instance, first 2 minutes after start) `git ls-files --deleted -- <STARTUP_FILES>` and
    `git checkout -- <the missing ones>`: only files git has, the committed version, put back where nothing was, so nothing
    can be lost; it stands aside while an update runs (data/watchdog.pause, .git/index.lock). A file put back 3 times in 24
    hours is left missing and said (`restorePlan`): something keeps removing it, and fighting antivirus every 5 minutes
    helps nobody. Health "Startup files": ok / warn for a day after a restore / fail while one is missing (so Telegram
    alerts), with the fix naming Windows Security's Protection history and the antivirus's quarantine; plus one Telegram
    message each time files are put back (`newsAfter`; a lasting failure is said once). History in data/startup-files.json.
    Pure parts: lib/startupFilesRules.ts, scripts/test-startup-files.mjs (and an end-to-end run on a throwaway repository:
    deleted files back, README left alone, nothing during an update's lock, gave up after three).
195. **A local model this machine pinned is released until Ollama takes it.** Keeping a model loaded (rule 96) sends it
    keep-alive "forever"; switching that off sent the usual 5 minutes ONCE, with 30 seconds to answer. Right after
    Legion7's restart (2026-12-21) qwen4 (37 GB) was still loading when the owner switched it off: the release waited behind
    the load, timed out unseen, the reply still said "it unloads 5 minutes after its last use", and 29.5 GB stayed in memory
    with nothing that would ever let it go. Now the setting change records the model as `pinned` (data/model-memory.json)
    and clears it only when the release got through; otherwise `modelMemoryTick` sends it again with 15 minutes to answer,
    one at a time and not while a load runs (`releasePlan`, lib/modelMemoryRules.ts, scripts/test-model-memory.mjs), and
    forgets it once the model isn't loaded. A model Daedalus never pinned (someone else's keep-alive) is never touched.
196. **llama.cpp's router is started again when it stops while switched on.** Daemons were started only when the server
    starts (`ensureDaemons`). On 2026-12-21 Legion7's router (Qwen 4, port 9931) went away between 13:00 and 13:10, after
    the update had restarted Daedalus at 12:58 with the router still answering: no shutdown line in data/llama-router.log,
    no crash in Windows' Application log or Windows Error Reporting, no antivirus entry, preset unchanged, and nothing in
    Daedalus stops it except its own switch, an install, a download or a preset change (each starts it again). Health said
    "not answering" and nothing acted until it was started by hand. `llamaKeepTick` (lib/llamaCpp.ts, scheduler instance,
    every 2 minutes) starts it again when it is switched on and has a model, its port has been closed on two looks at
    least 90 s apart, no download runs, and nothing stopped it on purpose (`stopRouter` writes a 20-minute `hold`, which
    `startRouter` ends, so an install's winget run is never raced); at most 3 starts an hour, then it stops trying and says
    so (`keepPlan`). A router that holds its port without answering is never touched (the watchdog's rule). Each start goes
    to the server log, and Health's llama.cpp line says what it did (`keepNote`). State: data/llamacpp-keep.json. Pure parts:
    lib/llamaCppRules.ts, scripts/test-llamacpp.mjs. Hermes's gateway and Ollama are NOT kept running this way: the owner or
    Hermes may stop those on purpose (for example to test which program reads a Telegram bot).
197. **Alerts go to the phone, Telegram or both, and `sendTelegram` is the one door that decides.** The owner asked
    (2026-12-21) to be able to retire Telegram now that Hermes Mobile can stand in for Talos. Until then some alerts went
    ONLY to Telegram (Health failures, startup files put back, schedule and run results, the daily summary, approvals,
    Talos's notifications and digest, the attention nudges) and the agents' alerts to both. The network setting
    `alertsTo` (vault Cluster/settings.json, `cleanAlertsTo`: anything unknown is "both", the old behaviour) is chosen
    in the Inbox under Notifications ("Alerts go to": Phone / Telegram / Both), owner only (POST /api/inbox
    {action:"alerts-to"}; /api/network-settings is NO_CHANGES on the web front, the Inbox is not, so the phone can
    change it). `sendTelegram(text, {pushed?, test?, url?})` asks `telegramPlan` (lib/alertRouteRules.ts, pure,
    scripts/test-alert-route.mjs): "telegram" = Telegram only, and `sendPush` (no `only`) then skips the OWNER's
    devices (a member's and viewer's Inbox notes still go: rule 86; a device's own test still goes); "both" = Telegram plus a phone copy;
    "phone" = the phone copy only. A caller that already sends its own phone notification passes `pushed: true`, so the
    phone never gets it twice (the agents, incidents, master / quiet watch, self-heal, self-test, the terminal notice),
    and so do approvals, permission prompts and waiting sessions, because they are on the Board and the Inbox's own
    tick (`inboxPushTick`) already tells the phone when they start waiting. A pushed caller's "who was told" list stays
    true: it never gets a copy counted as Telegram. Talos's morning digest is NOT pushed (a false return makes it retry):
    its phone copy carries the Inbox brief's tag ("brief"), so the phone shows one morning summary. The copy
    (`mirrorNote`: first line the title, the rest the body, 120 / 280 characters) goes to the owner's devices only
    (`sendPush`'s default, rule 86), tagged by its title so a repeat replaces it, and opens the page named in `url` (Health and startup
    files /command, schedules /schedule, runs /runs, else /inbox). NOTHING IS LOST by choosing the phone early: with no
    PHONE or tablet of the owner's signed up (`ownerPhones` counts only labels `isPhoneLabel` accepts: a computer's
    browser shows a notification only while it runs; the first version counted the owner's Windows Edge and Mac Safari
    as phones, so Phone would have silenced Telegram), Telegram stands in and the notifications log says so. The Telegram
    test in Settings (`test: true`) always goes to Telegram. Talos itself still answers on Telegram while its gateway
    runs: this setting is about what Daedalus SENDS. Health's "Notifications reach you" adds the sentence
    (`alertsToSay`), its Telegram line reads "Health alerts", and a missing chat id is not a warning when alerts go to
    the phone.
198. **Draft now asks what it covers and where it goes; an email-only update posts nowhere and never counts as a post.**
    The owner (2026-12-21): "give me the ability to trigger an update Teams message/email update". Draft now drafted only
    what went live since the last post (nothing new = "Nothing went live"), and email went only after a post. The card's
    **Draft now** now opens a chooser (`DraftNow`): **Covering** (since the last post, or `days` 7 / 14 / 30, a recap
    whatever was posted before) and **Send it to** (the chat or forums plus ticked emails, or `via: "email"`). POST
    {action:"draft", stream, days?, via?}; `cleanAsk` keeps only those values, stored per stream in `askedHow` next to
    `asked` and read by the pass's Draft now step (lib/teamsUpdatesRules.ts, pure, scripts/test-teams-updates.mjs). It
    still only DRAFTS: the owner's Yes on the page sends it, and a Hub / Telegram / connector ask for one is a confirm card
    for the draft, never the send. Email only: refused (and a queued one fails) when the stream's email list is empty
    (`emailOnlyProblem`); the area routing rule is skipped (it governs posts; email goes to people the owner ticks) and
    the held-words check uses the Teams rules, not the public forums' privacy guard; approve needs at least one tick.
    `postRun` hands it to `emailOnly`: `emailRun` (which now also sends while an email-only run is "posting") sends to the
    ticked people not yet sent, then the run is "posted" with route "email" if any went (failures: Send the emails again),
    else "failed" (Try again sends only to the rest). It moves `emailCoveredTo` / `lastEmailAt`, NEVER `coveredTo` /
    `lastPostAt`: the chat hasn't seen that work, so the next post still covers it, and `autoDue` ignores email-only runs
    (neither a waiting nor a sent one stands in for the chat's post). A plain email-only Draft now reads from the later of
    the two coverages (`askSince`). The page says "emailed", the draft's preview "As it will look in the email (the first
    line is the subject)", the Yes **Yes, email it**; Board / Inbox flags say "an email update".
199. **A project that lives on one machine says so once, and everything that places work follows it.** The owner
    (2026-12-22), asked how a MissionForge fix should be handed to Daedalus: its work happens on WIN-06, but nothing could
    tell. Its long session ran in a handoff folder of notes, its code was a separate clone (on PhoenixRaise's branch at
    the time), CommunityForce has no GitHub list for Work, and neither folder carried the repository's name, so Work,
    Incidents and the Hub found no machine and Hermes would have had to guess. "This is needed for many of the sessions
    that aren't dedicated to a specific machine, but should be." Hermes stays the orchestrator (rule 165): a home is the
    fleet layer's fact it orchestrates WITH, and the work that runs by itself (Work, Incidents, Community intake, LevelUp)
    uses the same fact, so every route agrees.
    - THE RECORD (lib/projectHomes.ts; pure rules lib/projectHomesRules.ts, scripts/test-project-homes.mjs): vault
      Cluster/project-homes.json, one list per network, read fresh (rule 1): name, other names (`words`), machine,
      `folder` (where its sessions start) and `code` (the git folder, only when it isn't `folder`). Saving (POST
      /api/project-homes set, the owner's) checks BOTH folders ON the machine through the Workbench's own status read
      (`codeCall` status: only folders its sessions used or projects made there, rule 80), and takes `repo` from the code
      folder's own git remote, never from the request. One home per repository, one project per name or word
      (`upsertHome` refuses a clash in words); Daedalus's own words (work, hub, fleet…) can't be a name. Remove forgets the
      record only; nothing on the machine is touched.
    - PLACING WORK: `fleetPlaces` (lib/repoTasks.ts) gives a homed repository ONLY its home's places (every tool that
      machine offers, in `codeFolder`, labelled "(X's home)", `home` set), needing no GitHub list or folder name; a home
      whose machine is off or takes no work from other machines leaves it NO place, and `homeProblemFor` says why
      (Incidents uses it). So Work, Incidents, Community intake and LevelUp hand-offs follow it without changes of their own.
    - ASKING BY NAME: POST /api/hub/sessions {action:"new", home} starts on the home's machine in `codeFolder` (a session
      that edits must start where the code is: Claude Code limits edits to its folder), project label = the home's name;
      naming another machine is refused in words. The shared tool `daedalus_start_session` (front/connectorTools.mjs:
      Hermes's local door and the Claude connector) takes `project`; the fleet snapshot lists `projectHomes`, so Fleet,
      Talos, JARVIS and Hermes's reads know them. The Hub: `homeInText` finds a homed project named in the request
      (leading "X: …", "@X …", "In X, …" or anywhere as a whole word, longest name first) and `hubRoute` (ctx.project)
      sends WORK on it to Agent at its home; a question about it ("what did we do on X?", "X: is it up?") is routed as any
      question. On Auto the Hub starts it there or says why that machine can't take it; it never falls back to another
      machine (the owner may pick one under Machine). A named machine (rule 73) still wins.
    - NEVER FIX ON SOMEONE ELSE'S BRANCH: Autopilot (rule 155) branches only from the main line and otherwise commits to
      the folder's current branch, so an Incidents fix now reads the code folder first and refuses (held, retried by the
      tick, for one that started by itself) when `codeFolderProblem` says it isn't on its base, a main-line name or an
      `autopilot/` branch, isn't git or isn't on a branch. Project homes' live view (?live=1) shows the same line per home.
    Not verified end to end: an Incidents fix through a home (the guard and placement are unit-tested; a dev test would
    have started Autopilot in a real folder), and a home on another machine (the dev server had no peers).
200. **A Claude sign-in that ran out is the owner's to fix, so it must reach the owner, from every network.** Claude
    Code's OWN sign-in (the CLI's, not the Claude app's) runs out and isn't renewed ("OAuth session expired and could not
    be refreshed", "this login reached its time limit and cannot be renewed"); every task sent to that machine then fails.
    On CommunityForce the self-test's Orchestration failed every morning for eight days (2026-12-15..22) on WIN-AI1, AI2,
    AI3 and AI4, and nothing reached the owner: Health alerts off there, no Telegram chat, no phone; and WIN-AI2's Health
    kept "runs unattended… proved 17d ago" while signed out. lib/signInRules.ts (pure, scripts/test-sign-ins.mjs),
    lib/signIns.ts, GET /api/hub/signins:
    - HEALTH: "claude-login" carries `signIn` ("out": `claude auth status` says signed out; "failing": it says signed in
      but the newest finished Claude job THIS machine ran in the last day failed with a sign-in error, `jobsVerdict`;
      a failure from before ~/.claude/.credentials.json last changed, i.e. signed in again or renewed since, no longer
      counts), `since` (data/claude-signin.json, kept while the problem lasts: `nextMemory`), `account` (the owner's
      name for it from Connections, else Claude's display name; never an address: `accountShown`) and `signInError`.
      While it has `signIn`, "claude-headless" says "Waits for the Claude Code sign-in above" instead of an old proof.
    - THE CARD: the Board (so the Inbox, the brief and the phone) gets "Sign in to Claude again on <machine>" (kind
      fleet, "Sign in again", waiting; since rule 256 its link is a button that works from any browser) for every machine whose published
      Health report (Cluster/health, under 6 hours old) says so; older versions are read from their words ("Signed out
      —…"). `cardText` says since when, with which account, and the exact command, with the full-path form because
      `claude` is often not on a person's PowerShell PATH (server.cmd adds %USERPROFILE%\.local\bin and %APPDATA%\npm
      for the server only; WIN-AI1, 2026-12-22). Plain text: a card's detail is not Markdown. The id carries `since`
      (`cardId`), so a dismissed card returns the next time it runs out.
    - OTHER NETWORKS: the home master's `signInsTick` (from environmentsTick, every 15 minutes, module "environments")
      asks each managed network GET /api/hub/signins through the web front (`envFetch`, GET only; the network answers
      with its own rules) and keeps the cleaned list (`cleanSignIns`) in this vault, Cluster/environments/signins/<id>.json;
      lists over 2 hours old are not shown. Those cards ("… on WIN-AI1 (CommunityForce)", href /environments) are the
      owner's: `boardFor` drops ids starting fleet:signin-net: for members and viewers (their data stays the owner's,
      rule 62). A network on an older version answers 404 and is skipped quietly until it updates.
    - `isSignInFailure` (Auto's retry on the next machine, rule 50) now knows "failed to authenticate", "OAuth session
      expired", "could not be refreshed" and "cannot be renewed".
    - Never suggest `claude setup-token` + CLAUDE_CODE_OAUTH_TOKEN (Claude Code's own error text does): `cleanEnv`
      removes every CLAUDE_* variable (rule 8), so that token would never reach Daedalus's runs.
    Not verified end to end: a real managed network's list (CommunityForce needs this release first), and the phone
    notification (no phone is signed up). Verified on the dev server: a made-up failed sign-in job made Health fail with
    the card on the Board and Inbox; two made-up machines on a made-up managed network showed as owner cards.
201. **A file Windows PowerShell saved starts with a byte-order mark: skip it before JSON.parse, and never call a file
    you can't read "missing".** Legion7's ~/.claude/settings.json had been saved by PowerShell (ConvertTo-Json, a
    settings.json.bak beside it), so it began with U+FEFF. Claude Code ignores the mark; JSON.parse doesn't, and
    lib/hooks.ts's `readJson` returned null, which `hookStatus` reported as "missing" and `installHooks` (rightly) never
    touched. So Health said "adds it within 10 minutes" for ever, and the hook's SessionStart part (rule 139: the notes
    of earlier sessions for a new one) was never added there; the other four parts were in the file all along
    (2026-12-22, found from Health after an Update all). Now `readJson` strips the mark (the rewrite drops it), a file
    that still isn't a JSON object is "unreadable" (Health warns and says so; nothing writes or removes anything in it),
    and Fleet → Session alerts says so too. Tested against a throwaway home folder: scripts/test-hooks.mjs. Any new code
    that parses a file a person or a script may have saved on Windows: `.replace(/^\uFEFF/, "")` first (machineSetup,
    selfUpdate, peer and machineUpkeep already do).
202. **Which model each machine's Hermes runs is on Fleet → Setup, and a file read line by line needs its \r\n removed
    first.** The owner asked what four CommunityForce machines were set to, and nothing could say from here: Hermes Lab
    shows only its own machine and /api/hermes/config never answers through the web front (2026-12-23). Every shared
    summary already carried each Bot's model name (rule 72), Hermes itself included as "default", so GET /api/hub/setup
    joins it on (`hermes`: { bot, title?, model?, provider? }, `hermesAt`) and Setup draws one line for the fleet
    ("Hermes runs", `modelGroups`) and a Hermes line per machine. View only: Hermes's own model is the owner's
    (`hermes-bot-model` still refuses "default"). The provider was in no summary at all: Hermes writes config.yaml with
    Windows line endings, JavaScript's `.` stops at a \r, and so the `model:` block "ended" after its first line. neon
    kept working only through usesUltra's fallback on the model's name. `modelFromConfig` (lib/hermesModelRules.ts, pure,
    client-safe, scripts/test-hermes-models.mjs) reads either kind. A machine that sends no provider runs an older
    version: never call that "none picked". Provider "auto" IS none picked: Hermes resets it to auto when you sign out of
    the provider it was using, and it ships that way. `hermes auth status auto` answers "logged out" even while Hermes is
    signed in, so Health's "Signed out of auto" was meaningless (WIN-AI1); it now says no provider is picked, asks about
    Nous separately, and gives the command with hermes.exe's full path (`hermesCommand`), because PowerShell often
    doesn't know `hermes`.
203. **A front-door message goes over an open line to Hermes's gateway; `hermes chat` is only the fallback.** Starting
    Hermes for each message cost about 28 s before it read a word (2026-12-23). lib/hermesGateway.ts (pure parts
    lib/hermesGatewayRules.ts, scripts/test-hermes-gateway.mjs) asks Hermes's own CLI for the connection (`gateway
    attach --json`; its ticket is used at once, never kept or logged) and speaks its JSON-RPC: `session.create` with
    exactly the toolsets `hermes chat -t` would get, `prompt.submit`, `message.delta`, `message.complete`. A follow-up
    on the open line answered in 1.0 s, the first message in 11 s. `launchTools` must equal what was asked or the
    message is not sent there (rule 17), a session is continued only with the tools it began with, every request
    Hermes makes of us is refused, and `unattended` is never sent. `GatewayUnready` means NOTHING was sent, so only
    then does `runTool` start `hermes chat` instead; anything later is the answer, or a message could run twice. The
    connection lives on globalThis (rule 1); the scheduler keeps it warm on the front-door machine only. The Hub shows
    the answer as it is written. The same tick compares the gateway's code with the installed Hermes
    (`client_code_sha` / `endpoint.code_sha`): after a Hermes update the old gateway keeps running and refuses new
    sessions (Raider18's Store Hermes, 2026-12-23), so an outdated or broken one is restarted with Hermes's own
    `gateway restart`, never with -y, never while it answers something of ours, once an hour at most; Health says so.
204. **A setting that used to need a command line is a whitelisted setup job, read back before it says "done".** The owner
    wants to change models "and other settings as well" from Daedalus (2026-12-23). Settings → Models & settings
    (/api/controls, the owner's alone; components/settings/ModelsSettings.tsx) has four parts. HERMES, on any machine:
    setup actions "hermes-set" ("<bot>/<key>=<value>", `parseChange`), "hermes-restart" and "hermes-door", which travel,
    need edit access and are logged like every setup change. The keys are `HERMES_SETTINGS` (lib/controlRules.ts, pure,
    scripts/test-controls.mjs) and nothing else, so no request can name another config path, a server address or a
    command; approvals can be smart or manual, never off. `applyHermesChange` (lib/hermesControls.ts) uses `hermes config
    set` (rule 33) and then reads config.yaml: Hermes KEEPS model.base_url when it doesn't know whose it was, and the new
    provider's key would go to the old server, so a leftover address is unset; a provider that isn't signed in there or is
    a machine's own server is refused; a failure puts the old model back. Z.ai always gets the Coding Plan's address
    (rule 74). `agent.reasoning_effort` prints "not a recognized key" and works. DAEDALUS'S OWN WORK: every `claudeNoTools`
    call takes its model from `modelFor(use)` (lib/aiModels.ts, vault Cluster/ai-models.json, `OWN_USES`); a new job adds
    an entry there. Health's and the self-test's one-line calls stay on Haiku. CLAUDE & CODEX: the model and effort of a
    session whose request names none; never for a run's workers. A scripted edit once put Codex's default on HERMES's
    command line (the same line of code appears for both tools): a test holds each default to its own tool. A machine
    must advertise `controls` (CONTROLS) or it is refused before sending (rule 25). EVERY OTHER SETTING is an index
    (lib/settingsIndex.ts) of where it lives; the test checks that each page and #panel exists. Every titled Panel now has
    an id (`panelId`) and `/page#panel` scrolls to it. A new setting: put it on its page and add a line to the index.
205. **Hermes knows what Daedalus knows, by three plain means and no hook.** Hermes ignores an MCP server's `instructions`,
    so (1) daedalus_session_notes and daedalus_vault_search say in their own descriptions to be used FIRST, before
    Hermes's own memory; (2) the first message of a front-door conversation carries up to 8 passages (6,000 characters)
    of the shared notes that match it (`knowledgeFor` in sessionActions.ts, `withKnowledge` in frontDoorRules.ts: fenced
    as data, sources named, the owner's words last), found on the front-door machine by words and meaning, or words alone
    when the meaning search is still loading (2.5 s); follow-ups are left as they are; (3) Connect, per Bot, in Models &
    settings runs `hermes mcp add daedalus` with THIS machine's own copy of the door. A Hermes that has a provider and a
    model but never had a conversation has no state.db: `hermesInstalled` counts it now (WIN-AI1, WIN-AI2 and SabineDell
    read "isn't set up there").
206. **The Hermes app is the phone by another way in, so it has the phone's place, not a channel of its own.** "Alerts go
    to: Hermes app" (rule 197's setting, `hermes`): `sendPush` gives the owner's notes to the app and leaves people's
    devices alone, so every caller that tells the phone tells the app, and `sendTelegram` needs nothing new. The app's own
    Hermes plugin registers a send-only target; `hermes send --to push --json --file -` (the text on stdin) takes about
    7 s and works without the gateway. Which machine can: `hermesPushTick` asks Hermes (`send --list push`) when the
    pairing file appears, changes or goes (its time only; it holds a key and is never opened), else every 6 h, and the
    summary says `hermesPush: 1`. Another machine sends for the master through POST /peer/hermes-push: a title, a line
    and an https link, nothing else. When the app isn't reached: the owner's browsers, and Telegram when none of them is
    a phone. Older machines read "hermes" as "both". Tested against the real plugin 2.0.2 in a throwaway HERMES_HOME with
    a stand-in relay on this PC (HERMES_MOBILE_PUSH_RELAY_URL), the alert's words not readable in what was sent. Not
    verified: a real phone. `telegramRetire` lists what is left before the bot can go; Daedalus does none of it itself.
207. **A note is searched whole, once, and the owner is waiting.** Asked on 24 Dec how many open requests a member may
    have, Hermes made ten lookups in 82 s and found nothing: the answer was in the vault, in the middle of a long paragraph,
    and `chunk` CUT a paragraph to its first 600 characters (rule 14's silent blind spot, inside a note). Tool Memory also
    kept a note's first 24 passages only, and three machines' copies of one note took three of the eight places a question
    gets. Of the Project Pages the index held 81 of 362 passages. lib/passageRules.ts (pure, scripts/test-passages.mjs):
    a long paragraph is split at a line, a sentence or a word and nothing is dropped; the same passage twice in one folder is
    indexed once; "requests" finds "request"; the words of a question ("did", "many", "where") don't rank. Budgets were
    raised to hold it (12,500 passages on this vault, built in 0.6 s, about 30 MB more memory; the meaning index catches up
    at 384 a minute). Hub questions polluted the search too: Hermes stores the whole front-door message, so sessions were
    named "This message comes from the owner…" and the notes handed over with a question were indexed again as if said in
    it, above the notes themselves. `ownerWords` (frontDoorRules.ts) gives every reader of Hermes's sessions, the Board and
    Flow the owner's words only; `forIndex` leaves the wrapper out of digests already written; `onlyAsks` drops an earlier
    asking of the same question from what is handed over. And `DOOR_PACE` in the first message says to answer once a
    question is settled, one to three lookups as a rule, live facts from the tools: a question answered by the first note
    had taken 17 lookups and 83 s. To time the Hub, send what the Hub sends (doorPrompt): a bare question gets no notes.
208. **What the Hub answered before is not a source.** Asked again on 25 Dec with rule 207 live, the Hub had the answer in 48 s
    and five lookups, but the first hits for its question were its own failed attempts of the day before, kept as digests and
    session notes: they repeat the question word for word, so they beat every note that answers it, and an answer that has
    changed since would keep repeating itself. A front-door conversation is known by its first message (DOOR_LEAD, still
    whole in Hermes's store): `hub` on the session, `asked: the Hub` in its digest, "asked in the Hub" in the monthly note
    (older ones by our wrapper). `indexParts` (passageRules.ts) parts a note at those, and the search counts them HALF: found
    all the same, after the notes they were answered from. NOT by wording: "found none" is a real answer as often as not
    ("found no Zotero server"). The front door is also handed Tool Memory, where decisions are written first. And
    GET /api/vault/notes takes a path as a search hit names it ("Agentic OS/…", with or without .md; `notePaths`): every whole
    note Hermes had asked for was a 404. The connector's refusal of the Cluster folder now covers the other spellings
    Windows opens it under; any path with a colon is refused. Ten known questions against the real vault: 9 of 10 handed
    over and 3 in first place before, 10 and 7 after.
209. **A Hub question has a thinking effort of its own, and it is not what makes the Hub slow.** The Bot that answers the Hub
    also writes code and is set to think hard for that. `effort` in the front-door setting (Cluster/front-door.json; low,
    medium, high, xhigh, or "bot" = as the Bot is set; unset = medium) goes to Hermes as `reasoning` in `session.create`
    (NOT `reasoning_effort`: read in Hermes's own source, v1.0.3 to v1.0.6), read on the machine that runs the message. A new
    conversation only; a follow-up keeps what its conversation started with. Hermes 1.0.6 refuses a level the model doesn't
    take: the session is then opened again without one (`openRefused`; nothing had been opened). When the gateway line isn't
    there and `hermes chat` runs instead, the Bot's own effort stands. Who answers and how hard it thinks are changed apart
    (`changeDoorSetting`). Measured on Legion7 over the Hub's own path (scripts/time-hub.mjs, 25 Dec), six known questions at
    the same moment: medium 182 s in all, high 199 s, both 6 of 6 right. About 9%, on one run: look for the rest of the time
    with `--trace` before blaming the effort again.
210. **A Hub answer's time is rounds of the model, so take rounds away and let a quicker model do them.** Traced on Legion7
    (25 Dec): opening the conversation 1 to 4 s, a round of the model 4 to 10 s, a look-up itself under a second. A question
    settled by the notes is one round, one that looks something up is four to six. Three things follow. (a) Hermes keeps an
    MCP server's tools behind `tool_describe`, which cost a round every time: the first message names the look-up tools with
    their arguments (`DOOR_LOOKUPS`, held to front/connectorTools.mjs by its test: change a tool's arguments and change it
    there). Hermes runs such a call as it is and answers a wrong one with the right arguments. The switch that turns this
    hiding off is the Bot's own config, for all its work: the owner's, not ours. (b) The conversation is opened while the
    notes are being searched (`GatewayAsk.prompt` may be a promise). (c) `model` in the front-door setting: Hub questions may
    have a model of their own while the Bot keeps its own for coding. Only a model of the provider that Bot already uses
    (`doorModel`), so an answer can't land on another plan or bill; a stand-in that doesn't offer it answers with its own.
    Unset = the Bot's own; the owner picks. Six known questions, all at medium: with the tools named 141 s in all against
    176 s without, both 6 of 6 right; then, side by side, hydrogen 104 s and 6 of 6, neon 159 s and 6 of 6, flash-lite 105 s
    and 5 of 6, carbon 267 s and 6 of 6. The two runs overlapped, so compare within a run only. Questions were tested, not
    changes the Hub is asked to make. What a door job learns while it runs (`effort`, `answeredWith`) has to be in `resultOf`
    (sessionActions.ts) AND in the list `collectOne` takes in, or the machine that asked never sees it. The effort was
    missing from the first in ee4dc2b and both from the second in 5071b95, which was wrongly reported as fixed: check a
    field by asking from ANOTHER machine and reading that machine's own job.
211. **A request that is already answered is never recorded as waiting.** The owner saw an Allow card come and go
    (2026-12-25). `askPermission` wrote every request down as pending and only then let the machine's Bypass setting allow
    it, 25 to 350 ms later on Legion7; a page that read the list in between (every 2.5 s, its answer kept 1.5 s) showed a
    card nobody could answer until its next read. `bypassAnswer` (lib/permissionBypassRules.ts) is now asked first and the
    request is recorded once, with its answer. Measured on the test server: 12 of 40 were seen as pending before, 0 of 40
    after; a command that always asks still waits, with its reason. The same goes for anything a page polls: settle, then write.
212. **A Hermes chat Daedalus starts gets a name.** On the owner's phone they all read "Untitled" (2026-12-25). Hermes names
    the chats people start but never a one-off run (source "oneshot", which is what the Hub's questions and `hermes chat -q`
    are: 121 of 122 on neon had no name), and its phone plugin calls every alert "Push delivery", while a name can belong to
    only one chat, so every alert after the first has none. lib/chatNameRules.ts (pure, scripts/test-chat-name.mjs) makes the
    name from the owner's words, or an alert's title, 60 characters at most. A Hub question: `session.mutate` {operation:
    "rename"} on the open line, with the revision `session.create` gave, before the question is sent and at most 1.5 s
    (`nameSession`, lib/hermesGateway.ts). NEVER `title` in session.create: Hermes takes that as "the chat with this name" and
    would carry on the old conversation when a question is asked twice. A refused name is tried once more with its day and
    time (`datedName`). Without the line (`hermes chat -q`, an alert): `hermes sessions rename` in the background, one at a
    time (lib/hermesChatName.ts); the alert's chat is found by its exact text (`alertChat`, read only), since `hermes send`
    doesn't say which it made. A chat that can't be named stays as it is; nothing waits for it.
213. **An alert's title says what is needed, which session and which machine.** "Waiting on you: Waiting for your go-ahead"
    looked the same for every session, and the Hermes app lists alerts by title alone (owner, 2026-12-25). `waitingNote`
    (lib/inboxRules.ts) now writes "Go-ahead needed: Publisher app session (LSI-CF1-WINAI5)": the short words in `LEAD` for
    each way a session can wait (its test holds LEAD to needsYouRules' ASK_LABEL: a new kind of wait needs its short words),
    any other card's own label, then the name, then the machine unless the name says it already. At most
    `ALERT_TITLE_MAX` (80) characters: a long NAME is shortened, never the machine, and is whole in the body. An alert's
    chat keeps all 80 (`nameHermesChat` with `dated`; a Hub question stays at 60), which with the day and time is within
    Hermes's 100. Several at once are still counted, each named with its machine. What the session asks is not in the alert.
214. **What a reply only reports about other sessions is not its own wait.** The first alert in the new wording was a false one
    (2026-12-25): a session ended with a list of what OTHER sessions were waiting for, and "Publisher app session (WINAI5):
    needs your go-ahead" was read as its own ask. `asksOwner` (lib/needsYouRules.ts) now leaves out list items and sentences
    about another session (`ownPart`, `aboutAnother`), a list under "your other sessions…", and "…when I last looked"; when
    nothing is left of the last paragraph it judges the session's own words above it, which also brings back a real ask that
    such a report had hidden. A miss costs more than a false alarm, so the other session must be NAMED and be what waits,
    with nothing asked directly ("please", "tell me", "so that I can") and no plain web sign-in; everything else still
    counts. Checked on the 3,803 turn endings of this PC's own sessions: four differ, all reports, one of them now the real
    ask above it. Before changing this rule again, compare old and new on real endings, not only on the test's.
    A session that waits for its OWN work isn't waiting for the owner either ("I'll carry on when the machines report
    they're updated", 2026-12-26, stood in the Inbox as "your step needed"): `onItsOwnWork` wants the work named (machines,
    build, tests, job…) and how it ends, with nothing in the sentence a person does and no plain instruction beside it
    ("Press Update all. I'll carry on when the update is done." stays an ask). 3,827 real endings: three differ, all of
    them a session's own background work.
215. **A machine that is cut off doesn't judge the others, and "told" means somebody was told.** On 25 Dec 2026 Idris-2's
    Wi-Fi driver let go of the network about twice an hour, 25 minutes at a time. From its own stale copy of the vault
    everyone looked gone, so from 2:46 AM to noon it made 100 sends (all failed: it had no connection) saying Legion7 and
    WINAI5 were quiet and nothing was master, and each try was first written to Cluster/no-master.json and quiet.json as
    "told". Synced on, those claims had Legion7 send about 21 "is master again" / "are back" messages, all night. The same
    flaw would have lost a REAL outage: an alert that failed was never tried again, by anyone.
    lib/steadyRules.ts (pure, scripts/test-steady.mjs, with that night replayed) and lib/steady.ts:
    - `mayJudgeOthers` is asked every minute by both watches (rules 95 and 100) and for the "offline" notifications: the
      web front really HEARD (`frontHearing`: a frame in the last 90 s, not just an open socket) or the internet answering
      for 5 minutes without a break; 15 when a front is set up but not connected. A gap of 3 minutes between looks (sleep,
      a stalled PC, a restart) starts it over. Not steady: nothing is claimed and nothing is written.
    - a claim (`claim` → `settle`) counts only when a channel took it (`wasTold`). Nobody reached: `alertedAt` comes out
      again and `tried` says who failed; the same machine tries after 10 minutes (hourly after three), another at once.
      "Is back" and "is master again" are only said about something the owner was told. Never write `alertedAt` as done
      before the send has answered.
    - a machine that reached nobody carries `cantTell` in its heartbeat; `isAnnouncer` passes it over for an hour, unless
      nobody can tell.
    - a push with no answer (status 0) is this machine's own connection: it is worded so, and never counts towards the 20
      failures that drop a device. The list is shared in the vault, so an offline PC could have signed the owner's out.
    - "offline" is said three times a day per machine, then once "keeps dropping off" (`foldDrops`).
    - the morning digest and brief go out once per NETWORK per day (Cluster/morning.json, lib/morningOnce.ts): WINAI5, master
      for some minutes during an update, had sent a second one at 11:19.
216. **A managed network's alerts reach the owner through their own network.** On 25 Dec 2026 CommunityForce's notification
    log showed that nothing in it had reached anybody: no phone is subscribed there, no Telegram chat is set, and
    a phone can't simply be added (a browser holds one push key per site, the Hermes app is paired with one Hermes).
    lib/netAlertRules.ts (pure, scripts/test-net-alerts.mjs) and lib/netAlerts.ts:
    - the managed side answers GET /api/hub/owner-alerts with what its own log says reached NOBODY in the last day
      (`unheard`): machine alerts (nothing is master, went quiet, offline, health, update) in full, of everything else only
      the KIND ("something there waits for you"): session names, clients and texts stay in their network (the owner's own
      devices get them sealed: rule 257). A new alert tag
      needs a line in `alertsOf`, or it is only "an alert". Tries of one alert are one, with an id that holds.
    - the owner's master asks every 2 minutes over the front (`envFetch`, GET only) and says what is new with
      `tellOwner`, marked with the network's name, the link opening that network (`PushNote.front`). Told only when a
      channel took it (rule 215); the first time it asks, only the last 30 minutes count; quiet hours hold everything but
      machine alerts; 40 messages a day (20 until rule 257). State per network: Cluster/environments/alerts/<id>.json.
    - no machine of a network connected for 10 minutes (and this machine's own line is steady): "<network> can't be
      reached", once, and "is back". A network without power can't say so itself.
    - being asked is noted there (Cluster/owner-relay.json); while it is fresh (12 min), "handed to your own network" counts
      as told, no digest or brief is tried, and Health's "Notifications reach you" says who passes them on.
    - a network can be switched off: Networks page, `alerts: false` (allowed on the web front: no key involved).
    Try changes with two pretend networks and stubbed senders before trusting the pure tests: the retries, the restart in the
    middle of an outage and the quiet hours live in lib/netAlerts.ts.
217. **Update all says what it did, and one press does every network.** On 25 Dec 2026 the owner pressed Update all on both
    networks minutes before the release was on GitHub: nothing happened and nothing said so. lib/updateAllRules.ts (pure,
    scripts/test-update-all.mjs): POST /api/hub/updates answers `said`: what was started, or why nothing was ("every machine
    that is on already runs X, the newest on GitHub (released 8:03 PM)"). The button is always there with more than one machine.
    - Fleet → Versions → Every network (components/hub/UpdateNetworks.tsx), on the web front: one line per network and
      **Update every network**. Each request names its network in the header `x-mc-net`; front/server.mjs (`netOf`) sends it
      there without switching the page, an unknown network is a 404 (never another network's answer), and an assistant's
      sign-in keeps to the owner's own network. Each network still runs its own staged rollout (rule 128).
    - the end is told (`tellEnd` in lib/rollout.ts, `rolloutNote`): finished with how many machines and which are off, or
      stuck and why. Marked told only when it got out. A machine that didn't update is told there and nowhere else (`rolloutJobs`:
      its failed request counts as told), with when it is asked again (self-healing, rule 173).
    - a waiting update card closes when the owner starts the same update by hand (`overtakeCards` in lib/talos.ts).
218. **A network may install releases by itself, when its owner says so.** Asked for on 25 Dec 2026, after eight releases in a day,
    each needing Update all on two networks. Off unless switched on, per network (Cluster/auto-update.json, read as off when it
    is missing or half-synced). lib/autoUpdateRules.ts (pure, scripts/test-auto-update.mjs) and lib/autoUpdate.ts:
    - only a RELEASE: `originInfo().released` = the newest commit on main is the one scripts/release.mjs stamped (RELEASE), or
      only documents came after it. A plain commit on main is never installed this way, so never loosen this test.
    - five minutes after it went out; the master looks at GitHub every 5 minutes while the switch is on; not while the fleet is
      paused or an update is going. It then calls the page's own `update-all` with `auto: true`: the same staged rollout.
    - once per release, written before it starts (Cluster/auto-update-state.json, the master only), so a backup that takes over
      doesn't start it again. One the owner started, stopped or that got stuck is left to the owner. A start that failed is
      tried three times.
    - never switch it on for the owner. The switch: Fleet → Versions, or per network under Every network on the web front.
    - an update of one machine is now followed to its end as well (a rollout without a test machine), so it is told too.
219. **An alert says what is asked and where to answer.** On 25 Dec 2026 the owner opened the alerts in the Hermes app and asked
    what to do there: "Waiting for your answer" named no question, the link went to the whole Inbox, and one permission prompt
    had come as two chats. Now `waitingNote` (lib/inboxRules.ts) puts the item's own text under the title and links to the
    Inbox with that one thing on top (rule 258; until then a session's own page); `howTo` (lib/hermesPushRules.ts) adds one line in the Hermes app for what waits for a press ("a reply here doesn't
    count"); what the Inbox's alert tells already (`inInbox`, lib/talosNotify.ts) gets no second phone copy.
    - Hermes's desktop app opens links in its own browser, which its AI also uses. Never tell the owner to sign in to
      Daedalus there or to let Hermes copy their browser's logins: its AI could then press Yes for them.
    - replying in an alert's chat has not been proven to reach the session, so no alert promises it.
    - a managed network's alert still hands over only the kind (rule 216): the question stays there.
    - "Notifications on this device" says On only when Daedalus has the device on its list (`deviceState`, POST
      /api/inbox {action:"known"}), and says when alerts are set to go elsewhere (`deviceBypassed`). On 25 Dec the owner
      had switched alerts on from their home screen, no phone was on the list and Alerts go to was the Hermes app; the
      page went by the browser alone. An iPad, or an iPhone asking for desktop sites, says it is a Mac: `deviceName`
      goes by the touch screen. Looking never puts back a device the owner removed.
220. **Drops at the same minute are the network's, not the machine's.** On 25 Dec 2026 finding out that three PCs lost their
    Wi-Fi together took questions to each of them (one raised a permission prompt and three alerts). Now each machine's
    connection reading (every 5 min, and at once when its connection is back) carries `outages`: when its Wi-Fi was gone and
    for how long, from Windows' own log (8003 until 8001). `sharedDrops` (lib/netLinkRules.ts, pure) lays them side by side;
    lib/wifiWatch.ts asks for the machines on this machine's own network only (`networkOf`: a laptop elsewhere has another router).
    - an outage is not an event: gone-and-back within 3 s is a change of band, several within 2 min are one, and the Wi-Fi
      going off with a sleep or restart (rule 131) or on a Wi-Fi Direct adapter is none. `drops24h` now counts outages.
    - together = they WENT within 3 min of each other, not that they overlap. A pair counts only when chance is under one in
      ten at the rate each drops; three always do.
    - Health and Fleet's colour don't hold shared drops against the PC. One alert a day at most (`dropAlert`, announcer
      only, Cluster/wifi-drops.json), and only from the second time. "Points to the router", never "is the router".
    - "is back" (rule 100) says "its Wi-Fi was gone from … to …" when the machine's log covers the silence (`wifiGap`).
    - a machine's log text never leaves it: only times. Don't ask other machines by session for what a reading can carry.
221. **A managed network doesn't ask for a phone of its own.** The owner set Alerts go to: Phone on both networks; on the managed
    one it changes nothing (rule 216 passes its alerts on), and signing the phone up there would take it off their own
    network, since one browser follows one. `alerts.viaHome` (GET /api/inbox) makes the Inbox say that, with the switches
    folded under "Give this network notifications of its own instead".
222. **The weekly Google sign-in of a Hermes Bot is a button, and "done" is what Hermes says afterwards.** The owner needed
    a PowerShell command from a session every week, at two machines, and twice couldn't tell whether it had taken (rule
    72). Settings → Models & settings → **Sign in again** (POST /api/controls "hermes-signin", owner only) runs Hermes's
    own `auth add google-ai-ultra --force-consent` on the Bot's machine as a setup job of that name
    (lib/hermesSignIn.ts `runSignIn`; needs CONTROLS 2 there, `SIGNIN_CONTROLS`). Pure parts: lib/hermesSignInRules.ts,
    scripts/test-hermes-signin.mjs; end to end with a stand-in Hermes: scripts/test-hermes-signin-run.mjs.
    - WHERE THE PAGE OPENS. Target "<bot>": on that machine's screen (Hermes opens the browser). Target "<bot>/here":
      in the browser that asked. Google answers to 127.0.0.1:<port>, which is the BROWSER's machine, so that machine's
      Daedalus listens on that port for one answer (lib/hermesSignInHere.ts, bound to 127.0.0.1, the state must match)
      and passes it to the Bot's machine over the LAN only (/peer/hermes-signin, in NOT_VIA_FRONT), which gives it to the
      Hermes that waits. So "here" is for a page opened on a machine itself: the route refuses it from the web front and
      from anything without `sec-fetch-site: same-origin` (a confirmed card has no browser). A phone gets "on that
      machine's screen".
    - NOTHING IS KEPT. Google's address and answer live in memory for the 10 minutes; not in the job, the log or the
      vault. The answer is useless without the other half, which only that Hermes holds. `googlePage` accepts
      accounts.google.com answering to 127.0.0.1 and nothing else, at both ends. The account's address never shows
      (`plainTail`).
    - DID IT TAKE. `signInOutcome` asks Hermes again after Google's yes: under 5 days left means it wasn't renewed, and
      it says that instead of "signed in". Cancel, 10 minutes without an answer and a second press each have their words.
    - Python holds back what it prints to a pipe: PYTHONUNBUFFERED, or the address arrives when it is too late.
    - The Board's card carries `hrefLabel` and leads to that Bot's box, open (/settings?signin=<host>/<bot>); a machine on
      an older version still gets the command. The approval at Google is always the owner's.
223. **An iPad says it is a Mac, so ask the device and not its name.** On 25 Dec 2026 the owner's alerts went to "Mac (Safari)";
    no Mac exists in either network, and Safari on an iPad calls itself one, so rule 197 counted it as a computer.
    `components/deviceSelf.ts` sends `touch` (a Mac has no touch screen) when a device signs up and, from any page, once a
    day (`sayWhichDevice` → /api/inbox "known"), which also puts old entries right by themselves. Until then `maybePhone`
    (lib/alertRouteRules.ts) marks it unsure: the Inbox asks "Is this your iPad or iPhone?" (`device-kind`), each device
    has Test ("This is the one") and Remove, and the one in the owner's hands is marked. Never guess: unsure stays a
    computer for "Alerts go to", so Telegram goes on standing in.
224. **"Finished in the last day" is for work, not for upkeep.** One release put a line per machine there, and each Health look
    another. `foldFinished` (lib/inboxRules.ts, pure) makes one line per update version ("on 6 machines"), one line of a
    thing done several times "(3 times)", and only counts quick looks (`isLook`). The brief uses the same fold.
225. **A notification that reached the owner another way didn't fail.** Health said "51 of 85 didn't get through" for a morning
    on which one machine had no Wi-Fi and every alert it held was passed on. `lib/notifyLogRules.ts`: `foldPassedOn` joins a
    managed network's tries with what its alerts became at home (rule 216; phone and Telegram word one alert differently, so
    two records of one machine within 5 s are one), `cutOffFailures` leaves out a machine that was itself cut off, and what
    is left names the machine. scripts/test-notify-log.mjs.
226. **Client pulse drafts a network's own clients.** A managed network drafts its own name; the owner's own network drafts
    everything that isn't a network it looks after (`ownClients`, lib/clientPulseRules.ts). "Drafted for 0 clients (1 failed)"
    said nothing: `pulseNote` names who, `draftError` says what to do (a sign-in that ran out is a sign-in, not an error code).
227. **OneDrive's copies of the machines' own state files are swept, never merged.** When two machines write one file OneDrive keeps
    both, the second with the machine's name behind it: 68 of the 99 files in Agentic OS/Cluster were such copies.
    `sweepStateCopies` (lib/conflictCopies.ts; the master, hourly) removes a copy only when the name behind it is a machine
    this group knows or knew, the real file is there, the copy is over an hour old, and it is on the list of files that are
    rewritten anyway. What a person wrote (settings, people, environments, the front door, what was dismissed on the Board)
    is never on it; a copy of the device list that knows a device the real one doesn't (`losesDevice`), or of the backup's
    file with another choice in it (`otherChoice`), is kept.
228. **Health opens at once.** Opening it waited for a whole run when the last was over ten minutes old: 18 s on Legion7, 17 s on
    WINAI5. `healthSnapshot` now hands out the last report (up to 3 h old, this machine's own: `snapshotPlan`,
    lib/healthRules.ts) with `checking: true` and runs behind it; the page looks again in 6 s. Only a machine without a
    report waits. A Re-check pressed meanwhile FOLLOWS that run (`!freshRun` in `runHealthChecks`): the one behind the page
    reuses kept answers, and Re-check promises fresh ones. `openclaw --version` is kept 6 h (`keepGood`).
    - THE INBOX TOO. Its first look took 12 s on Raider18: it built a board of its own (about 9 s, every machine is asked) with
      a 4-second cache under a page that asks every 10. One board now serves the Board, the Inbox, the top bar and the
      Claude app's panel (lib/boardCache.ts, on globalThis; `boardPlan` says what is shown): the Inbox gets one up to 30 min
      old at once, says its age while a new one is made, and asks again in 3 s. What was just answered leaves the page at
      once and `?fresh=1` waits for a list made after it. Only alerts build their own (`rebuildBoard`): never from an old
      one. Don't call `buildBoard()` from a route.
229. **What is left for the owner is worked out, not remembered.** Asked for by hand on 22 and 24 Dec 2026, and out of date a day
    later. GET /api/setup-left (`agentRoute`: read on the agents' home, where the mailboxes, calendars and test accounts are)
    → lib/setupLeft.ts reads the facts, `setupItems` (lib/setupLeftRules.ts, pure, scripts/test-setup-left.mjs) turns them
    into lines: Settings → Left to set up, one line in the Inbox when something needs them NOW, and the Hub's answer to
    "what do you need from me?" (lib/talos.ts).
    - `undefined` = doesn't apply (module off, or the owner's own thing on a managed network): no line. `null` = couldn't be
      read: "couldn't be checked", never "to do".
    - "now" = begun and not finished, or alerts or safety depend on it. Everything else is "when you like".
    - "Not for me" is kept in the vault (Cluster/setup-skips.json). Something the owner decides against for a good reason
      (Autologon) says its price in the line itself.
    - A new thing to set up gets a line here, with a fact that closes it. Never a line that can't close by itself.
230. **A release says what it brought.** Releases install by themselves (rule 218), and "5 machines now run 16c15fb" was all the
    owner heard. `lib/whatsNew.ts` holds one line per change they can see, in plain words, newest first, each with its rule
    and a link; Fleet → Versions shows it, and "Update finished" names the first three not told yet
    (Cluster/whats-new-told.json: WHICH rules were told, because one can go live after a higher number; only from a machine that
    runs that commit, only in the owner's own network). The list goes by the day a change went live, then by rule. **Add the line
    in the same commit as the rule**; scripts/test-whats-new.mjs checks the order, the rule and the page. The repository is
    public: no names of customers, people or machines.
231. **Work follows its sources, and "yours" means yours to do.** On 26 Dec 2026 Work said 70 things were the owner's: 19 had
    left the document they came from, 5 were second copies of a renumbered step, two pull requests were merged, a dozen were
    called "optional" by their own document, and the morning digest counted the same documents again as "GitHub waiting on
    you: 61". `lib/workStepRules.ts` (pure, scripts/test-work-steps.mjs) decides; `applySources` is the only thing that
    merges a read into the list.
    - A step is known by its NAME (`stepKey`: no number, no explanation). An open one that comes back in new words keeps its
      assignee, notes and age. One the owner dismissed stays dismissed; one the owner marked done stays done when only its
      number changed, and is a new step when its words did.
    - A step that left its document stops counting at once and closes after 12 hours away (three days when the whole list
      emptied or the document itself is gone: probably a rename). **Never** one being worked on, handed to a machine by the
      owner, or kept (`kept`: the Keep button, or reopened). It closes with `closedBy: "source"`, opens again by itself when
      it is listed again, and is NEVER reported as work done (client pulse, reports, meetings: `reallyDone`'s meaning).
    - Absent means nothing when the list was cut off (`DocInfo.cut`) or couldn't be read.
    - `ownersShare`: now = the owner's, live, not optional; later = optional by the document's own word. Every count (digest,
      Board, LevelUp overview, All networks, Work) uses `isLive` / `ownersShare`; GitHub's count leaves the documents out.
    - Sources are read again every three hours, when Work is opened (at most every half hour) and on **Read the sources now**
      (`rereadSources`: no AI, unchanged documents skipped, Work home only), and the stored report is updated with it, so a
      later sync can't bring an old list back. A task's id comes from the item cut at 300 characters: never change that length;
      `full` carries the whole text for people and workers.

232. **A project is a real folder of the owner's, never a piece of a command.** Four of the eight project reports of
    2026-12-26 were about "projects" called `my-app; git status --short` and `update.log -Pattern`: each a Claude call, a
    Word file in Project outputs and a place in the owner's email. Two causes, both in how a session's folder is read out
    of what it ran (lib/projectNames.ts): `pathsIn` took everything after a drive letter up to a quote, and a folder with
    15 sub-folders counted as "a place projects live" even INSIDE a project, so Daedalus's own data folder was one.
    lib/folderRules.ts (pure, scripts/test-folder-rules.mjs, with the real names):
    - `pathsIn` stops at `;`, `&&`, a flag, a variable and, without quotes, at the first space (unless plain words carry
      the path on). `cleanFolder` / `tidyRow` mend what is already recorded: the parse cache (`inferWorkDir`) and every
      machine's session record as it is read (`readIndex`), because machines that are off or retired never rewrite theirs.
      Checked on 5,289 real records: the 11 broken ones changed, nothing else.
    - `notAProjectName` (a piece of a command, no name, Daedalus's jobs) is asked by project reports and project pages. A
      session started in this app's own data folder is one of its jobs, not a project.
    - A record carries `repo` ("owner/name"), read from the folder's .git files on the machine that HAS the folder
      (lib/folderRepo.ts, no process started), so two copies of one repository under different names are one project
      everywhere. A repository's shown name is the one most of its sessions use.
    - The schedule leaves out `leftOut` projects by itself: a test folder (`isTestProject`) and the vault's nightly backup
      repository. They can still be asked for, and Schedule names them.
    - A session belongs to every day it was open (`sessionInPeriod`); one that only spans the period is marked
      `openAcross`, is background for the writer, and never causes a report. A day with 58 commits had said "0 sessions".

233. **A long answer is made shorter by its shape, never cut at a character.** Whoever reads Daedalus for the owner (the
    Hub, Hermes, JARVIS, Talos on Telegram, the Claude connector) takes 20,000 to 60,000 characters at a time, and
    `trimResult` cut the JSON text wherever that fell. Measured 2026-12-26: Work is 338,000 characters, the GitHub report
    302,000, the community agent's records 100,000. So two of 31 repositories were seen, and a conversation always lost its
    END, its newest part. At least eight of the last 38 Hub questions ended in "I can't tell, it was cut off".
    lib/answerFitRules.ts (pure, no imports, scripts/test-answer-fit.mjs, incl. random shapes) does it for `talosGet`:
    - `fitAnswer`: every item of a list stays, the first ones with details (what is wrong, then unfinished, then newest
      first), the rest by name; what isn't shown is counted. A conversation keeps its opening and its newest messages,
      whole. The result starts with `_shortened`, which says in words what was done and how to get the rest.
    - `find=<words>` ("quotes" and days like "Dec 14" stay together) searches the WHOLE answer before anything is left
      out, so `found: 0` with "Nothing here has …, the whole answer was searched" is an answer. When nothing has all the
      words it gives the closest ("have 2 of the 3"). `part=2` reads on. A reader that can't ask again (the result of a
      change) isn't told how (`again: false`).
    - A word that no text of the answer says, but that is (part of) a field's name ("usedPercent", "resetsAt"), gives the items
      where that field holds something (`namesAsked`, 30 Dec 2026: "Nothing here has …" was untrue for them).
    - `find` / `part` are on op "get" of /api/talos, in a daedalus_read path (`splitAsk`), and arguments of the tools that
      can be long (`LONG`, front/connectorTools.mjs; `DOOR_LOOKUPS`, lib/frontDoorRules.ts: keep the two alike).
    - A conversation's search runs on the session's OWN machine over every message (GET /api/hub/conversation?find=,
      `foundMarkdown`); a vault digest holds only part of one, and a search there says so instead of "nothing".
    - Several reads for one question share the room (`fitAll`), so the last one is no longer dropped.
    - An agent asked about its records gets them whole-but-short AND the ones with the question's words (`askAgent`).
    A new reader of long data uses `fitAnswer`; never `slice` JSON for a model.

234. **Hermes gets an update's new tools without being restarted; when it must be restarted, Daedalus waits for a quiet
    moment.** Hermes starts the local door (rule 163) with its gateway and keeps it for weeks, so after rule 233's release
    Hermes on Legion7 still offered the old tools ("daedalus_work does not accept a find argument", 2026-12-26) until
    somebody pressed Restart Hermes. The owner asked for the restart to happen by itself; mostly none is needed:
    - scripts/daedalus-mcp.mjs is now only what Hermes starts and what carries the lines. The tools are
      scripts/daedalus-door.mjs, run in a WORKER (a worker has its own module cache, so a new one reads every file again).
      Every 30 s it compares the door's files (found by following the imports) with what it loaded. New files count only
      once Daedalus was started after them (data/running-build.json): an update's files arrive minutes before its server.
      Then a new worker takes over, calls under way finish in the old one, and `notifications/tools/list_changed` goes
      out when the tools differ; Hermes reads the list again by itself. Files that don't load leave the old tools working.
      Tests: scripts/test-door-reload.mjs. Checked with Hermes 0.23.6's own code in a throwaway HERMES_HOME: the new
      argument was there 0.5 s later, in the same process.
    - Nothing but answers may reach the program's stdout (a worker's own output is caught). Keep it small: a change to
      THAT file is the one thing that still needs a restart.
    - `lookAtTools` (lib/hermesGateway.ts; rules in hermesGatewayRules.ts, scripts/test-hermes-gateway.mjs): a few minutes
      after a start, hourly, and after any restart, is a door of the GATEWAY's (by parent processes, not a one-off `hermes
      chat`'s) older than the file? Then `toolsRestart` restarts Hermes with its own command, only when Hermes says it is
      idle and no conversation moved for ten minutes, an hour apart, three tries, never again for the same version once
      one worked. Windows only; elsewhere it isn't known and nothing is restarted. Health says it while it waits.
    - Ending the door's process instead is worse than it looks: Hermes notices a dead one only at the next call, which fails.
      Its `reload.mcp` leaves a server alone that still answers, so it doesn't bring new tools either.
235. **The master restarts its own OneDrive too, and asks another machine whether its files arrive.** Self-healing (rule
    173) returned at once while the master's own OneDrive was stopped, because a blind master can't judge the OTHERS, and
    nobody else heals the master: Legion7 stood still from 13:00 on 26 Dec 2026 until somebody looked (also 17 and 20-21
    Dec). lib/selfHeal.ts + lib/selfHealRules.ts (scripts/test-self-heal.mjs):
    - BLIND (`selfSyncStalled`: nothing arrives): `selfHealTick` handles this machine alone, by the ordinary rules (20 min,
      2 h apart, 3 a day, judged after 30 min). The others' checks wait (`onedriveVerdicts`' `only`); no catch-up updates.
    - UPLOADS ONLY (17 Dec: everything looked current on Legion7 while nothing left it): no machine can see that about
      itself. `seenBehind` reads /api/cluster of up to three others, the backup first, every 6 min (every pass while
      something is wrong), and `outsideVerdict` believes one only when a THIRD machine's fresh file proves that its own
      OneDrive works. With two machines nobody can tell whose fault an old file is, so nothing is done.
    - THE SELF-TEST restarted the OneDrive of five machines on 21 Dec for a note that Legion7 had never sent. When the
      note reached none of two or more machines, or the master is known to be behind (`masterBehind`), the steps carry
      `fix` = the master: one restart, there, and then the others are looked at again.
    - HEALTH on the master (`ownSync`, `ownSyncView`): a warning that says when it is or was restarted; a failure only once
      that didn't help, and it stays one until the files move, so no "healthy again" goes out between two tries.
      `told` on a check = the owner heard it from another duty: `alertTransitions` then sends only the recovery. The 2 AM
      backup makes OneDrive late for ~12 minutes; that used to be a message and a second one that all was well.
    - `restartOneDrive` never ends a client by force: one that doesn't close when asked is reported. OneDrive.exe is the
      part that syncs (it holds the connections and writes the SyncEngine logs); OneDrive.Sync.Service.exe has none and
      runs on through a restart, which is normal (checked on Raider18, 26.228).
236. **One press brings Claude Code, Codex and Hermes to one version everywhere; one machine proves it first.** On 26 Dec
    2026 the machines ran eleven different Claude Codes (2.1.209 to 2.1.357), Codex 0.144.1 to 0.177.4 and Hermes 0.23.6 to 1.0.6:
    each was updated by hand on its own machine. lib/toolLevel.ts + the pure lib/toolLevelRules.ts (scripts/test-tool-level.mjs);
    Settings → Models & settings → Claude & Codex. A run is ordinary "cli-update" setup jobs (rule 204), so a machine's
    own settings and the logs apply, and it names no version: every tool's own `update` installs the newest there is.
    - ORDER: per tool one machine first. The others follow when it has the new version, and for Claude Code when an
      unattended `claude -p` works with it too (`proveHeadless`, rule 78: all of Daedalus's own work is that call). "no" =
      the tool is HELD: the others keep theirs, and that machine alone goes first again next time (`again`), so a second
      press can't break the next one. "unknown" (signed out, at its limit) = another machine tries first. The master and
      the machine the Hub's Hermes runs on go last. One tool at a time per machine.
    - NEVER UNDER A RUNNING SESSION: a machine using the tool is asked again every 10 min, 12 h at most. Target
      "<tool>/level" makes that an ANSWER; a failed job would sit on the Board. It needs `controls` ≥ 3 in the machine's
      summary (rule 25); older ones get the plain target, or "hermes-update". A machine that is off is named and taken
      along when it is back in time; a tool Smart App Control blocked there is left alone.
    - ONE DRIVER: the machine where it was pressed follows it (vault Cluster/tool-level-run.json, `levelTick` in the
      scheduler's instance), saved BEFORE anything is sent: a restart loses a request, never sends it twice.
    - "Do this by itself every night" (Cluster/tool-level.json; 3-5 AM, the master, not while paused) is OFF until the
      owner switches it on; only a real change is told, after 8 AM.
    - A version that couldn't be read was remembered as "not found" for 6 h; now it is read again after 5 min (rule 2).
    - TESTING: never run a real `codex update`, `claude update`, `hermes update` or `npm -g` from a shell INSIDE the
      Claude app. Its %APPDATA% is private (rule 39): npm deletes the real start files and writes the new ones where only
      the app sees them, so the tool is gone for the server and the owner's terminal (Raider18's Codex, 26 Dec, put back
      from a normal terminal). Use stand-in programs, and refuse to start unless `where <tool>` gives the stand-in.
237. **An alert is said once, and only when it is true.** Read from the notification log (rule 113), not guessed: on 26 Dec
    2026 the owner had 51 messages by 5:24 PM; 28 were "Update finished" and several were wrong or needed nothing done.
    - ONE MESSAGE PER RELEASE: each network told its own end, so a release was two messages on the phone and two in
      Telegram. `tellEnd` (lib/rollout.ts) of the owner's network now asks the managed ones (`envFetch` /api/hub/updates,
      `netStands`) and waits up to NETS_WAIT_MS (15 min) for them: "6 machines now run X, and 4 at <network>". It writes
      down whom it spoke for (vault Cluster/updates-told.json), and `foldUpdates` (lib/netAlertRules.ts) drops that
      network's own "Update finished" when it is handed over; one that comes first is held while ours is coming, 20 min at
      most. Stuck, failed or "not everywhere" never waits and is never folded: `updateIn` knows only a good end.
    - HEALTH (`healthAlerts`, lib/healthAlertRules.ts): "healthy again" only at ok / info. Any level but "fail" used to
      count, so rule 235's own warning ("Daedalus restarts it at 5:35") was announced as OneDrive being well while it
      stood still. fail ↔ warn is one problem; a failure after 6 h as a warning (`eased`) is news again.
      What stands in the Inbox as a card of its own (`hasCard`: a Claude or Google sign-in that ran out) is told by that
      card alone: one sign-in rang at 9:41 PM as a card and at 9:42 as Health (2026-12-30).
    - SITE HEALTH (`mayPass`, `AGAIN_MS`): a page that answered 5xx or not at all is looked at again after 45 s and
      150 s, two at a time, before it counts; own links, files and forms once. A 404 is an answer: no second look. The
      front page must stay `pages[0]` (`issuesFrom` judges "didn't load" by it): the first version put a re-read front
      page last, and a site whose 500 page has links would have been called fine.
    - ONEDRIVE LATE (lib/talosNotify.ts): where self-healing looks after it, "start OneDrive there" is said only from
      SYNC_HEAL_MIN (120 min) and when self-healing itself said nothing.
    - SITE UPDATE DRAFTS (`sayDraft`): a waiting draft that only grew isn't announced again; one that is now held back,
      or a day later, is.
    Tests: scripts/test-health-alerts.mjs, test-update-all, test-net-alerts, test-site-health, test-talos, test-teams-updates.
    To judge an alert change, replay the log (vault Cluster/notify-log) and count what would have been sent.
238. **One morning message, written from what is true now.** Around 8 the owner got a digest of counts, a phone note and the
    brief written by a schedule ("Chief of Staff"), after an email report at 7. The written one was the worst informed:
    {{recent_notes}} was the first 1,200 characters of the eight notes SAVED last, and session notes are saved all day. It
    repeated a sign-in problem of 21 Dec on four mornings, reported one PC as two (label and computer name), and turned
    "Couldn't read the watchdog task" into "if it crashes nothing restarts it".
    - WHICH SCHEDULE: `isMorningBrief` (enabled, Telegram, daily / weekdays, "morning brief" in its title or prompt, from an
      hour before the digest's time to half an hour after). The owner's prompt is never changed, only what its variables
      hold: {{ops_digest}} = `standing` (what waits, real problems, what didn't finish), {{recent_notes}} = `workNotes` (the
      sessions gone on with since the last brief, each with the LAST thing it said, then its note, then the last brief).
    - ITS RESULT IS HANDED OVER, not sent: vault Cluster/morning.json `written`; status "in the morning message". The message
      and the phone's note wait for it (`waitForBrief`, 12 min at most, never for one that failed). Late = sent by itself.
      Run now always answers by itself. The Inbox's Brief shows it whole, to the owner only (brief.written).
    - A mission note keeps the prompt in the vault, so Work, LevelUp and agent items stay out of the writer's facts
      (`PRIVATE`; rule 44); the message lists them itself.
    - A CHECK THAT COULDN'T LOOK IS NO PROBLEM (`isUnknown`), nor is memory used by a Daedalus build; a computer name in a
      sentence becomes the owner's label (`byLabel`). Same for anything new that turns health into sentences.
    - The email report made within two hours before the message is a line of it (`inMorningMessage`), not an alert of its own.
    - WEEKLY schedules ({{recent_notes}}, lib/vault.ts recentNotesDigest) get the week's sessions by project, each project its
      share, then the notes people and agents wrote; what the app saves by itself is left out (`isWrittenNote`).
    - .md-body lists had lost their numbers and bullets to the CSS reset, in every reply in the app; they are back.
    Tests: scripts/test-morning.mjs. To judge a change, run the pure rules over the real session record (read only) and read
    what the writer would get.
239. **Every machine builds with webpack.** Turbopack's build took 17, 18, 41 and 48 GB on four machines in the middle of one
    release (26 Dec 2026, from Health's "Daedalus build"), and put Raider18 (63 GB) at 99% of its commit limit, which is what
    crashed it before (rule 31); its cache held 11 GB on disk. Webpack, run on Raider18 the way an update runs it (TURBOPACK=1
    and NODE_ENV=production in the environment): 47 s and 2.3 GB from nothing, 40 s and 2.6 GB after a release's changes,
    where the same evening's Turbopack builds there took 115-156 s. In its first real rollout (2f9ba31): 89 s and 4.5 GB on
    Raider18, 3.8 GB on Legion7 when Health looked; update builds of 1:07 to 3:10 where they had been 1:06 to 5:36; the
    build handed to a small machine (rule 124) 14 MB instead of 141. WINAI5 took 11:27, most likely (not proven) because coding sessions' tests held its
    processor at 100% and a build runs below normal priority (rule 120), so read Health's Processor line before blaming
    the build. scripts/lib/bundler.mjs `pickBundler`: webpack whatever
    the memory; MC_BUILD_BUNDLER=turbopack asks for the other by name. It is also what every test before a release uses
    (`next dev --webpack`, `next build --webpack`), so what is tested is what runs, on the web front too (same script).
    - CACHES: `cachePlan` clears the other bundler's cache and webpack's own past 3 GB (it grew 938 -> 955 MB over six
      releases); a machine that takes its build (rule 124) drops Turbopack's leftover in lib/buildShare.ts.
    - SERVER PARTS ARE NAMED BY CONTENT (next.config.ts `webpack`). An update builds in place under the running server
      (rule 90). Next names a webpack build's server chunks by number only and the next build reuses the numbers, so a part
      the old server hadn't loaded would come from the NEW version and run among the old ones, silently. With the content
      in the name it is "Cannot find module './chunks/…'", which `midUpdateError` knows. Don't take that setting out.
    - NODE'S OWN MODULES ARE IMPORTED AT THE TOP OF A FILE: `await import("stream")` gave an object without its classes in a
      webpack build (rule 124). scripts/test-bundler.mjs fails on a new one in lib, app or components.
    - Route handlers and the scheduler are still separate module instances (rule 1): checked in the built output, no module of
      ours is shared between them.
    To check a build for real: copy the working tree and .next (without cache) to a scratch folder with node_modules linked,
    start it with its own VAULT_DIR and USERPROFILE, MC_NO_PEER=1, MC_NO_PROCDUMP=1 and the fleet paused in that vault, and
    open every page and GET every route. Background duties can then run without touching the real machine.
240. **One machine builds a release, the others take it from there.** With webpack (rule 239) a build is 14 MB packed and
    seconds away, against 1 to 3 minutes and 3 to 5 GB of building it again on every machine; WINAI5, its processor full of
    the owner's sessions, took 11:27 (2026-12-26). `takesBuilds` (lib/buildShareRules.ts, tested): a machine of 24 GB or more
    takes one that is READY and never waits for one that is still building (`waits` false: it builds, as before); all its
    trying is capped at `QUICK_TAKE_MS` (5 min) and its own build has no time limit (`limit` in the check's answer; small
    machines keep rule 124's 45 minutes). It takes only where the fleet may change things (remoteReplies "edit"), because a
    build is code that then runs there. In a rollout (rule 128) the first machine finds nobody and builds; the rest are sent
    the update once it SERVES the version, so they all take a build that has proved it starts.
    - A BUILD WITH LOCAL CHANGES STAYS WHERE IT WAS MADE: `ownChanges(stamp)`, asked by the giver, by the taker before it picks
      one and again on what arrived (an older giver doesn't check). Folders that are never built (.claude, docs, front…)
      don't count: Raider18 and Area51 always show .claude/launch.json as changed.
    - WHO GOES FIRST: everyone waits on that machine, so `planRollout` takes the biggest with room: one at `BUSY_AT` (90%) only
      when every big one is, a small one only when there is no other (it can't give its build).
    - Webpack writes the build folder into the pages' manifests and page files (406 files), both halves of one lookup from the
      same build: labels, never opened. Checked: a build made in one folder, taken by the app's own code into another
      with a space in its name, gave the same answers on all 198 pages and addresses as one built on the spot.
    - The server that is RUNNING decides, so the update that brings this still builds everywhere; the one after takes.
241. **What the owner reads must stand on its own.** Looked at on 2026-12-27 the way the owner sees it: 36 of LSI Media's 52
    Done cards were "Update Daedalus" (all 28 of CommunityForce's), every reply showed "Sent into the open session, as if
    you had typed it there" as its answer, alerts read "Still waiting on you 1." or "Shall I build it?", and Health warned
    on every CommunityForce machine about a key that is right.
    - THE BOARD FOLDS FOR READING ONLY: `foldBoard` (lib/inboxRules.ts, the rule 224 list) runs in GET /api/board, never in
      `buildBoard`: the brief counts raw updates (`upkeep`) and push reads raw items. `folded` {updates, lines, looks} is said
      under Done. An item with `actions` is never folded: its Dismiss is for itself.
    - A REPLY IN AN OPEN WINDOW HAS AN ANSWER (`settleHanded`, lib/liveReplyRules.ts, scripts/test-live-reply.mjs; used by the
      Board and Flow through `settledReplies` in lib/board.ts): the end of the first turn that BEGAN after the hand-over
      (event ts - turnMs), so a turn already going is never taken for it. The stored job is untouched (rule 59 still
      settles it at once, and `rerunUnclaimed` still reads it). `live` stays on the machine that has the session, so other
      machines know such a reply by its first words: change that sentence in sessionActions.ts and `SENT` together. No Stop
      button on one: nothing here can stop a window. A waiting Stop event also carries `said`, how its reply began.
      WHERE THE TURN BEGAN must be known for that. Only the last 3 MB of a transcript are read when a turn ends, and a long turn (pictures,
      long outputs) is bigger: it had no length, so its message stayed "running" until the NEXT turn ended and then showed that one's answer,
      each Autopilot session stood twice on Flow, and the alert for a long run never came for the longest ones (2026-12-31). `linesBack`
      (lib/growingFile.ts) now reads on backwards to the owner's message, 0.8 s at worst here (a 1.2 GB file); lib/sessionLive.ts remembers it
      while the turn goes on (`sinceOf`). An Autopilot message goes only to a session that has finished, so the first turn that ends after it
      is its answer even when no start is known (an older machine). Test: scripts/test-long-turn.mjs, with the real files.
    - AN ASK FOR A PHONE (`telling`, lib/needsYouRules.ts): 163 of 394 real asks were under 75 characters. A short one gets
      the sentence before it, a choice the names on its list, one cut at a list number the first item. It changes the words
      only. Before touching it, compare old and new on real session endings (0 of 394 reasons changed). `clipAsk` cuts what
      stands BEFORE the closing question, never the question.
    - "I'll carry on as soon as they finish" is the session's own work (rule 214) when the sentence before says what is
      running; "as soon as it's done" alone stays an ask, because a miss costs more than a false alarm.
    - A NETWORK KEY IS JUDGED BY THE GROUP (`networkKeyNote`, lib/webFrontRules.ts): a warning only when machines with a
      heartbeat FILE in this vault are on and none is heard on the front. A machine heard only there may be another
      network's, so it proves nothing.
    - LINKS: rule 200's cards led to /health, which never was a page (Health is at the top of /command).
      scripts/test-links.mjs checks every link written in lib, components and app against the pages that exist.
242. **A question one word answers has that word as a button, and a tap answers only the question it stood under.** On 26 and
    27 Dec 2026 fifteen questions from sessions reached the owner's phone, most of them "Shall I commit and deploy it?"; each
    needed typing "yes" (on Raider18's own record: a yes 15 times out of 19, never a no). Eleven of the fifteen now have the
    buttons (not the two that cost money, a "did it arrive?", or a plan in several parts). `asksOwner` (lib/needsYouRules.ts) now
    marks such an ask `yesNo` and `tapAnswers` turns it into Yes / No, which travel as the event's `options` (rule 68): the
    Inbox, the Board, the Claude app's panel, and now also the WAITING row on the session's own page, where alerts lead.
    - ONLY WHEN A YES MEANS ONE THING (`plainYesNo`): it asks "may I" / "is that OK" / "do you want it", it is the only
      question near the end of the reply, holds no choice ("or", "which", a second question) and is shown whole. And never for
      what can't be taken back, costs money, reaches other people or switches something off (`HEAVY`): that answer is typed.
      A miss costs a few keystrokes, a wrong yes costs more, so leave doubtful ones out. What counts as an ask did not
      change (0 of 3,870 real endings); before touching the rule, look at the questions it picks from real endings.
    - TOO LATE IS NOT SENT: a message left for a busy window is typed in when that turn ENDS. Answered at the PC and tapped on
      the phone, "Yes" would have landed on the NEXT question; rule 68's choices had the same hole. A one-tap answer (and a
      typed one of 40 characters or fewer from the Inbox) carries `answers`, the time its question was asked, and
      `sessionMovedOn` (lib/sessionInbox.ts, over the pure `movedOn` in lib/liveReplyRules.ts) reads the end of the
      transcript on the session's own machine: at the tap (the owner is told there and then), before it is run or handed
      over, and once more when the window asks for its messages. Any later message or reply means not sent, said as `TOO_LATE`.
    - ONE QUESTION, ONE ANSWER (`answeredAlready`): the transcript shows an answer only once the window has typed it in, so
      taps on a phone and a tablet within those seconds would both have gone in, the second onto the next question. It is
      judged inside the job store's lock on the session's machine, by the question's time, not by clocks; an answer that
      failed can be given again. A new way to answer a question in one tap must send `answers`.
    - THE TAP IS THE OWNER'S: Hermes's local door makes ordinary replies without asking (rule 163), so `routineAllows`
      refuses a reply that carries `answers`.
243. **The owner's mail rules are matched by code, in the owner's order, and hold back only what would hurt.** The owner asked
    (2026-12-27) to "set/manage/adjust rules for what happens to emails based on recipient, subject, keywords, etc."; until
    then a rule knew one sender. lib/mailFilterRules.ts (pure, client-safe, scripts/test-mail-filters.mjs) + the Rules tab
    (components/hub/MailRulesTab.tsx) + `putRule` / `tryRule` / `runRule` in lib/mailAgent.ts.
    - A RULE: from, to, subject, words (subject + body), not, some mailboxes or all (`accounts`) → file | trash | leave, plus read, tell,
      security. Every filled field must fit; inside one, any term. A term starts where a word starts ("bill" finds
      Billing, never handbill), "in quotes" it is the whole word; a bare domain is everyone there. `to` is To, Cc AND the
      delivered-to headers, so an alias counts. No model decides: the classifier still sees 900 characters and never the
      rules, and no mail can talk its way past one.
    - THE FIRST RULE THAT FITS, top down, is the only one used. New ones go on top; Always / Never from a suggestion
      replace that sender's own rule or go last, so a tap never outranks a rule the owner wrote.
    - ORDER IN `runMail`: invites, incident alerts, classification, follow-ups and spend, the important alert, THEN the
      rule (on a trial mailbox too, never asked), then the policy. So a rule may file important mail (new: the owner asked
      for it by name, and is still told), but Trash never takes it. "Important" is `alertFor`'s: a stranger who writes
      URGENT doesn't dodge a Trash rule. `ruleOutcome` also keeps back Never touch, Always important, and codes / security
      mail (unless the rule's own tick says so); each is a "Left in the inbox" row with the reason, never silence.
    - TRY and USE read up to 300 messages per mailbox over 1-90 days without a model (`looksSecurity` stands in for the
      classifier); Use runs in the background (data/mail-rule-run.json) and never beside a pass. Nothing a rule does
      forwards, answers or deletes for good, and everything it moves has Put back (a put-back message is skipped for good).
    - A rule saved before this ({sender, action, folder}) is read as a new one with a STABLE id (`idOf`), or Edit and Remove
      would miss it. Make a rule from an email offers `subjectCore` (the words that come back, not "Invoice 2041").
    - FOUND ON THE WAY: a pass kept its copy of the state for minutes and wrote it whole at the end, so a Yes tapped
      meanwhile came undone. `saveState` now merges three ways (`mergeSaved`: base, mine, on disk) behind one lock on
      globalThis (`__mcMail`). And `searchMessageId` stripped every letter r from a Message-ID, and `(\Deleted)` went out
      as `(Deleted)`: Put back on Gmail / Apple had leaned on the UID alone, and a server without MOVE kept a copy.
      To test the agent end to end, fake the servers (tls and fetch), never a real mailbox.
    - MANY MAILBOXES (the owner, the same day: several Gmail, Hotmail and Office 365 accounts). Any number of each, told apart
      by address. `putAccount`: an address that is connected already stays the SAME mailbox (id, name, trust, where it had
      read to) and only gets the new sign-in; before, signing in again made a new one on trial, and a rule for one mailbox
      would have lost it. New ids are a hash of the address, so they outlive a disconnect. Microsoft's page may sign in the
      account it already knows: `finishMicrosoft` says which one it was and never renames it. Every change to the list goes
      through `changeAccounts` (one at a time: a token is renewed while another mailbox is added).
    - INSIDE THE INBOX (asked the same day): "Inbox/Clients" is a folder in the inbox, in rules and in the sorting folders.
      Microsoft by its well-known name `inbox` (a German mailbox calls it Posteingang), never by display name. Gmail as the
      label INBOX/Clients, or beside the inbox when the server REFUSES (`refused`, not a timeout). iCloud always beside it:
      its server keeps none there. The activity row and Put back use the folder it really went to. Folder ids are kept 10
      minutes: a folder deleted in Outlook keeps its id in Deleted Items, and mail would follow it.
244. **Nothing in the owner's mail is tidied away silently, skipped, or answered one by one.** (2026-12-27, before the owner
    connects several mailboxes.) Found in the live record: four notices that an export or a check had FAILED were filed
    into Daedalus/Notices without a word, and two of the owner's taps ended in "Microsoft Graph 404", one of them an Always.
    - FAILED: the classifier marks an automated message that something of the owner's own broke (`failed` + `why`; never
      for bulk, a cold pitch or a code). No list of subject words: "0 errors" and "is UP again" have the same ones.
      `lookFor` (lib/mailRules.ts) keeps it in the inbox and lists it under "May need a look" with two other kinds: important mail
      from a stranger (`unknown`; until now it neither rang NOR stayed) and mail Claude gave no answer about
      (`unsorted`). It never rings (`told` on the Board items); **Tell me next time** puts the sender on `tellFailed`, whose
      failure notices ring like important mail. Older than `LOOK_FRESH` (3 days) it is filed by its kind. The owner's own
      rule still comes first. `dropGone` takes questions and looks off the lists once the owner moved or deleted the mail,
      and follows one that came back under a new id (into `seen` too, or the same pass asks twice).
    - NOTHING IS PASSED OVER: `readPart` reads oldest first, 120 at a time and two parts a pass, from ten minutes before where it
      stopped; it used to take the newest 120 and move on. State is saved after every batch. IMAP's SINCE goes by the day,
      so there the mark stays put until the last part is read and `seen` does the rest. `sortAll` asks again for what an answer left
      out (20, 5, 1); no readable answer at all is Claude's trouble, retried by the next passes and listed after the third. A limit throws
      before anything is marked as read.
    - A MOVE IS ONLY SAID WHEN IT HAPPENED: an IMAP MOVE of a UID that is gone answers OK, so `stillHere` checks UID AND
      Message-ID first; Graph's 404 is the message's or the folder's (`graphMove` tells them apart and makes a deleted
      folder again). Gone mail settles its question. Always saves its rule BEFORE it moves anything. Mail the owner
      drags back to the inbox counts as Put back. 429, and 503 with Retry-After, are waited out (`retryAfter`); a bare 503 / 504
      only for a read, or a move could be done twice.
    - IMAP NAMES go out in modified UTF-7 (`toImapName`): "Receipts & Paid" is "Receipts &- Paid" there, and a strict server
      refuses the plain one. Trash is the folder flagged \Trash (`trashAmong`; Gmail's is "Bin" in some countries).
    - NOT BEING READ: `errorSince` on the mailbox. `mailTroubles`: a refused sign-in at once, a server that doesn't answer after 2 h, Claude's
      own trouble after 8 h. Told once (`tellTrouble`, quiet hours), then on the page, the Board, the report and Left to set up.
    - ONE QUESTION FOR MANY: `groupPending` (mailbox + step + folder, from three) and `decideMany` (≤ 100: one connection and one
      MOVE per folder). A new mailbox on trial used to list over a hundred questions, each with its own request.
    Tests: scripts/test-mail.mjs, scripts/test-agent-waiting.mjs. The agent itself was run against imitated servers that refuse
    what real ones refuse (an unencoded "&", a UID that is gone); the wording of `failed` against the real model.
245. **A suggested mail rule is counted, not guessed, says what it was counted from, and does nothing until the owner takes it.**
    (2026-12-27, the next enhancement; from the live record: a rule for the owner's own address filed every note to
    themselves, though all it had ever been meant for was the project reports.) lib/mailHabitRules.ts (pure,
    client-safe, scripts/test-mail-habits.mjs) decides, lib/mailHabits.ts reads the mailboxes, components/hub/
    MailSuggestions.tsx shows them above the rules on the Rules tab.
    - WHAT IT READS: headers only (sender, recipients, subject, date, read or not, folder) of the last 180 days in every folder,
      once a week per mailbox (`habitsTick`, on the agents' home, held by the fleet pause; **Look again** does it now). No text,
      no model, nothing moved or marked as read. data/mail-habits.json keeps the suggestions, never the list of mail.
      One mailbox that fails keeps its error and its last list; the others go on.
    - NOT ITS OWN WORK: mail the agent moved (by Message-ID in the activity list) and the folders it sorts into are left out, or it
      would suggest its own habits back. A mailbox's own server-side rules can't be told from the owner's hand; the page says so.
      Outlook's Clutter and Conversation History CAN be told (well-known names, in any language, with what is inside them) and
      are left out: on the first real mailbox (752884b: 4,449 emails, 3 min) 9 of the 40 shown were Outlook's own sorting.
      `COUNTING` in lib/mailHabits.ts: raise it when the counting changes, and every list is made anew at once (since rule 246:
      before, the six hours between two tries held that back too, though the last look had worked).
    - A HABIT (`fromFolders`): at least 4 emails and 80% of that sender's, two of the newest three, the last one within 120
      days; mail under 3 days old in the inbox isn't sorted yet and doesn't count. Candidates are a sender, a sender with
      a subject (`subjectCore`), a whole company, or an alias of the owner's; the one that covers most wins, then what is
      left. One for several people must be right for each of them. Never a company rule for webmail (`SHARED_DOMAINS`), never
      everything from the owner's own address. Trash: 5 deleted, 90% of that sender's, four in five of them UNOPENED, compared only over the time that mailbox's
      Trash still covers, never for someone the owner writes to, a security mail or anything like a receipt; with a warning for a website's own voice
      (wordpress@…, or the owner's own domain): hundreds deleted unread may still hold a form somebody filled in.
    - FROM THE ANSWERS (`fromAnswers`, worked out on each read): three times Yes and never No = always; two put back or three
      No = keep it in the inbox (`State.noes`; before, a plain No left no trace). A question asked only because the
      mailbox is on trial proves nothing (`trial`).
    - ABOUT A RULE THEY HAVE: `narrow` (the owner's own address, all of it one kind of mail) and `off` (a third of what it moved
      was put back). Those change the rule where it stands; a new one goes LAST, because it was worked out for mail no rule takes.
    - `stillOpen` on every read: turned down (the id leaves the mailbox out, so it holds for all of them; **Bring back** undoes it),
      covered by a rule made since, or a sender now protected: gone. A rule that is switched OFF counts as covered: the
      owner had it and decided against it.
    - FOUND ON THE WAY: `writeJson` in the mail agent renamed once, and Windows refuses that for a moment while a virus scan has
      the file open. The pass then died after moving mail and before saying so: no row, no Put back. It uses `replaceFile`
      (lib/safeWrite.ts) now. Two of six runs of the older kit side by side failed before, none of twelve after: run a kit
      several times at once before calling a failure a fluke.
246. **Suggestions for one place are one list and one rule, and nobody agrees to a sender they haven't seen.** (2026-12-27, the
    next enhancement; the first real list had 39 suggestions, 22 of them senders deleted unopened and 13 more for two folders,
    each with its own button.)
    - ONE LIST PER PLACE: `together` (lib/mailHabitRules.ts, pure) groups the trash / file suggestions that look at nothing but
      the sender by action and folder, from two of them. `howMany` counts a group once (the tab, the panel, the daily report).
      Changes to a rule the owner has come first and are never behind Show more.
    - SEEN BEFORE PRESSED: the list must be open before there is a button. Ticked: what was there when it opened, without a `note`
      (their own website's notices, people they write with); what comes in while it is open is not ticked. The server takes
      only ids that are suggested at that moment (`takeMany`) and says how many were not any more.
    - ONE RULE: `withMany` makes one rule per place and set of mailboxes, at the end of the list, named "Deleted without opening" or
      "Filed in <folder>", and lets the next ones join it. A rule the owner renamed, switched off or gave any other condition is
      theirs: nothing is added to it. Names are never the same twice, because the activity list and `fromAnswers` know a
      rule by its label. `MAX_TERMS` (40) a rule, then a second one; a 41st typed by hand is refused in words (it used to
      be dropped in silence), while a saved rule that is too long is cut, not lost (`cleanRule(v, saved)`).
    - ONE OF MANY IS WRONG, NOT THE RULE: `drop` takes a sender whose mail was put back (two, and half of theirs) out of a rule for
      several; `off` needs more than one such sender. A sender on Never touch no longer counts against a rule. A
      sender put back twice is not offered to be moved again (`notPutBack`), or the next look would undo what they just did.
    - CODES: in a pass only the classifier said what a sign-in code was, while Use on inbox went by the subject; a rule now goes by
      both, so one wrong guess can't put a code in Trash.
247. **What goes out in the owner's name is read whole where the Yes is, and a No is an answer too.** (2026-12-28, the next
    enhancement. Five updates waited in the Inbox, each card with a title and a link to a long page; three other kinds of
    card had "Email it" / "Send" on them, which sent words to other people from a line that showed only the subject.)
    - A CARD FOR WORDS NAMES ITS DRAFT: `draft` = "update:<run>" | "pulse:<id>" | "meeting:<key>" | "watch:<change>" |
      "note:<incident>" on the waiting item (lib/agentWaitingRules.ts, lib/incidentRules.ts). Such a card has ONE way on,
      **Read and answer** (`hrefLabel`), and never a button that sends. A new agent that drafts words for other people:
      a builder in lib/draftRules.ts, a case in `localDraft`, its calls in `DRAFT_PATHS`, and `draft` on its item.
    - ONE SHAPE, ONE CARD: GET /api/agent-waiting?draft=<ref> (lib/drafts.ts, owner only; another machine asks the
      agents' home over the LAN and `cleanDraft` checks what comes back) → a `DraftView`: who it goes to, what was asked,
      the changes covered, every word (posts as Teams and the forums draw them), what holds it back, and the three calls
      of the draft's OWN page. components/hub/DraftCard.tsx draws it in the Inbox: Yes stands UNDER the text and wakes
      0.9 s after the text appeared. The Board, the Claude app panel and a phone alert link to it (/inbox?draft=; a
      link over 200 characters becomes /inbox). A draft being read stays on the page while the list moves on.
    - THE YES IS FOR THE WORDS SHOWN: every send carries `hash` (`draftHash`) or the words themselves; changed since =
      409, nothing sent. `sendOnce`: one send of a draft at a time, so a double tap (or phone and PC) sends once.
    - A NO SAYS WHAT HAPPENS TO THE CHANGES (updates): "Already posted" and "Not worth a post" → decline {skip: true},
      `coveredTo` moves on and the changes don't come back; "Not now" keeps them for the next draft, which comes with NEWER work
      only (`autoDue`: the owner's No with `until` at or past the newest commit counts as looked at). Before, a No only
      closed the draft: three changes declined on 22 December as already posted were drafted again on the 23rd and
      posted a second time on the 24th.
    - SAY WHAT HAPPENED: a watcher email that failed used to answer "Sent from your mailbox." and was closed. It stays
      waiting with its `error`, and the call fails (502). The alert of a watch that sends by itself says it was sent
      (or that it couldn't be), not that it waits. A confirmation stays in sight (sticky; a good one goes after 12 s).
    - COLOURS: a CSS name that doesn't exist fails in silence (`var(--line)`, `var(--ink-dim)`: black borders on six
      panels). The names are `var(--color-line)`, `var(--color-ink)`, `-dim`, `-faint`.
    Tests: scripts/test-drafts.mjs (14); test-agent-waiting, test-incidents and test-teams-updates cover the cards and the No.
    Not verified here: a real send (tried with the real stores and a stand-in mailbox only).

248. **A session works where it lives now, not where it began.** (2026-12-28: the owner sent LevelUp work to a session on
    the main machine and it failed within a second: "The folder ...scratch-2026-12-20-... doesn't exist". The session had
    begun in one of the Claude app's throwaway folders on 19 December and moved to the project's folder 13 minutes later.
    The app then moves the transcript to the new folder's place under ~/.claude/projects and removes the empty scratch
    folder, but the file's first lines go on naming it, and `parseClaude` kept the FIRST `cwd` it saw.)
    - `livesIn(dir, seen, home)` (lib/folderRules.ts, pure): of the folders a transcript names, the one its own place
      belongs to; else the home folder when it lives there (a session brought from another PC); else the first, as before.
      A `cd` inside a session never moves it: its place doesn't change. `encodeProjectDir` / `isProjectDirOf` are the one
      way to compare a folder with its name under ~/.claude/projects (a name over 200 characters is cut and hashed).
    - The parse cache is not thrown away for this: `movedSince` reads once more only the files whose place doesn't match
      the folder on record (`lives: true` marks the ones read since). On the machine it was tried on, 57 of 263 sessions
      got their right folder and no session changed project.
    - A reply whose folder isn't there when it runs (`inItsFolder`, lib/sessionActions.ts) looks the session up again and
      goes on where it lives now or, for a throwaway folder only, in the project it worked on (`folderToContinueIn`,
      lib/projectNames.ts). A REAL folder that is gone is said, never replaced by a guess.
    - Claude Code finds a session by its id from any folder (checked with 2.1.332): the folder decides where it works, so
      a wrong one that exists is worse than a missing one.
    Tests: scripts/test-folder-rules.mjs. The whole path was run with a stand-in Claude in a made-up home folder, the old
    code beside the new. Not verified here: the owner's own session on the main machine.

249. **What the owner asks for isn't lost when it runs out or fails.** (2026-12-28: one LevelUp request was lost twice in a
    morning. The reply that failed offered only Dismiss. The card made for it ran out after ten minutes and was gone;
    cards that were answered in those days had taken up to 7.8 of them. Its text stopped at "From a...", so what a yes would
    send could not be read. And the failed request still stood under Didn't finish after the same words ran.)
    lib/cardRules.ts (pure, client-safe) holds all of it.
    - A yes RELAYED from somewhere else (Telegram, JARVIS, the Claude app's panel) counts for `YES_MS` = 10 minutes: what
      it answers must be fresh. After that the card is `late` (`cardStands`) and only a press on the card itself, on a
      page that shows what it does, runs it: **Do it now** (`late: true`, refused with 403 for a program on the machine;
      the connector can't confirm at all). A message, a new session or a local task waits a day; any other change an hour,
      because the world moves on (`pressUntil`).
    - A card is worded from what will REALLY be sent (`cardView`), never from the summary an AI wrote for it: the session
      by its name (`TalosCard.about`, looked up when the card is made), its machine, whether it may change files (and that
      a session open in a window follows that window's own setting instead, rule 59), and the message itself. Other changes keep the summary and show "Exactly what it sends", folded.
    - The same request again closes the older card (`sameCard`), and a card or a failed request whose words went out later
      leaves the list (`askedSince`, `askedAgain`). `sameAsk` compares the first 400 characters: two of the fleet's own
      prompts may share their first lines. A bare "yes" is the same only in the same session.
    - A failed reply, new session or local task has **Try again** (POST /api/hub/sessions {action:"again", id}): exactly
      what was asked, to the same session, with the same permissions (`againBody` lists what is left out: runs, teams,
      Work tasks, attachments, anything another machine asked for). `againAs` is claimed first, so a double tap sends once,
      and given back when it couldn't start. **Change it first** opens the session with the words in its box (only when
      they fit whole: `PREFILL_MAX`). "Nothing was changed" is said only when that is known (`nothingDone`).
    - Owner only: `again` (OWNER_ACTIONS), and the words themselves (`boardFor`). "Dismiss all" leaves late cards alone.
    Tests: scripts/test-cards.mjs. The whole path was run with made-up sessions and a stand-in Claude. Not verified here:
    a card confirmed late on another machine.

250. **"Yes, and keep going" is the owner's own message, never Daedalus answering for them.** (2026-12-28: four sessions had
    asked 95 "Shall I ...?" questions and practically never got a no; the answers took about 210 hours together, most of
    it overnight. Twice the owner had typed the cure themselves: "keep going without needing interaction from me".)
    lib/keepGoingRules.ts (pure, client-safe, no imports) holds the words and everything that recognises them.
    - Under a session's question (Inbox, and the WAITING row on its page: components/hub/KeepGoing.tsx) and beside the reply
      box: **On its PC** (build, test, fix, commit; nothing is pushed or published) or **Live too** (each step live once its
      checks pass, one at a time, looking at the result). Off unless the session was told so before. What is picked is
      added under the owner's answer (`withGoing`), can be read before it is sent, and is never added to a no.
    - The words themselves say what it still stops for: money, other people, deleting, a sign-in, key or safety setting, a
      choice only the owner can make, and the end of the agreed steps. They GIVE no access: an open window keeps its own
      permission mode (rule 59); a closed Claude or GLM session gets `permit: "auto"`, because going on takes tests and
      commits, and falls back to file edits on a machine that allows no commands (`acceptRequestInner`).
    - "Live too" is the owner's (rule 82's reasoning): a member's request with those words is refused (403), not only hidden.
    - `goingOf` reads the LEAD at the start of a line in the owner's messages, so a quote isn't an order, and
      `claudeTurnStats` skips a compaction's summary, which repeats them. The event and the Board item carry `going`, so the
      next question says "You told it to keep going (live too) 3h ago. It stopped for this."; **ask me before each step**
      takes it back. Change a LEAD and older threads are no longer recognised: add a new one beside it instead.
    - HOW IT ENDS MATTERS. The first words asked for "what waits for me" at the end: a real Claude answered with a list, and
      rule 68 took a session that had stopped for the owner for a finished one. The words now ask for one plain question as
      the very last line, or "Nothing waits for you." And from a session that was told to go on, "Do you want me to push
      it?" is a wait, not an offer (`asksOwner(reply, goesOn)`; an "also" is still an offer).
    - Lists show it short (`shortGoing`: "Yes (and keep going, live too)"); the thread folds the words.
    Tests: scripts/test-keep-going.mjs. The whole path ran with made-up sessions and a stand-in Claude; five small runs of a
    real Claude in throwaway folders did the agreed steps, pushed only when told "live too", and never took the step that
    emails customers: where the plan had one, they stopped and asked. Not verified here: a long real session, and another machine's.

251. **An alert says what it is about, and rings once for one question.** (2026-12-28: 110 phone alerts in 2.2 days. 16 from
    the managed network said only "Something there waits for you"; one session nobody had written to rang three times in
    eleven minutes, because each background job that ended made it repeat its question.)
    - `freshWaiting` (lib/inboxRules.ts) remembers what each session was last told about (`told:<session>|<kind>`): the same
      session with the same kind of question, the owner not having written since (`wroteAt` = the event's time minus its
      turn), is silent for `AGAIN_MS` = 1 hour, then told again if it still stands. Another kind of question always rings,
      and so does one whose `wroteAt` isn't known. The Board and the Inbox show it at once either way.
    - A managed network's alert says what KIND of thing waits (`waitKind`, lib/netAlertRules.ts): "A session there needs your
      go-ahead", "An AI there asks your permission". Fixed words chosen from its own list: never a title or text from there
      (rule 216).
    - Fewer false waits (`asksOwner`, rule 68): 'When you want the next one, say "go ahead"' offers NEW work (`NEW_WORK`);
      "0 things waiting on you" and what stands in quotation marks are counts and other people's words. And 'Say "push the
      release now" when you want this live' is a Suggested next with exactly those words (`SAY_WORDS`), told as an order only.
    - Compared old with new on 3,915 real endings before it went in: 10 changed, each read and right. Do that again before
      touching these rules.
    Tests: scripts/test-needs-you.mjs, scripts/test-inbox.mjs, scripts/test-net-alerts.mjs. Not verified here: a real phone.

252. **A box on a screen can be named, whoever's it is.** (2026-12-28: the owner sent a picture of an empty box that kept coming
    up on Legion7. The recorder of rule 89 said "6 ordinary app windows did, which is normal": it described only terminals and
    message boxes, and left out whatever was on screen before it began or was the same window hidden and shown again.)
    - A BOX (`Box()` in scripts/window-watch.ps1): a visible window with no title bar that is topmost, a tool window or has no
      title; not see-through to clicks, not filling the screen, not parked off it. Windows calls a window "visible" that nobody
      can see: `Unseen` leaves out cloaked ones and layered ones with alpha 0 (NVIDIA's overlay).
    - NOW: `-Look` (1-2 s) → `lookNow` (lib/windowWatch.ts) → GET /api/window-watch?look=1[&host=|&all=1], GET /peer/window-look.
      It is a GET, so the Hub, Talos and the Claude connector answer "what is this box on X?" without a confirm card; the
      owner's alone, like the recordings. One script at a time, nothing kept. An older machine answers 404 and says so.
    - RECORDED: `popups`, one line per program and kind of window: how often it showed, the longest it stayed, there from the
      start / still there. Gone for under 0.7 s is the same appearance. Some programs put a new number in every window's class.
    - `own` = it belongs to the app in front (its menus and panels). It never makes a recording "found", but it is always
      listed, last: an app's empty panel may be exactly what the owner asks about.
    - Names, sizes and places only, never what is in a window: no screenshots, no window text (a test keeps those calls out).
      So the app can't see that a box is EMPTY; it says "with no title".
    - `KNOWN` explains a window only when it was really seen: on Raider18 Norton's notification window (NortonUI.exe,
      class GeniumToaster) stood in the lower right corner with nothing in it. DON'T name another machine's box from this one:
      the first answer to the owner said "Norton" for Legion7 too, and its picture (upper left, see-through) said otherwise.
    Tests: scripts/test-window-watch.mjs, scripts/test-hub.mjs. Tried on Raider18 with the real Norton box and a stand-in box
    shown twice. Not verified here: another machine.
253. **A mail folder is picked from all there are.** (2026-12-28: the owner chose "Move it to a folder in the Inbox", typed a
    name, and the drop-down stayed empty.) Two causes. The field was an `<input list>`: the browser shows no arrow and hides every
    folder that doesn't match what stands in it, so an unknown name reads as "you have no folders". And the list was cut
    without a word: 200 folders a level, 300 a mailbox, 600 in all, names with an unusual sign left out (rule 14 again).
    - `components/hub/FolderPicker.tsx` + the pure `lib/mailFolderRules.ts`: ▾ shows the whole list whatever is typed; typing
      narrows it; a name that isn't there is offered as "+ New folder", and the field says where it will be made. A folder on the
      other side of the Inbox is offered too. "Clients" and "Inbox/Clients" are two places: one never stands for the other.
      Used by the rule form, Mailboxes & settings → Folders, and "Another folder…". Don't use `<datalist>` to choose from a list.
    - `mailFolders` (lib/mailAgent.ts) answers per mailbox: { boxes: [{ id, label, folders, odd }], extra } (extra = the ones
      Daedalus files into, which may not exist yet). `odd` = names a path can't hold ("/", quotes, * %): said, never dropped.
      Read at most every 10 minutes per mailbox; "Read them again" (`fresh`) reads now. A page on an older home gets one list.
    - `foldersBelow` (lib/mailGraph.ts) follows Microsoft's next pages. `folderId` had the same limit of 200: mail for the 201st
      folder failed, because making a folder that exists is refused. At most three reads at once (Microsoft allows four).
    - "Another folder…" on a waiting email or a group: `decidePending(…, folder)` / `decideMany(…, folder)`. It works on a COPY of
      the question, so a move that fails keeps what was asked first. With "From now on" the rule is for the picked folder. The
      page shows the button only when the view says `otherFolder`: an older home would ignore the folder and file it where it
      had suggested (rule 25).
    Tests: scripts/test-mail-folders.mjs (incl. a stand-in Microsoft server with 450 folders in one place). Tried end to end
    against stand-in mail servers, never on a real mailbox.
254. **Background git never asks anyone, and the repository says whether tonight's copy is made.** (2026-12-28, found while
    looking for an empty box: eight Git Credential Manager windows open on one machine, and 24 vault backups in one night
    from another.)
    - `credential.helper` is a LIST: `["credential.helper", ""]` followed by `--replace-all` left only our helper in the
      repository's settings, so git asked the PC's own helper (`manager`) first, and that one opens a sign-in window. Now
      `--unset-all`, then an empty entry (it drops everything set outside), then ours. Every git the app runs in the
      background that talks to GitHub has GIT_TERMINAL_PROMPT=0 and GCM_INTERACTIVE=never: it fails with words instead. A
      new one must have both.
    - Whether the night's copy exists was read from Cluster/vault-backup.json. That is a synced file: a machine whose try
      failed wrote back what IT had read, an older `lastAt`, and the others copied again every half hour. The scheduled copy
      now fetches first and asks the repository (`copySince`, lib/vaultBackupRules.ts): made since the hour = no copy, and the
      note is put right. "Back up now" always copies. Harm done: extra commits, nothing lost.
    - A stored report from an older version is read through `storedWatch` (lib/windowWatchRules.ts), which fills in lists that
      version didn't have. Rule 252 added `popups`, and Fleet → Windows popping up? said "a.popups is not iterable" for every
      machine whose last recording was older. Anything read from data/ may be from an older version: test with one.
    Tests: scripts/test-vault-backup.mjs, scripts/test-window-watch.mjs. Tried end to end with a stand-in repository and a
    stand-in for the PC's own helper. Not proven: that the eight windows came from the backup (they fit in time and place).
255. **A draft is changed by saying what should change, and words the owner changed are never swapped for newer ones.**
    (2026-12-28, the next step after rule 247: on a phone nobody edits forty lines, so a draft that needed one thing out got a
    No, or went out as it was.)
    - "Change it" on the Inbox's draft card asks "What should change?" (`SayChange`, components/hub/DraftCard.tsx; the old
      editor is "Edit it myself"). POST /api/agent-waiting {action:"rewrite", draft, say, always?} is the owner's alone and
      runs on the agents' home (lib/draftRewrite.ts). It answers at once and works on: a phone goes to sleep, and the web
      front gives up after 150 s. The card asks how it goes every 3 s (`rewrite` on the DraftView); while it goes, Yes is
      refused. A `going` of another process is "cut off", never "still going".
    - The writer (Claude, tools off, the model of that draft's own job) gets the owner's words as the only instruction; the
      draft and the facts it was made from (`sourceOf`: read again, commits with their bodies, notes, the page's change) are
      fenced data. It changes what was asked and nothing else, and what nobody knows it names in `missing` instead of
      inventing it. The new words are saved through the draft's OWN edit, so its limits and checks hold (an update that names
      someone it shouldn't is held as before; tried once more by itself first). A draft changed by hand meanwhile wins, and
      the card says so. The words before are kept (10 back) and can be put back while the new ones are the ones shown.
    - "From now on" keeps the owner's words as a WISH for that kind of draft (`wish.key`: update:<stream>, question:<stream>,
      pulse:<client>, meeting, watch:<watch>, note:<app>; 8 a kind, the oldest goes). Every writer's prompt gets them
      (`wishesFor`) under its own rules, never above them. They are listed, with Remove, on the card and on the draft's page
      (`StandingWishes`). A new kind of draft needs a case in `sourceOf` and `saveWords`, a `wish`, and `wishesFor` in its prompt.
    - An `edited` update that waits is never replaced: `autoDue` and `watchStep` answer "keep", the draft gets `newerAt` and says
      that more work landed, and the newer work comes in the next update. Writing the newer one takes a minute, so
      `settleTwo` decides afterwards which of the two steps back (`olderStays`). BOTH ways in go through it: the stream's own
      quiet-time drafts and "Draft when a session finishes" (the second was missed at first).
    - data/draft-rewrites.json quotes drafts: it stays on the home, never the vault. Four draft stores (pulse, meetings, web watch,
      incidents) renamed their file into place without a retry: Windows refuses that while anything reads the file, which a card
      asking every 3 s makes likely (1 in 40 tries). They use `replaceFile` (lib/safeWrite.ts) now; a new store must too.
      Reads never fail that way (9,155 tried).
    Tests: scripts/test-draft-rewrite.mjs, scripts/test-drafts.mjs, scripts/test-teams-updates.mjs. Tried end to end with made-up
    drafts of all five kinds and a stand-in writer, and the prompt with the real one (shorter, a date nobody knows, an order
    hidden in the draft). Not tried on the owner's real drafts.
256. **A Claude sign-in that is about to end is said days ahead, and is renewed from any browser.** (2026-12-29: two
    CommunityForce machines had run out again, and the only cure was a command typed at each.) A login lasts 30 days at most,
    using it doesn't extend it, and Claude Code before 2.1.211 could lose it when the computer woke (its changelog).
    - WHEN IT ENDS: `claude auth status` carries `loginExpiresAt` from 2.1.318 (the last possible moment, or null); `--text`
      gives the range, asked only within 10 days of it. `endsSoon` (lib/signInRules.ts) starts three days before the EARLIEST
      moment, with a card of its own (`fleet:signin:<host>:soon:<day>`): dismissing it never hides "ran out". "soon" is not a
      problem yet: data/claude-signin.json stays empty and work still goes there. A version that can't say reads "newer ones can".
    - THE BUTTON (Settings → Models & settings → Claude & Codex, components/settings/ClaudeSignIns.tsx; `#claude=<host>` opens
      it): setup action "claude-signin" runs `claude auth login` ON that machine (`startClaude`). Target "claude" opens Claude's
      page on that machine's screen (first choice when the browser is on that machine: no code). Target "claude/code" sets
      BROWSER to a program that opens nothing (where.exe), reads the address it prints (`claudePageFrom`: only Claude's own
      authorize page, `claudePageOk`, checked again in the browser) and hands it to the browser that asked; the code Claude
      shows is pasted there and goes to the waiting CLI's stdin, which checks it. Daedalus never sees a password, and address and
      code live in memory only: never the job, a log or the vault. 15 minutes; one at a time per machine; Cancel, time and a
      newer one are not failures. "Signed in" is said only after `auth status` agrees and one small real task ran; another account than before is said.
    - WHO: the owner only, and only from the page: /api/controls refuses the claude-signin actions from a connector, Talos, a
      session's script or a confirm card (`x-mc-connector`, `x-mc-origin`, or neither the web front nor a same-origin page), so
      no AI starts one through its own doors; a program on the machine could forge the header, but the approval at Claude is the
      owner's anyway. Another machine needs `controls` >= 4 (CLAUDE_SIGNIN_CONTROLS) and edit access; GET/POST
      /peer/claude-signin carries the page and the code and may go through the front. A managed network's card links to
      <front>/_front/env/<id>?to=/settings#claude=<host>; use `CardLink`, because next/link prefetches that address and would
      switch the network by itself.
    - NO WORK TO A SIGNED-OUT MACHINE: `claudeSignedOut` puts `signIn` on the Claude meter, and runPlacement, dispatch,
      repoTasks, fallback, the fleet snapshot and Connections read it. Before, placement took Claude as usable everywhere.
      claude-signin.json is rewritten at every check while the problem lasts, because .credentials.json also changes for other reasons.
    - `jobsVerdict` (rule 200) counted only job status "failed", but a real job ends "error" or "expired": "signed in, but its
      tasks fail to sign in" had never been reported. A test with invented statuses hid it: take them from data/session-jobs.json.
    - A sign-in that worked settles the card at once (`signedInSince`, `SETTLED`) until that machine's next report. A failed try is not
      listed under Didn't finish: the page said how it ended and the card stands. A stand-in's version must be answered at once: pages wait for it.
    Tests: scripts/test-claude-signin.mjs (a whole sign-in with a stand-in Claude Code), test-sign-ins, test-run-placement,
    test-controls, test-inbox. The real CLI (2.1.319 and 2.1.332) was asked for its page and refused a made-up code, leaving the old
    sign-in as it was. NOT done: a real sign-in to the end (the owner's), and Claude Code 2.1.210's own `auth login`.

257. **An alert says what it is about on the owner's own devices, and a tap opens that very thing.** (2026-12-29, from the
    notification logs of the day before: a managed network sent its 20 alerts by 4 PM, nearly all "A session there needs
    your go-ahead" for a plain question with buttons ready; two later questions were never told; and a tap opened the
    Networks page, or the right page of whichever network was looked at last.)
    - THE WORDS ARE SEALED WHERE THEY BELONG. Web Push is encrypted for the one browser that shows it, whoever encrypts it.
      The owner's network asks the managed one per device: GET /api/hub/owner-alerts?seal=<ids>&to=<that browser's public key
      and seal>; the answer is `wholeNote` encrypted there (`encryptPush`), and `sendPush({ sealed })` signs and sends it unread.
      The rest of rule 216 holds: the owner's network (log, vault, Telegram, the Hermes app) has the kind only. No sealed answer
      (older version, not in time) = the general sentence, as before. `ownerBoxes`: the owner's devices only, never an assistant's.
    - What reached nobody keeps `note` {title, body, url} in the notification log of ITS network (`cleanWhole`, never with
      something that looks like a key); one that got through doesn't.
    - LINKS: `frontLink(network, page)` → /_front/env/<id>?to=<page>, with query and fragment; PAGE_RE and `toPage` in
      front/server.mjs are one rule (the test compares them). Every note gets `front`, the owner's own too, because the front
      opens a bare page in the network looked at last. `away: true` = another network's: a browser on a machine then goes through
      GET /api/web-front/open, which knows this machine's web front. A message never names a site: the worker ignores one.
    - Each question has a tag of its own (`net-<id>:<alert>`), so a new one doesn't take the place of one not answered yet.
      The front takes a path of 400 characters: six ids, a key and a 24-letter name fit (test-front-envs has the longest).
    - A session waiting for its own checks ("Full run is going. I'll carry on as soon as it reports.") is at work: RUNNING and
      THEY_END in needsYouRules count in one sentence too. Compared on 3,915 real endings: none changed.
    Tests: scripts/test-sealed-alerts.mjs (two pretend networks, a pretend phone that decrypts; the owner's side is searched for
    the words), test-front-link (the worker itself, in a sandbox), test-net-alerts, test-front-envs, test-notify-log, test-needs-you.
    NOT done: a real phone, which needs both networks on this version.
258. **An alert opens the question itself, and a question stays until it is answered.** (2026-12-29, measured on the live networks.)
    A tap opened /projects?session=…: 1.5 MB (the list of every session, uncompressed) before the question showed, in a box
    inside the page; signed out, the sign-in forgot which page it was for; and a question asked between 22:00 and 01:00 was gone
    before the first alert after quiet hours, because every wait lasted 6 h (12 of the last 200 real questions stood longer).
    - THE LINK: `askHref` / `askedIn` (lib/inboxRules.ts) → /inbox?open=<Board id>[&session=<key>], for every single alert. A
      new alert about one waiting thing uses it. The Inbox takes it off the address at once and shows `AskedCard`
      (components/hub/WaitingCard.tsx, where the Inbox's `Waiting` card lives now) on top, before its list is read.
    - ONE SMALL READ: GET /api/inbox/asked → `askedView` (lib/asked.ts): that session's own events and its thread where it lives
      (LAN or front). Never the Board (9 s cold) or the list of sessions. It gives the same card as the Board (`sessionItem`,
      lib/board.ts) with the whole message the turn ended with, or what became of the question. lib/askedRules.ts is the pure
      part (no imports): `endedWith` (every piece after the last tool; the closing card doesn't end it), `sinceAsked` (the
      answer is whatever was written to the session next, wherever), `standsAt` (waiting / newer / answered / dismissed / closed
      / wentOn / old), `endOf` (a long message opens at its end, cut between paragraphs). On 95 real questions the message was
      found for 92 and said more than the alert in 89. Other cards in the Inbox read it on request (Read its whole message).
    - NOBODY ANSWERED IS NOT SETTLED: a failed read (`failed`: 5xx, no connection) says so and tries again; only an answer from
      the machine may say that a question is over.
    - `waitLasts(e)` (lib/needsYouRules.ts): 72 h for a question a turn ended on, 6 h for a mid-turn notice (`windowOnly`).
    - SIGNED OUT (the web front's sign-in lasts seven days): `toSignIn` in front/server.mjs sends a page request to
      /_front/login#next=<page>, a link into another network too; login.html takes only a page of this site. Next's own request
      between pages (header rsc) gets a plain 401, so the browser loads the page itself. A page that was open when the sign-in ran
      out says so with a Sign in button (`SIGNED_OUT`, lib/versionWatchRules.ts), and comes back to itself.
    - RESTARTING: while the front is redeployed its host answers 502; public/inbox-sw.js then shows offline.html at the page's
      OWN address, which asks every 4 s and opens the page when it answers. Change either file → a new cache name
      (`mc-offline-vN`). A window the worker can't move is told where to go (message "mc-open", components/AppChrome.tsx).
    - SMALLER: the front gzips a machine's JSON answers (never a stream, never the connector's), about a tenth of the size. An
      open thread is asked for every 4 s with `have=<tag>` and answered { same: true } when nothing changed (it was up to a
      third of a megabyte each time).
    - The welcome box stays away on a page an alert opened: it covered the answer buttons on a phone.
    Tests: scripts/test-asked.mjs, test-front-envs (the sign-in's way back, gzip), test-front-link (the worker at a 502),
    test-inbox. Tried for real in Edge through a local front: restart during a tap, signed out, answered, tapped again.
259. **The phone rings when the owner isn't already there, and what is settled leaves it.** (2026-12-29, from the notification log
    of 26-29 December: about 60 notifications on the 29th by 15:11, 35 of them for a session's question, and 15 of those 35 were
    answered in the session's own window within five minutes. One session rang 8 times in 55 minutes. Nothing ever took a notification away.)
    - WHO IS THERE: `wroteHere` (lib/inboxRules.ts) = when the owner last wrote in the session's OWN window: the end of the turn
      minus its length (`turnMs`; since this rule also for a card from the middle of a turn), and undefined when their last words
      went through Daedalus (a reply or a new session job, two minutes of slack): whoever answers from a phone puts it away, so
      the next question rings at once. `atItsWindow`: written within `HERE_MS` (15 min) before the question. Never a session told
      to keep going (rule 250): its owner has left it to it. The Board item carries it as `hereAt`.
    - THE WAIT: `alertsWait` 0 / 5 / 10 minutes (vault Cluster/settings.json, 5 unless chosen: Inbox → While you are at a session,
      its question rings). `freshWaiting(…, hold)` keeps such a question by SESSION until its minutes are over, counted from the
      first card since the owner wrote, so a session that asks again by itself can't push them on; answered by then = `spared`,
      never rung. Replayed over 83 real alerts: 57 ring instead of 78 (on the 29th 19 instead of 33), none waits longer than
      6 min. The Telegram side (`alertsTick`, lib/sessionEvents.ts) waits by the same two functions. Compare clocks with care:
      `hereAt` is the session machine's clock; it is compared with the last `hereAt` (`here`), never with this machine's own,
      or a machine whose clock runs ahead is held for ever (the new test found it).
    - TAKEN AWAY: `settledTags` (gone from the list for 90 s, under 48 h) travel as `done` with the NEXT notification and
      public/inbox-sw.js closes those tags after showing it. Never as a push of its own: a browser must show something for every
      message, and Safari ends the subscription of a site that doesn't. A managed network's are translated to their own tags
      (`settledNotes`, lib/netAlertRules.ts) and travel sealed. Several in one notification have a tag of their own (`+n`), so
      settling the first doesn't take the rest. The Inbox on screen closes this device's notifications that lead to it
      (`takeInboxAlertsAway`, components/deviceSelf.ts; `leadsToInbox`): only for the network on screen, never Health's or Fleet's.
    - A newer notification with the same tag replaces the older one and rings (`renotify`); it used to change without a sound.
    - `wroteAt` (rule 251) is no longer given for a card from the middle of a turn: the next one is another step, not a repeat.
    Tests: scripts/test-alert-hold.mjs (the rules, and the real tick with a made-up clock, Board and phone), test-net-alerts,
    test-front-link. Tried in Edge through a local front. Not tried: a real iPhone, where Safari may not list notifications for a
    page to close (then they stay, as before).

260. **A page says each thing once, and a mark on it means something.** (2026-12-29, the owner: "make some enhancements to the
    layout, look and feel and ui". Looked at page by page in pictures first. The Hub gave the number waiting three times and its
    name twice; the menu had a dot on all 18 entries, green for "nothing to say" and red on three pages for no reason; one group,
    "Second brain", held 13 of them; the Inbox put the whole brief before the first card; Fleet is 16 screens with no way through.)
    - COLOUR: violet = pressed or chosen, amber = needs the owner, green = well, red = not. A button is never green because yes is
      good. Text on a filled accent is `var(--on-accent)` (readable in light and dark), never white or black by hand; text colours
      are `text-neon-*`, never Tailwind's fixed amber / red / green, which don't follow the look.
    - MENU: groups and their pages live in lib/menuGroups.ts; a new page needs an entry in PAGES (Sidebar.tsx) AND in one group, or
      it is never listed (the test says so). A menu the owner arranged before is translated as it is read (`menuNow`), never
      rewritten. A dot only when something is wrong or working (`markFor`); the number waiting stands beside the Inbox and
      nowhere else (`menuCount`; on a phone on the tab bar).
    - TITLE: in Studio the page's name is the `<h1>` in the top bar; the page's own hero title is hidden there. One place.
    - LONG PAGES: components/PageJump.tsx reads the panels off the page (`section.panel[id]` with a title), so a new panel needs
      nothing. Six parts and three screens or more; a list beside the page from 1400 px, a picker above it below that. A panel
      under a third of the page's width is a column, not a part (`isPart`). Studio only.
    - INBOX: two columns from 1180 px (what waits | what is only read), one on a phone with the brief folded to its first line.
      From six items, filters by the kind of answer (`waitGroup`); a new `kindLabel` that is none of them lands in Everything else.
    - Smallest text is 11 px in Studio. "Install app" is at the foot of the menu, no longer floating over the page.
    - The older looks (Deck frame) share the menu, the Hub and the Inbox and were looked at in three of their presets. A test
      browser needs `mc-look-version` set along with `mc-appearance`, or the boot script moves it to Studio.
    Tests: scripts/test-menu-groups.mjs, test-page-jump, test-wait-groups. Every page (61) at six sizes: none wider than its screen.
    Pictures of the live app hold private data: never in this repository or the change write-up.
261. **While a machine's Claude is signed out, another one on the SAME sign-in writes Daedalus's own texts, and what nobody
    can write waits.** Nearly everything Daedalus writes by itself is written on the master, and the master's sign-in ran out
    without a warning (Legion7, 2026-12-29 16:31): updates, notes, sorted mail, briefs, project pages and the Hub's answers
    all stopped, with four other machines signed in to that very account, and one site update failed for good.
    - `claudeNoTools` (lib/githubReport.ts) now runs `writeText` (lib/standIn.ts; rules in lib/standInRules.ts, no imports):
      here, unless Claude is known to be out here; else POST /peer/claude-text on a machine `rankMachines` allows, with the
      same account fingerprint (rule 34) and STAND_IN_CONTROLS. That machine checks the account again itself, writes with
      every tool off, two at a time, not when its memory is nearly full, and never passes it on. LAN only (NOT_VIA_FRONT):
      the texts hold mail and private repositories. The log has one line an hour per pair, never the text.
    - `claudeHere` is this machine and nothing else. Use it to PROVE a sign-in (Health, the test task after signing in);
      through `claudeNoTools` a signed-out machine would look fine because another one answered.
    - An error is an error: `runClaudeText` gives Claude's error as the text too, and "Failed to authenticate" was taken for
      a brief, a Hub answer, or a forum question with nothing to say. `claudeNoTools` returns text OR error.
    - OUT is known from Health's last check, or at once from a call that failed here (data/claude-own.json), until the sign-in
      file changes or a call works. One that only fails is tried here again every 15 minutes.
    - Work that a failure would use up asks `claudeOut()` first and waits while it gives a reason: update schedules, watched
      sessions, briefs, client pulse, project reports and pages, incidents, watched pages. Session notes pause for ten minutes
      at a time and forum drafts are tried again. New background work that writes with Claude and marks itself done must ask.
    - An update draft that a sign-in or a restart stopped is made again by itself (`redoDue`: ten minutes apart, five times,
      three days, only the stream's newest run, not when its schedule or ongoing updates were switched off since, and not
      while an earlier draft waits: `autoDue` replaces that one, once an hour at most when the new one can't be made. It had
      no pause at all: eight failed tries in 64 minutes, 2026-12-29. That failure is no card of its own). The card
      also has "Draft it again" (action "redraft"). Nothing is posted without the Yes, as ever.
    - NO END DATE: `claude auth status` gives none for a sign-in made with an older Claude Code, on any version. The first
      call that worked with it (`first` in data/claude-headless.json, kept across Claude Code updates by `nextProof`) plus 30
      days is the latest it can end (`latestEnd`): "by 4 Jan at the latest", and the card comes from that. Before 2.1.318 a
      newer sign-in made in a terminal can't be seen, so the card says what would make it wrong and can be dismissed.
    - NOT covered: tasks, replies, missions, the owner's schedules and posting to Teams. They need that machine's folders,
      browser and tools. Anything else that only writes goes through `claudeNoTools`, never `runClaudeText` directly.
    Tests: scripts/test-stand-in.mjs (rules, and the real code with pretend machines), test-sign-ins, test-teams-updates,
    test-agent-waiting. Tried between two processes over the real listener with a real answer (360,000 characters in 2 s).

262. **What waits is answered one at a time, and what a finished session offers takes one tap.** (2026-12-29: 48 of the owner's
    90 phone alerts that day were sessions' questions, 91 in three days, from many sessions at once. A single question's alert
    opened well (rule 258); for the rest there was a list to scroll, each message a press away.)
    - THE ROUND (components/hub/OneByOne.tsx; rules in lib/oneByOneRules.ts, no imports): one card with the session's whole
      message, its buttons, then the next. It draws the Inbox's OWN cards (`AskedCard`, `DraftCard`, `Waiting`): it adds no
      power, and a new kind of card needs nothing. Order: what the alert named, then approvals, questions, incidents, drafts,
      email, the rest, sign-ins (a page of their own); the longest waiting first; what was put off before (3 days,
      localStorage "mc-put-off"), last. The card on screen is PINNED (`round.at`): a new arrival never takes its place, and one
      that leaves the list stays, says what became of it and offers Next.
    - A SECOND TAP MUST NOT ANSWER THE NEXT QUESTION: the next card's buttons stand where the last one's stood, so a new card is
      `inert` for 700 ms, and so is the same card after a failed send (its message moves the card down: a quick second tap
      had landed on Keep going). A failed send's message stays in view; what was sent names its session, because the card
      below it is another one's by then.
    - The next question is read ahead (`readAhead`, 1.5 s each on a real network) and typed words outlive their card. The round is
      kept in sessionStorage "mc-one" for 30 minutes, so coming back from a sign-in page goes on; one at its end isn't kept.
    - LINKS: an alert about several things opens `/inbox?one=<ids>` (`roundHref`, 260 characters at most, else `one=1`), from
      another network too. One thing still opens `?open=` (rule 258), and that wins over a kept round.
    - OFFERS (`offerItem`, lib/board.ts; `next:<event>`): "Do it" sends the words on the card as an ordinary reply with
      `answers`, so rule 242 refuses it once the session has gone on. They stand beneath what waits, NEVER counted as waiting
      (rule 68), never amber, and only while the session stands still and nobody has answered it. /api/inbox returns them as
      `offers`; an older machine's answer has none.
    - "Claude needs your permission to use Bash" now ends with the command (`permissionSays`, lib/needsYouRules.ts): only when
      exactly one such call has no result yet, and never when its input looks like it holds a key.
    - The menu's number follows an answer at once (`recount`, components/useWaiting.ts).
    Tests: scripts/test-one-by-one.mjs, test-needs-you, test-inbox, test-net-alerts. Tried in a real browser with made-up sessions
    (double taps, a failing send, answered elsewhere, 440 / 852x393 / 1440). A test browser needs `--disable-extensions
    --disable-sync`: Edge signs a fresh profile in by itself, its extensions open tabs, and a hidden page doesn't refresh.

263. **Words a reply tells the owner to say are buttons that send exactly those words.** (2026-12-30: 'Say "push the release now"
    when you want this live' was typed out on a phone, or the session was opened first. In 45 days of the owner's replies on one
    machine, 822, only 30 had their exact words on a button; now 67, twelve of which had waited over an hour.)
    - `namedWords` (lib/needsYouRules.ts) finds them: say / reply / answer / respond / tell me + quoted or bold words, 'waiting for
      your "…"', and the other choices after "or". Only an order TO THE OWNER counts (`toldToSay`): not "the page may say", not
      what another session was told, not a program's own prompt. Never "type" or "send": in real endings those were always
      things on a screen. 60 characters at most, sent as written, looked for in the last 4,000 characters.
    - WAIT OR OFFER: 'sign in there and say "done"' waits on the owner (`asksOwner`, with `say`); 'say "phase 2" and I'll add
      it' is an offer (`suggestsNext`), never counted as waiting (rule 68). Beside a yes / no question both stand, a bare "go"
      doesn't: nobody could tell what for.
    - NO BUTTON for words that delete, pay, write to people or switch something off (HEAVY, or a bare word whose sentence is):
      they are kept as `typed`, and "Put the words in the answer box" fills the box without sending.
    - THE OWNER'S WORD (`onlyOwners`, `ownersWord`): push, release, deploy, publish, merge… and HEAVY. Autopilot answered a
      session's offer with "Yes: …", so it would have said "push the release now" by itself, against rule 155; such an offer now
      gets an ordinary nudge. And `actionsFor` leaves those buttons out for anyone but the owner (Board, Inbox, a tapped alert, the
      thread page): the session can't tell who pressed. An assistant still has the box, and the job carries their name.
    - The same words are at the end of the session's own page (`turnSays`), quiet when nothing waits.
    - BEFORE CHANGING THESE RULES compare old and new on real session endings, not on made-up ones: the first version took a booking
      page's button and an instruction to another session for orders. 3,915 endings on one machine: 201 name words, 36 of them
      waits, 165 offers. Real endings are private: never in this repository.
    Tests: scripts/test-needs-you.mjs. Tried in a real browser with made-up sessions through the real Stop hook.

264. **Alerts that come close together ring once.** (2026-12-30: the owner's phone had rung 90 times the day before, often several
    times within minutes. Replayed through this rule, that day's alerts make 70 with ten minutes and 48 with thirty.)
    - THE SETTING: Inbox → Alerts close together ring: Each one / Once in 10 min (the default) / Once in 30 min (`alertsGather`,
      lib/netSettings.ts; POST /api/inbox alerts-gather, the owner only). A network whose alerts another one passes on (rule 257)
      sends each one: the gathering is done there, with its setting, and the choice isn't shown.
    - HOW: `freshToRing` (lib/inboxRules.ts, pure) = `freshWaiting`, unchanged, and then `mayRing`: has the last ring's time
      passed? What is gathered is NOT marked as told, so it is new again at the next look, unless it was settled: then it never
      rings (counted with rule 259's). When it rings, everything new goes along in one notification.
    - EARLIER when everything the last ring told of has been dealt with (whoever did that is ready for the next thing), and when
      something has waited the full minutes itself: rings in between can't keep it waiting. The first alert after a pause rings
      at once, and so does everything when the clock was set back.
    - NEVER GATHERED (`cantWait`, `mayGather` in lib/netAlertRules.ts): permission requests and changes that wait for a Yes (they
      run out in ten minutes), and alerts about machines. An urgent one takes the gathered ones along: its own title and tag,
      "and 2 more things wait".
    - ONE RING FOR ALL NETWORKS: data/alert-ring.json (lib/alertRing.ts) is shared by the Inbox's tick and lib/netAlerts.ts. An
      alert that reached no device writes no ring, so nothing waits for a phone that never rang. And a managed network no longer
      hands over a question that was answered there meanwhile (`settledHere`).
    - The notification for several things (`MANY_TAG`) is taken away once all of them are settled (rule 259).
    - Assistants' phones gather the same way with a ring of their own. The Telegram copies don't gather.
    - MEASURE ON THE REAL LOG, one minute at a time, with what was known at that minute: a first count that let answers count
      before Daedalus could see them promised far more than the rule gives. The log is private: never in this repository.
    Tests: scripts/test-alert-hold.mjs (the rule and the real tick), scripts/test-sealed-alerts.mjs (across networks).

265. **Nobody waits for a machine that doesn't answer.** (2026-12-30, measured on the live app with one machine switched off: the
    Board took up to 23 s and Work 4.7 s instead of 1. The server itself was never busy: all of it was waiting for others.)
    - WHY IT TOOK SO LONG: a machine that hadn't answered was called again every 20 s and every caller waited its full time for
      it; each route bundle found that out for itself; a machine with two addresses was waited for twice; and the Board put
      its questions to all machines one after the other.
    - `peerFetch` (lib/peer.ts, plan in lib/peerWaitRules.ts, pure): what is known about who answers is on globalThis. A machine
      that didn't answer is left alone for 20 s and then asked "are you there?" (/peer/ping) first, 700 ms at most, one question
      for everybody who wants to know; when its heartbeat stopped as well nobody waits at all, the answer counts for the next
      call. Several unknown addresses are asked at once. `force` (what the owner pressed) is always really tried. A machine that
      calls US is on: it is asked again at the next call.
    - A REQUEST IS NEVER SENT TWICE: another address is tried only when the one that used to work is really dead.
    - A NEW QUESTION TO EVERY MACHINE FOR A PAGE goes through `askMachines` (lib/fleetAsk.ts), never through a loop of
      `peerFetch`: who answers within `waitMs` is shown as it is now, who doesn't with its last answer (at most `keepMs` old),
      while the new one stands ready for the next look. AFTER CHANGING something on a machine call `forgetAnswers(host)`:
      an answer from before the change must not come back, one still on its way included.
    - THE BOARD asks for all its parts at once (`early` in lib/board.ts; `quick` in lib/fleetSnapshot.ts). The Agents page no
      longer waits for the program that isn't installed to say so again (app/api/agents/route.ts).
    - Same data, same machines, old code beside new: Board 4.7-5.1 s with the wait in it, now 0.4-0.6 s, the same 19 entries
      in the same order; Connections 4.6 → 0.7 s; the first Board after a start 11-12 → 7 s (that rest is programs starting).
    Tests: scripts/test-peer-wait.mjs (pretend machines; give them `peerPort: 9` or full addresses, or the test reaches the real
    app on 3101).
266. **A page that looks again gets what changed.** GET /api/hub was a megabyte (1,282 sessions, 600 entries) and Fleet, Workbench,
    Projects, Sessions, Runs, Command, Timeline and Manager fetch it again every 5 to 30 s; in half a minute nothing in it had
    changed. From away it travelled as 1.4 MB, because the machine sent it unpacked and the web front packed it.
    - `?since=<rev>` (lib/deltaRules.ts, pure): only the sessions and entries changed after that look, and the ids that are gone
      (`delta`). A `rev` from another machine, another start or too long ago gets everything, as a caller that sends none does.
      The first look is 139 KB packed; one 20 s later 15 KB (3 packed).
    - `useHub` (components/hub/common.tsx) keeps the last answer while you go from page to page (10 min): the next page shows it
      at once and asks for what changed. Switching networks loads the page anew, so nothing is carried over.
    - THE RELAY PACKS ON THE MACHINE: the front says `gz: 1` with a request when the browser takes gzip; the machine then sends
      JSON packed and the front passes it on as it is. Either side may be older: a front that doesn't say it gets it as before,
      and what a machine sends unpacked is packed on the front as before.
    - A page that polls a long list should use this instead of fetching the list again. Entries need an id that is unique.
    Tests: scripts/test-delta.mjs, scripts/test-front-relay.mjs (the real front and the real relay), scripts/test-front-envs.mjs.

267. **Codex's sign-in is really tried, and renewed from any browser.** (2026-12-30, tried with Codex 0.180 and made-up sign-ins
    in throwaway folders.)
    - `codex login status` PROVES NOTHING: it says "Logged in using ChatGPT" for any sign-in file, a made-up or long dead one too,
      so Health's green line said nothing. The proof is `account/rateLimits/read` through `codex app-server` (JSON lines over
      its standard input and output): it goes to OpenAI with that sign-in, answers in a second and uses nothing of the plan.
      `proveCodex` (lib/codexSignIn.ts) asks twice a day, at once when the sign-in file changed, hourly while it fails; a no is
      asked twice (another Codex may just have renewed it), and no network or a busy OpenAI changes nothing. Kept in
      data/codex-signin.json: state, times, the plan's limits, a fingerprint of the account. No token, no address.
    - NEVER RUN `codex login --device-auth` FOR THE OWNER: it deletes the old sign-in the moment it starts. The same sign-in
      through the app-server (`account/login/start`, "chatgptDeviceCode") leaves it alone until the owner has approved: setup
      action "codex-signin", Settings → Models & settings → Claude & Codex → Sign in again (`CONTROLS` 6, link #codex=<host>).
      The owner enters a short code on OpenAI's page; nothing comes back to Daedalus, Codex hears it from OpenAI. The code lives
      in memory for 15 minutes: never in the job, a log or the vault. Only OpenAI's own page is ever linked (`codexPageOk`).
      Started only by the owner on the page, as rule 256's (the guard in app/api/controls/route.ts).
    - A CARD, NO ALERT: a machine whose Codex worked and doesn't now gets **Sign in to Codex again on <machine>** (`told`: other
      tools take its work, so nothing rings), also for managed networks. "Not needed there" puts it away until it breaks anew.
      A machine that never had a Codex sign-in is no problem (Health "info").
    - NO CODEX WORK GOES THERE meanwhile: `codexSignedOut()` is on the machine's meter (`signIn`), read by runPlacement,
      dispatch, router, repoTasks, runs and fallback. A changed sign-in file lifts it at once.
    - Codex's plan meter takes the newest of its own sessions and that answer, so it is right on a machine where nobody used it.
    - OpenAI refuses device codes until the owner switches them on once in ChatGPT (Settings → Security); the page says so.
    Tests: scripts/test-codex-signin.mjs (a stand-in app-server in the real one's words). To try it by hand set CODEX_HOME to a
    throwaway folder, never the real one.

268. **One change, one report.** (2026-12-30, from the owner's real reports: copies of one repository each told the same
    commits, and a new .gitignore got a Word file.) Before a SCHEDULED project report is written, `oneReport`
    (lib/projectReportRules.ts, pure) asks whether it would only repeat something:
    - "same": another finished report of that period already tells every one of its commits (by id, or by a title of 20
      characters or more when it was copied over by hand), or this project's own daily report tells the whole week or month. A copy
      with a session, release or merge of its own gets its report. What a report told is kept as `marks` on its line in
      data/project-reports.json, never sent to the page.
    - "small": at most 3 commits (a repository of write-ups, by its name: any number) that touched only notes, documents or
      setup files, with no session, release or finished work. A commit whose file list isn't complete proves nothing.
    - They cost no Claude call and no place in the day's 20, up to 5 go by in one pass, and they are told as one line: under the
      list on the page, and once in the day's email ("No report of their own"). Projects with sessions go first, so of two
      copies the one the work was done in tells it. A report the owner asks for is always written. Off: Schedule → "One change,
      one report".
    - A folder named by a number or a hash, or a Claude worktree, is no project: `isHashName`, `outOfWorktree`
      (lib/folderRules.ts), used wherever a project gets its name (lib/projectNames.ts).
269. **One waiting draft per stream.** (2026-12-30.) A draft that a session's push made and Friday's draft about the same
    commits both waited. Now a drafted run of the same kind and place that waits is looked at first (`waitingLike`, `slotBeside`,
    lib/teamsUpdatesRules.ts, pure): nothing newer = no new draft, the week's slot counts as used; newer commits = written
    again in its place, the old one declined by "Daedalus", and the phone isn't told twice; edited by the owner = theirs stays
    and says that newer work landed (`newerAt`). If the writer fails the old one still stands. A recap (days) or an email-only
    draft stands beside it. A Yes declines every other waiting draft that shares a commit with it and the answer says how
    many stepped back; a Yes is still for that one draft only.
270. **A morning brief that keeps up with the day.** (2026-12-30: at noon it still asked for a release that was out.) The brief's
    points are read out of its Markdown (`briefParts`, lib/briefPointRules.ts, pure, no imports: safe in the browser).
    - `briefCheckTick` (lib/briefCheck.ts, scheduler, the master only) keeps in data/brief-check.json what waited, which
      machines were off and which checks failed when the brief was written, and then compares: half-hourly for the first four
      checks, then hourly, until 22:00, at most 14 a day, only when something changed. One Claude call without tools
      (`modelFor("brief-check")`, Sonnet: Haiku missed a finished point) over the open points and the facts: released
      today, over since the brief, what waits, what the sessions said.
    - NOTHING IS TICKED WITHOUT PROOF: a point counts as done only with 12 characters or more quoted word for word from the
      facts (`readCheck`). The owner's own tap stands against the check, both ways.
    - The ticks live beside the brief in Cluster/morning.json (`marks`, `markPoints` in lib/morningOnce.ts), so every machine's
      Inbox shows the same, and tomorrow's writer reads "[DONE since: …]" (`markedText`).
    - Inbox (components/BriefPoints.tsx): a circle per point, "1 of 2 done", and it folds to one line when all of today's are done.
      POST /api/inbox {action:"brief-point"}, the owner's alone.
271. **One card per email.** (2026-12-30.) Important mail that also asked something stood in the Inbox twice, with two Dones.
    `pairAsks`/`sameMail` (lib/mailRules.ts, pure) join them by message id (older ones by mailbox, sender and subject): the important card says
    "Asked of you: …", its LevelUp button sends the ask, and Done, Not important or LevelUp settles both. An ask without
    important mail keeps its own card.
    Tests for 268-271: scripts/test-less-repetition.mjs (the real passes with a pretend GitHub, Claude and clock), test-project-reports,
    test-teams-updates, test-brief-points, test-mail, test-agent-waiting, test-folder-rules.

272. **Every program that uses the processor has a name.** (2026-12-30: WINAI5 was often at 100% and Daedalus could name 7 of the
    57% in use at one moment.) Two blind spots: `Get-Process` gives no processor time for protected programs (212 of 501 on one
    PC), which counted as zero, and a program that starts and ends between two samples a minute apart was never seen: a test run
    starts a new one per file.
    - The minute's sample (lib/machineLoad.ts) takes everybody's times from Windows' own list (WMI: 0.53 s for all, 0.50 s for
      the 60 biggest before).
    - `wantsLook` (lib/cpuLookRules.ts, pure, no imports): when the processor is busy and a good part of it has no name, one short exact
      look (lib/cpuLook.ts, scripts/cpu-look.ps1: four readings a second for 20 seconds, exact totals for programs that
      ended meanwhile). Kept in data/cpu-look.json, who and how much; command lines name the tool and are dropped.
    - Shown in Health → Processor and, from 60% on, under the machine on Fleet.
273. **Coding sessions give way.** (2026-12-30.) Tests may use a whole processor; what hurt was everything else waiting behind
    them. A coding session that has run for a minute and all it started run one step below normal priority
    (`givesWay`, lib/giveWayRules.ts; lib/giveWay.ts): they use what is free, and Daedalus, remote control and the owner's
    programs go first. Never Daedalus itself. Measured on two full cores: another program's turn takes 6 ms instead of 11 in
    the middle, 24 instead of 88 at worst. Windows only (elsewhere a lowered program can't be raised again without an administrator).
    On by default; per machine Fleet → Setup → "Sessions give way" (data/give-way.json, actions giveway-on / giveway-off).
274. **Health asks nothing it already knows the answer to.** (2026-12-30.) `hermes auth status` for a model server without a sign-in
    (llama.cpp and the like: `NO_SIGN_IN`, lib/health.ts) took about 20 s of every Health run on WINAI5 and says nothing: skipped.
275. **Snooze.** (2026-12-30, the owner: "give me a snooze button on the inbox items that I don't need to address
    immediately".) lib/snoozeRules.ts (pure, client-safe, no imports), lib/snooze.ts (vault Cluster/inbox-snoozes.json, so
    it holds on every machine), components/hub/SnoozeButton.tsx; POST /api/inbox {action:"snooze", id, until}, the owner's alone.
    - 1 hour, 3 hours, this evening (6 PM), tomorrow or this morning (8 AM), Monday (8 AM), or a time of their own, at most 90 days.
    - While it is snoozed it waits NOWHERE: not in the list, the menu's number, the Hub, the Board's Waiting column or a
      round of One at a time, and no phone rings for it. It stands folded under the list ("Snoozed") and on the Board, with "Bring back now".
    - Back on top at its time, with "Back from your snooze", and it rings once like a new one. Settled elsewhere meanwhile
      = gone. A session that asks something ELSE meanwhile shows that question.
    - It is not over: the brief's check (rule 270) never ticks a point because its item was snoozed, and the morning brief names what is snoozed.
    - A WARNING IS BACK BEFORE WHAT IT WARNS OF (30 Dec 2026: the owner put four "sign-in ends soon" cards off until Monday 8 AM, the day
      they end). `ends` on the item; `lastCall`: a day before, or with a third of the time left. Later choices aren't offered
      ("Before it ends" is), and `backAt` also brings back what was put off before this. New cards that warn of a moment need `ends`.
    - Not for a permission request: that program stands still until it is answered. New item kinds whose id changes while they
      stay the same thing need `about`.
276. **Autopilot until the owner stops it.** (2026-12-30, the owner: "I want sessions to continue on autopilot until I stop them
    (the option at least)".) A run (rule 155) with `until: { live }`: no number of turns, no hours. `decideUntil`
    (lib/autopilotRules.ts), `stepUntil` (lib/autopilot.ts).
    - Started under a session's question ("Keep going after this" → How long → "Until I stop it"), on a session's own page
      (`PilotBar`) or in the Workbench. ON ITS PC: builds, tests, commits, nothing goes live; words that put
      something live are kept as a button. LIVE TOO: it may put each finished step live, one at a time, after every check.
      Never without the owner, on either: money, other people, deleting or what can't be undone, a sign-in, a key or a safety
      setting, a choice only they can make (`cantUndo`, lib/needsYouRules.ts, and the footer in words).
    - KEPT FOR THE OWNER: what a turn lists under `FOR ME:` or asks at its end becomes one card per run in the Inbox (`forMe`),
      each line answered by itself, while the work goes on. It rings only when nothing can go on without them. A line
      stays until it is answered or left, or the words it waits for are said in the session itself (`saysIt`).
    - It rests instead of ending: at the plan's limit until its reset (half an hour when no time is given), a sign-in that ran out,
      after errors 5, 15 and 60 minutes, then it asks. Six failing checks in a row, or three turns that found nothing
      to do: it asks. An until-run never ends by itself.
    - THE OWNER'S HAND COMES FIRST: writing in the session's window holds it for 10 minutes; "stop" typed there or breaking a turn off
      stops it; Stop is on the Inbox card, the Board, the session's page and the Workbench, and takes back a message that still waits.
    - A TURN IS OVER WHEN THE SESSION SAYS SO (`lastTurn`). A message to a session open in its own window is settled the moment the window
      takes it; until this rule that counted as the turn's end, for every run: replayed on d448ee1, ten messages in 3 min 20 s into a
      session still at work on the first. One step at a time per run (`g.ticking`, and `lastJobId` is compared before sending).
    - Across machines: GET /peer/autopilot, lib/autopilotFleet.ts, /api/autopilot (the owner's alone); lib/autopilotViewRules.ts makes the Board's
      items. A machine that doesn't say `can: ["until"]` isn't sent one: it would take it for thirty turns. A Stop hook of a piloted
      session is "finished", never a question. The machine is kept awake while a run is at work.
    - With it, a repair of rule 270: an answer about the brief that can't be read is no look (the same facts were never asked about
      again), and every look leaves its time and its error with the brief (`looked`, Inbox under the points).
    Tests for 272-276: scripts/test-cpu-look.mjs, test-snooze, test-autopilot-until (the engine with a clock of its own), test-brief-check.

277. **How much of the Claude plan is used, in percent.** (2026-12-30.) Claude Code writes it to no file, but a headless run with
    `--output-format stream-json --verbose` prints a `rate_limit_event`: the share of the week (and of any other window it
    names) that is used, and when it resets. The figure is the account's: other machines, the apps and the web are in it.
    - `readRateEvent` / `mergeWindows` (lib/planUseRules.ts, pure, no imports); `noteRate` (lib/planUse.ts) is given every line of
      `runClaudeText` (lib/runners.ts) and of a session's job (lib/sessionActions.ts) and keeps data/plan-use.json by
      account fingerprint. Not for GLM: that is another plan.
    - It travels with the subscription meters (`windows`), so every machine on a login shows the newest reading of any
      of them: Fleet → Accounts, the machine's meters, placement (near from 80%). Codex's two windows come along the same way.
    - `planOf(tool, freshMs)` asks Claude one tiny question (Haiku, no tools) only when nothing newer than `freshMs` is known.
278. **Autopilot leaves the owner their part of the plan.** (2026-12-30.) `until.keep`: 20% unless they choose half or all of it
    (`HowMuch`, components/hub/KeepGoing.tsx: the Inbox, a session's page, the Workbench).
    - `spare()` (lib/autopilotRules.ts): with that share of the fullest window used it rests (`rest.kind: "plan"`) until that
      window resets. Looked at before each turn with a figure of at most 30 minutes old. Not known = it goes on.
    - A rest of more than 12 hours is one card, "Autopilot is resting", that rings once: "Go on, use the rest" (until the reset,
      then the choice counts again: `free`), "Let it rest" (`fine`; it stays under On Autopilot) or Stop. An answer to something
      kept for the owner is no leave to use their part.
    - A machine that doesn't say `can: ["keep"]` isn't sent one, with words that say so.
279. **What each turn got done.** (2026-12-30.) After hours on its own the owner saw only the last message. The footer asks for a first line
    that says in plain words what the turn got done; `didLine` keeps it (`did`, the last 40), "What it got done" shows it on the Inbox
    card, under On Autopilot, on the session's page and in the Workbench, and the morning brief is given the last day's.
    Tests for 277-279: scripts/test-plan-use.mjs, test-account-usage, test-autopilot-until; test-mail-cert for the mail line.

280. **Every ring means something.** (2026-12-30.) Read from two weeks of the notification log (rule 113). Three things rang for nothing:
    - TIME OFF ISN'T TIME WITHOUT SYNC: "OneDrive hasn't synced for 5616 minutes" (28, 29, 30 Dec) was each time a machine
      that had just been switched on: its heartbeat file is as old as its time off. `lateSeen` (lib/talosNotify.ts, tested)
      counts from when the master first saw it on AND late, without a break of 15 minutes in looking (`late` in the notify
      state), like self-healing's `stalledSince`. A machine that was on all along is judged as before.
    - AUTOPILOT'S OWN RELEASES: one that `release.mjs --autopilot` stamped, installed by the network itself, everywhere, sends no
      "Update finished" (`quietEnd`, `releasedBy`; `quiet` on the rollout). A failure, a stop, a press or a release the owner asked for is told
      as before. The brief gets what is new instead (`newBetween`: each day once, the morning after it).
    - A TEXT IN ONE LINE stood in the notification twice, once cut off: its first sentence is the title now (`mirrorNote`).
    Tests: test-talos, test-alert-route, test-update-all, test-release, test-whats-new, test-morning.
281. **"Sign-in needed" only when the owner has to sign in.** (2026-12-30.) A session that asked a design question was announced as a
    sign-in, because its text said people are "pointed to sign in". Any sentence with a sign-in word AND a word like
    "when you" / "once you" / "expired" counted. Compared on 4,222 real endings: 39 of 92 only mentioned one, and 48 plain orders
    ("Sign in in Chrome and tell me") were missed, because they hold no "please".
    - `asksSignIn` (lib/needsYouRules.ts): an order, "you'll need to", "needs your passkey", "once you're signed in, I'll", or standing still in front
      of one ("the sign-in has expired", "still on the sign-in page"). Not: what an app does for its users (FOR_USERS), what would
      happen (CASE), the session's own plan (I_WOULD), how to look at a link or a preview, an offer.
    - A question at the very end comes first when the sign-in only stands in a list above it.
    - A report in Autopilot's form (`inTheForm`: it has FOR ME:, or TESTS: with a list below it or "none"; "Tests: 212 pass" is a sentence) keeps what it
      needs on its own list, so "its sign-in has run out" in its text is news. Taken for a wait, it stood on the owner's list as a question without one
      (2 January 2027). Orders and questions still count, and so does a sign-in the work stopped for ("…, and I can't deploy without it": STOPPED).
    - A closing list of what is the owner's ("Still yours:", "What I need from you:", "Your step:") is a wait (YOURS).
    - Any change here: compare old and new on real endings first; they stay out of the repository.
282. **What Autopilot keeps for the owner stays one short, true list.** (2026-12-30.) The session never saw what stood on it: it asked the
    same again in other words, and a line that was over stayed until the owner pressed "Leave it".
    - Every message of an until-run shows the open lines with their numbers (`stillMine` in `untilFooter`; `n` on a ForMe never changes or
      comes back), and says not to write them again.
    - `SETTLED: 2, 5` on a line of its own takes those off (`settledNumbers`, `settleForMe`); its log says which. Only the session's
      own questions can go this way, never an answer, a card of Daedalus's or a test.
    - The same need in other words replaces the line (`sameNeed`): one must say all the other says, a machine's name never
      differs. Two that only look alike stay two: a line too many costs less than one lost.
    Test: scripts/test-autopilot-until.mjs.
283. **The web front waits for a machine that is on its way back.** (2026-12-30.) Every release restarts the front, then the machines one after
    the other. For some seconds nobody was connected: a page got "None of your machines is connected", the Claude connector "isn't
    responding".
    - `whenThere` (front/server.mjs) holds a request up to 25 s (`MC_FRONT_HOLD_MS`), only within 90 s after the front started or
      the network's last machine left. A network that is simply off is told so at once.
    - A machine that leaves before it answered: a GET (or a connector's op "get") is asked again of the next one. A change is
      NEVER sent twice: it may have been made.
    - Just after a start the front doesn't know the owner's other networks yet: a page that names one waits (`netUnsure`) and is
      never answered by another network.
    - Only the owner's machines know which Claude sign-ins were ended (`connectorEpoch`). With none connected a token of another
      epoch gets 503, not 401, and a refresh 503, not invalid_grant: Claude would throw a good sign-in away. A call that waited
      looks at the epoch AGAIN before it is sent (`still`), so an ended sign-in never slips through while nobody knew.
    Tests: scripts/test-front-hold.mjs (the real front, pretend machines), scripts/test-connector.mjs.
284. **A step auto mode refused is named.** (2026-12-30.) Claude's auto mode refused a merge, the session wrote its closing message,
    and seconds later the window asked about that one step, with the words of any permission notice: "Claude needs your permission to use
    Bash". It was the session's newest event, so the phone said only that and the session's own words were hidden.
    - The transcript marks the refusal (`toolDenialKind: "automode-blocked"`). When it is the turn's LAST call, a notice about the
      same tool is this case (`stoppedStep`, `autoModeStopped` in lib/needsYouRules.ts; `stopped` on the event and the card).
    - It says the step in Claude's few words (the call's `description`), rings as "Go-ahead needed", stands three days, and the card
      can show the session's whole message. It is still answered in the window (`windowOnly`): nothing here can press Allow.
    - A prompt that is open says the same words first, then the command (rule 262). A command that looks like it holds a key is left
      out: each text of the input is looked at by itself too, because inside JSON a quoted password isn't recognised.
285. **A stored list is never lost to a busy file.** (2026-12-30.) Four `session-events.json.*.tmp` stayed behind on one machine
    between 19 and 29 December: saves Windows refused because something (a virus scan, a backup, OneDrive) had the file open. Worse,
    about 70 stores read a file they couldn't open as "nothing there", and the next save would have written that back: schedules,
    Work, passkeys, mail rules. Some were written straight into the file, so a stop in the middle left half a list.
    - A store the owner fills, or that can't be made again, is read with `readStored` / `readStoredSync` and saved with
      `replaceFile` (or `renameOver` for an own temporary copy): lib/safeWrite.ts. They wait for a busy file, and after a read that
      failed the save is REFUSED (503, "nothing was changed. Try again in a moment.").
    - Whoever looks an item up before changing it says `mustRead(file)` right after the read (or uses `readToChange`): "couldn't be
      read" must never become "That task isn't in the list any more", and nothing is started that can't be written down.
    - Damaged for good (no JSON, untouched for a minute; in the vault ten minutes the same, because OneDrive gives a file its old
      time): kept beside it as `.broken-<ms>.json`, and the list starts again (a file that holds something back: rule 316).
    - Not for a file another program owns, for the lease or the heartbeats (rule 95 has its own way), or for a value that is
      written whole without being read first (the fleet pause: `replaceWhole`): a refused save would only be in the way there.
    - A route that changes something is wrapped in `tellWhy` (lib/tellWhy.ts) or has its own catch, so the page can say why.
    - The events the hook kept are taken aside whole, stored, and what can't be stored now goes back (lib/hookSpool.ts): the file used
      to be emptied first.
    Test: scripts/test-safe-write.mjs (real files, really locked by another program).
286. **A page that looks again gets only the parts that changed.** (2026-12-30.) An open Teams & site updates page fetched
    641 KB every 15 seconds and Work 376 KB every 30 (every 5 while a task runs), and two looks 20 seconds apart were the same
    apart from one clock time. On a phone, through the web front, that is most of what a page costs.
    - The page says which parts it has (`?have=key:tag,…`, empty the first time) and gets the top-level parts of the answer
      whose content differs, with `_parts: { tags, gone }`. Without `have` a caller gets the whole answer exactly as before:
      the connector, the Hub, schedules and scripts know nothing of it.
    - lib/answerPartsRules.ts (pure, both sides), lib/answerParts.ts (the route: `answerParts(req, body)`), and
      components/hub/useParts.ts (the page: `useParts(api, what)`). Every page that uses `useAgentApi` has it already
      (`agentRoute` in lib/agentHome.ts answers that way), and so do Work, Email and Teams & site updates.
    - An error is never cut into parts, and the page keeps what it had. When nothing changed the page keeps the very same
      object, so nothing is drawn again.
    - A part is a top-level key: put what changes often (a clock time, a count) apart from a long list, not inside it.
    - The updates page asks with `page=1`: finished updates come without their text, and with the first 20 commits
      (`runForPage`; the page says how many more). Whoever needs the text of an old update asks without it.
    - Not the same as rule 266 (`?since`): that one sends only the changed ROWS of one long list.
    Test: scripts/test-answer-parts.mjs.
287. **A file that only grows is read on from where the last reading stopped.** (2026-12-30.) A session's transcript gets a line every
    few seconds while it works, and the list of sessions, the word index and the session's page each read it from its start at every
    look. One of them was 968 MB: `/api/hub` and `/api/hub/events` took 5 to 7 seconds, and in two minutes the server used 50 seconds of
    processor and read 9.9 GB, for a handful of new lines.
    - lib/growingFile.ts: `readOn({ name, file, want, fresh, take, done })` keeps what was worked out so far (on globalThis, at most 30
      files, only ones changed in the last 6 hours) and takes only the new lines. `done` must hand out copies, never the state.
    - It is read whole again when it is shorter, another file, or has other bytes at its start or just before the place we stopped.
      A line without its line feed waits, unless it is whole JSON; then it is taken and nothing is kept.
    - Everything that reads a Claude transcript goes through `readOn`, `eachLine` (once) or `linesFrom` (the end of a file): never
      `readline`, which also breaks lines at U+2028 / U+2029. They stand unescaped inside JSON, and such a message was lost. The
      pictures of a thread are named by line number, so both sides must count alike.
    - `want` weeds out lines on their bytes before they are read as text: name every mark the reader looks for.
    - A virus scanner reads a changed file whole before anyone may open it (0.5 s for 970 MB, and its own processor time). A file that was
      slow to open is left alone for ten times as long, 15 s at most (`rests`): the list of sessions uses its last summary meanwhile.
      A session's page and whoever settles a job always read it as it is now.
    - Before a change here, compare the old and the new code on this machine's real sessions, and let copies grow in random pieces.
    Test: scripts/test-growing-file.mjs.
288. **What a session is doing is said in plain words; the exact call is one step away.** (2026-12-30.) The Inbox, the Hub, Flow and the
    Sessions page said "Running Bash: cd /c/Users/…; S="$(cygpath -u …": the command as typed, cut off before the part that mattered.
    Claude writes a description with nearly every command (94% of 34,000 on one computer).
    - lib/stepWords.ts (pure, no imports): `stepWords(name, input)` is what a step reads as (the description; else the command without
      its lead-in; "Changing x.ts", "Searching the files for “…”", "Working in a browser"), `rowWords` the row of a session's page
      ("Bash: <description>"). `step` of a live session and a job's progress steps are made with it; `call` on a live session is the
      exact call, for hovering.
    - A description is what Claude SAYS a command does. A permission request, a refused step (rule 284) and the "Looping?" warning keep
      the exact call (`summarize`): what is allowed or refused is the command. Never show the description alone where the owner decides.
    - A command without a description keeps its addresses and short paths readable (`shortPaths`, 2027-01-01): a web address becomes "site/…/last part", never with a name, password or question in it; only a path of
      more than three parts is cut to its last one. (The first version cut in the middle of names: "approute.ts", "https:/health".) Compare old and new on real commands before changing it.
    Test: scripts/test-step-words.mjs.
289. **A list begins with what is news, and is short until someone asks for more.** (2026-12-30, from looking at the live pages at phone
    width.) On a day of eleven releases the Inbox's "Finished in the last day" was eleven times "Daedalus updated to …" and nothing a
    session had finished; the Hub had forty old questions between the question box and the machines.
    - `foldFinished` (lib/inboxRules.ts): every update of Daedalus together is ONE line at the newest one's place ("Daedalus updated 11
      times, now 41c45e3"); one release alone still reads "updated to …". Anything that repeats by itself belongs in one line.
    - The Hub's Recent questions and Reports → Project reports show the newest 8 (`FEW`), then "Show N more"; a search or a filter shows
      all it finds. A report's folder is on hover: the path took three lines on a phone.
    - Fleet → Accounts: a free model that runs on the machines themselves has no login and no limit, so it is one line, not a box each.
    - A WAITING entry with status "to do" in the changes doc becomes a to-do of the OWNER's in Work (rule 45). A release that Autopilot
      makes itself is nothing for them to do: it gets no entry.
    - Look at the live pages at 440 px now and then (`document` heights over 3,000 px are a hint): such lists grow by themselves.
    Test: scripts/test-inbox.mjs.

290. **What Daedalus writes by itself can wait for its ring; what the owner asked for can't.** (2026-12-30: 5 of that day's 33 alerts said
    that an update was ready to post, two of them two minutes apart.) An update for a Teams chat or a forum that came by itself (`by` "work"
    or "schedule") is marked `untold` when it is ready. `tellWritten` (lib/teamsUpdates.ts, on every pass) tells all of those together:
    `alertsDrafts` minutes after the last such alert at the earliest (180; 0 = each one), never in the quiet hours, and only what still
    waits: one that got its Yes or No, or was replaced, never rings. Its replacement takes its place in the line.
    - Told at once: Draft now, a question for members, "Draft when this session finishes" (`askedFor`). Failures too, as before.
    - The choice is the owner's: Inbox -> Notifications on this device -> "Updates written by themselves ring" (POST /api/inbox
      alerts-drafts; kept with the network's settings beside `alertsGather`). A managed network has its own.
    - One draft: its own words, the tap opens it whole. Several: their names, the tap goes through them one at a time (`roundHref`).
    - A new kind of thing that Daedalus writes by itself and that can wait hours should ring this way, not by itself.
    Pure parts: `draftBell`, `draftsToTell`, `draftNote` in lib/teamsUpdatesRules.ts. Tests: scripts/test-teams-updates.mjs,
    scripts/test-less-repetition.mjs (the pass itself), scripts/test-alert-hold.mjs.

291. **Whoever follows one thing asks for that one thing.** (2026-12-30, measured on open pages: Sessions and Projects fetched 1 MB in 75
    seconds with nobody touching them; while any job ran they fetched the whole job list, 361 KB for 200 jobs, every second and a half,
    and the Hub fetched it every second while Hermes answered: 4 to 9 MB for one question of 12 to 26 seconds. The web front packs an
    answer to about a sixth on its way to a phone: about 1 MB there.)
    - GET /api/hub/sessions?job=<id>[,<id>] answers with those jobs only: the Hub's followers use it. `?since=<rev>` answers with what
      changed (rule 266's `deltaStep`): `useSessionJobs` (components/hub/SessionPanel.tsx) keeps the list and asks that way. A bare GET is
      whole, as before, for Claude, Hermes and older pages; scripts/test-delta.mjs refuses a component that uses it.
    - A follower takes a failed look for what it is: nothing is known, look again. Only a job seen in an end state is over. (The Hub's
      `followGroup` counted a refused answer as "none still open" and showed three machines as "queued" for good.)
    - GET /api/hub/events and /api/hub/live answer `?have=` (rule 286); pages read them through `useParts`.
    - To see what an open page costs: count `Network.dataReceived` per address for a minute (a headless Edge on the live app, GET only).
    - A blocking program start is a stop of the whole server: `where gemini` ran 5 times a minute through `spawnSync`, a tenth of a second
      each. `resolveAcpCommand` keeps what it found for ten minutes (scripts/test-acp-lookup.mjs). Look for `spawnSync` in anything that
      runs by itself.

292. **A turn that runs for hours says what it has done so far, and asks at once.** (2026-12-30, found on this app's own run: three
    hours and sixteen commits into its first turn the Inbox said "Turn 1: first turn.", because `did`, `forMe` and `last` were read
    from the reply that ENDS a turn.)
    - `lib/turnSoFarRules.ts` (pure) reads the session's own record as it grows (`readOn`, rule 287): the commits of this turn and
      what the session last wrote between two steps. A commit is one whose command is `git commit` and whose result came back: git's
      reply line names it, a quiet one (`-q`) is taken at its command's word when the command didn't fail. Text that only looks like
      git's reply (a file, a log) is no commit. Thinking is not shown: only what the session wrote to the person.
      (2027-01-02) A `<<` after the commit on the same line belongs to it only when nothing joins another command in between (`stillIts`):
      a script's first line had stood there as work. Commits that only keep the books are no step (`BOOKS`: wip, fixup, chore, a merge, a write-up).
    - `PilotView.sofar` carries both to every page; a page waits at most 0.7 s for the first reading of a long record (1 GB: about a
      second) and has it at the next look. When the turn ends its commits stay with its line (`did[].steps`).
    - `keepSoFar`: lines under `FOR ME:` (and `SETTLED:`) written in the middle of a turn are taken over at once; `heardAt` says up to
      where, so an answered question doesn't come back from the same text. `mergeForMe(…, given)`: the session repeats a question at
      the end of its turn because it hasn't got the answer yet; that isn't a new question. They don't ring: the run goes on.
    - Only Claude Code and GLM sessions have such a record; others show what they did before.
    Tests: scripts/test-turn-so-far.mjs, scripts/test-autopilot-until.mjs.
293. **What the owner tells a session at work reaches it at its next step, not when its turn is over.** (2026-12-30. An answer to a
    question under `FOR ME:` waited for the end of a turn that can run for hours, and so did any other reply.)
    - The panel's `$.prompt.submit({ text, asUser: true, wait: false })` puts words into the running turn after the tool at work.
      Tried with real sessions on both versions here: Claude Code 2.1.358 reads them at the next step, in a window and unattended
      (`claude -p`); 2.1.332 ignores `wait: false` and types them in when the turn ends. So `takesMidTurn(version)` (since 2.1.358),
      and the panel says its version with every ask (`GET /api/hub/inbox?session=&v=&entered=`).
    - A message marked `now` is handed over once and kept as `<file>.json.given` until the panel says it was read (`entered`), or the
      session's record shows it. When its window stops asking first (three looks in a row, 25 seconds), it is sent again the ordinary
      way (rule 59). An unattended run gets `now` messages only; anything else would run after its job was over.
    - Replies: `nextStep: true` beside `whenFree` (Claude sessions, no branch, no files). `handSteps` gives it to a session at work
      without taking a place among the running ones. Where that isn't possible the job says so (`nextStep: false`, `STEP_LATER`) and
      goes in when the turn is over. The reply box of a session at work asks **At its next step** (first) or **When its turn is
      over**. What came of it is the end of that same turn (`settleHanded`).
    - The other doors: the Workbench's notes go in at the next step; the Hub, Telegram and JARVIS (`nextStep` in the manual) and
      Claude's and Hermes's `daedalus_reply_session` (`at_next_step`) choose it when the words are meant for work that is going on,
      and the card says which. Answers to a question, offers and "Go on" have no turn to land in and stay as they were.
    - Until it was read the session's page keeps the message below the thread (`unreadOf`): it had left the page the moment it was sent.
    - Autopilot: `answersNow` hands the owner's answers over while the turn runs, with `nowText` (their words, then the footer's mark,
      so nothing takes it for the owner sitting there). `told` keeps what it was given, so the same question at the end of the turn
      isn't new. One on its way when the turn ends waits up to 45 seconds for the panel's word, so it isn't told twice.
    - The app reads a plugin when a session STARTS: sessions already open keep the old panel, and the old way, until they are opened again.
    Tests: scripts/test-mid-turn.mjs, test-session-inbox.mjs, test-autopilot-until.mjs.
294. **What the owner said counts, however it got into the session.** (2026-12-30, found while building rule 293.)
    - Words typed while Claude works are no `user` row in its record: `{"type":"attachment","attachment":{"type":"queued_command",
      "prompt", "commandMode":"prompt", "origin"}}`. No thread, digest, search or note read those: 389 messages on one computer.
      `queuedWords` / `asMessage` (lib/midTurnRules.ts) turn one into the message it is; every reader of a transcript that looks for what
      a person said must take them (`QUEUED_MARK` for the quick look at a line). Notices, other sessions' messages and `isMeta` are not.
      The search index reads its older files again for them, a few seconds at a time.
    - What Daedalus's panel puts in carries `origin {kind:"plugin", name:"daedalus", asUser:true}`. It is the owner's own word, only
      nobody sits at the window (`via` in `readTurn`). Autopilot passed over it, so a "stop" sent from the phone into an open session
      did not stop it.
    - A command can hold texts for other programs (`<<'E'`): commits written there are nobody's. `ownWords` (lib/turnSoFarRules.ts)
      leaves them out; only what `git commit` itself is handed is read, as text.
    Tests: scripts/test-mid-turn.mjs, test-turn-so-far.mjs, test-autopilot-until.mjs.

295. **Looking at a page never makes the server wait.** (2026-12-30. /api/work took 1.5 to 3 seconds, /api/connections and
    /api/fleet-agents 0.7 to 1.4, and everything else on that machine stood still for most of it: pages, replies, heartbeats.)
    - `os.hostname()` costs an eighth of a millisecond on Windows, and "is this session here?" asked it for every session of every
      machine: 200 ms of processor time per look for Work alone, and about 60 such loops exist. `rememberComputerName`
      (lib/computerName.ts), the first thing instrumentation.ts does, asks once and puts the answer on Node's own `os`, which
      every bundle shares. Windows gives a renamed PC its new name with a restart, so it can't go stale.
    - `spawnSync` / `execFileSync` stop the whole process until the program is done. Use `runQuiet` (lib/runQuiet.ts), and
      `findOnPath` (lib/onPath.ts) instead of starting `where`: same answers, no program. A test lists the few that may stay
      (a Stop somebody pressed, a server only just starting) and fails on a new one.
    - `gh auth status` asks GitHub, half a second each time: pages take `ghAccountsKept` (five minutes, one when nobody is
      signed in); Test connection and the report ask now. A folder's repository comes from its .git files (`repoOfFolder`).
      `freshenFolder` waits for `git fetch` without holding anything up.
    - The shared copy of a session's conversation (lib/sessionDigest.ts) is made anew every five minutes while the session works, and
      each time its whole transcript was read: 1 GB and two seconds of processor for one of them. `claudeTurns` reads on (rule 287).
    - Health's line about schedules on a machine that isn't the master no longer tells of runs that failed there long ago.
    - A pattern can hold the server up as well, and for ever: `(?:"[^"]*"|\S*)\s+` repeated reads `""` in two ways, so thirty of them
      have 2^30 ways to fail. Three such patterns were live for a day (31 Dec 2026), all over what a session at work says or does.
      Inside a repeated group every sign must be readable in ONE way only (`[^\s"']` where a quote has a way of its own);
      scripts/test-patterns.mjs makes texts from every pattern in the code and fails on one that never ends.
    To find the next one: `node --cpu-prof` around the function a slow endpoint calls, on a copy of data/; for the disk, the
    server's ReadTransferCount (Win32_Process) every second shows when a big reading happens.
    Tests: scripts/test-standing-still.mjs, test-git-fresh.mjs, test-acp-lookup.mjs.

296. **One box finds everything, asked in one's own words.** (2026-12-30. The owner kept asking "where do I…?" in chat for things that
    had a ready answer; Ctrl K knew the names of pages only.)
    - `knownItems` (lib/quickFindItems.ts): every page (`FIND_PAGES`; a new page goes there too, the test compares it with the menu),
      every setting (`SETTING_PLACES`), every ready answer (`HOW_TO`) and every step of a page's own help. An answer that isn't
      found by the words someone would use gets `words` in helpContent, not a rule in the ranking.
    - `quickFind` (lib/quickFindRules.ts, pure, no imports): rare words weigh more, a word's forms meet by `stem`, other words for the
      same thing count a little less, and an answer that covers too little of the question isn't shown. No model, a letter
      typed is answered at once. Try a change on the questions in scripts/test-quick-find.mjs: they are real ones.
    - Conversations and projects by NAME only, from GET /api/find (the sessions list this machine has anyway: no machine is
      asked). A question about the app shows a conversation only when its name holds every word.
    - An answer opens in place; its button goes to the place itself. A step says where with `at` ("tab=rules",
      "#notifications"); a page's tabs are in its address through `useTabInAddress`, a part that isn't a Panel gets `Anchor`.
      A link to a page with tabs names the tab (Left to set up and "isn't being read" do).
    - The last lines hand the words to Help (asked at once: the person pressed it) or the Hub (typed in, never sent by itself).
    Tests: scripts/test-quick-find.mjs, test-controls.mjs (every address in SETTING_PLACES has its panel or tab).

297. **A machine that goes quiet takes nothing off the owner's list.** (2026-12-30. WINAI5 didn't answer for five minutes, and two
    cards with 14 questions its Autopilot sessions kept for the owner were gone from the Inbox: "1 waiting on you".)
    - What a page shows of another machine's is what that machine LAST said, marked with when that was, never "nothing" because it
      didn't answer. `look` (lib/autopilotFleet.ts) keeps every machine's last answer (data/fleet-pilots.json: a release restarts
      every server, so memory alone isn't enough) for 7 days; `keepPilots` (lib/autopilotViewRules.ts, pure) decides. A machine
      that ANSWERS and has none, or says "unknown peer endpoint", has none; one missing from the group's list for a moment is
      still kept (a heartbeat file that can't be read looks the same), one the owner took out isn't.
    - The card keeps its id, so the phone neither rings again nor takes its notification away. `quietSay` says since when, only
      after 90 s (an update is over by then); the Board counts such a run as pending, not running: that isn't known.
    - What the owner says to it (answer, leave, go on, rest, Stop) is kept in data/pilot-answers.json on the machine whose page
      they used (`tellPilot`), at once when the machine is known to be silent, else after one try. `pilotAnswersTick`
      (scheduler, every 30 s) brings it there when that machine answers, unless the question was settled or the run ended
      meanwhile. A Stop stands for everything else of that run. "Take it back" works until then. A refusal there is said on
      the question, which is open again. Every machine's GET /peer/autopilot lists what it keeps, so all pages show it.
    - "FOR ME: Nothing new." made a question "Nothing new." of itself: a list that is empty in words is empty (`EMPTY_LIST`,
      lib/autopilotRules.ts).
    Tests: scripts/test-autopilot-quiet.mjs.

298. **A server that stopped by itself is back in seconds, and says why it stopped.** (2026-12-30. WINAI5's server was gone from 7:46
    to 7:50 PM while the computer ran on. Rule 131 knows Windows' reasons only, Health said all was well, and the reason stood in
    log files on that machine that nothing shows.)
    - WHY: `stopsFrom` (lib/stopRules.ts, pure) reads data/server-events.log (starts, a sign of life every 10 minutes, now with how
      full the computer's memory is, exits), server.cmd's line with the exit code in data/server.log, crash files and Node's crash
      reports. An update's restart, a restart asked for in the app, update.cmd (-1 and back within a minute) and Windows' own
      restarts are not stops. `kindOf`: -1 / 1 = ended from outside (Stop-Process, Task Manager, taskkill), 0xC… = a crash,
      134 = no memory left for Node, 0xC000013A / 130 = its window closed. A stop is found by the server that starts after it, so
      the files are read once per start (lib/serverStops.ts) and travel in the heartbeat as `power.stops` (missing = an older
      version, which is not "never").
    - WHERE: Health "Daedalus keeps running" (warns for a day; three in a day fail, which is the only time it rings: rule 237),
      Fleet -> Wake & power cuts per machine, the "is back" message (`explainGap`, kind "stopped"), the Hub's snapshot.
    - SOONER: when its server ends, server.cmd has the watchdog task look at once (`schtasks /run`) instead of within 5 minutes.
      The watchdog decides as always (pause, build, port in use), so asking it once too often does nothing. After -1 it waits a
      minute: whoever used Stop-Process starts it themselves. Only when data/server.steady is there, written by a server that has
      run for two minutes: one that dies as it starts is left to the 5-minute round.
    - server.cmd is read by cmd.exe WHILE it runs, by position in the file, and an update replaces it under the running one. Add
      lines only BELOW the line that starts node; one byte more above it and the old cmd.exe goes on in the middle of a word.
    Tests: scripts/test-stops.mjs, scripts/test-server-cmd.mjs (runs the real file with a stand-in server, also replaced midway).

299. **A question that has to be answered by a certain time says so, stands first and rings before that time.** (2026-12-30. Two
    Autopilot runs kept 14 questions for the owner. Two of them named a time the next morning: "I need your answer before 9 AM ET on
    31 December". They stood somewhere in a card of ten, and such a card never rings, because the run goes on meanwhile.)
    - WHEN: `deadlineOf(text, said)` (lib/deadlineRules.ts, pure) reads it from the question's own words: "before / by / no later
      than / due / expires / works until" + a clock time, a day, or both, in its own time zone, counted from when it was asked. Only a
      real time counts ("before the campaign starts" is none), nothing in quotes, nothing that happens every day, nothing over 92
      days away; a zone it doesn't know = no time rather than a wrong one. On 427 real questions it found three times, all right.
    - It is read on the machine that SHOWS it (`dressAsks`, lib/autopilotFleet.ts; `withDue`, lib/board.ts), so runs on machines
      with an older version have it too. Sessions' own closing questions as well.
    - ORDER: within a day of it (`soon`) the card stands before everything else (`byNewest`, `roundOrder`), and in a card the nearest
      time comes first. A snooze ends before it (`ends`, rule 275). When it has passed the line says so; the question stays.
    - RING: once for each time, two hours before (`remindAt`), or at seven the evening before when that would be before 9 AM or after
      9 PM; at once when it is asked later than that. `remind.at` is the last time among those that are near, so answering the
      first of two doesn't ring for the second. Kept under `due:…` in the push state, so what a run keeps (`told`) still rings for this
      and for nothing else. Quiet hours hold it like any other. The alert says "Before 9:00 AM tomorrow: …" and the question itself.
    - ITS TAP: a run's card holds up to twelve questions, so the alert opens **One at a time** with that one on screen (`noteHref`,
      lib/inboxRules.ts); a session's opens its own card as before. Several alerts in one keep the ids of both links (`namedIn`).
      There too, one whose time has passed comes after what can still be answered in time (`askByAsk`).
    - Runs are told to name the time in the question (`untilFooter`).
    - A DAY THAT IS NAMED BUT NOT UNDERSTOOD IS NO TIME, never today's (2026-12-31, a second reader: "by 5 PM your time on Friday",
      "on Fri", "ET (2 PM PT) on Friday" and "next Friday" all rang the same day). What stands between the time and its day is read
      (`readWhen`); a day word it can't place (`OTHER_DAY`) drops the whole. "Tomorrow morning at 8 AM" is eight. "Every" and
      "weekly" count only for the time they are about ("approve the weekly report before 5 PM today" has one). A question ABOUT a time
      ("Is the shop open until 5 PM?", "May I tell them that we deliver by Friday?") isn't answered by it. Before changing the words
      here, compare old and new on real endings: 62,000 sentences, three read differently, all three better.
    - The buttons under what a run keeps: rule 302.
    Tests: scripts/test-deadlines.mjs.

300. **An address that isn't a page opens the page of that name, or offers the nearest ones.** (2026-12-30. The page called Email is at
    /mail, Networks at /environments, Board at /city; "/email" gave the framework's bare "404 - This page could not be found" and an
    error in the browser's log. A chat with an agent that was removed said "Loading agent registry…" for good.)
    - `lostPage` (lib/lostPageRules.ts, pure): one page goes by that name or address, whatever the capitals, plural or dashes
      ("/Inbox", "/client-pulse", "/schedules") = it opens by itself, with what follows "?" and "#". Anything less sure is a list: the
      page the rest hangs on ("/work/123"), a slip of one or two letters (never a word that is known here for something else), then
      the quick search's own answers (rule 296). Ids and numbers say nothing.
    - **Search** opens the quick search with those words (`mc-open-palette` takes `detail.q`).
    - `registryRead` (components/store.tsx): only after the registry was read is an agent that isn't in it gone.
    - The server renders ONE page for all such addresses (/_not-found), so what it draws may not depend on the address: `metaForPath`
      says "Page not found" for every path without a line in ROUTE_META, and the address is read in the browser.
    - The test also reads every link in app, components and lib and fails when one leads to a page that isn't there, and when a page
      has no title (lib/accents.ts) or isn't in FIND_PAGES (lib/quickFindItems.ts).
    Tests: scripts/test-lost-page.mjs.

301. **One at a time, every question an Autopilot run keeps is a card of its own.** (2026-12-30. Two cards held 15 questions. A
    round counted a card of ten as one, showed all ten at once, and **Later** put all ten off.)
    - `askByAsk` (lib/autopilotViewRules.ts, pure) splits a run's card on the page only (`part` on the item; the Board, the alerts
      and the list are as they were). Answers on their way (rule 297) aren't asked again. The ids name the question, not the moment
      the run stopped, so a round goes on when the first answer sets the run going again.
    - A run's questions stay together, in its own order; one with a time within a day comes first (rule 299); an alert that names
      the card brings all of them first (`of`, lib/oneByOneRules.ts).
    - Why the run stands still is said on each. Its own choice when it spares the plan ("Go on, use the rest" / "Let it rest") is one
      more card. Stop, Go on and Snooze belong to the whole run and stay on its card in the list.
    - Under "3 waiting on you" the Inbox says how many answers that is ("14 to answer in all").
    Tests: scripts/test-one-by-one.mjs.

302. **What an Autopilot run keeps for the owner is answered in one tap, by the answers that fit its words.** (2026-12-30. Two runs kept
    17 questions and not one had a button: "May I rename …?", "Copy the folder …", "Do you want …? If so, add …" each had to be typed,
    on a phone. Fifteen have buttons now.)
    - `quickAnswers` (lib/needsYouRules.ts, pure), read in `dressAsks` (lib/autopilotFleet.ts), so runs on older versions have them too.
      Yes / No: a single closed question that a yes answers whole. **It’s done**: something to do ("Before 5 PM, open …"). It’s done / No:
      a yes here is something the owner does ("If so, add …"). No alone: "any of them?". Nothing where only their own words will do
      ("tell me what to change", "who …?", "this or that?").
    - Rule 242's limits don't hold here, because the question goes along with the answer (`answersText`) and a tap can't land on another
      one. But a yes that may cost money, reach people or be hard to undo (`sure`) takes a SECOND tap, **Yes, go ahead**; the first sends
      nothing. The buttons under a session's own closing question (rule 242) are as they were.
    - A choice: runs are told to write the answers out at the end, "Which colour? [the blue one | the red one]" (`untilFooter`); they
      become the buttons and leave the shown text. Two to four, 60 characters each, or the text stays as it is.
    - A question is kept whole, up to 600 characters (`harvest`, lib/autopilotRules.ts): at 300 one stood in the Inbox cut off mid-sentence.
    - "Answer before Monday, 8 AM." after the question is only its deadline (rule 299 asks sessions to write it), not a call for the
      owner's own words (`BY_WHEN`): two real models asked that way in a rehearsal, and those questions had no buttons. And "Should the
      newsletter go to the 212 customers?" reaches people without the word "send" (`REACHES`): its yes asks twice too.
    - THE NO MAY BE WHAT COSTS (2026-12-31, a second reader): "May I keep the old photos? If not, I delete them for good." and "Is the old
      list still needed? If it isn't, I delete it." went on a single No. `sure` is `true` (the yes) or `"all"` (both: what follows a no is said to be costly, or the
      question is about how things are, not about doing something); `twoTaps` says which taps ask, `sureWords` what the second one says
      (**Yes, go ahead** / **No, I’m sure**; **Not yet** goes back). "Would you mind if …?" has no buttons: there a no lets it happen.
    - The second button stands where the first one was: for 0.7 s after the buttons changed, whatever changed them, a tap does nothing (`GUARD_MS`).
    - AN ANSWER GOES ONLY TO THE QUESTION AS IT WAS READ. The page sends the words it showed (`asked`); a question in other words by now, or
      settled, is refused with the reason (`GONE_SAYS`: said at the top, because the card goes) and the page looks again at once (`LOOK_AGAIN`).
      `sameWording` lets a version that cut or tidied the text pass. A typed answer remembers the question it was begun under.
    - `sameNeed` decides whether two lines are one question: names, numbers and "not" are never the word that may differ. Two lines of one
      reply are two things.
    - Before touching the words it goes by, run it over real questions and read what each kind picks; they stay out of the repository.
    Tests: scripts/test-quick-answers.mjs.

303. **Whoever doesn't understand something on a page points at it, and Help says what it means there.** (2026-12-30. Again and again the
    owner sent a screenshot or typed a label over to ask "what does this mean?": a switch, a choice, a field's name, a mail server's
    error. Help could only be asked by someone who had words for it.)
    - `PointAt` (components/PointAt.tsx, in the Shell) lays a clear sheet over the page, so the tap presses NOTHING under it; Escape
      or Cancel ends it, Tab + Enter works without a mouse. It takes the smallest thing with words of its own under the finger, the
      title of its box and up to 1,200 characters round it. What is typed in a field is never read, only the field's name. Mark a
      part of the page that is no part of what it shows with `data-point-ui`.
    - `openHelp("ask", question, about)` asks at once: the question is written for them (`pointQuestion`, lib/pointRules.ts, pure) and
      can be changed. /api/help/ask gets `about`, looks the manual up by it, and quotes it to Claude in <on_screen> as data
      (`pointedPrompt`): page text is often written by others, and can't close that box. No tools, as before.
    - A message of another program (a mail server, Windows) isn't in the manual: the answer may then be general knowledge, and says so.
      The better cure is a sentence in guideContent / helpContent whenever an answer has to say "the manual doesn't cover this".
    Tests: scripts/test-point.mjs.

304. **A branch is a copy: it waits for no window, and nobody waits for it.** (2026-12-30. A reply "as a new branch" that also waited its
    turn, the default then, waited for the session's window to be closed. Every later message to that session, an Autopilot run's
    first turn among them, had to let it go first: the run stood still for hours and no page said that it did.)
    - Who goes before whom, and what a session holds up, are pure: `goesBefore`, `inTalk`, `sessionHolds` (lib/waitLineRules.ts), used by
      `waitReasons` and `pump` (lib/sessionActions.ts). "The same conversation" means the one a job goes ON in (its result or live key);
      a branch has only read the other one.
    - A branch with "when it's free" waits for the reply being written now, so the copy has it, and for a plan at its limit. No more.
    - In the reply box, ticking **as a new branch** unticks **when it's free**; the owner may tick it again.
    - "NOTHING HOLDS IT UP" IS SAID ONLY OF WHAT WAS LOOKED AT (`mayStart`, 2026-12-31). The look (`waitReasons`) takes a moment, and
      whatever wasn't in its list counted as free: a message that came in meanwhile, or every one when the look failed, started
      in the middle of a turn. Now it starts only when the look was at it, and nothing goes before it in the list as it is at that
      moment. A `pump` asked for while one runs goes round once more, so nothing waits for the next tick instead.
    Tests: scripts/test-wait-line.mjs.

305. **An Autopilot run that stands still says so, and the owner ends it in one tap.** (2026-12-30. The run of rule 304 waited for hours
    and its line under "On Autopilot" looked like any other.)
    - `standsStill` (lib/waitLineRules.ts, pure): its next message has waited ten minutes for a window that takes none (no panel in it, rule
      59), or stands behind a message that does. Not while a turn runs there, and not for a plan's limit: those end by themselves.
      Ten minutes after the last thing that happened in the session, so nobody is rung while they work in that window.
    - `stuck` on the run's view → a card of its own, "Autopilot stands still" (`isStuck`, lib/autopilotViewRules.ts); it rings.
    - **Close that window** (`shutFor`, lib/autopilot.ts) is the owner's tap, never by itself (rule 118). It is judged again on the machine
      that has the window, and refused when something was done or is asked there. Never kept for a machine that doesn't answer (rule
      297): by the time it does, somebody may be at work in that window.
    Tests: scripts/test-wait-line.mjs, scripts/test-autopilot-until.mjs.

306. **A session on Autopilot says what it would choose, and that answer stands out; nothing is ever pressed for the owner.** (2026-12-30.
    Twenty questions waited in two runs, all clear and nearly all with buttons, and for each the owner had to work out alone what the
    session had known when it asked.)
    - It ends the line with it: "May I rename it? I'd say yes: its one contact works there." (`untilFooter`). `adviceIn`
      (lib/autopilotRules.ts, pure) takes it off the question, `adviceButton` says which button it means: only one it names outright
      ("Not yet: …", "Yes, but …" and "Yes and no" are none; advice inside quotation marks is somebody else's). Read in `dressAsks` (lib/autopilotFleet.ts); an older version shows it as the question's last sentence.
    - Shown as "Its advice · …" with that button filled (`Kept`, components/hub/Pilot.tsx). A yes that costs something still asks
      twice (`sure`, also when only the advice speaks of the cost). No button takes all the advice at once, on purpose: each of these is
      the owner's to decide.
    - Questions asked before: the next message asks ONCE (`advised`) for a view on those without one, by number: "ADVICE 3: I'd say
      yes, because …" (`adviceLines`, `adviseForMe`), also in the middle of a turn. Such a line is no new question and not in its last words.
    - Alerts and the brief carry the question alone. The same question asked again without advice keeps the one it had.
    Tests: scripts/test-advice.mjs, scripts/test-autopilot-until.mjs.

307. **An answer given to an Autopilot run stays to be seen, can be taken back or changed, and says what came of it.** (2026-12-30. Since
    rule 301 a tap brings the next question at once: a slip of the finger was gone from the page and on its way, and of an answer that
    counted the owner never heard again.)
    - "Your answers" (`Answered`, components/hub/Pilot.tsx) on the run's card, in On Autopilot and on the session's page: the question, what
      was said, whether the session has read it, what came of it. The line that says an answer was sent has **Take it back** too.
    - An answer waits in `run.answers` until the session's next message or step: until then "back" removes it and the question is open again
      (`autopilotTell`). Once it has it (`done.got`) only another answer helps: it is told "I changed my mind: …", what was said before, and
      to put back what can safely be put back. Only the last word goes, and going back to what it has sends nothing.
      "Leave it" from an outdated page never drops an answer. Working out the next message can take a minute (how much of the plan is used):
      one of its answers taken back, changed or read meanwhile = nothing is sent, and the next look writes it anew (`sameAnswer`).
    - What came of it: the message lists the answers without a result, up to three times, and asks for `OUTCOME 3: …` (`whatCame`,
      `outcomeLines`, `becameForMe`), also in the middle of a turn. Such a line is no question and not in its last words. Three days are kept.
    - "back" is not kept for a silent machine (by then the session may have the answer); a changed answer is (rule 297), and goes there unless
      it was answered anew since (`stillWanted`). A run on an older version sends no `answered`: there is nothing to press.
    Tests: scripts/test-given-answers.mjs, scripts/test-autopilot-until.mjs.

308. **What an Autopilot run built is tried while the run goes on, by looking only where people use the app for real.** (2026-12-30. The
    tester (rule 157) began when a run STOPPED, and a run "until I stop it" (rule 276) doesn't: two of them had 89 things to try and not one
    had ever been tried. A stopped run with more than twelve got one batch and no more.)
    - `dueRuns`: a stopped run until everything was tried; one that goes on every 20 minutes at most (`GAP_MS`), not while it rests to spare
      the plan, and only where `canTry` says so: the app has a known address, and either the run puts its work live or the address is on that
      PC (else the tester would judge an old version; the card then says "when Autopilot stops", `after`). What failed is told with the run's
      next message and tried anew after that turn, four times at most (`toRetry`, `TRIES`). Newest turn first (`openTests`).
    - WHAT FAILED IS NOT A FAILED CHECK (`CheckFacts.tried`, `triedText`): counted as one, three turns of findings sent a session back to its
      last good commit and six stopped it. It goes along with whatever message is next (after a rest, a limit, a broken turn too), eight at
      most, and only what the message NAMES counts as told (`Decision.told`): before, "Carry on where you stopped." marked them all. It
      also ends a wait for having nothing left to do. A session that names a told point under TESTS: again has put it right: open anew.
    - ONLY LOOKING (`TesterApp.live`, on unless the owner unticks it): "People use it for real". The browser itself refuses, not the prompt:
      every request that isn't GET / HEAD / OPTIONS is stopped (except while `login` runs), and so is an address that does something by being
      opened (`actsWhenOpened`: a verb with the one thing it is for, /orders/5/delete); service workers are bypassed and a page's own line to
      its server can't send. The tester is told what was stopped and marks such a point "needs a person". Never loosen this in words.
      The gate stands before EVERYTHING that can send, not only the first tab: another tab, a frame of another site, a shared or service
      worker each arrive standing still (`Target.setAutoAttach`, `waitForDebuggerOnStart`) and run only once they are held (`arrived`); the
      browser is ended before the line to it closes, or what stands still would go on. The tester follows a click into a new tab, and the
      browser's own boxes ("Are you sure?") are answered: Cancel, or OK when the click says so (one used to hold it up for good).
    - Two projects may both be called "web": a new app gets an id of its own (`freeId`), or it took the other's address and sign-in.
    - The owner says where it opens the app, in one tap: `sitesIn` offers the address the session itself names most (no mail addresses, no
      services); nothing is opened before that tap. **It works / It doesn't** beside each point settles it by hand; a wrong tap can be put back.
    - The tester's own Claude session is known beforehand (`--session-id`, `testersOwn`): its hooks make no event, or each batch would ring.
      It asks nobody for permission either (`MC_NO_ASK`, scripts/mc-hook.mjs): it has all it may use from the start, and what else it reached
      for became a "Missed approval" card after a ten-minute wait (2026-12-31).
    - The list travels with the run's card as counts only (`PilotView.tests`); the points are fetched when the list is opened
      (GET /api/autopilot?tests=<run>, READ op "autopilot-tests"). A run on an older version sends no counts: nothing is shown.
    Tests: scripts/test-tester.mjs, scripts/test-tester-look-only.mjs (a real browser against a made-up shop; skipped without one).

309. **The server runs in a scheduled task of its own, so that a number above it is hardly ever given out again.** (2026-12-30. WINAI5's server, "ended by
    itself (code 143)" in rule 298's words, had been ended by a coding session on that PC, to the second when its `timeout 115 node …` ran
    out.)
    - WHY: Git Bash (msys2 / Cygwin, `exit_process_tree` in exit_process.h) ends a Windows program by its number AND every program whose
      recorded PARENT number is one of those, without comparing start times. Windows gives numbers out again within seconds on a busy PC
      (a stand-in's came back after 540 program starts, and `timeout` on an unrelated tree then ended the stand-in: reproduced
      2026-12-30). Started by watchdog.ps1 with Start-Process, server.cmd's parent was that PowerShell, gone a minute later. The exit
      code is 128 + the signal: 143 for `timeout` and `kill`, 137 for `kill -9`; Ctrl+C there gives 130, like a closed window.
    - HOW: `Start-Server` (watchdog.ps1) starts the task "Mission Control Server" (no trigger, no time limit, priority 5 = normal,
      Interactive / Limited, MultipleInstances PARALLEL: after an update the old server.cmd is still in its minute's wait when the new
      one has to start; the port keeps two servers apart). The chain is svchost -> conhost -> cmd -> node, all alive as long as the server.
    - NOT IMPOSSIBLE, so never promise it: above svchost come services and wininit, whose starter (an smss.exe) ended at boot. Measured on
      Raider18 (2026-12-31): its number (1492) came back 0 times in 3,000 program starts, a just-freed one after 103 at the soonest and 374
      typically; numbers under 3000 went out 27 times in those 3,000. The stop is rare and the watchdog's
      round has the server back within 5 minutes (server.cmd, which would ask at once: rule 298, is in the same tree and may be ended
      too), so no keeper program holds that number.
    - AFTER AN UPDATE: `Start-Again` (scripts/self-update.ps1) asks the watchdog up to three times (its task takes no second request while
      a round is at work: IgnoreNew), then starts the server's own task itself (the watchdog starts nothing while a `next build` runs in
      any folder), and only then server.cmd directly. Health's watchdog line says when the server runs without its task (`serverTaskSay`).
      `Set-ServerTask` makes it when it is missing or differs, without an administrator. No quotes in its command line: conhost
      --headless drops them, so the folder is the task's working directory. When the task can't be made or started, or is
      switched off, the old Start-Process is used and data/watchdog.log says so.
    - WORDS: `kindOf` counts 129 / 131 / 137 / 143 without an exit line of the app's own as "ended"; `stopText` and Health name Git
      Bash. Health's watchdog line says when the server runs in its own task; `watchdog.ps1 -Status` too.
    - Don't start a long-lived program from a script that ends, where a coding session's time limit must not reach it. Ollama and the
      Hermes dashboard (rule 89's `launch`) still have a parent that is gone.
    - scripts/release.mjs runs its checks five at a time, so a slow test doesn't make a release slower: a test must not share ports,
      task names or folders with another.
    Tests: scripts/test-server-task.mjs (the real watchdog.ps1 with a stand-in server, port and task names), scripts/test-stops.mjs.

310. **What one session was refused is one card, answered once.** (2026-12-31. Eight missed approvals stood on one PC, seven of them one
    session's within an hour: seven cards, seven alerts, and seven messages to that session if each had been approved.)
    - `missedCards` (lib/missedRules.ts, pure) makes one Board item for each session from the snapshot's `missedPermissions`: its id is its
      oldest step's, `steps` lists them, `same` holds the id each would have as a card of its own, `about` is the session (a snooze goes
      along). One step = the card of rule 86, unchanged.
    - ALERTS: `freshWaiting` calls a card known when ANY of its `same` ids was told; the marks are `step:<id>`, so `settledTags` never
      makes a tag for a step and `freshToRing` can take them back. A step that joins or leaves doesn't ring; the first one after all were
      settled does.
    - POST /api/hub/permissions revive / forget take `ids` as well: each goes to its machine as before (`reviveFleet`, so an older machine
      understands it), then the session gets ONE reply with every step in full (`reviveWords`: only the very same ask is allowed). What was
      settled meanwhile is named, and doesn't stop the rest.
    - In the Inbox the steps have ticks, and the buttons are for the ticked ones (`forTicked`). The Claude app's panel leads to the Inbox
      for such a card: nobody approves a list they can't see. `ticksOf` decides: ticked are the steps that stood there when the card was
      first shown (`firstTicks`); one that joins while it is open starts without, and one left over stays without on the next card
      (`byHand`).
    - READ BEFORE YES: a line holds 140 characters, so a request also carries `full` (`askWhole`) whenever the line leaves something out:
      the end of a command, its line breaks, what an edit changes. The Inbox and the Board show it on request, for a permission card and
      for each step; the snapshot that goes to a model or another network never has it (`quick` only).
    - THE SAME ASK is judged by a fingerprint of all of it (`ask`, `askText`), not by the stored input, which ends at 4,000 characters:
      a line break is not a blank, leaving the sandbox is another ask, and how much of the same file is read is not. The session is told
      everything that counts (`askTold`): told only the path of a search, it would have asked for something else and been refused again.
    - THE HOUR OF A YES counts from the turn that was told of it (`grantStands`): that message waits until the session is free, up to a
      day, and the grant had run out by then (2026-12-31). After the hour from the tap only that very turn may use it, still once.
    - Only the tools whose line prints a path (Read, Edit, Write, Grep, Glob …) may leave the path out of `full`: "files: delete_file"
      hid which file.
    - A step names its file from the session's folder on, and the WHOLE path when it lies outside (`pathSaid`): that is why it asks.
    Tests: scripts/test-missed.mjs.

311. **Looking is not changing: a machine may let its unattended runs read.** (2026-12-31. Claude Code lets an unattended run read inside
    its own folder; every look outside it asks, and rule 22's ten minutes pass each time. One session lost over an hour to seven of them:
    a file of the same project one folder up, a search, `git merge-base`. The only setting that helped allowed everything.)
    - Bypass permissions (rule 111) has a level between off and runs: `reads`. It answers for Daedalus's own runs only, and only what
      `looksOnly` says merely looks; whatever else is asked waits as before. Off until the owner chooses it, machine by machine. A machine
      on an older version doesn't know the word and stays off: `setBypass` says so instead of showing a setting that isn't there (rule 25).
    - ALL OF IT HAS TO BE UNDERSTOOD (`plan`, lib/onlyReadsRules.ts, pure). The first version knew what is dangerous and cut the rest out
      of the text (comments, redirects, backslashes, loops), and a second reader got `rm` past it in a dozen ways before it was live: `echo \'; rm -rf x;
      echo \'`, `ls # look` with a redirect on the next line, `for PATH in ./tools; do …`, `uniq -- a.txt -out`, `sort --outp=x`. A check
      that reads a command must never change its text and never guess. So now: only characters whose meaning is known (`ODD`), words as bash
      reads them or no answer (`partsOf`: no backslash outside quotes, no $…, no *, no comment, no loop), each program with a list of its own
      options written out whole and a rule for each option's value (`told`). What isn't on a list asks. A new
      program or option: read its manual for what it writes, starts or reads by name, add it with the case that must ask.
    - NO GIT. The second version had each git command with its own list, and a third reader still ran a program through `git status` in a
      dozen ways: a project's settings name programs (core.fsmonitor, textconv, filters, a hook when the index is rewritten), a folder with a
      HEAD and a `commondir` is a project to git, `git show` in a partial clone fetches, history shows what a file used to hold. A session
      writes such files without asking. So a step with git in it asks, whatever it is; don't put it back command by command.
      PowerShell always asks (commas, colons, `Environment::` and short names mean things of their own there).
    - A `cd` counts for what follows first, after `;`, or after other cds joined by `&&`; never in a pipe. What comes after it by `;`, a new
      line or `||` also runs when the shell could NOT go there (`unsure` on its need), and bash can't go everywhere Node can (a folder's name
      over 255 bytes): `cd <such a folder>; grep -rn = .` searched the folder the step already stood in. So `look` keeps every place the shell
      may stand in (`Spot`, six at most), and the step has to be harmless from each of them.
    - WHAT MAY BE SHOWN is a list too (`plainFile`): code, writing, pictures and files known by their whole name (package.json). Settings, data and logs
      (.json, .yaml, .env, .log) ask: a sign-in can stand in any of them. Never a name that says keys (`keyName`), a hidden file or folder that
      isn't known (`hiddenName`), other programs' folders (`keptFolder`), a search for a key (`seeksKeys`). A name in code that says a key
      with something behind it (secret-key.ts, credentials_prod.py) is one too (`KEY_CODE_MORE`).
    - THE NAME CHECKED MUST BE THE NAME OPENED (`pathOk`). Claude Code leaves out spaces around a path, a file system may take two spellings of
      one letter for the same name, and past 255 bytes the shell and Node disagree: such a path asks. `diff -q` tells whether files are
      the same, which is a search; `--include=*.ts` may stand without quotes only in that shape and before `--`.
    - BY WHAT STANDS THERE (`looksOnly`, lib/onlyReads.ts): everything named has to exist and is judged by where it really lies (links, 8.3 names; a
      file with a second hard link asks, but one INSIDE a searched folder isn't looked for: making one takes a step that was allowed); once a folder was reached through a link, `..` is a no until a whole path is given. A search
      through a folder: `nothingKept` goes through it first and says no when a file in it holds keys by its name, also when only "which
      files have it?" is asked (six such questions told four letters of a key). It reads the folder a few names at a time and gives up at
      20,000. All of that within one second (`LOOK_MS`), else it asks: the hook waits three.
    - A missed approval whose steps all merely looked says that this could have been allowed (`READS_HINT`), only while that machine stands on
      off. The machine itself judges it after the request is written down (`looks` on the request): another one can't see its disk.
      The setting itself is the owner's: never switch it on for them, never from the web front.
    - The list of requests is kept short by dropping what a setting answered first (`trimmed`, `stillWanted`): 200 reads allowed by themselves
      used to push out the missed ones the owner still had to see.
    Tests: scripts/test-only-reads.mjs (every way past the first version is a case), test-only-reads-disk.mjs, test-permission-bypass.mjs, test-missed.mjs.

312. **A question that floats over the page is one question, and it can be put aside.** (2026-12-31. Three AIs asked at once: three cards
    filled a phone's screen over whatever page was open, with Allow or Deny as the only way to see it again, and none said which session
    asked.)
    - `inTurn` (lib/promptCardRules.ts, pure): the one that runs out first stands in front. Where a second would cover the page (narrower
      than 640 px or lower than 700, so also a phone held sideways) it is one card and "+ 4 more after this"; elsewhere up to three
      (`.prompt-roomy` / `.prompt-tight` in globals.css).
    - The LISTS follow (`givesUp`, lib/snoozeRules.ts, in `byNewest` and `roundOrder`): the Inbox had a question with six minutes left
      behind one that had until tomorrow, and one at a time even behind a missed one, which waits two days.
    - "Not now" folds what stands there into one line ("4 questions: allow or deny? 7 min left") that opens it again; a new question comes
      up by itself. It answers nothing, and is kept for that tab only (sessionStorage).
    - A question floats UNTIL IT HAS A CARD ON THE PAGE (`useShowsPrompt`, components/hub/promptsOnPage.ts: each card of the Inbox says so
      itself), not "nowhere on the Inbox": that list is made every ten seconds and takes up to nine, and a question from a terminal
      gives up after sixty. Filtered out or one at a time, it floats again. One that was answered in the list doesn't float up once more
      while the next look is on its way (`promptAnswered`). Its card says how long it still waits (`stands`) and has **Always allow** where
      the floating one has it; not for a member (`boardFor`): that is a lasting rule.
    - A card that has just come under the finger takes no tap for `SETTLE_MS`: the second half of a double tap on Allow would otherwise say
      yes to the next question, unread. Any list whose buttons move up after a press needs the same (`useSettled`; the Inbox's list has it).
      It compares what stands there with what stood still, while drawing: an effect that switches buttons off comes one moment too late.
    - TIME: `expiresAt` is a moment on the asking PC's clock, and one a minute behind had its question hidden here while Allow still
      worked. Whoever hands questions on says how long is LEFT (`leftMs`), and whoever gets them counts from there (`onThisClock`, at
      both steps: PC to PC, and to the browser). A page never drops one by its own clock; its machine lists only what waits.
    - "Always allow" is the owner's: not on a member's cards, and the route refuses it from anyone else (403).
    - The floating box is as wide as a phone: it lets taps through (`pointer-events-none`), only what is in it takes them.
    - The machine that has the session writes its title into the request (`session`, within a second, beside rule 311's look at the disk and
      not after it: the hook gives up after three). The Board's
      card said no project at all: the snapshot read `project`, which a request doesn't have; it is the folder's name.
    Tests: scripts/test-prompt-cards.mjs.

313. **"Which project?" is asked once for an app, not once for each of its failures.** (2026-12-31, found by looking at the live Inbox: two
    failures of one unmapped app stood there as two cards with the same question, and an answer to one left the other asking, saying the
    app "isn't on your project map yet" when it was. A question about X that several items share belongs on one card, by X.)
    - `incidentItems` (lib/incidentRules.ts) makes one card per app (id `agent:incident:app-<app>:unplaced`, so a later failure joins it):
      what waits for the answer, newest first, and "Close all N". `goAlong` places the others too, on the tap and when the map is saved,
      by the name their alert gave (its text only when it gave none: it may mention another app). Each goes on by its own trust; none
      starts because its neighbour was tapped, and none says it is starting.
    - An alert that names no app has no app: "Unknown app" is a label, never a key (`namedApp`, `placeKey`; two unrelated alerts stood
      on one card, and one answer would have placed both). A name written two ways ("My App", "My-App") is one app.
    - `withApp`: an alert's title often begins with the app ("Shop: checkout is failing"); don't write the name twice.
    Tests: scripts/test-incidents.mjs.

314. **Words someone wrote never become part of a command line.** (2026-12-31, found by reading every place that starts a program.) The
    message to Hermes and Talos, and an alert sent through OpenClaw where no bot token is set, were put between quotes (JSON.stringify)
    and given to cmd.exe, which doesn't know \" for a quote sign: after ONE `"` in the text, `& something` in it ran as a command,
    also when the program itself isn't installed. An alert holds an email's subject or an error's title, so the words needn't be the owner's.
    - `howToStart(program, args)` and `startCommand(template, input)` (lib/plainStart.ts) say how: the program is started directly and
      each argument arrives exactly as it is, line breaks included. An npm launcher (.cmd) is read for the script behind it and run
      with node. Only a batch file someone wrote, or an owner's command with | & < > in it, still goes through cmd.exe: then the
      words lose what could end their quotes (`"` becomes ', % becomes the wide ％, a line break a space), which holds however often a
      shell reads them again. A program that isn't there is said in words, never given to a shell to look for.
    - AN OWNER'S COMMAND CAN STILL HAND THE TEXT TO ANOTHER PROGRAM AS CODE (2026-12-31, a second reader): `cmd /c tool {input}` (cmd.exe
      reads it again: the program behind /c is started itself), `powershell -Command …`, `bash -c "… {input}"`, `wsl`, `ssh`,
      `python -c`, `node -e`, or {input} inside longer quotes in a line with a pipe: refused, with the reason in words
      (`readsAsCode`). As a word of its own behind the code it stays a word. And only npm's OWN launcher is read for the script
      behind it: a file someone wrote that looks like one may set something first.
    - A shell is fine for FIXED words, checked ids and a prompt on stdin. scripts/test-plain-start.mjs lists every file that starts
      something with one and why; a new one fails there. Never build `"${text}"` for a shell.
    - Found with it: a Hermes goal could not start (`hermes chat` has no -z, and its words fell apart: now `-q`); the Telegram
      standby ran OPENCLAW_CMD, the whole line for an agent message, with "gateway start" behind it (now the program alone).
    - Don't try Hermes with a throwaway HERMES_HOME: its starter then begins to build a whole installation there.
    Tests: scripts/test-plain-start.mjs.

315. **What Daedalus starts in the background has a console of its own, or a Ctrl+C meant for it ends Daedalus.** (2026-12-31. Health on one PC
    said the server's "window was closed, or Ctrl+C was pressed in it", but the watchdog had started it: there was no window. On another PC
    the logs still had it to the second: Ollama's app began to update itself at 12:11:07, stopped the running Ollama, and the server's log has
    SIGINT at 12:11:11. Five stops on four PCs in two weeks carry that number, 130.)
    - Ollama's app stops an Ollama by attaching to ITS CONSOLE and sending Ctrl+C / Break, which reach everyone in that console. `launch`
      (lib/daemons.ts, rule 89) said that it gave each daemon a windowless console of its own. It didn't: libuv leaves CREATE_NO_WINDOW
      out as soon as ONE of a child's stdio is a file handle, whatever `windowsHide` says, and `launch` handed over the log. So every
      daemon sat in the server's console, and "no windows" was true only because the server's own has none.
    - Now a starter in between (`STARTER`, lib/daemonRules.ts, run with `node -e`) is started with stdio "ignore", so its hidden console is
      new; it opens the log itself, and the daemon and its helpers share THAT console. Measured with a real second Ollama: a console
      of its own, three model loads and unloads, no window.
    - A new long-lived program goes through `launch`. A short one gets pipes or "ignore", never a file handle, unless it is `detached`.
    - "Write to nowhere" is `os.devNull`: `openSync("NUL")` makes a real file of that name, which Explorer can't delete.
    - WORDS: a stop counts as `hidden` when server.cmd wrote its "starting" line for that run (it does so only without a window). SIGINT
      or SIGBREAK (without a signal: 130 / 0xc000013a) is then "another program's Ctrl+C reached it", anything else of kind "closed" is
      Windows ending the session. Not by the number: the app leaves with 128 on a Break as well as when its console is closed.
    - After a Ctrl+C the old server.cmd stays behind, waiting for ever at "Terminate batch job (Y/N)?" in its hidden console; the quick
      restart (rule 298) doesn't run then and the watchdog's 5-minute round starts the server. Harmless: its task allows a second one.
    Tests: scripts/test-daemons.mjs (on Windows a real daemon sends a Break to its console, and the "server" has to stay up), test-stops.mjs.

316. **Every save goes through the one careful helper.** (2026-12-31, after rule 285: 47 places still made their own temporary copy,
    17 more had a retry loop of their own, twelve renamed without one, and 65 wrote JSON straight over the file.)
    - `replaceFile(file, text)`, or `replaceFileSync` for the few that can't wait: it makes the folder, writes a copy with a name of
      its own, puts it in place, waits for whatever has the file open, and leaves no copy behind. Never `fs.rename` a copy yourself,
      never `writeFile(file, JSON.stringify(…))`: scripts/test-safe-write.mjs goes through lib/ and fails on a new one, with the few
      exceptions named there and why (a claim that must be written with "wx", a lease, a log, a folder that moves).
    - The copy's name holds a random part: the server has two module instances with ONE process id (rule 1), and two saves in the
      same millisecond wrote into the same copy.
    - `.env.local` is every setting of a machine. A change to it adds one line to what was READ: only "there is no such file" may
      start an empty one; a busy file refuses the change (`setEnvVar`, lib/envFile.ts).
    - **What is read to be changed is read with `readStored` / `readStoredSync`** (rule 285), also a settings file of a few lines: with
      `catch { return {} }` over a plain read, a busy moment is an empty list, and the careful save then writes that emptiness over
      everything (found in about 50 files).
      A plain read is for a file written whole each time, or one that others deliver: the same test holds both lists, and why.
    - **A file that holds something back never opens because it was busy** (web front off / view, Replies from my other machines, a
      machine's session limits, the fleet pause, a module): `readSwitch` / `readSwitchSync` give what it said LAST; the defaults only when there
      is no such file; never read yet = the strictest, chosen by the caller. "Can't be read, so the defaults" stood in all five.
    - Only our own files are ever put aside when damaged (data/, and `Agentic OS/` in the vault). Claude's own settings are read
      through a shared helper too: they stay where they are, whatever is in them. PowerShell's mark at a file's start isn't damage.
    - Something taken out of a queue by renaming it and then not readable is put back (`readTaken`, lib/sessionInbox.ts); a "stop" for
      a project run that can't be read yet waits up to ten minutes for it instead of being dropped.
    - A log grows by its last line, so it isn't replaced like a list: `shortenLog(file, was, text)` does it only when nothing was
      written meanwhile and nobody has it open, else at the next look.
    - **A note that is changed and written back whole is read with `readText`** (shared memory, goals, journal, profile, the task board,
      project pages): null = there is none; busy = tried for two seconds, then told (503). `readFile(…).catch(() => "")` stood in all of
      them: one busy moment while an agent added a goal, and that goal was the whole list. The test names the places where such a read
      is only looked at. What a check must see (the keys in a note before the nightly copy to GitHub) counts as NOT checked when it
      can't be read: that note stays as the last copy has it (`git reset`, not `rm --cached`, which took it out of the copy).
    - **A page never lets anyone write into what it couldn't read.** An empty list shown for a failed load was saved over the real one
      by the next click (Goals, Journal, Shared memory; also an agent's `<goal>` tag): `askFor` + `NotRead` (components/ui/NotRead.tsx).
    - After a failed read of a file (`unread`): nobody has read it since = its saves are refused for a minute; somebody has = only a save
      that would drop more than half of it, because another reader's success says nothing about what THIS save was made from. What is
      written whole and never from a reading (a pause, a switch, a map that is rebuilt) uses `replaceWhole`.
    - A damaged switch file is never put aside (no file = the defaults = open): its last known value is written back. Never read yet =
      the strictest: paused, no routine work through the local door, a viewer on this machine's screen.
    - Another program's file that can't be read is never written (`readCodex`, lib/hooks.ts: Codex's settings would have been one line).
    - `sweepAll()` (four minutes after start) removes copies a stop in the middle of a save left behind, when a day old: in the app's
      folder (`.env.local`), data/ and its folders, and in the vault `Agentic OS/`, Cluster and the folders in both.
    - A lib file that imports "./safeWrite" can't be loaded by a test on its own: `registerHooks` before the import, as in
      scripts/test-hooks.mjs.
    Found in the same look: an hour is written by `hourText(h)` (lib/hourWords.ts: "6 AM", not "06 AM"; scripts/test-hour-words.mjs),
    and a site check that ran for nobody says so instead of "nothing serious" (lib/agentWaitingRules.ts).
    Tests: scripts/test-safe-write.mjs, scripts/test-hour-words.mjs, scripts/test-agent-waiting.mjs.

317. **The owner's list of questions is the owner's.** (2026-12-31. A coding session that looks something up through the Claude connector
    asks the Hub like a person does, and rule 158 keeps every question: the newest ones in Recent questions were nearly all a session's
    "Read only: …", and what the owner had asked stood below them.) GET /api/hub/history?mine=1 leaves out what came through the
    connector, on every machine, and `claude` says how many there are; `searchHistory`'s `mine` counts only while nobody searches,
    because whoever looks for words wants them wherever they are. Recent questions asks for `mine` unless another choice is made
    under **Asked from** ("Without Claude's" first, "Asked anywhere" for everything), and a line under the list says how many are left out,
    with **Show them**. A machine that doesn't know `mine` yet sends them all: `mergeHistories` leaves them out again.
    Test: scripts/test-hub-history.mjs.

318. **A conversation comes without what is folded away, and only what is new.** (2026-12-31. The newest 600 entries of a long session were
    2.3 MB, nearly all of it the input and result of tool calls in closed rows, and an open page fetched the whole of it every four seconds
    while the session worked: rule 258's `have` helps only while nothing happens. And a row was named by its place in the window, so each
    new entry closed the row somebody was reading.) lib/threadPartsRules.ts, pure:
    - GET /api/hub/sessions?thread= | lanThread= | jobThread= with `light=1`: `blocksOf` puts the entries in blocks of 40 by their place in
      the WHOLE session (a newer one moves no older one, but for a record that throws its oldest away: ACP's, after 1,500), rule 286's `partsOf` sends the blocks whose print changed, `threadOf` puts them
      together on the page. A page may name 60 parts, so a very long session gets bigger blocks (`BLOCKS`).
    - `lighten`: a long tool call comes with its line and `more`. A question's input stays (its words and choices are read from it), a short
      call comes whole, and a call without a result still has no `output`, which is how the page knows. Whoever reads `input` or `output`
      of a thread must not ask with `light`: the Hub, the connector, the digest and lib/asked.ts don't.
    - `&entry=<id>&at=<place>`: one call whole, when its row is opened, and again when its result comes. Also on GET /peer/thread. An id alone
      isn't enough: some models count their calls from 0 in every reply, and Hermes calls without an id are numbered the same way, so the row
      "first" opened with the input and result of "second" (found by the independent reader). `entryOf` takes the one nearest to the place, and
      what a row fetched is kept with the step it was for.
    - An older machine sends everything (with `tag`): the machine that asked it makes it light, and a page asking an older one still draws it.
    - A row is named by its place in the session (`from + i`), and SaidEntry / ToolEntry are `memo`: an unchanged entry is the same object.
    Measured on a made-up session of 800 steps: 83 KB to open it instead of 2.3 MB, half a kilobyte per look while nothing is new, two
    to four for the next steps. Test: scripts/test-thread-parts.mjs.

319. **Two hands in one note: only what was changed on the page goes into it.** (2026-12-31, found while going through every save. Goals,
    Journal and Shared Memory save the WHOLE note a moment after the last key, so an agent's journal line, a goal added from a chat or
    a line typed in Obsidian since the page was opened was gone with the next letter typed.)
    - lib/noteMergeRules.ts, pure: `mergeText(was, mine, now)` works out by lines what each side changed since `was` and puts both in.
      The same lines changed on both sides: both stay, nobody is asked. `mergeTicks` does what the page did (tick, remove, add) to
      the list as it is now. `caretIn`: where the caret belongs afterwards.
    - PATCH /api/vault/goals, /api/vault/journal and /api/memory take `was` (what the page started from) and answer what the note says now.
      PATCH and not PUT, though both do the same here: a machine from before this rule has only PUT, and that writes the whole text over the
      note. It answers PATCH with 405, and the words wait until it is updated (machines update minutes apart, pages come from the front at once).
      Only what differs travels (`wasCut`, `cutWas`/`wasFrom`). Without `was` (an older page, another program) it is as before: the whole
      note is replaced. POST /api/vault/goals { text } adds one
      goal: never read the list, add to it and send it back for that.
    - lib/vault.ts: every change of one note waits for the one before it (`inTurn`), agents' lines included. A new one that writes a note goes
      through it too. The profile that was put right by hand while it was being written anew stays as it is (`writeUserProfile`'s `was`).
    - Every save has a number. A save whose answer never came may have arrived all the same, and that can't be told from the words: the next
      one names the numbers before it (`tried`), and the machine knows which of them arrived (`saveOnce`, lib/noteSaves.ts: the texts are
      kept three days in data/note-saves, then 65 days their numbers alone in old.txt: the browser comes back with its words for 60). One that comes in late, after a newer one, does nothing. The note is read last, right before it is
      written: whatever stands between the two is time in which another program's line is lost.
    - The web front may answer from another machine, whose copy of the note is older until OneDrive has caught up. A line that is missing there
      was not taken out by anybody: the page says which machine it has the note from (`on` → `from`), and `mergeText(…, apart)` then only
      adds.
    - What is typed is kept by lib/keptNotes.ts, outside React: one save at a time, each from what the last one left. lib/noteKinds.ts has
      the three kinds. components/ui/useKept.ts shows one of them and `useCaret` keeps caret and scroll: a page that lets somebody write in
      a note uses both, and a text put in by the page itself (dictation) goes through `change((now) => …)`. Nobody waits for a save: another
      day or page opens at once, and a line on every page (`KeptNotes`) says which words aren't saved yet.
    - What isn't saved is also in the browser (localStorage `mc-kept|…`, with its network) and is sent on the next visit: at once after a
      reload, after 90 s when another tab left it. A page never reloads by itself while something is unsaved (`mayReload`). An answer to a
      read that was asked before the last save is no news (`asked`).
    - What a second reader found before it went out, ten things, all put right: lines are compared without their trailing blanks, so words typed
      after a pause aren't doubled, and the page's own line is the one that is kept; `appendMemory` and `appendJournalEntry` strip nothing and
      start a new line where the note has no line end; a goal that is there already keeps its words however long or empty it is
      (`GOAL_MAX` is for new ones); two equal goals are told apart; very long notes are compared in pieces, cut at lines that stand once in both.
    - A save that fails says so once ("not saved yet, trying again") and tries again by itself after 5, 15, 30 and then every 60 seconds,
      also for a day or workspace that isn't open any more; what couldn't be saved is there when that note is opened again. When the page is put
      away (`visibilitychange`) the last words go out at once. All of it is in lib/keptNotes.ts: don't write a second timer in a page.
    - A second reader found twelve more in the finished rule and a random test of two devices with a bad connection six: a merge takes only
      what each side really CHANGED (`made`), never its whole stretch, or lines somebody took out come back; an empty line is worth less than
      one with words when lines are compared, or a paragraph is paired with a blank.
    - A save the server won't take however often it comes (400, 403, 413: `refused`) isn't tried again by itself and doesn't keep the page from
      loading a new version; `KeptNotes` says why, on every page, with Copy and Throw away. Unsaved words are given up 60 days after the
      FIRST of them (`since`), not after the last try. A page that holds refused words says so every 40 s (`hold`), or another tab takes them
      for a dead page's and both show them; what is copied is what stands there now, and "Copied" is taken back when it is typed on.
    - Whose words they are is kept with them (`personNow`, with the network): somebody else who signs in at that browser neither sees nor sends them.
    - A record of a save that can't be read just now (data/note-saves, held by a virus scan or a backup) proves nothing: 503, and the page sends
      again. Taken for "it never arrived" it wrote the words twice. A record that is damaged (the power went away under it) did arrive, only its
      words are gone: a line that goes on from it is that same line (`typedOn`). old.txt is asked for old numbers alone: when it can't be read, a
      new save is no concern of it.
    - Another page's words are taken only when they were seen unchanged at two looks: a computer that slept wakes all its pages at once, and the
      page they belong to must get a moment to say that it is there. A page that finds its refused words taken over lets go of them (`letGo`), or
      what was thrown away in one tab came back in the other. `held` is what the browser really holds: with its storage full, words that are
      nowhere else keep the page from loading itself anew.
    - Whatever changes a note by an event (a key, a dictated phrase) hands `change` a function: several can come before the page is drawn again.
    Tests: scripts/test-note-merge.mjs (thousands of random changes on both sides, with and without a lost answer), scripts/test-use-kept.mjs
    (the page's side, with a stand-in for React), scripts/test-kept-notes.mjs [seed] [runs] (random days on two devices, with lost requests,
    lost answers, late arrivals and reloads, also with a second machine: run it with a few hundred days when the merge or the keeper
    changes), scripts/test-safe-write.mjs.

320. **A page belongs to the network it was opened for.** (2026-12-31, found while making rule 319's words safe.) On the web front the
    picked network is a cookie, and a cookie is every tab's. Somebody with two tabs who switched one of them to another network sent what
    they pressed or typed in the other one, which still showed the first network, to the second: an answer, a setting, a journal line.
    - lib/pageNet.ts asks /_front/api/state once per page which network it was opened for and then wraps `window.fetch`: EVERY /api request of
      the page names it (x-mc-net), whoever makes it. A request that names a network itself keeps its own. At a machine (404) nothing is named.
    - Until it is known nothing is assumed: a note is not saved, and what is kept in the browser is not sent. The front says nothing about it
      for the first seconds after a start (`netUnsure`): it doesn't know the other networks yet and would have said "your own".
    - The TAB remembers its network (sessionStorage `mc-net`, `pickNet`): loaded again, by hand or after an update, it is still that one's,
      whatever another tab picked since. It is read before anything on the page asks and named from the first request on: before that a tab at
      home showed the other network's goals after a reload, and saved one of them at home. A link that opens a network (/_front/env/…, seen by its
      redirect) goes before it, also when the worker's offline page stood in for it and loaded the address again (a "reload" with a redirect).
      Is it none of theirs any more, the page takes the picked one and loads once more. The browser's Back to a page it had kept as it was
      (`pageshow`, persisted) runs none of its code again: the tab is put on that page's network then.
    - A tab whose network has no machine connected, while another network is picked, gets the app and only errors in it: the front can't see the
      tab when it answers the page. /_front/api/state says so (`away`), and the page loads its own address once more with ?mc-net=<its network>
      in it: the front answers THAT with the "isn't connected yet" page, and the page takes it out of its address again. It never picks a network
      for that: the picked one is every tab's, and a tab in the background, loading itself anew while a network's only machine restarted, moved
      every new tab to that network.
    - Every request also says whose page it comes from (x-mc-who). The front answers 401 when somebody else has signed in at that browser since:
      a page left open would have gone on saving under the new name.
    - `netNow()`: undefined = not known yet, null = a machine's own page. What a page keeps in the browser is kept WITH its network.
    - A picture or a file that the browser fetches by its address (`src`, `href`) can't send a header: `ofNet` writes the network into the
      address (?mc-net=, GET only). The test refuses a plain one. A link that changes something must be a request.
    Tests: scripts/test-page-net.mjs, scripts/test-front-envs.mjs, scripts/test-front-hold.mjs (right after a restart).

321. **Someone else on a calendar entry doesn't make it a meeting.** (2026-12-31, seen in the owner's own calendar.) Rule 144 briefed every timed
    entry with another person on it. Of six such entries in 36 hours one was a meeting; the others were the trash, a party, a timesheet that was
    due. "Trash and Recycling to curb" had rung with a brief about who would be there, and 70 minutes later with a follow-up email to send.
    - `briefWhy` (lib/meetingRules.ts, pure) says yes, or in a few words why not; the page shows the words under the entry. No brief: no length
      (under 5 minutes); a name that reads like a reminder or a private date; the owner declined it, or everybody else did (Graph's
      `responseStatus`, an .ics file's PARTSTAT). A call link, or a name that says people talk ("Reminder: call with the bank"), makes it one.
    - The words count only where they end the thought ("Grant deadline", "Party at ..."), not in front of a noun: "Holiday campaign with ...",
      "Deadline extension", "Wedding venue website" are work. A missed brief says nothing, a needless one is a nuisance: in doubt it is a meeting.
    - The owner's own word goes before all of it, for every entry of that name (`choices` in data/meetings.json, `seriesOf`): Never brief it /
      Brief it each time, under the entry and on a brief. Only what is cancelled, lasts all day or was declined gets none all the same.
    - A brief the owner asked for on something that is no meeting (`onlyAsked`) gets no follow-up by itself.
    Tests: scripts/test-meetings.mjs.

322. **An empty list is only empty when somebody has looked.** (2026-12-31, by opening all 61 pages while the server answered 503.) 28 of them
    said nothing at all of it, and what they showed was wrong: "ALL SYSTEMS NOMINAL. Nothing is blocked on you", "NOTHING SCHEDULED", an
    empty vault, no engines. In normal use not one read of any page fails, so one that does is worth a line.
    - lib/readWatch.ts wraps `window.fetch` and notes, for the page that is open, every GET /api that has had NO answer yet (no connection,
      408, 429, 5xx). components/CouldntRead.tsx, above every page, then says that what looks empty may not be, with "Load again", unless the
      page says so by itself (its text holds the server's words, or one of the usual ones: `pageSays`). A 404 that isn't JSON is an address
      that the machine doesn't know: an older version, said as that. A later look that fails says nothing: what was read is still there.
    - A new page needs nothing for this. It should still not CLAIM anything before its first answer: "Looking...", not "all is well"
      (AttentionPanel). A read of the frame that every page is empty without goes in `FRAME`, one that no page shows in `ASIDE`.
    - What is asked only once is asked again until there is an answer (`untilAnswered`): the list of engines and the vault's state were read once
      for the whole visit, so one bad moment left "No agents" or "vault offline", and a server's error was told as "vault not reachable".
      `vaultOk` null means nobody knows: only `false` is "offline".
    Tests: scripts/test-read-watch.mjs.

323. **A scheduled run isn't lost because it couldn't be done at that minute.** (2026-12-31, found by going through the kept missions: twelve
    scheduled runs in a row, 25 October to 4 November, had failed on a Claude sign-in that had ended.) A slot was moved on before it ran, so one
    that failed was gone until the next day or week, and one that a restart cut off left no trace at all.
    - `owed` on the schedule (lib/owedRunRules.ts, pure) says what still has to be done, for what it waits (`signin`, `limit`, `moment`: no
      answer came, `cut`: the server went away under it) and until when it is of use: an hourly one an hour, a daily one ten hours, a weekly one
      three days, and never within half an hour of the next. A mistake in the task, a wrong agent or another tool's sign-in isn't put off.
      A run that used up its whole time gets one more try, no answer three (5, 20, 60 minutes), a cut-off one two.
    - `checkDueSchedules` asks `stepFor` every half minute. `running` marks who does a run (process and start time): a mark of another run of the
      server means it was cut off. Run now is never put off and never repeated; done by hand, what waited is settled. A backup's copy of the list
      carries neither (`cleanRemoteSchedules`), and what it did meanwhile settles an old wait.
    - While Claude is signed out here, a run whose agents are all Claude isn't started in vain (`claudeReady`). Another machine of the same
      sign-in writes it (`runOrStandIn`, lib/standIn.ts, rule 261's way: over the LAN, no tools) from the prompt and up to three notes it names
      (this vault only, never Cluster/, nothing hidden). It is told to answer NEEDS TOOLS when it can't be done without: then the run waits for
      this machine's own sign-in (`here`) rather than come back hollow. Tried with real Claude: data in the prompt, a named note, a web page.
    - The status begins "waits: " and holds no word that reads as a failure (`badStatus`, `lastRunFailed`): amber on Schedule, a warning in
      Health (`waitingText`), a line in the morning message. The brief's own time counts as passed at once for a sign-in or a limit, so that
      message doesn't wait; not for a moment's failure, which is tried again within its twelve minutes.
    - Every change of data/schedules.json is read, changed and saved in one go (`change`, synchronous): runs that ended together, the page and
      a backup's changes could each write back a list without what the other had just saved.
    Tests: scripts/test-owed-runs.mjs (the rules, then the real scheduler with a movable clock), scripts/test-stand-in.mjs.

324. **Two pages don't contradict each other about what waits.** (2026-12-31, seen on the live Overview: "Nothing is blocked on you" beside an Inbox
    with six.) Its Needs Attention card looks at approvals, missions and schedules only. It now takes the menu's own count too (`useWaiting`):
    something in the Inbox is said with a link, and all is well only when both have looked and found nothing. A page that says "nothing" about
    something the Inbox also counts must ask that count.

325. **What the owner said once needn't be asked again.** (2026-12-31, from the live runs: five of the twelve questions of one session were of one
    kind, may it press this or that button of the owner's app once.) A question of yes or no that an `until` run keeps has a tick, "And for every
    question like it, from now on"; the answer then stands in `standing` of the run (lib/autopilotRules.ts, 20 at most) until the owner ends it or the
    run stops.
    - The session decides what is like it, so it is told narrowly (`standingText`): the same kind of step, no bigger and no dearer, that reaches
      nobody and loses nothing that one wouldn't; in doubt it asks. It goes with every message, and each use comes back as `STANDING <n>: what
      it did`, listed under **Your standing answers** with **Ask me again**. An answer that is asked twice (rule 302) says that it would do the
      same without asking. This is no button that takes all the advice at once (rule 306): the owner says it of one question.
    - A machine takes it only when its run says that it can hold one (`canStand`: `standing` in the view; rule 25). The tick isn't offered on a choice.
    - No question leaves the list without a word: a reply brought 15 at most and the list held 12, and what was over was dropped in silence. Now
      both are 40, and one that still doesn't fit is written into the run's notes. The card shows six, then "Show all N questions".
    Tests: scripts/test-standing-answers.mjs, scripts/test-autopilot-until.mjs.

326. **The list of things to try holds what somebody still has to try.** (2026-12-31: two live runs had 68 and 200 lines on it, none of them tried;
    200 is the most it keeps, so new ones pushed out old ones that nobody had looked at.) A session with no tester at its app is asked to try what it
    built, and to list only what it couldn't, three at most (`TESTS_LEFT`); with one, five for a browser. What needs a person ends in
    `[needs a real phone]` and stands on top, then what didn't work, then the rest; what worked is last.
    - Eight or more left from earlier turns: the session is given them with their numbers, 25 at a time, to try, strike out as passed over or mark
      as needing a person (`toLookThrough`, `triedLines`). "The session saw it work." is said as that, never as the tester's or the owner's word.
    - The tester doesn't offer an address of a public authority (`sitesIn`): a government site named in a line is a source, not the app.

327. **A server holds all of its own code before an update replaces it.** (2026-12-31, the owner's screenshot: "Cannot find module
    './chunks/…'" under a question they had just answered.) An update builds in place (rule 90); a part that the running server hadn't needed yet
    could not be loaded any more, for the minutes until the restart. Measured with the files taken away: 99 of 192 addresses failed.
    - `holdCode` (lib/holdCode.ts) loads every server part right before `launchUpdate`, by the folder and the name that webpack-runtime.js asks
      by, so that Node gives it out later without the disk: 968 parts, 2.3 s, 70 MB until the restart. Taps, lists and background work go on.
      It must stay free of imports from lib, and it works for webpack's build, the default on every machine (scripts/next-build.mjs).
    - Pages are still read from disk (their HTML and their manifests), so one that nobody had open may fail in those minutes; the open ones say
      what goes on (rule 90). What still slips through is told as an update and not as a module's name: `tellWhy` answers 503 with `updating`,
      and `inWords` (lib/versionWatchRules.ts) does it for the Inbox's own taps.
    - The version that starts an update is the old one: a change here helps from the update after the one that brings it.
    Tests: scripts/test-held-code.mjs, scripts/test-version-watch.mjs.

328. **A mail rule is suggested, not typed.** (2026-12-31, the owner: make "Make a rule" more intelligent, suggest folders to be created, suggest
    what to put in the fields.) The form (components/hub/MailRuleForm.tsx, MailIdeas.tsx) starts from an email or a frequent sender and offers:
    whole rules (**Ready to use**), words for each field, and folders, theirs (**Folders you have**) and new ones (**Make a new one**). Made from
    an email, the likeliest rule to file it stands in the form already, and the page says that it filled it in. Nothing is saved without Save.
    - lib/mailIdeaRules.ts (pure) does the thinking. A new folder is named the way the owner names theirs: among people's folders like "JSmith"
      it is "NOtten", beside the vendors it is the company's name. A person is never proposed for a folder where only their company's invoices
      lie. `@gmail.com` and its like are never a sender (`SHARED_DOMAINS`, always through `siteOf`).
    - lib/mailIdeas.ts reads on the agents' home only: HEADERS of that sender's and their company's mail in every folder (180 days) and of the inbox
      (30 days), held in memory for minutes, never written down, nothing moved. A home that can't yet says nothing of `ideas` (rule 25): the form then
      suggests from the names and folders, and never claims that there was no mail. After 7 s it does the same and doesn't wait.
    - Claude (`claudeNoTools`, the email model) adds two or three ideas once per email the form is opened from, and writes rules from the owner's own
      words. What others wrote is fenced as data; to Trash only when the owner's words say so; quietly nothing when Claude is out.
    - The link on an Inbox card (`also`, `ruleFrom`) carries the email's id only: an address or a subject never stands in an address line.
    Tests: scripts/test-mail-ideas.mjs, scripts/test-rule-ideas.mjs (stand-in Microsoft and IMAP servers), scripts/test-agent-waiting.mjs.

329. **The vivid look.** (2026-12-31, the owner: more graphically interesting, more visually impressive.) In the Studio frame,
    `data-graphics="vivid"` (Appearance → Graphics, the default; `calm` is the look from before) gives each page a night-blue header with a labyrinth of
    its own, the Hub a picture of the fleet, a night-blue menu, a picture on every card, and a drawing where a list is empty. All of it is in
    app/vivid.css, under that attribute; `.vivid-only` / `.calm-only` mark what only one of them shows.
    - It is decoration: what a picture says stands in words next to it, `aria-hidden`, and none of its colours means something (amber, red and
      green keep their meaning, rule 260). A new kind of card, agent or page outside the menu needs a picture in lib/glyphRules.ts (the test says so).
    - A place that overrides `--tone-*` must write `--color-*` again: those are computed on :root, and the words come out dark on dark.
    - `Nothing` (components/ui/Nothing.tsx) only for what was asked and came back empty; until then "Looking…" (rule 322).
    - What turns for ever turns in steps: the emblem redrew the page 60 times a second (18% of a core without a graphics card, 3% in steps of 2°).
      Anything else moves a few times and stands still; none of it moves with Animation reduced or off.
    Tests: scripts/test-labyrinth.mjs, scripts/test-fleet-picture.mjs, scripts/test-glyphs.mjs.

330. **An answer is read by its names, and mail without a sender isn't sorted.** (2026-12-31, seen on the live Email page: every Gmail row without
    sender and subject.) A mail server sends the parts of a message in an order of its own; Gmail puts the text before the headers. Read by place, the
    text stood in for the headers: no rule of the owner's, no VIP, "never touch" or invite could count there, and the questions asked about nobody.
    - `fetchedRow` (lib/mailImap.ts) finds each part by its name, as a literal, in quotes or as NIL, and looks for the UID, flags and date only outside
      of them: what an email says can't pass for the server's answer. Every new FETCH goes through `rows`.
    - Most of a mailbox's emails without a sender (`unreadable`, lib/mailNameRules.ts) is a mailbox that can't be read: an error, nothing sorted. One
      such email stays in the inbox and is listed. "Always", "Never" and "Tell me next time" aren't offered without a sender: they had meant all
      others without one.
    - `mendNames` (lib/mailAgent.ts) puts right what was listed, once per mailbox (`mends` in the state): names back by the ref (`where` for what was
      moved), then rules, VIPs and invites for what is still in the inbox. It rings about nothing and doesn't ask Claude again. What the owner had moved
      stays there; where a rule of theirs wants it elsewhere the row says so (`ought`), and `moveOught` moves it on their press.
    - lib/mailIdeas.ts asks Gmail for the labels of a message (`X-GM-LABELS`) in All Mail: three places opened instead of every label, which had
      taken over half a minute on a mailbox with many; and the inbox and the sender are read side by side.
    Tests: scripts/test-gmail-order.mjs (the real agent against a stand-in IMAP server).

331. **A page shows what was done, not figures nothing fills any more.** (2026-12-31, found on the live Overview: "Runs today 0", "Scanning for
    activity" and "100% success" on an evening when six machines had worked for hours. Those figures count chats and runs of Daedalus's own; the work
    is in sessions.) "What the fleet did" (components/FleetWork.tsx, styles app/fleet-work.css) stands first on Reports, the Overview and Analytics.
    - A session was one point in time in the record: its last activity, with every prompt it had ever had. One that ran for three weeks was three
      weeks of work on one evening. Now each row keeps `days` (lib/workHoursRules.ts): per local day and hour the prompts and the minutes at work.
      `markLine` counts while a transcript is read (lib/sessions.ts): the time up to a line the session wrote, at most ten minutes a step; the time
      before a prompt is the person's. Codex says itself when a turn runs. Other tools have prompts only.
    - `days` stays in the parse cache and the record. It isn't in `SessionSummary`: every page asks for that list.
    - What was read before the rule is read once more by `measureOlder`, 100 days back, a few files at each sharing pass (20 s, 5 s in light mode).
      Until then a session has its prompts at its last activity, and the page says how many are without a time.
    - /api/session-index?work=7|30|90 is `fleetWork`: every chart on the page comes from that one answer, so they add up to the same. A period is
      held against the one before only when that one was counted; today against the same hour of the last 14 days.
    - One question without a project that a program asked (`isShort`: mail being sorted, a question in the Hub) is a short run, told apart from
      sessions: three of four rows of a week were such runs.
    - The machines have the eight colours of app/fleet-work.css in the order they were first seen: a colour stays with its machine whatever the period,
      and a ninth shares the last one. Those colours are for nothing else. Every chart's numbers are in the table under it.
    - A day is the local day (`dayOf`, `dayBack`). lib/sessionReportRules.ts took it from the world clock, so an evening's work stood under tomorrow;
      its reports now count a period's own prompts, and a session on every day it worked.
    - Tiles that count Daedalus's own runs show only when there are any. "0 runs, 100% success" says nothing.
    Tests: scripts/test-work-hours.mjs (also on made-up transcripts), scripts/test-session-reports.mjs.

332. **Whose memory it is.** (2026-12-31: WINAI5 had 87% of its memory in use, and Health said "biggest: start-server.js 8.0 GB": a project's test
    server, what `npm run dev` starts, that a coding session had left running. They grow for as long as they run.)
    - `testServers` (lib/testServerRules.ts, pure) finds them in the minute's list of programs: only script runners (a shell that was given a whole
      script has the same words in its command line), never Daedalus or what it started, each with everything it started itself. Its project is the
      folder that holds its node_modules; the folder's path stays on the machine, only its name travels (`servers` on the load, from 1 GB).
    - Short of memory: from 85% until it is under 81% again (`shortSince`), and for ten minutes, so that a build that ends by itself is no news.
    - THE SESSION FIRST. One on Autopilot is told once per server (`tellPilots`, lib/memoryWatch.ts; `tellPilot`, lib/autopilot.ts), in the middle of its
      turn too: stop it, or stop it and start it again. The message says that it is from Daedalus and not the owner's words. `told` on the server.
    - Then the owner: a card "Short of memory" on every machine's Board and Inbox (`memoryCard`) after 45 minutes, or at once where no session could be
      told, or from 93%. It rings only from 93%. **Stop that test server** = POST /api/hub/sessions {action:"stop-server"}, the owner's alone, never by
      itself (rule 118): lib/stopServer.ts lists the programs again and stops only the same one (number and start).
    Tests: scripts/test-test-servers.mjs.

333. **A page opens with what it is for.** (2026-12-31, every page looked at on a phone: Work showed two and a half screens of settings before its first
    task, gave an empty "Inbox · 0" half the width on a computer, and every card was a paragraph. Flow drew three rows of dashes for each idle machine.
    Half of the Sessions list was the daily self-test.)
    - Work (`board`, lib/workBoardRules.ts, pure): sections in the order To review, In progress, New, To do; an empty one isn't drawn, one line names them
      all; the first 12 cards, the rest a press away; a card is clamped until **more**. Done is folded. `counts` are the numbers on the filters and add up.
    - What is set up once stands BELOW, folded: components/ui/FoldPanel.tsx. It opens by its address (/work#levelup, #assigning-and-starting,
      #project-outputs) and from "On this page", and asks for what is in it only then. A new setting of Work goes in there.
    - What a press did is said at the foot of the window (`.work-said`), because the card may be far from the top.
    - Flow: machines with nothing to show stand together (`quietLanes`). Sessions: three or more short runs of programs in a time band stand behind one
      line (`tuck` with `isShort`), never one that runs, waits or is open, and never while somebody searches.
    - A day without a time is the READER'S day (`dueDay`, lib/spendRules.ts): `Date.parse("2027-01-04")` is midnight in London, so in New York every bill
      was announced a day early. And a card's `at` is since when it waits, never the moment to come (`since` on a spend flag).
    Tests: scripts/test-work-board.mjs, scripts/test-spend.mjs.

334. **One matter, one card, and what is over takes its card away.** (2026-12-31: five of the 19 cards in the Inbox were emails of one monitoring
    service, two for each incident, because it writes again, under the same subject, when the website is back. Each said only "your rule: Notifications".)
    - The sorter says `over` when an automated email says that something works again (lib/mailRules.ts); said to be broken too, it counts as broken.
      lib/mailMatterRules.ts (pure) finds the earlier email it belongs to: the same sender and the same matter (`matterOf`: an incident number, else
      the subject without days, times and words for how it stands). A receipt settles the notice that this same amount couldn't be paid.
    - `settleOver` runs after a whole mailbox was read, so the order of the two doesn't matter. The line gets status `over`, its all-clear isn't an
      alarm, and the phone is told once (`tellOver`), only when it had been alarmed or a rule wants every one told. **Open it again** sets `kept`: no
      later email takes that one away.
    - Lists show one line for each matter (`byMatter`, `ids`): whoever sends `important` back sends all `ids`. An email that asks the owner for
      something stays a line of its own.
    - An email that says it is over opens no incident (`saysOver`, lib/incidentRules.ts): "[Resolved] shop is down" opened a new one.
    - A payment that goes out by itself (`autopay`, or the email says it is scheduled: `paysItself`, lib/spendRules.ts) is a line in the brief,
      `auto` on its flag: no card, no alert, not counted as a bill due.
    - What only a rule of the owner's has told is news: after two days it leaves the Inbox and the brief (`waitingMail`), not the Email page.
    Tests: scripts/test-mail-matter.mjs, scripts/test-gmail-order.mjs (part 10, the real agent), scripts/test-agent-waiting.mjs.

335. **A row shows the email, not its buttons.** (2026-12-31: on a phone the Email page's Today tab was five screens long, with three to six
    buttons under every email, and what waited for a Yes stood below what didn't.)
    - components/hub/MailRow.tsx: what it is, then who it is from with the one or two buttons the row is there for (Done; Yes and No; Accept and
      Decline) beside it, the rest behind **more**. A new button on a row goes behind more unless most people press it most times.
    - Today's order: Important, invites, Waiting for your OK, May need a look, Asked of you, Due, Over by itself, Paid. A list with nothing in it
      isn't shown; with nothing at all there is one line. The last report is folded.
    - Long lists show their first few (`FirstFew`). A day is written for people (`shortDay`, `payDay` in lib/spendRules.ts), never 2027-01-04.
    - What a mail server answered is told whole (`clip` at 400): cut at 200 it ended in "Your password was not".

336. **Your sessions, not the machines' own.** (2027-01-01: of 1,287 sessions in the list about 440 were talks of the owner's. The rest were
    small runs that programs start, and a removed memory plugin's 470 watches, whose folders made the "projects" 21, 11 and 22.)
    - `isShort` (lib/workHoursRules.ts) is the ONE test: a program's single question without a project, or anything that ran in a helper's own
      folder (`isHelperFolder`). What the owner named or sorted never is. A list, a count or a chart of sessions leaves these out and says how
      many there are with components/hub/ShortRuns.tsx (**Show** brings them); a search finds them. What is running now counts whoever started it.
    - A program's single question in the vault's own folder names no project (`isVaultErrand`, used by `resolveNames` in lib/sessions.ts): the
      vault is where such runs start, not what they are about. With a job's title it is one of Daedalus's jobs. A talk there keeps the name.
    - `needsNaming` skips them, so "N to name" is work worth a Claude run; why the last pass didn't work is written under the button.
    - The activity stream keeps room for both (`newestOf` in lib/sessionBands.ts: 500 of the owner's, 100 of the machines').
    - "Waiting on you" on Command is the Inbox's own number (`useWaiting`), the same one the menu shows. Never count it a second way.
    - Command opens with Health, the four numbers, what needs the owner and what runs. Fleet pause, pressed once a month, is the last panel (rule 333).
    Tests: scripts/test-own-runs.mjs.

337. **A page drawn yesterday holds today.** (2027-01-01: Schedule and Analytics stood in the old dark look with the old menu from the day after
    every update on.)
    - Pages are drawn once, when the version is built. What a component writes before its first effect is what that day, time zone and hour gave.
      One word that differs makes React throw the page away and draw it again, and <html> then loses what the boot script put there.
    - So a day, a time or a weekday is written only once the page is in a browser: state that starts at 0 and is set in an effect, or after the
      first answer. Never `useState(() => Date.now())` for something that is shown.
    - `useKeptLook` (in components/Shell.tsx) puts the look back before anything is painted, should it happen all the same.
    - `node scripts/next-day.mjs http://127.0.0.1:3100` opens every page of a built Daedalus 33 days later in another time zone and names the ones
      that are drawn again. Run it after a change to what a page shows first.
    Tests: scripts/test-kept-look.mjs.

338. **A build that passes again takes its failure notice away.** (2027-01-01: three notices of failed builds stood in the Inbox; all three had passed
    again 12 to 33 minutes later. GitHub writes when a build fails and never when the next one passes, so rule 334 had nothing to go by.)
    - lib/buildNoticeRules.ts (pure) reads the subject (`[owner/shop] Run failed: CI - main (1a2b3c4)`) and decides from GitHub's own list of runs:
      over = the same run passed when it was run again, or a later run of the same workflow, started the same way, on the same branch passed, or the
      pull request it was for was merged or closed AFTER the build began (a commit on main names the pull request it came from: that says nothing).
    - lib/buildNotices.ts asks, with the GitHub CLI's sign-ins of the machine the mail is read on. It only reads, only while such a notice is open,
      each one at most every ten minutes (after six hours hourly, after three days every six hours), an hour's rest when GitHub has had enough questions.
      No sign-in, no internet, a repository nobody sees: nothing is claimed and the notice stays.
    - `settleBuilds` (lib/mailAgent.ts) runs in `mailTick` before anything rings. It reads the state again after the answers and closes as rule 334
      does: `kept` is respected, the all-clear goes only to who was alarmed. What still stands gets `build` and says so in its row and its card.
    - A list keeps the whole subject of such an email (`keptSubject`): the commit stands at its very end.
    - Found by a second reader before the release: one commit can be built on two branches, and for a change as well as at night, so `runOf` takes the
      branch the subject names and the run that ended when the email came; a plain 403 is one account not being let in there, only `tooMany` is GitHub
      asking to be left alone; `over.seen` is when it was found out, and the lists go by that (the build may have passed days before).
    Tests: scripts/test-build-notices.mjs.

339. **Daedalus doesn't triage what it wrote itself.** (2027-01-01: 69 of the 80 forum posts on the Community page were its own release notes. Claude
    had judged each one, with a first reply suggested, and the members' posts stood below the thirty that were shown.)
    - `ownPost` (lib/communityRules.ts) goes by the names the site gives the AI team account (`aiTeamNames`). Its posts aren't triaged, make no card,
      no answer and no product plan (`readCommunityState` in lib/communityPost.ts hands out members' posts only), and are kept and listed apart
      (`keepPosts`, `own` in `communityView`), so many of them never push a member's post out. No account known = every post counts as a member's.
    - The page opens with what waits for the owner, then what members wrote (with "Daedalus answered"), then the queue. Its own posts, posting as the
      AI team and the settings are folded below (rule 333). A post of the AI team is shown as it goes out (`plainPost`).
    Tests: scripts/test-community-own.mjs.

340. **A page doesn't take room for what it can't say; on a plan, what counts is how full it is.** (2027-01-01: Analytics ended in four tiles of zeros,
    two empty charts and where a file lies; the spend page listed eleven empty months; the table of networks was cut off on a phone.)
    - Analytics: what the fleet did, then **How full your plans are** (components/hub/PlanRings.tsx): a ring per LOGIN from `accountUsage`, with a mark
      for how much of its period has passed (`windowGone`), and what it comes to at this pace (`usedByReset`, not in the first tenth of a period).
      Green = room, amber = 80% or full before it starts again, red = full; the words say the same. What tells no figure is named in one line.
    - What an API key is charged stands folded (**Charged per run**) and opens by itself once something was charged. A plan's cost at list prices is
      never added to it. No chart of nothing: days are drawn only when money was spent.
    - Spend lists months up to the first one with a payment (`knownMonths`). While nobody has looked back, it says what **Look back 12 months** is for.
    - Networks: a card per network (machines as squares, four figures, what needs a look), the set-up folded below (rule 333).
    - The helpers a Next.js build starts ("processChild.js 2.7 GB") are called "next build" (`NEXT_HELPER`), before the pattern for jest.
    Tests: scripts/test-account-usage.mjs, test-spend.mjs, test-cpu-look.mjs.

341. **A long conversation opens from its last steps, also after an update.** (2027-01-01: a session's file of 1.4 GB. What is worked out of it (rule 287)
    is forgotten after an hour and at every update; whoever opened the session next waited 5.6 seconds to see its last few hundred steps.)
    - lib/longFiles.ts keeps a bookmark per long file (data/long-files.json, this machine only): a byte, a line number, how many entries came before,
      and fingerprints of the bytes around them. No words of the conversation. `markFor` (lib/growingFile.ts) uses it only while the file is the same.
    - A reader of `readOn` that needs only the end of a file gives `end`: where that end `begins`, and the state to go on with `from` there. Going on
      from it must give exactly what the whole file gives: a place is a line that begins an entry of its own (`threadLineAt`), with KEEP_ENTRIES after it.
      A reader that needs everything (the shared copy, the sums) must not use it.
    - `eachLine` with `fromLine` and `near` takes the same way to a line: a picture among the last steps needs no reading of the whole file.
    Tests: scripts/test-long-files.mjs, test-growing-file.mjs.

342. **What somebody is writing and hasn't sent yet isn't lost, and a phone's return key doesn't send it.** (2027-01-01, by looking at the Hub at 390 px
    and typing in it. Return sent half a job: a phone has no Shift+Enter. The box stayed two lines high. Another page, an update, or the phone putting
    the page to sleep emptied it.)
    - A box for a job, a reply or an answer is `WriteBox` (components/ui/WriteBox.tsx: it grows with its words, up to 45% of the screen) with `useWords`
      (components/ui/useWords.ts) instead of `useState("")`: lib/keptWords.ts keeps the words in that browser only, per box, network and person, until
      they are sent, cleared or 14 days old. `CameBack` under it says since when they wait. Never for a password or a key.
    - `sendsNow` is the one rule for the Enter key. No `e.key === "Enter" && !e.shiftKey` of your own (the test looks for it).
    - On a phone a name and its choice (`.hub-field`) have a line of their own; a row of choices wraps there, it doesn't hide its last ones. The Hub
      offers "Engine" only when a model of the owner's choice answers.
    - scripts/phone-widths.mjs also finds what sticks out of its own card. A flex row's list or field needs `min-width: 0`.
    - Kept words belong to one thing: a box about a project names its machine and folder (`new:<host>|<folder>`), and the panel has a `key` of the same,
      or one project's words, files and errors turn up in the next. After sending `setText(afterSent(sent))`, never `setText("")`: the box stays open
      while another machine takes its seconds. What was sent some other way (a project's first message) is taken away as well.
    - Words nobody typed (a suggestion, an example, a link's `prompt=` or `ask=`) go in through the fourth of `useWords`, never through its setter: what the
      person had written there stands beside them and can be put back (`asideOf`, `openBox`).
    Test: scripts/test-kept-words.mjs.

343. **A session opens on a page of its own, at its newest words.** (2027-01-01, by opening a session from an alert at 390 px. It stood 1,600 px down a page
    called Projects, under eight buttons, in a box that scrolled inside the page; each step had a row of its own, so a turn of 40 steps hid the
    sentence before it; the reply box was further down still.)
    - `/session?key=…[&prompt=…]` (components/hub/SessionPage.tsx). EVERY link to a session goes through `sessionHref` (lib/sessionAddress.ts; a file that
      must stay without imports writes `/session?key=` out). next.config.ts sends the old `/projects?session=` and `/sessions?session=` there: alerts and
      notes that are already out keep working.
    - Steps that follow each other are ONE row (`rowsOf`, lib/threadStepsRules.ts): how many, how many didn't work, the last one's words. A step of an
      add-on is named in plain words (`rowWords`); its exact name is inside.
    - The page opens at the end and follows it only while the reader is there (components/hub/useEnd.ts). Nothing that opens, loads or arrives moves what
      somebody reads: each row has the class `talk-row` and its place in `data-at`, and the first one in sight is put back where it stood. The
      browser's own way of doing that is off (app/session.css): an iPhone has none, and two at once move it twice. A new kind of row needs both.
    - The reply box stands at the foot of the screen; what else can be done is behind **More**. Several questions an Autopilot run keeps are one line
      there, unless the run waits for an answer (`asksFolded`): they pushed the newest words off the screen.
    - In a list a session still opens in its place at a desk; on a phone the row leads to the page (`useOwnPage`).
    - A page about ONE thing names itself in the bar and on the browser's tab: `useNamePage` (components/usePageName.ts). What a browser
      makes of a title is compared with what it made of it before, never with what was written: it drops double spaces, and a name that had
      them was written again without end.
    - The page Back goes to stands in the browser's own entry of this page (`cameFrom`), so it is right after Back, Forward and a reload.
    - Words given to a reply box (`prefill`) are used once: whoever gave them lets go (`onPrefilled`), an address through `sameAs`. Otherwise they
      come back over what was made of them, or after they were sent.
    - A question asked through a tool is never cut (`asksByTool`): one cut in the middle can't be read as a question, and was folded away as a step.
    - A conversation is looked at every 4 s only while its session isn't ended; a session that ends, or whose list entry got newer, is looked at once more
      (`lookOnceMore`). Without it the last words were missing until a reload whenever the list was read before the page had looked again (2027-01-01).
    - Another machine that misses one look keeps its conversation on the page (`keptFrom` in useThread.ts says since when) and is asked again every 20 s. All
      of a long conversation gets 45 s; when that isn't enough the newest part stays. It used to end at "down" for good, with an empty page.
    - A scroll event comes later than the jump it tells of, when the page may have grown again: being away from the end counts as scrolled up only when
      the page really went up (useEnd.ts).
    - Went out with it, from an independent look: a form that starts from what it is given (`useState(initial)`) needs a `key` of that entry where it is
      drawn. In Team, **Change** on a second teammate kept the first one's form: Save and Remove hit somebody else than the page showed.
    Test: scripts/test-session-page.mjs.

344. **A page opens with what it has for the owner; how it works is one tap away.** (2027-01-01, by opening every page at 390 px. Meeting prep, Incidents,
    Site health, Watcher, Teams updates and Tester each began with 8 to 18 lines about themselves; the meetings, the open incidents and the drafts that
    wait for a Yes stood below. Runs began with the form for the next one, above what was running.)
    - The explanation goes into `HowItWorks` (components/ui/HowItWorks.tsx). `fresh`: nothing is set up or seen here yet, so it stands open.
    - Then what waits or runs, then what is there, then what is set up or started once (`FoldPanel`, rule 333).
    - What is over is a row that opens (Client pulse's earlier updates), and a list of what has been begins with its newest few
      (components/ui/FewFirst.tsx). What is set up once per thing stands behind **Settings** on its card, with one line of how it stands (a stream).
    - An empty stage, band or box is not drawn; a page with nothing at all says so once (`Nothing`, rule 322).
    - Schedule shows **The week ahead** (lib/scheduleWeekRules.ts, components/hub/WeekAhead.tsx): a line for each of seven days, a dot where something runs,
      counted on from `nextRun` in the reader's own hours. What runs every hour is named once, not as 24 dots. A run whose time has been says what became
      of it (`went`: ran, failed, at it, waits), never just a tick because it was tried. Which days are weekdays is judged on its own machine's clock.
    - What went wrong never stands only inside something folded: a posted update whose emails didn't all go is said at the top of Teams updates.
    Tests: scripts/test-page-openings.mjs (a new page with a long explanation fails there), scripts/test-schedule-week.mjs.

345. **The Hub says what got done, in the sessions' own words.** (2027-01-01. Three sessions on Autopilot had finished 51 things in a day, each with a
    plain line of its own; the Hub said "Done, last day: 3" and gave half its height to questions of one to two weeks ago.)
    - lib/gotDoneRules.ts (pure) makes a block for each session, its lines newest first; lib/gotDone.ts asks for them. The lines come from the RUNS
      (`did` and `sofar`, rules 279, 292), not from the Board's items: a run that ended isn't on the Board, and its work would leave with the press on
      Stop. Each machine keeps an ended run for a day. Runs are the owner's; anybody else gets what the Board shows them as finished.
    - GET /api/board?done=1 is the last 24 hours; the Inbox's brief has one line a session (`brief.did`), and what stands there isn't under Finished too.
      The figure at the top of the Hub is the `total` of the same answer: never counted a second way.
    - What comes by itself (updates, daily reports) is one line at the end, not work that got done. Nor is a read-only look (`finishedOf` in lib/gotDone.ts).
    - A turn counts for what it committed (`countOf`, `made`), while it runs and once it is over; otherwise the figure falls when a long turn ends. What a
      session answered after its run was over is a line too. The brief lists six sessions and counts them all (`didMore`).
    - "New since you were last here" is this browser's own memory (components/hub/useLooked.ts, by network and person). Half an hour without a touch ends
      a visit, so a page left open all night has the night to tell.
    - Recent questions: those of the last two days, and never fewer than three; the search and the filters come with **Search**.
    - scripts/release.mjs gives a test that failed while others ran one more go by itself, and says so; what fails twice, or more than three, stops the
      release. A wait in a test polls, it doesn't count on a fixed time.
    Tests: scripts/test-got-done.mjs, scripts/test-release.mjs.

346. **Connections opens with the sign-ins that need the owner.** (2027-01-01. It said "ready", in green, for three Claude sign-ins that Health knew would
    end within three days, and "not signed in · 0%" for a tool that wasn't there; on a phone its table of six machines showed three.)
    - lib/connectionRules.ts (pure) says it all. Whether a sign-in needs the owner is not worked out a second time: GET /api/connections takes the Board's
      own "Sign in again" cards (`renewals`: Claude, Codex, a Hermes Bot; those put off too, folded) and puts each on its machine in the table by the
      card's id (`cardOf`; the test makes the ids with the functions that make the cards). A card the owner closed is closed here too.
      The list at hand is shown at once (up to half an hour old, as in the Inbox) and asked for again while a newer one is made; with none yet the page says
      it is still checking, never nothing. A card whose id says "soon" is a sign-in that works: "ends by 4 Jan", "ends from 6 Jan on" when `ends` is the first
      day it may (`endsFirst`), "any day now" after that; "needs a sign-in" is only for one that doesn't. The button has the card's own words.
    - How much of a plan is used belongs to the login, not to a machine: it stands under Accounts only. Five machines on one login showed five figures, 26 to 40%.
    - On a phone a tool's machines stand by how they are (`byState`); the table is for a desk. A shared key is one line that names only the machines where
      it isn't the same (`keySay`). Without a subscription there is one line, not two empty boxes.
    - A login without a name of its own is its tool and plan ("ChatGPT Team"), with a number only when two read the same.
    Test: scripts/test-connections.mjs.

347. **The Workbench opens on the project somebody works in now.** (2027-01-01. It offered 70 folders, 47 of them no projects, and opened on this
    machine's own newest one while two sessions were at work on another; on a phone the head of the changes alone took four lines.)
    - lib/workbenchRules.ts (pure) says what is a project (`notAProject`: a container, the home folder, temp, AppData, a program's own hidden folder;
      those stand last, under "Other folders, no projects", and a project made from Daedalus is never one of them) and what the page opens on
      (`firstPlace`: the last place used in this browser, else where a session worked last on ANY machine that answers). Programs' small runs
      (`isShort`, rule 336) neither make a project recent nor are the session it opens.
    - Session, Changes and Save & share each say how they stand ("3 files", "2 to push", "a check fails"; "not read" when the machine is off, never
      an endless "…"). A phone shows one of them at a time and starts with the session; from 1280 pixels the session stands beside one of the other
      two, from 1760 all three: app/workbench.css.
    - Here the session is drawn with `brief` (components/hub/SessionPanel.tsx): its title, **Full page**, **More** and a one-line box. What is changed
      there is changed for the Workbench only; a session's own page is rule 343.
    - Whoever switches project starts clean: an open "Yes, discard", a mistake, the words above the notes. An answer that comes late is about the
      project it was asked for (`onPage`), never the one on the page now. Two folders of one name say what tells them apart (`nameIn`).
    - Autopilot and Task copies are folded (FoldPanel, rule 333) unless something goes on there; what to test is three at a time.
    Test: scripts/test-workbench.mjs.

348. **The Agents page is a list, and nothing that deletes is hidden on a phone.** (2027-01-01. Ten cards with a paragraph, a field and three buttons each
    were 2,500 pixels on a phone, and what an agent waited for stood nowhere; the bin of a goal showed only under a mouse, and a finger that
    landed on it deleted at once.)
    - A standing agent is a row: its name leads to its page, then how it stands, and the first thing it waits for as a link. Those with something for the
      owner first, then those that can't start yet, switched off ones last (`agentOrder`, `needsStart`, `waitsFor` in lib/agentListRules.ts, pure). What it
      is for, Ask, Run now and the switch are behind **more**; what is being asked is kept (`useWords`, rule 342). An answer takes a minute: words typed
      on meanwhile stay (`afterSent`), a row closed meanwhile keeps its answer (`opened`), and why it didn't work stands in the row (`failed`, the
      fourth of `useAgentApi`'s `run`), not above the list.
    - A small button that stands back until the mouse is on its row has the class `uncovered` (app/globals.css): where there is no mouse it is there, big
      enough for a finger. Never `opacity-0 … group-hover:opacity-100` again: the test refuses it. One that deletes is components/ui/RemoveButton.tsx: the
      first press asks "Delete?" for four seconds, and a double tap is not an answer.
    - The Board on a phone, also held sideways, shows one column, chosen above with its number (`.board-states`, `.board-col`); side by side they were six
      boxes that scrolled inside the page. A column begins with its newest 15 (`FewFirst`).
    Test: scripts/test-agent-list.mjs.

349. **Fleet opens with the machines; everything else is a line that says how it stands.** (2027-01-01. Twenty panels, all open, were 28,700 pixels on a
    phone, and whether one of them had something to say was only seen by reading it. Folded they are 3,160.)
    - Inside `InFolds` (components/ui/folds.ts) a Panel with a title is one line: its name and its `says`. It opens by a press, by a link to it
      (/fleet#versions), also one pressed again (`partOfLink`: the address doesn't change then, and nobody is told), and from "On this page" (`useFold`).
      A panel that isn't inside it is as before, so the same component serves Work or /selftest.
    - `says` comes from the panel's own answer through lib/fleetSaysRules.ts (pure): what is, in a few words. `bad` (amber) is only for what the owner can do
      something about: a machine that is behind and off gets its update when it is back, so it isn't. A panel with no answer yet says "Looking…", never nothing.
      It claims nothing it doesn't know: a machine that doesn't say its version isn't "something that isn't on GitHub", and one the owner left out of the
      backup isn't late (`off` in the status it shares).
    - On a phone a machine is a card with a button for each plan it has; the table of machines and plans is for a wider screen (`.fleet-box`, by its own width). The
      sessions of one appear when it is pressed, not by themselves.
    - Remote actions had said "16 requests nobody sent": Email and Work wrote a change down only where it arrived (rule 35 wants both ends). Both write it now,
      and the doors where each end makes its own id are matched by kind, machine and time (`OWN_ID`, lib/remoteCheck.ts; a machine woken through a third
      one by its name in `what`). A new door: send the id along, or
      add its prefix there.
    - A check that writes (can the outputs folder be used?) gives its file a name of its own each time: two looks at once shared one, and the second said
      "The folder can't be used". A page only shows what was found in the last ten minutes (`folderLook`), since the folder is synced.
    Tests: scripts/test-fleet-says.mjs (every part of the page has its line, every link into the page finds its part), scripts/test-remote-log.mjs.

350. **The Inbox is for answering: what is set up once, or only read now and then, is a line.** (2027-01-01. Sixteen things that waited were 12,800 pixels on
    a phone, a fifth of it the notification settings and the log of what was sent; now 7,300.)
    - `FoldCard` (components/InboxParts.tsx): a title and how it stands. `deviceSays` (lib/alertRouteRules.ts): a computer without notifications is no trouble
      while other devices get them; a phone without them, nobody at all, or a device that fell off the list is amber and stands open (`open`), because the next step is
      a button inside. It counts the reader's own devices (an assistant's phone is never told what the owner is), and where the alerts go to Telegram or the Hermes
      app it says that, and nothing is missing. `toldSays` / `sentShort` (lib/notifyLogRules.ts): all got through, or how many didn't; an alert sent to the phones and
      to Telegram is one, missed only when neither took it (`alertsTold`). The devices' names are a tap away.
    - A button that is seldom pressed gets `rest: true` where the card is made (lib/agentWaitingRules.ts): the Inbox keeps those behind **more** once there are two. The
      action itself stays in `actions`, so the Board, Talos and the Claude app panel have it as before. What a card is there for is never `rest`.
    - An Autopilot card shows three of its kept questions (`ASKS_FIRST`) and **Show all N**. Which three: `firstAsks` (lib/autopilotViewRules.ts), the one the run
      stands still on before all others, and never one less that is being answered; several runs that are on are two lines each (`pilotBrief`) until pressed. An
      answer with a long word gets a whole row (`wideWords`). A brief that isn't written yet folds on a phone like a written one.
    Test: scripts/test-inbox-folds.mjs.

351. **A list shows a screenful, newest or most urgent first, and says how many there are.** (2027-01-01. On a phone GitHub was 26,500 pixels tall,
    Conversations 24,000 and Timeline 17,900, because each drew everything it had; now 4,300, 2,300 and 3,100.)
    - `FewFirst` (components/ui/FewFirst.tsx) with `step` adds so many at each press ("Show 30 more of 135"). A number that only counts what is shown is
      wrong: say the whole number beside it. `PhoneFold` (components/ui/PhoneFold.tsx): what a phone keeps in one line that opens, and a wide screen shows.
    - GitHub: lib/githubViewRules.ts (pure) orders the repositories (needs attention, active, quiet; a group's name carries its count, not a badge a row),
      names them without the account unless two share a name, and turns GitHub's event names into words. `splitWaiting` shortens what a status document says
      to its first sentence; nothing is lost, the rest opens. What a document itself calls optional has time (`isOptional`, lib/githubDocs.ts).
    - Conversations: one agent is one filter however its name was written; a machine goes by the name the owner gave it (`labels`); own chats come before
      imported topics until something is searched; a title or snippet has no list marks, stars or [[links]] in it (`topicTitle`, `plainText`).
    - Timeline: a session's row leads to its page. A session that was never asked anything (no message of anybody's, no name from the owner, not running) is
      a short run like a program's (`neverAsked` in `isShort`, rule 336). A slash command that starts a turn and a scheduled task of the Claude app ARE messages:
      `cleanPromptText` (lib/sessions.ts) gives their words, so such a session has a title, a prompt and its place in every list; /model and the like aren't.
    Tests: scripts/test-long-lists.mjs, scripts/test-own-runs.mjs.

352. **Settings opens with a field that finds any setting, and each part of it is a line that says how it stands.** (2027-01-01. On a phone Settings
    was 11,800 pixels tall with every form open; now 1,500. A Bot that couldn't answer and a machine signed out of Claude were only seen by reading it all.)
    - The lines are written in lib/settingsSaysRules.ts (pure): amber only for what the owner can put right in that part, "Looking…" before the first
      answer (the registry's lists are empty until `registryRead`: that isn't "none"). A machine that is off counts too: it isn't "the same everywhere". A new part needs `says` and a place in SETTING_PLACES (lib/settingsIndex.ts), which the field at the top (components/settings/FindSetting.tsx),
      the quick search and lost addresses go by. A link to Settings names the part (`/settings#llm-connections`): the bare page shows closed lines.
    - components/ui/PartGroup.tsx is the heading with folded parts beneath it, here and on Fleet (rule 349). Inside a part, `SetRow`
      (components/settings/SetRow.tsx) is one thing with its fields behind it, and `Adder` the form that adds one more, a button until it is wanted.
    - "Models & settings" has no tabs any more: Hermes, Daedalus's own work, Claude & Codex are parts of their own (`#hermes`, `#daedalus-s-own-work`,
      `#claude-codex`). Cards and alerts that are already out lead to `#models-settings`, `?part=sessions`, `?signin=` or `#claude=<machine>`:
      `settingsPart` still takes them to the right one.
    - What a change answered stands in the row it was made in, or stays in view while the owner is in that group (`sticky`), never only at the top of the
      page, where a phone doesn't show it.
    - The User Profile goes by the day in the note itself (`noteDay`): the master writes it, so a machine's own last try, 63 days old, said nothing about it.
    Test: scripts/test-settings-page.mjs.

353. **On Command each thing stands once, and what is wrong on another machine can be read there.** (2027-01-01. On a phone the page was 8,600 pixels
    tall, now under 3,000: the open sessions stood there twice, answers from six days ago in full, and the other machines only as "2 issues" with the
    reasons in a mouse tip.) The lines are written in lib/commandSaysRules.ts (pure).
    - Health: the other machines with something of their own are rows that open to the check and its fix (`otherMachines`); what is the same on every
      machine is told once, above (`everywhere`). Something only some of them share is each one's own. Installs that are optional stay behind one line.
    - The daily self-test names the machine that failed, and when the reason is that Claude isn't signed in there, the fix leads to the sign-in
      (`whoFailed` in lib/selfTestRules.ts), not to another page that has to be searched.
    - Live sessions: who waits first, then who may be stuck, then who works; an idle one is two lines. What is under way and has no row there stands below
      (`alsoUnderWay`): a mission, and a session whose steps can't be read (Hermes, ACP) or whose machine sent no list; "Running now" counts them.
    - Run somewhere: the chosen machine with its reasons, the others behind "Choose another machine"; a task sent more than a day ago is a line that
      opens (`runsSent`), one that still runs stays whole. A long text that was sent shows its first eight lines and "Show all of it", here and in the sessions
      (`LongWords` in SessionPanel): the first live look found one that made the page four phone screens longer.
    - "Done, last day" is the Hub's own figure (rule 345) and "Fullest plan" goes by login (`usePlans`), not by what this machine's tools say.
    - "New sessions by machine" names the machines that had some, in the machines' own colours (`machineSeries`; classes `.fleet-work` and
      `.machine-colours` carry --m1..--m8), up to eight; a chart measures its width when it is drawn (`useWidth`), so it works in a part that opens later.
    - A tile that leads to a place on the same page (`href="#…"`) is the browser's own link: one of Next's fires no `hashchange`, and the part stays shut.
    Test: scripts/test-command-page.mjs.

354. **An all-clear is never an alarm.** (2027-01-01: at 7:06 the phone rang with "Important email: … Went Down" for a website that had been back since 6:17. The
    monitor sends its all-clear under the alarm's own subject and repeats its words, and a rule of the owner's has all of its mail told.)
    - What the email itself says counts when the sorter took it for the alarm again (`heardOver` in lib/mailMatterRules.ts, before `handle`): only for a
      program's message (kind notice, or called failed), never for what a person writes, asks, bills, or a sign-in notice.
    - `saysOver` (lib/incidentRules.ts) finds it in the first 600 characters, no longer only at their start, so incidents are spared the same way. A
      promise ("once the incident has been resolved"), advice, "but failed again", an earlier incident ("the previous one was resolved"), half a repair
      ("for most people"), a form's "Incident resolved: no" or a list of what one is told about is not one: in doubt it stays an alarm. "Closed:" and
      "Recovery:" count only before something that was wrong, and "Closed:" never against the sorter's word that something failed.
    - `settleOver` takes the all-clear itself off the list also when it settles nothing, for instance because the owner had pressed Done on the alarm:
      status `over`, `over.since` = when the alarm had come (`alarmOf`), and the phone hears "Solved after 15 min", or "Solved" when no alarm is
      known. A service that says it twice is heard once (`saidOver`). Only for news a rule has told (`byRule`): a person on the important list still rings.
    - One that an earlier version listed as an alarm leaves by the line it was given (`looksOver`), without a sound. What came since is marked `heard`
      and never judged by that line: it is the sorter's, and a person's email about a solved problem is theirs to read.
    - Nothing rings while the mail is being read (up to ten minutes): the all-clear may be the next email. `settleOver` runs once more just before the
      phone is told. What the owner opens again themselves never rings.
    Tests: scripts/test-mail-matter.mjs (6, 7), scripts/test-gmail-order.mjs (11, the real agent), scripts/test-incidents.mjs.

355. **An alert that a website is down is checked before it is believed.** (2027-01-01: "Went Down" cards of one website stood in the Inbox for up to two
    days although it answered. An all-clear doesn't always settle its alarm, and nobody can tell from a card whether there is anything to do.)
    - `siteIn` (lib/siteLookRules.ts, pure, no imports) finds the website: the one address the text calls the checked URL (the subject often has only the
      monitor's name) unless the subject names another, else the one the subject names, else the one the text says is down in so many words; never the
      sender's own domain, an "Incident URL", a program's name ("Socket.io gateway") or a guess between two. "Down 40%", what is planned and a certificate
      that is wrong are no such alert. The email is read whole for it, once (`fullTextOf`): "Checked URL: …" stands below the few KB the sorter gets. Only for a monitoring service's mail (`fromMonitor`) or a sender the owner has told to them (`siteOf` in lib/mailAgent.ts), and it stands on the row as `about`.
    - `settleSites` (each minute, after `settleBuilds`) looks when `lookDue` says so: at once, every 5 minutes in the first hour, then 15, hourly and 3-hourly for a
      week; a certificate every 6 hours. Two good looks in a row end the alert (`isBack`), one may be luck, and while the second is due the phone waits
      (`mayBeBack`, at most 5 minutes). A renewed certificate ends its warning at the first look. `kept` ones are looked at and stay.
    - An alert ends by a look only when it is sure to be about the website as a whole. One page, a port, a mail host, a word on a page, anything else named
      beside it ("Checkout on garden.example", `besides`), or an email that wasn't read whole is `part`: its row says how the front page is, and nothing is
      settled. A page that refuses a program (403, 429) is `unsure`: nothing is concluded. A certificate nobody vouches for was not renewed.
    - One look is for every open alert about that website; one that found nothing out (`tried`) is made again after 5 minutes, for a certificate after 6 hours.
    - `lookAtSite` (lib/siteLook.ts): one plain GET of the front page, 12 s, redirects followed by hand, public addresses only (the name comes out of an
      email), nothing sent along, nothing kept. Null when this machine's own connection is out: then nothing is said and the alarm rings as before.
    - What ended is a mark with `looked` (its heading, "garden.example answers again"). It is no email: `ownAllClear`, `alarmOf` and the count of alarms pass it
      over, and the service's own all-clear stays silent after it (`saidOver`), even when that was written first. One website is one message, an outage
      of over a day ago none, and neither is a second one within the hour for an alert that never rang.
    - Reported down three times in seven days is said on the row (counted by `outagesOf`, rule 358).
    Tests: scripts/test-site-look.mjs, scripts/test-gmail-order.mjs (12, the real agent; `./siteLook` is a stand-in there, so no test asks the internet).

356. **One reason is one message.** (2027-01-01: one machine's Claude sign-in ran out; the 6:00 self-test failed on that alone and rang, nine minutes later the
    machine's "Sign in again" card said it again. And with four machines due in the same days, four long cards of the same words would stand in the Inbox.)
    - A DAILY self-test that failed only where Claude is signed out (`onlySignedOut`, lib/selfTestRules.ts: every failed line says so) is judged by `tellOrWait`:
      `quiet` once every such machine has its card (`cardedHosts` in lib/selfTest.ts, never one that only ends soon), else it `waits` up to an hour, looked at every
      2 minutes (`waitTick`), and is told after all when no card comes. Quiet or waiting: no phone, no Telegram, no "Self-test" card, no warning in Health; the page and
      its line say why. One where anything else failed too tells as before (also after self-healing put the rest right: `heldBack`); one asked for by hand
      was never messaged, its page shows it.
    - In the Inbox's list the same sign-in on two or more machines is ONE card (`withGroups`, `groupWords` in lib/signInGroupRules.ts, pure; components/hub/SignInsCard.tsx):
      what is true of all said once, then a row for each machine with its state, its button, and the rest of its own card behind **more** (open where there is no
      button: what to type there is all it is for). Claude, Google AI Ultra and Codex each by itself, the networks this one manages with them.
    - Only how it is drawn. Each machine keeps its item on the Board: its id, its snooze, what the phone was told, the counts, one at a time. So an item needs
      `signIn` (its row's words, made where the card is: `cardSays`, `signInSays`, `codexSays`); one without stays a card of its own.
    - **Snooze all N** puts each of them off, by the first that ends (`snoozeAs`; `ids` of SnoozeButton).
    Tests: scripts/test-sign-in-group.mjs, scripts/test-self-test.mjs, scripts/test-self-test-told.mjs (the real lib/selfTest.ts, a pretend fleet).

357. **The last long pages: a report opens as a page of its own, what there is to do stands first.** (2027-01-01, on a phone: Reports 6,073 pixels, Appearance 12,118, Tools 5,926,
    Tasks 4,238; now 2,303, 1,510, 1,868 and 1,232. What was wrong with them was worse than their length.)
    - Reports: a report opened below all 25 tiles, so a tap seemed to do nothing. Now it is `/reports?show=<id>` (components/ReportView.tsx), under its own name, and Back
      returns to the same place in the list. The list is lib/reportList.ts (client-safe: the page and the quick search know it without asking; lib/reports.ts builds them).
      scripts/test-report-list.mjs compares the number the help and the guide give ("25 ready-made reports") with it. A chart of nothing is named in a line (rule 340).
      The long chart is drawn at the width it has (`useWidth`, components/ui/useWidth.ts): stretched to a phone its words were 5 pixels high.
    - A COUNT OF SESSIONS IN A REPORT FOLLOWS RULE 336 TOO. Session Insights said 1,050 sessions in 30 days where "What the fleet did" on the same page says 198 sessions and
      846 short runs, and 74% of them "had no note": programs' small runs never get one. `ownInWindow` (lib/sessionReportRules.ts) is the window for every count of sessions;
      `inWindow` stays for prompts and tokens, which count, and the report's first note says how many it left out. Such a run can have a note: what it did or left open
      is listed by What Got Done and Open Loops, and told as "3 sessions and 1 short run" (`across`), so every report gives the same figures.
    - From an independent reading: insights that took a minute landed on the period opened meanwhile (the answer is taken only by the report it was asked about); the keyboard
      started at the top of the page again after a report was opened or closed (the focus goes to **All reports**, and back to the report's own button); a box ticked in
      Obsidian counts as done when the note was written (`parseBoard`), or an old task ticked today would be missing among the newest; schedules that are off don't "run".
    - Tasks: the field that adds one and the lanes come first; the buttons are words (**Start**, **Done**, **Not started**, **Open again**), and a card can still be dragged.
      The Orchestrator and the schedules are a line each.
    - Appearance: presets, then each part folded with how it is set now (lib/appearanceSaysRules.ts). "Reset to default · 1 changed" stood in a browser nobody had changed,
      and pressing it turned the app dark: the default theme is `THEME_DEFAULT` (lib/appearance.ts), light since the Studio look, and nowhere else.
    - Tools: your saved results come second on a phone. What a skill says about itself is `skillDescription` (lib/skillText.ts): a description written as a YAML block
      (`description: >`) showed as ">" for a dozen skills.
    Tests: scripts/test-report-list.mjs, test-session-reports.mjs, test-appearance-says.mjs, test-skill-text.mjs, test-quick-find.mjs, test-task-board.mjs.

358. **A website that keeps going down is one matter.** (2027-01-01: one website went down six times in three days, 15 minutes to an hour each time. Every outage had a card of its own, and
    since each leaves by itself once the website answers (rule 355), and a short one never rings, nothing would have shown that they belong together.)
    - lib/outageRules.ts (pure): `reportsOf` gives every email that said "down" its end (the first all-clear about the same matter, or Daedalus's own look, whichever was
      earlier); `outagesOf` makes outages of them: one number is one outage, so are reports within half an hour of each other (counted from the last word, not the first) or
      inside one that goes on, and a service without numbers that writes again within a day while nothing said it was over only reminds. `downHabits`: three outages in
      seven days. What hangs together with that week is told with it.
    - Only `numberOf` (lib/mailMatterRules.ts) says what an incident's number is: "Garden 2 is down" and "down (500)" have none. A report about a part of a website
      ("Checkout on garden.example", a port, a page: `piece` in lib/siteLookRules.ts) is no outage of the website; `part` alone also means "the email wasn't read whole".
    - A look is an END only within an hour or so of the alarm or of the last look that found it down (`out`), and never past the next report. Later than that it is `by`:
      "it answered again by Jan 1, 10:09 AM". These times go to whoever hosts the website, so what Daedalus saw itself is said to be that.
    - TOLD ONCE, WHEN THE LAST ONE IS OVER (`tellKeepsDown`, lib/mailAgent.ts; again only after a week, and only as news: an outage that was over more than a day ago
      rings for nobody). Whether one goes on is judged by the newest OUTAGE (`stillDown`; without any word, for a day after its last report), never by which cards are
      open: one old alarm that nobody settled would silence the website for good, and Done on an alarm means that the owner knows, not that it is back. Held through
      quiet hours and by the same switch as the other alerts. In the Inbox and the brief it is one item (`keeps`, kindLabel "Website"), also only while none goes on.
    - Email -> Today -> **Keeps going down** (components/hub/MailKeepsDown.tsx, /mail#keeps-going-down): how often, how long, every time, and **Copy the times** for whoever
      hosts the website. Daedalus sends it to nobody. **Done** (`keeps-down-done`) is kept per website with its moment: it is listed again after three MORE outages.
      `downsTold` and `downsDone` are two lists: in one, whichever was written last would take the other's entry with it (`mergeSaved`).
    - An end nobody wrote is said ("no word on when it was back"), never guessed.
    Tests: scripts/test-outages.mjs, test-gmail-order.mjs (13), test-agent-waiting.mjs.

359. **A schedule is changed where it stands.** (2027-01-01: another time for a schedule meant deleting it and making it again on Missions, which lost its name, its last result
    and its place in the morning message. And the ✕ on Missions deleted one at a single press, for good.)
    - PATCH /api/schedules { id, change: { freq?, time?, weekday?, deliver?, prompt? } } (`changeSchedule`, lib/schedules.ts): agents, strategy, last run and on/off stay. The
      next run is worked out again only when the time changed; a run that still waits for its turn (rule 323) never waits past the new one. What can't be read is refused
      (`cleanChange`, lib/scheduleChangeRules.ts, pure), never made to fit. It asks the owner when Hermes wants it (not routine: lib/routineRules.ts).
    - components/hub/ScheduleForm.tsx sends only what differs from how the schedule stood when the form opened (`changed`), so a change made elsewhere meanwhile isn't undone.
      The answer says how the schedule stands now, and the page says that, not what it had on its screen. What would change nothing (a day for one that runs every day) is refused
      (`pointless`), and so is a change sent together with a name or a switch: an "ok" that did nothing misleads whoever wrote the request.
    - A look that didn't reach the master leaves the list as it was last read (`shownAgain`), and the card with the open form stays in its group: what is being written stays.
    - Times are those of the machine that runs them (`zone` in the answer); a reader whose clock shows another time is told whose they are (`otherClock`).
    - On another machine the page shows the master's list (rule 91), with each text whole up to 40,000 characters; a longer one comes with `cut` and can't be changed there, or
      the cut text would be saved over the whole. The backup's own copy (rule 95) is the whole text, and one that came shortened is never taken back over it. A master from before this rule answers "nothing to do": said as what it is, an older version.
    - /schedule#change-<id> opens the form of that schedule (the link on Missions). The bins there and on Missions ask first (`RemoveButton`, rule 348).
    - Switched off is an empty ring, not a red dot; red is for what went wrong. A run on its way says so, and **Run now** waits until it is over.
    Tests: scripts/test-schedule-change.mjs, test-schedule-home.mjs, test-master-watch.mjs.

360. **Nothing that is kept goes at one press.** (2027-01-01: one tap on a small ✕ deleted a schedule for good; looking for the same elsewhere found 34 more: articles, test cases,
    models and agents in Settings, stored keys, publishing connections, a whole chat, teammates, passkeys, test accounts, and "retire a machine", which can't rejoin by itself.
    An independent look found four more that the first check didn't see, and that ten of them said nothing when the server refused.)
    - Whatever deletes, removes, clears, discards, disconnects or retires is components/ui/RemoveButton.tsx: the first press turns it into a red question (`ask`, or "<verb>?"), the
      second does it, a second one within 400 ms doesn't count (a double tap answers nothing, nor does Enter held down), and after 4 seconds, or when it loses the focus, it is the bin again. Props: `verb`,
      `words` (the verb, or the words given, as a button instead of a bin, in the `look` of its neighbours), `always` (the bin doesn't stand back until the mouse is there), `ask` where the verb alone says too little.
      `what` says what goes, for whoever hears it: name the thing, never "this one".
    - What couldn't be taken away is said: `onRemove` gives back the reason (a DELETE through `takeAway`, lib/askFor.ts), and the button shows it at the foot of the screen for ten
      seconds. A bare fetch that only looked the list up again left the row standing without a word; two pages took it out of the list although it was still there.
    - confirm() is fine where more has to be said than a button holds (what stays, what can't be brought back); so is a question that opens in the row with its own two buttons.
    - scripts/test-asks-first.mjs reads every onClick, every function one calls, step after step, and every press handed to a component of ours (`onRemove={…}`): a DELETE, an action named
      remove / delete / forget / discard / retire / clear / reset / reject …, or a list saved without one of its entries, without a question, is refused; so is a bare DELETE fetch. What only stops something, or is undone by the same switch, goes in its KNOWN list with the reason. A row of a form that isn't saved yet may go at one press.
    - The bin's picture (`IconTrash` in a button) is drawn by RemoveButton alone. On or off in a small list is components/ui/OnOff.tsx: a green orb or an empty ring, never a red dot.
    - lib/watchers.ts `removeWatcher` reads with `mustRead` (rule 316): a list that couldn't be read is not written back short.
    Test: scripts/test-asks-first.mjs.

361. **A session the owner runs directly in another program is followed like one of Claude Code's.** (The owner, 2027-01-01: "Can you track/pull in sessions that I run, directly, on
    ChatGPT (codex) on any of the fleet machines?", "I also run Gemini, and GLM jobs directly on these machines sometimes.") Codex's were listed, but without what they were doing, a message when they
    asked something, their pictures, or a way into an open window; Gemini CLI's and ZCode's (GLM) not at all.
    - READ ONLY from what each program keeps: Codex ~/.codex/sessions (lib/codexFile.ts), Gemini CLI ~/.gemini/tmp/<project>/chats (lib/geminiChats.ts; a diary of changes: `$set`, `$rewindTo`, a line
      again = its newer version), ZCode ~/.zcode/cli/db/db.sqlite (lib/zcodeSessions.ts, opened read-only). Helpers' conversations are left out (`codexHelper`; whose file it is stands in its FIRST `session_meta`: a copied
      session holds the other one's too). Never touch what these programs own, nor their settings.
    - `directStatus` (lib/directRules.ts) says what one is doing. Codex holds a lock file per open session (~/.codex/thread-writer-locks; Windows refuses to read a held one): `codexOpen()`. Without
      a lock only time tells: 5 quiet minutes, 45 while a step has no result.
    - A session in which Codex looks at pictures grows by a megabyte a minute, so everything reads it on (`overCodex`, rule 287); a packed one (.zst) rests and is unpacked piece by piece, a line at a time
      (`packedLines`): whole, a long one is more than fits into one text.
    - `directTurnsTick` (every 30 s, lib/directTurns.ts) tells each ended turn once through `ingestHook`: a question, an offer, done, or stopped. Nothing that ended before following began, no background
      runs, and not what Codex's own hook told (`toldByHook`: that message comes AFTER the turn's end; one from before is about the turn before). Gemini CLI writes a step down when it is over, so its turn counts
      as ended after two quiet minutes (`unsure`: its last words), or 45 when those announce a step (`announcesStep`: "I will run the build now"). If more comes of that turn, the later end takes the
      first one's place in the events (one id a turn, from `turn-began`).
      An ended turn with an error is `turn-failed` and waits for the owner; `turn-stopped` was the owner's. Codex's `request_user_input_async` asks in a card and works on: the question stands at the turn's end (`asks`) unless
      it was answered. ZCode's `question` tool stands in its window at once. A PERMISSION one of these programs asks for is written down by none of them: the page says so, and nobody should claim otherwise.
      What Codex's hook left while Daedalus was away is taken in before the first look (`drainSpool`), and its message about a turn told already is dropped (`toldByWatch`).
      A session that began as a run (`exec`) and that a window holds 20 s after its turn is somebody's: followed, and it takes messages (`codexOwnRun`).
    - A message to a Codex session that a window has open goes INTO it with `codex queue --thread <id> --message=<text>` (lib/codexWindow.ts; Codex 0.148 on). `codex exec resume` beside an open window fails. One that is
      closed goes on the ordinary way. Gemini CLI and ZCode read no messages: `answers: false` in lib/sessionTools.ts, `onlyFollowed()` is the refusal, `START_TOOL_IDS` are the tools work can be started in, and their
      questions carry `onlyThere` (answered at that machine; the card has no box). `codex queue` took the message when it ended with 0, whatever it printed; no answer within a minute means nobody knows, and it says so.
    - Codex writes its steps as small programs: `inCode` in lib/stepWords.ts reads the step out of them. What a person said is `codexSaid`: the app puts files and browser pages before "## My request for Codex:".
      What Codex wrote is `codexWrote`: lines its app turns into cards (`::browser-complete{title="…"}`, `::git-commit{…}`) say their title, or are left out. Every reader of its replies goes through it.
    - The shared memory gets them by the ordinary way: `turnsOf` (lib/sessionDigest.ts) and `scanDirect` (lib/sessionIndex.ts) feed the session notes, `textsOfDirect` the search.
    - Chats on a website or a phone are on no machine: only ChatGPT's and Claude's come in, by their export (/import). The Sessions page says so under "What is followed".
    Test: scripts/test-direct-sessions.mjs.

362. **A new session in Codex, Gemini CLI or ZCode is told what earlier ones did in its project, when the owner has switched it on.** (The owner, 2027-01-01: "Will these new additions to Daedalus also build
    on its 'shared' memory/brain?") Rule 139 did this for Claude Code alone. Each of the three runs a command of its owner's when a session starts and takes the same answer
    (`hookSpecificOutput.additionalContext`); all read in their source and tried with the real programs against stand-in servers.
    - `scripts/mc-hook.mjs context <codex|gemini|zcode>` asks /api/hub/session-context with `program`; `sessionContext` says nothing while `startContextOthers` is off. The text leaves out the "ask" tool, which they don't have.
    - The line goes into ANOTHER program's settings file, so only behind a switch of its own, off until the owner presses it (Fleet → Session notes). lib/startMemoryRules.ts (pure) puts it in and takes it out of ~/.codex/hooks.json,
      ~/.gemini/settings.json and ~/.zcode/cli/config.json; lib/startMemory.ts does it on each machine with the session hooks (`keepStartMemory`, every ten minutes). The owner's own entries stay at their places: Codex knows a hook by its place,
      so taking ours out leaves an empty group where it stood while one of theirs stands behind it (Codex accepts that, tried), and putting it back takes that place again.
      A file that isn't plain JSON is never changed; a switch that can't be read, or a vault that isn't there, changes nothing.
      Switched off, no trace stays: a file that held only ours goes, with its copy.
    - Codex runs a new hook only after its owner approved it on that machine (Review hooks in the app, /hooks in a terminal). That is a safety check: Daedalus READS `hooks.state` in config.toml and never writes it, nor uses
      `--dangerously-bypass-hook-trust`. A changed line needs a new approval. Codex keeps an approval under the PLACE: one that stood there before our
      line came is another's (`stale`), and ours counts again when the same line comes back to the same place (`was`).
    - ZCode runs no hook until `hooks.enabled` is true in its file (tried). It is set with our line only when no hook of the owner's stands there: one that doesn't run now must not begin to because of ours.
    - Every machine shares one word a program (`startMemory` in its summary); Settings → Left to set up names the machines where Codex waits for the owner.
    Test: scripts/test-start-memory.mjs (made-up home; runs the real mc-hook.mjs with what each program really sends).

363. **An alert reads like a sentence, and one tap ends one you don't want.** (2027-01-01. Of 74 alerts on the owner's phone in two days many showed raw signs ("**Who**", "`folder`"), stopped in the middle of a word,
    said an amount as "0.44 USD", or were headed "Important email" for an email that rang only because a rule of the owner's own says "tell me".)
    - Everything that goes to a phone or Telegram passes ONE door: `plainAlert` in `sendPush` (lib/push.ts) and `plainText` in `sendTelegram` (lib/telegram.ts), both in the pure lib/plainAlertRules.ts. Only real formatting signs go: `src/**`, `__init__`
      and `2 * 3` stay. A text is cut where a word ends. So a new alert needs no slicing of its own; the test refuses a `.slice(` in a `sendPush` body.
    - What is to be allowed, approved or sent stays letter for letter (`exact`; `letterForLetter` in lib/inboxRules.ts): a command with signs taken out is another command.
    - An email's alert is headed by what it is (`toldTitle`, lib/mailMatterRules.ts): the owner's rule by its name, the website that is down, or an important email. Money and months through `moneyWords` and `monthWords` (lib/spendRules.ts).
    - **Stop telling me about these** (`quietRule`, lib/mailFilterRules.ts) changes the owner's own rule, on their tap only: a rule with this one sender stops telling; one with more gets a copy for this address just above it, without "tell me". Where the mail goes stays the same.
    - `rolloutNote` keeps the release's short id: `updateIn` (lib/netAlertRules.ts) reads it to make one alert of two networks' updates.
    Tests: scripts/test-plain-alert.mjs; test-gmail-order.mjs part 14 (from the mailbox to the changed rule).

364. **A file named in a session's words opens in the Workbench, at its line.** (2027-01-01. Coding sessions write the files they worked on as links:
    `[cart.ts:12](src/cart.ts:12)`. To a browser that is an address on Daedalus, so such a link led back to the page it stood on, and since rule 361's
    repairs it was plain text.)
    - `fileAt` (lib/fileLinkRules.ts, pure) finds the place: from the session's own folder, then its project's, else the longest folder any session of
      that machine works in. Never a home folder or a whole drive (the Workbench opens neither), and what names no file ("here", "url") stays text.
      A "#" begins a place in the file, unless it belongs to the name (`partAt`: "src/C#/beds.cs", "%23"; it opened the folder "src/C").
    - Whose words they are, the page says: `<FilesOf value={useFilesOf(hub, session)}>` around a conversation or a run's result. components/Markdown.tsx
      asks it about each link that is no web address; without it, or for a machine that lets no other one in, the link is plain text as before.
    - The address is `/workbench?folder=&host=&session=&file=&line=12-20`. The session goes along only when it works in the same folder, because the
      Workbench opens a named session's folder first. Inside the Workbench (`onFile` of SessionDetail) the file opens beside the conversation.
    - The machine still decides: a file goes through /api/code like any other (inside the project only, files of keys hidden; rule 80).
    - components/workbench/FilesView.tsx: only the LAST file asked for may answer (`asked`), and an answer about the project before this one is let go;
      what was named may be a folder, which is then opened; a phone shows the list or the file, never one under the other. What the page says it
      shows (`shown`, its address) and what the part opens with (`want`) are set together (`onShow`): the part is drawn afresh at each change of tab.
    - `codeFile` (lib/codeOps.ts) gives a picture as `image` (png, jpeg, gif, webp, told by its first bytes: `pictureType`; 4 MB at most, whole or not
      at all, because it travels as JSON, over the web front too); any other file that is no text says where it lies. An older machine still says `binary`.
    Tests: scripts/test-file-links.mjs.
365. **A command nobody described is said in plain words too, PowerShell included.** (2027-01-01. Rule 288 took the steps into a folder and the
    settings off a command and showed the rest as typed. That was enough for Claude, which describes nearly every command; Codex describes none, and on
    Windows it writes PowerShell. On one computer 564 of 1,886 Codex steps read like "Running $p='C:…'; Add-Type @'; using System…", now 143 do.)
    - `commandWords` (lib/stepWords.ts) cuts the line into its commands (`cut`, which knows quotes, brackets, notes, `@'…'@`, `<<EOF` and a single `&`),
      says what each does (`partsOf`, `ownParts`) and names what matters most: what RUNS, else a program written on the spot, else what is changed,
      searched, read, looked at. A line it can't read for certain keeps its own words (`partsOf` gives null).
    - Never say less than it does: a command that only looks counts as one only while every stage after its `|` merely shows, and nothing goes into a
      file. `Get-ChildItem *.tmp | Remove-Item` stays as it is written, and what is deleted or moved beside a program that runs stays in the line.
      An outside reading found eight ways past that on the same day, all closed: what follows `bash -c "…"` (`givenTo` opens every shell, `partsOf` reads
      on); a lone `&`; what stands in `$(…)`, backticks or `<(…)` and runs first (`hidden`); a note or a here-document before the real command; a file
      written in a later stage; and PowerShell's blocks. Those are asked the safe way round (`tellsOnly`): each word that stands where a command can stand,
      and each thing asked of an object, has to be on a list, so `% { $_.Delete() }` is never a look. A new harmless word goes on the list, never the reverse.
    - A script goes by its own name ("Running sourdough.py 1 merge"), without what starts it, where its words go, and the last "| Select-Object -Last 20".
    - The shell's own loops and conditions say what stands in them; one that only asks again and again is "Waiting for something".
    - Where nothing can be told (a lone `cd`, a `case`) the old words stay (`bareCommand`). The exact call is still one press or one
      hover away, and a permission request still shows the command itself (rule 284).
    Tests: scripts/test-step-words.mjs. Before changing these words, compare old and new on real steps of Codex (`/api/hub/sessions?thread=`) and on
    Claude's commands in the transcripts (1,886 and 10,767 of them for these repairs).
366. **What a session made is played, shown and downloaded where the owner is.** (2027-01-01. Rule 364 opened a named file in the Workbench, and for a
    clip, a sound, a PDF, a Word file or a picture over 4 MB it only said on which machine it lies. That machine is seldom the one in front of the owner.)
    - GET /api/code/raw (lib/rawFile.ts) hands out the file itself, from this machine or the one that has it. A browser plays a clip in parts
      (`Range`), and an iPhone plays none unless it gets exactly the part it asks for, "bytes=0-1" first (`partAsked`, lib/clipRules.ts, pure).
    - Read in pieces of 256 KB (read op `piece`, `codePiece`), each only when the browser takes it: a big clip never stands in memory, and a file that
      changed in between breaks off. A machine on an older version doesn't know the op and says so; `at` in `codeFile`'s answer means it does.
    - Only what the first bytes prove (`mediaOf`) is shown in the browser. All else goes out as a download with `nosniff`, never under its own type: a
      project's HTML or SVG must not run as a page of Daedalus. Files of keys are refused (`hiddenFile`, also through a link with another name).
    - Through the web front: both ends pass `range` on, and `content-range`, `accept-ranges`, `content-length` back. The front says `hold` when a browser
      doesn't keep up and `go` when it does (HOLD_OVER), or a paused clip would pile up on its host. An answer in parts that breaks off is cut, never ended.
    - All answers leave a house on one line, one after the other. A clip adds its next 48 KB only while under 96 KB wait to leave (CLIP_WAITS): with
      4 MB waiting, every other answer took six seconds on a line of 10 Mbit/s as long as a clip played; now under half a second.
    - A GET is known (`live`) before the relay's first `await`. The front says `abort` only once: one that came while the machine was busy was lost, and
      a clip nobody waited for any more left the house whole. A change (POST …) is carried out even when its page has been left.
    - `ETag` and `Last-Modified` say which state of the file it is, `If-Range` is heard, and both travel through the front: a player that jumps, or a
      download that goes on after a break, never gets the rest of a newer file.
    - Whoever reads Daedalus for the owner (Talos, the connector) is refused there: it would take a whole clip as words. `op=file` is for them.
    - A PDF is shown in place on a wide page, from a blob because the front forbids its pages inside others; a phone opens it by itself.
    - A text in UTF-16 (what PowerShell's `>` writes) is read as text (`textOf`); it used to count as no text at all.
    - A picture in the words themselves (`![the door](C:\work\shop\door.png)`, as Codex writes them) is shown there and opens in the Workbench; it
      was an empty frame (`Picture` in components/Markdown.tsx). One that is gone, or on an older machine, is a plain link to its file.
      A browser shows a picture it has on the page again for the same address without asking, so "here is the corrected one" showed the old one: each
      place asks for itself (`againAt`). One that doesn't load is tried three more times; the player in the Workbench has **Try again**.
      `components` of ReactMarkdown is ONE object (`PARTS`): made anew at each drawing it takes every link and picture down and puts them up again.
    - A picture with a WEB address is a link, never loaded by itself: these words are often made from other people's emails, issues and pages, and a
      picture that loads tells its server whatever was put into its address. Only the owner's own article (`webPictures`, ContentSection) shows them.
    Tests: scripts/test-clips.mjs, and a clip through the real front in scripts/test-front-relay.mjs.
367. **The email agent asks once per sender, and an answer holds.** (2027-01-02. The day a busy mailbox was connected 26 emails waited for an OK. 16 asked
    "unsubscribe?" about 13 senders, one of them three times; a No was forgotten at once. Six asked "file it there?" for a sender and a folder that had got
    a Yes before and never a No.)
    - lib/mailAskRules.ts (pure) decides what is asked. Several questions to unsubscribe from one sender in one mailbox are ONE (`onePerSender`, after each
      mailbox): about the newest email, whose address to unsubscribe at still works, under the oldest one's id and time, so the Inbox's card stays the same.
      "Newest" is by the email's own `date`: the first reading of a mailbox asks about the newest one first.
    - A No to unsubscribing holds 180 days (`NO_HOLDS`), also from "No to all" and where unsubscribing is set to By itself. After an unsubscribe a sender has
      14 days to stop (`UNSUB_TAKES`; Clean out's list counts too); then it asks again and says "still writes, 16 days after you unsubscribed". Counted to
      the day the email was SENT, never to now: one from before that, read late, is no reason to ask. Where only the sender's own page could finish it,
      it claims nothing.
    - Filing it isn't sure of is done without asking after a Yes at three different times in 90 days for that sender AND folder (`saidYesBefore`; answers a
      minute apart or less are ONE, `answers`: on the real mailbox 28 Yeses to one sender were a single press on "Yes to all"), if there was no No, nothing
      put back or moved back by hand, and no email of theirs went elsewhere. Only where filing is set to By itself and the mailbox is off trial; never Trash.
      *What it did* says "you said Yes to these before" (`SAID_BEFORE`); such a filing counts as the Yes it stands for, and **Put back** ends it.
      A mailbox that keeps no folder inside its Inbox files "Inbox/News" in "News": the row keeps what was asked (`wanted`), or no Yes there would count.
    - `noes` say what they were about (`kind`): staying subscribed says nothing about where the mail goes, so mailHabitRules leaves those out. "No to all" is
      remembered for every kind, all at one moment: one No (mailHabitRules counts moments), and enough to keep a sender from being filed without asking.
    - An unsubscribe is counted in senders, the rest in emails: "2 emails and 13 unsubscribes wait for your OK" (`pendingWords`); its row on the Email page
      begins with the sender's name (`senderName`) and why it asks, for a phone cuts the end.
    - What came of a Yes is said per sender (`yesSays`; POST decide-many answers `left` and `links` beside `done`): a sender that only lets you leave on its
      own page isn't called done. "Yes to all" used to say "13 emails done" and nothing of those; their page opens from *What it did*.
    - GET /api/mail no longer hands out the addresses to unsubscribe at (`unsub`): they hold a key of their own, and no page needs them.
    - scripts/next-day.mjs waits for a page that is still loading instead of calling its look gone.
    Tests: scripts/test-mail-asks.mjs, and the whole way through a mailbox in part 15 of scripts/test-gmail-order.mjs.
368. **What a page says about a time, a rest or a model is true on the day it is read.** (2027-01-02. Every page was opened with a real day's data instead of
    made-up data, and each of these stood there as a fact.)
    - A moment on another day says which (`dayTime`, lib/hourWords.ts: "6:01 PM" today, "tomorrow 6:01 PM", "Sun 6:01 PM", "Nov 4, 8:00 AM"; no "at" before
      it). A weekly limit "resets 6:01 PM" read as tonight. scripts/test-hour-words.mjs refuses a `resetsAt` written as a bare clock time.
    - The Mission Log (lib/missionLogRules.ts, components/MissionLog.tsx) says when a mission ran and, in one line, why it failed: twelve red rows of October and
      November read as that morning's. On a machine that isn't the master it says whose log the schedules' results stand in.
      One that a restart cut off has no time it took and isn't running either; a model that refused its key wasn't "signed out".
    - An Autopilot run that rests, is held or stands still isn't "still at work" under What got done (`restsSay`, lib/autopilotViewRules.ts; `rests` on a
      DoneRun). It speaks of the Autopilot, not of the session: the owner may be using that session all the same.
    - A kept question whose advice begins "I'd take those three: ..." or "I'd do it: ..." keeps its buttons (`OTHER` in `adviceIn`), and so does one with a plain
      remark behind the offered answers (`saysOnly` in `quickAnswers`; an "if not", an order or a second question there still means the owner's own words).
      A tap that follows advice about something that costs takes the second tap, whatever the answer is called: the advice stands apart from the question and
      is counted in again by `sureWith` ("Should I keep the old copies? I'd delete them.": there it is the No). "I'd do it" marks the Yes only under a question
      that asks whether to do something (`asksToDo`), not under "Is it paid already?".
    - `chatLlms(reg)` (lib/registry.ts) is the list of models that can answer: Auto's pool, missions, schedules and the health of agents took the whole list,
      with the search model in it (rule 133). In the browser `registry.llms` leaves them out and `registry.search` holds them; only Settings shows both.
    - Who merges a mission's answers is Claude, else Auto, until the owner picks somebody. It was the first model known, so when the list of models came
      before Claude's version, one that is paid per word stood there (rule 20).
    - The nightly copy of the notes: when another machine's copy came in first (`movedOn`, lib/vaultBackupRules.ts) it looks again instead of failing.
    Tests: scripts/test-mission-log.mjs, and parts of test-hour-words, test-advice, test-quick-answers, test-got-done and test-vault-backup.
369. **On a phone a press shows what it opened, and a hint fits its field.** (2027-01-02, with the real day's data at 390 px.)
    - Projects: a tap on a project filled the part below a long list, out of sight, so the tap seemed to do nothing. `pick` (components/hub/ProjectsSection.tsx)
      goes to `#project-open` where the two stand under each other (below 1024 px), and "All projects" goes back. A page that lists on top and shows below does the same.
    - `node scripts/phone-widths.mjs` also names a field whose hint is cut off: there were a dozen. A hint is two or three words; an example belongs beside the field.
    - Flow: a session's finished replies in one lane are one chip, its newest, with how many (`onePerSession`, lib/flowRules.ts): eight places held one session eight
      times. What failed, what went to several machines and what has no session stay on their own, and the day's numbers still count every reply. A request that
      somebody follows (`?track=`) and that has no chip of its own is asked for by itself and stands above the lanes.
    - A clock time has the same form everywhere ("2:02 PM": `clockTime`, `timeText`). Sessions, the Timeline and the reports had "14:02" beside it.
      scripts/test-hour-words.mjs refuses a new 24-hour time in the pages; files (chatMarkdown) and the old frame's clock keep theirs.
    - A ready-made agent has `does` (AGENT_TEMPLATES, lib/fleetAgentRules.ts): one sentence for the owner. Its `task` is written for the agent, commands and all.
370. **A command that many sessions use is said by what it is for.** (2027-01-02. Rule 365 left "Running npx tsc --noEmit" and "Running git show 9f1c2e:lib/…"
    as they were. Of 5,132 commands on one computer that nobody had described, 2,707 read like that; now 1,652 do.)
    - `purpose`, `gitLooks`, `gitSays`, `askedOf` and `downloads` (lib/stepWords.ts) know the usual ones: tests, type checks, builds, installs, commits, a push, a page
      fetched, a clip made, a program stopped. What only starts another program is looked through (`timeout 60`, `npx`, `uv run`).
    - What can lose something or reaches others keeps its own words on purpose: `git reset`, `git checkout beds.md`, `git push --force`, `npm publish`, `gh pr merge`,
      `curl … | bash`, a POST. And one command in a line that isn't known leaves the whole line as it is written. The tests hold both lists; a new phrase needs a line in each.
      That counts however it is written: `git push -uf`, `npm run build -- --publish always`, `buildAndDeploy`, `-Method:Delete`, `Start-Process git -ArgumentList …`.
    - Of three things or more two are named, and what goes away, goes out or is stopped comes before the rest (`WEIGHS`): "npm ci && npm run build && rm -rf data" read
      "Installing what it needs, then building the app and more". A small program written in the line is named too, for nobody can tell what it does.
    - A script's line leaves out what only the shell knows ("$S") and where its words go. A name and password in an address are never shown (`siteOf`).
371. **A list of what happened holds what happened, and text beside buttons goes on under them.** (2027-01-02. The Overview's "Event Stream" had four lines the page
    wrote itself when it opened, "Telemetry link established" among them, while the machines had 60 real events to tell.)
    - "Lately" (components/hub/Lately.tsx, `lately` in lib/latelyRules.ts, scripts/test-lately.mjs) shows the sessions' own events from /api/hub/events: what one session
      did several times in a row is one line; a window closed with nothing it did in sight is none. What only this browser knows (`addEvent` in the store: a note that
      wasn't saved, a chat's reply) stands folded under it. `addEvent` is for something that happened, not for "all is as it should be".
      A check that failed or passes again, a sign-in, an error and a turn somebody stopped arrive as waits or ends as well, and are said as what they are (`howOf`).
    - A text beside a badge or a button that can't shrink had 120 px on a phone: seven lines of three words. On an agent's card the buttons float
      (components/hub/BuiltinAgents.tsx); a wider pair of buttons gets a line of its own (`basis-full sm:flex-1`). scripts/phone-widths.mjs names such a text
      (five lines or more in about half of its card); it needs real data to show, so look at the page with some.
    - A version is shown without the commit it was built from (`plainVersion`, lib/agentVersion.ts), a role in full ("backup", not "BACK").
372. **Whose tests hold the memory.** (2027-01-01: a machine at 94% named "process.js ×19": the workers of one project's vitest run. Nothing was wrong, and nothing said so.)
    - `testRuns` (lib/testServerRules.ts, scripts/test-test-servers.mjs) adds up vitest, jest, pytest and Playwright per project, from 1 GB; the load carries the three
      biggest as `tests`. Health's memory check says whose they are, and that the memory comes back when they end; past two hours, that they may have been left
      behind (`testsSay`). A test server that holds much is named first: that one can be stopped.
    - A run is known by the tool's own file (`testTool`), never by its name somewhere in a path: Playwright's MCP server, its Python driver, the editor's test panel
      and a folder called playwright-garden run for days and are nobody's leftovers. Jest's workers count under a jest only, for bundlers use the same package.
      npm and npx start a tool on Windows as `node_modules\.bin\\..\jest\bin\jest.js`: that way of writing it counts too.
    - The list of what holds the memory uses the same names as the one for the processor (`useLabel`, lib/machineLoad.ts): the tool, not its helper's file name, and
      Windows' own programs by what they are for.
373. **A session that hears nothing while it works takes one step a turn.** (2027-01-01: a session's window stood open from before rule 293's panel. Its Autopilot
    message said "my answer can reach you while you still work"; five answers waited more than five hours for the end of one turn that took step after step.)
    - `readsLate` (lib/midTurnRules.ts, pure, scripts/test-mid-turn.mjs) judges between two turns, by the marks the panel leaves when it asks: a fresh `.steps` reads
      while it works; an open window without it, a program that isn't Claude Code, or an unattended session whose whole last turn left no mark doesn't. Nothing is held
      against a first turn. `answersLate` (lib/sessionInbox.ts) reads the marks, `stepUntil` passes it on as `late`.
    - `untilFooter(f, late)`: such a session is told the truth, and to end its turn when a step is done, after about an hour at the latest. The next message follows at
      once (rule 276) and brings the answers, so nothing is lost by ending.
    - The owner hears what their answer waits for and how long that turn has been going (`laterSay`), and, for an open window on an older panel, that the window
      opened anew reads at once. Those are only words: the answer is kept also when they can't be worked out (a busy file must never cost an answer).
374. **The Gemini app's conversations come through Google Takeout, and only they leave its zip.** (2027-01-02: the owner runs Gemini in its app; no computer keeps
    those chats, and Google offers no other way.) lib/geminiExportRules.ts (pure), used by lib/llmImport.ts; scripts/test-gemini-export.mjs.
    - "My Activity → Gemini Apps" is a flat list: a row for each question, its answer as HTML, no conversation names. Google doesn't describe the rows and readers'
      authors describe them differently, so `turnOf` takes every shape told of (`safeHtmlItem` as a list, an object or words; `Request` / `Response` under
      `details`) and rows are put together by the id in their address, else by pauses over 30 minutes (`chatsOf`; the id then is the first question's time, so the
      next export knows it again). **No real export has been read yet**: one that gives nothing says so on Import (`NOT_READ`) with the number of rows.
    - A Takeout zip may hold mail, photos, searches. `takeGemini` reads its list of files and takes out `geminiFile`s alone: the activity list of a folder called
      Gemini…, exactly three folders deep, that also begins like one (`isGeminiList`). **A name alone never decides what leaves somebody's zip**: a folder of their
      own may be called "My gemini notes", and what is taken goes to a model later. Nothing else is opened, copied or unpacked, in Downloads nor in the exports
      folder, and in a folder unpacked by hand the same rule holds (`takeoutOf`).
    - The list is read by lib/zipRead.ts (node alone; scripts/test-zip-read.mjs, zips made byte by byte by scripts/make-zip.mjs), not by Windows' tar: that one fails
      on names in other scripts. A file is taken whole or not at all (length and checksum), a zip without an end is a download still going on; the same size at four
      looks in a row means damaged, and is said once (`DAMAGED`). The form Google makes unless JSON was chosen (a web page) isn't read: Import says what to choose
      (`AS_A_PAGE`); an export with Gems but no conversations, or an empty list, is said as what it is (`NONE_IN`).
    - A later export holds the old conversations again. One is known by its first question AND answer, never by the question alone ("hi" opens many); it is due again
      when it has gone on by a quarter and two messages (`doneAt`), and then only from there on (`condense`): its beginning was paid for and noted before. The
      same holds for one that comes back under another id. An export in several parts (`exportOf`) is judged as one.
    - The owner leaves the zip and goes away, so one message says what came of it (`broughtIn`: how many are new, or why it can't be read); what couldn't be read
      stands on Import also when nothing at all was found, until a later export from Google could be read.
    - One that can't be opened yet is looked at again at the next pass; a new source of chats needs a name in `chatSource` (sessionReportRules) and `SOURCE_LABEL`
      (ImportSection).

375. **A total counts what was spent, all of it, and says what it doesn't know.** (2027-01-02. On the owner's spend page most payments had no amount, nearly
    all from an Outlook mailbox, statement credits and payments of a card's own bill stood in the ledger as spending, and nothing said so.)
    lib/spendRules.ts, lib/lookBackRules.ts (pure), lib/mailAgent.ts; scripts/test-spend.mjs, test-look-back.mjs, test-mail.mjs, test-gmail-order.mjs.
    - Outlook gives a preview of 255 characters, and receipts begin with hundreds of characters nobody sees. So new mail that looks like money is read whole before
      it is sorted (`readMoney`), and the sorter gets `moneyText`: how it begins, and the places further down
      that say a total. `readable` takes the invisible characters out of everything the sorter reads, and leaves of a link its site.
    - What was noted without an amount is read whole ONCE, by itself (`amountsStep`, lib/lookBack.ts, from the spend agent's tick): found again by the second it
      came in (`cameAt`), because a moved email has another id. `noAmount` = the whole email gives none. A mailbox that fails is asked again in half an hour,
      and so is one email that can't be opened while others can (three times; it holds nothing up); one that is gone never takes its neighbour's amount, and answers
      of Claude's that can't be used end after the third (`amountTries`; its limit and a sign-in that ran out don't count).
    - What a PERSON writes about money keeps its first 1,150 characters, and 1,600 in all (`SORTED_ON`): the question in it isn't a receipt's filling.
    - `notSpent`: "back" (a refund, a statement credit) and "card" (it pays off the owner's own card: what was bought has its own receipts) are in no total and
      no subscription; the list says why. The sorter says so itself (`paid.back`, `paid.card`); what was noted before is told by its words, and a bank's
      mortgage, loan or membership payment is spending (`OWED`). Money back isn't sent
      to LevelUp as a payment, and settles no bill.
    - The confirmation of a new order that names its total is a payment too; a delivery never is. An amount without a number ("unknown") is none.
    - A payment whose email gives no amount is counted beside the total (`unsaid`), on the page and in the message on the 1st.
    - A price "went up" only when it is higher than each of the three before it: two plans with one company are no price that rises every time.
    - Live it filled in nothing at first (2 January 2027): the mail agent looks each minute, in the same second as the spend agent, whether there is anything
      to do, and `noteMoney` gave up at once when it met it. It now waits three seconds. The page says how many receipts still wait and why (`amountsWaiting`).

376. **What an email or a calendar entry says stands below its first lines: read it there.** (2027-01-02. Mail in Outlook was sorted on Microsoft's preview of 255
    characters, in Gmail on 900. A mail filter's "CAUTION: This email originated from outside…" takes the first 170 of them. With made-up emails the real sorter
    missed a decision to make, a lease to sign and a failed backup, and wrote "the rest is cut off"; read whole it found all three.)
    lib/mailRules.ts, lib/meetingRules.ts (pure), lib/mailAgent.ts, lib/mailGraph.ts, lib/meetings.ts, components/hub/MeetingsSection.tsx; scripts/test-mail.mjs,
    test-meetings.mjs, test-gmail-order.mjs.
    - Outlook's new mail comes with its bodies (`readNew` with `sort`), so nothing is asked for one by one: `Msg.whole`. Can Microsoft not hand out that much (a
      5xx or no answer), the preview has to do; where a rule looks for words it may not, and the mailbox is read at the next pass.
    - `beginning` is what is kept of an email, `theirWords` what the sorter gets: without what a mail filter or a newsletter puts above it. Only at the top, and
      only what such notes say; "Warning: the barn door is broken" is the sender's. A person's email is given to 1,600 characters, one with an unsubscribe
      header to 900 (`SORTED_ON`).
    - `realLinks`: Microsoft's Safe Links and Proofpoint put their own address around every link. Whoever looks at a link's site unwraps it first.
    - What an independent review found: `theirWords` cut the sender's own request below a filter's note ("Hi Sam, please open the attached trust deed…"). A
      sentence that greets, asks for something or is a question is never cut (`THEIRS`), and a note's second sentence has to warn ("do not", "be careful").
    - `lookAgain`: once per Microsoft mailbox, what came in the week before and lies unread is read again, whole, and listed like new mail. Nothing is moved and
      nothing rings (`toldAt: 0`); left out is the calendar's own and what stands in an incident (`mailsOfIncidents`). It never looks at the previews: they were
      read already. State.again keeps which emails it has behind it, so a break costs no second Claude call. No try: Claude's limit, no network, a sign-in that
      ran out, 429. Six failures an hour apart end it, each with fewer emails at once, so that one Claude can't take doesn't hold up the others.
    - An app's alerts are still judged on the first lines (255 characters in Outlook, 1,200 in Gmail), and "received in error" is no failure (`looksLikeAlert`).
    - A call's link in a calendar entry is looked for in the whole entry. `meetingLink` takes an address only when its SITE is one where calls are held
      (strangers write invitations, and "evil.example/zoom.us/j/1" used to pass), for **Join the call** opens it: on the meeting's row, and on its brief.

377. **Small payments to one company are added up, and who got a month's money is one press away.** (2027-01-02. Many small payments to one
    company without a rhythm are no subscription, so the page said nowhere what they come to.)
    lib/spendRules.ts (pure), lib/spend.ts, lib/builtinAgents.ts, components/hub/SpendSection.tsx; scripts/test-spend.mjs.
    - `monthlyTotals` counts through `charges` and gives every month its companies (`who`, the most first; amounts in different money are never compared as
      numbers: the money most payments were made in goes first). They add up to the month's own total, count and
      `unsaid`: a new way of counting goes into `charges`, never beside it. `together` is all months as one.
    - Two receipts of one kind with two numbers on one day are two charges, also with the same amount; a receipt and its invoice are one, and so is one email in
      two mailboxes. Before, a second payment of the same amount on the same day was lost.
    - `addsUp`: four payments or more to one company in this month or the last, and a tenth of that month's spending, unless it is a weekly subscription (that
      has its own row). Such a flag carries `here`: a line under "Worth a look", no message and no card on the Board. Whoever reads `flags` for a message or a
      card leaves out `here`.
    - The message on the 1st names who got the most (`mostWords`), and the spend agent gets each month's companies, so "what did we pay them in December" has an
      answer in the Hub. More than 20 in a month: it is told how many are left out (rule 145).

378. **A Claude login says whether it costs more than its plan.** (2027-01-02. The owner runs everything on subscriptions. The line every headless run
    prints about the limits (rule 277) also says whether paid use beyond the plan is switched on, and nobody read it.)
    lib/planUseRules.ts, lib/spendRules.ts (pure), lib/planUse.ts, lib/accountUsage.ts, lib/spend.ts; scripts/test-plan-use.mjs, test-spend.mjs, test-agent-waiting.mjs.
    - `readExtra`: `isUsingOverage` = charged now; `overageStatus` allowed = on, rejected = off, or used up (`out_of_credits`, or a
      spending cap reached: `org_level_disabled_until`). A line that doesn't say, or couldn't find out (`unknown`, `fetch_error`), changes nothing. Kept in data/plan-use.json beside the figures, by login, and sent with the login's meter (`extra`).
    - "Charged now" (`newestExtra`, lib/accountUsage.ts) isn't ended by the next small call on another model that wasn't charged: only by off or used up, by the
      limit starting again (`until`), or when nobody has repeated it for six hours.
    - The login's own profile (`oauthAccount` in ~/.claude.json: `hasExtraUsageEnabled`, `switchOf`) says whether it is switched on before anything ran there. It
      knows nothing else, so `newestExtra` lets it speak only where no run has, when it was switched off since, or after a day.
    - Claude's name for it is **usage credits** (it was "extra usage"): our texts say that, for it is what the owner looks for under Settings, Usage.
    - Fleet, Accounts says it for every login; the rings on Analytics only when it is on or charged now.
    - `chargedFlags`: a login charged now is a flag of the spend agent: told once a day (a day begins at eight: nothing repeats itself at midnight), a card on
      the Board, a line in the brief, and where to switch it off: a team's owner has another page than a person. It reads this network's machines. What is told is
      noted in a fresh copy of data/spend.json: looking takes a while, and a Keep or To cancel pressed meanwhile was lost.
    - It can't see the API: credit bought in the Console has no such line. Daedalus itself never uses an Anthropic key; the check "Subscriptions, not API tokens"
      names one that is set on a machine, and says that a Claude opened in a terminal there uses it.

379. **A payment says what it was for.** (2027-01-02. The page named the company and the sum. Of many small payments to one company nobody could tell from it
    whether they were wanted, though most receipts name the plan or the item.)
    lib/mailRules.ts, lib/lookBackRules.ts, lib/spendRules.ts (pure), lib/mailAgent.ts, lib/lookBack.ts, lib/mailImap.ts, components/hub/SpendSection.tsx;
    scripts/test-spend.mjs, test-look-back.mjs, test-mail.mjs, test-gmail-order.mjs.
    - The sorter gives `paid.what`: the product, plan or item as the EMAIL names it, never a guess from the sender. What fits every receipt ("payment", "your
      order") or is only the company's name is dropped (`paidFor`). It stands in the payment as `what`; `noWhat` = read whole, and it doesn't say.
    - `moneyText` keeps the places that name it: before "Qty", after "Item:", "Plan:" and the like, right behind the first two totals.
    - New mail about money is read whole in every mailbox now. Older receipts are read once more by themselves (`halfKnown`, `amountsStep`), in Gmail and iCloud
      too: found by their sender's mail since that day, then by second and subject, in Gmail in its one place, else folder after folder. An amount that is known
      stays as it is, and there is never a second payment. Money that came back and a card's own bill are left alone.
    - A company in a month says what its payments were for, the most frequent first (`whatWords`: three, and how many others); so does its line under
      "Worth a look". A receipt and its invoice are one charge, whichever of the two names it; a receipt that names
      nothing never takes another receipt's. The spend agent gets it too, for questions in the Hub.
    - A name that only says the company again is left out (`whatFor`): the sorter compares it with the name in that email, and the page may show another.
    - A change to what the sorter is asked is measured on made-up receipts before and after, several runs each: one added clause made it forget
      "recurring" on a receipt that had always had it.
380. **What holds something up stands first.** (2027-01-02. The Inbox was newest first: a question that a run only keeps while it goes on stood on top, and a
    sign-in that had run out, without which every task sent to that machine failed, far below it. Nothing told the two apart.)
    lib/snoozeRules.ts (`holdsUp`, `byNeed`, `boardOrder`, `holdSay`; pure, no imports), lib/board.ts (`withNeed`), lib/agentWaitingRules.ts (`untilDay`),
    lib/autopilotViewRules.ts, components/InboxSection.tsx (`PartHead`), components/hub/HubNow.tsx; scripts/test-holds-up.mjs.
    - The Board writes `holds` on what waits, once, for every list. It means: something stands still or fails until the owner has answered, or its time is
      within a day. By kind: a session's question, a permission, an approval, a card to confirm, a plan, a request nothing starts, a machine's own warning
      (not one of something that works for more than a day, nor one that rings no phone because others take its work).
    - Whoever makes a card knows better than its kind, and says so with `holds`: a run that waits for an answer or can't go on (not one that rests to spare the
      plan, nor a question it keeps while it goes on), a mailbox whose sign-in ended, an overdue bill, an incident (nobody works on it until its question is
      answered; the note to the people it hit can wait), a first reply that is overdue. A new kind of card: decide this for it.
    - An agent's card with a day carries it as `ends`: a bill, a renewal, what an email asks for by a date, a meeting one is invited to. Today's and tomorrow's
      hold something up, and none can be snoozed past its day (rule 275). A date in words ("Friday") is no day: nothing is guessed.
    - `byNeed` is the order of everything that WAITS, and the Board's items already have it (`boardOrder`, at the end of every build): the phone's alert names
      three, the office draws ten and the panel in the Claude app shows eight as they come. `byNewest` stays the order of each part and of every
      other list. One at a time has the same order, sign-ins last all the same: each takes a page of its own.
    - The Inbox says how many they are, and has two headings while both parts are there and no filter is chosen. The second never says "no hurry": an email
      about a bill may stand there, and all that is known is that nothing stands still for it. The brief's sentence has the number too.

381. **Asked what waits on you, it answers from the Inbox.** (2027-01-02. "What is waiting on me?" is an example in the guide, and no answer was given the
    Inbox's list: the model got the machines, Work and GitHub's to-dos and had to guess that there was more to read. "What should I do first?" went to Chat,
    a model that knows nothing of the fleet.)
    lib/snoozeRules.ts (`waitFacts`), lib/talos.ts (`wholePicture`, `WAITS_ASK`), lib/hubRoute.ts (`WAITS`), lib/frontDoorRules.ts, front/connector.mjs
    (`statusText`), front/connectorTools.mjs; scripts/test-waits-ask.mjs.
    - Whoever answers in words gets `wholePicture()`, not `buildSnapshot()`: the same with `waitingOnOwner` on top, the list in rule 380's order with what
      holds something up marked, 25 at most, and how many aren't shown. `buildSnapshot` can't hold it: the Board is made from that one.
    - A list that couldn't be read says so (`notRead`): an answer must never turn that into "nothing waits".
    - Work's tasks and GitHub's items are to-do lists. They are left out of such an answer unless asked for.
    - Auto sends such questions to Fleet and says why before it is sent. Words that are only alike ("What should I cook first?") stay in Chat.
    - Claude's and Hermes's `daedalus_status` has the two parts as well; from an older machine, which marks nothing, it is one list as before.

382. **What waits in another network is said here too.** (2027-01-02. Things waited on the owner in the network they manage, and the Inbox, the Hub and the
    answer to "what should I do first?" spoke of their own network only: "You're clear" could stand there all the same. They learned of it from an alert, once,
    or by switching networks to look.)
    lib/netWaitsRules.ts (pure, no imports), lib/netWaits.ts, GET /api/environment/waiting, components/hub/OtherNetworks.tsx; scripts/test-net-waits.mjs.
    - Each network counts for itself (`waitsOf`, from its Board as its owner sees it): how many wait, how many hold something up (rule 380), of which kinds.
      Never a title, a machine or a name: that network's data stays its own (rule 62). `cleanWaits` lets nothing else through, whatever is sent.
    - The home master asks every three minutes through the web front (`netWaitsTick`, GET only, the pattern of rule 200) and keeps the answer in the vault
      (Cluster/environments/waits/<id>.json), so every home machine can say it. It is written when it changed, and every ten minutes for its age, by the home
      machine's clock. Said with its age from 20 minutes on, not shown from 45 on. A network on an older version answers 404 and is left out.
    - A sign-in that ran out there isn't counted: it is a card of the home Inbox already (rules 200, 267).
    - `elsewhere` in /api/inbox and /api/board, the owner's only. In the Inbox a line above the cards (under them nobody saw it, with twenty of them);
      on the Hub at the end of "Waiting on you". It opens that network's Inbox. The number beside Inbox stays this network's own.
    - The brief's first line, the phone's morning brief (also when a written brief's points follow, `briefNote`) and Telegram's morning message say it too.
    - "You're clear" is said of this network alone while something waits in another one. `waitFacts` gets `otherNetworks`, `daedalus_status` a line for each.
383. **The phone's morning brief names what to do first, also on a day without a written one.** (2027-01-02. The written brief comes on weekdays. On a
    weekend the phone said "7 things are waiting on you ... Today: 1 bill or renewal due, 1 incident, 9 agent items for you": the same things counted
    twice, and none of them named.)
    - `Brief.phone` = `head` (what waits), `first` (`firstOf`, lib/inboxRules.ts) and `news`. `firstOf` names what holds something up (rule 380) in the
      order it is given, which is the Board's: a line each, three at most. With more of them than that, those of one `kindLabel` share a line ("and 2 more like it").
    - A `fleet` or `agent` card says in its title what it is; anything else is a name, so what it needs stands before it (`LEAD`).
    - `briefNote` puts whole lines under each other, as many as fit in `BRIEF_MAX`, never half a line. Nothing holds something up: the count alone, no
      word on how urgent the rest is. With a written brief its points follow, as before (rule 238).
    - `agentDay`: `short` has only what today holds beside the cards (meetings, bills, sites with problems): a card that waits is counted and named
      already. What only says that all is well stands last (`calm`). `reportLine` drops the email report's noughts and its "N waiting for you",
      which the next line says. "No meetings today" only before noon: the list doesn't go back further than six hours.
384. **On Flow a result says what came of it.** (2027-01-02. "Last results" were a tick and a session's name. A walk through the pages with a real
    day's data found one name eight times in a lane, and what each had done only behind a press.)
    - `cameOf` (lib/cameOfRules.ts, pure, scripts/test-flow.mjs): the first whole sentences of the answer up to 160 characters, or why it failed;
      without Markdown's signs, without a first line that only repeats the name. Nothing for what was stopped on purpose, and nothing when the
      answer is only the name again: then the chip stays one line.
    - It goes only on the chips of the last results (`ended`), with `times` and when. What waits or runs has its own second line. The four columns
      stand from 1024 px on: on a phone held sideways the time had pushed the name out of its chip. The trail's answer goes through `plainText` too.
385. **The Hub's conversation outlives the page.** (2027-01-02. It was `useState` of the page. Who followed a link in an answer came back to an empty
    box, the next question began a new Hermes session, and an answer that came meanwhile was shown to nobody. A phone that put the app to sleep did
    that to every question that took longer than a glance.)
    - components/hub/hubTalk.ts holds it outside the page (`useTalk`, `setTurns`, `addTurn`, `setBusy`, `setHermes`): what follows a job goes on after the
      page is left. Nothing in components/HubSection.tsx keeps a turn, `busy` or the Hermes session in a `useState` or `useRef` of its own.
    - lib/hubTalkRules.ts (pure, no imports, scripts/test-hub-talk.mjs): on the shelf of lib/keptWords.ts, per network and person, under "talk". An
      hour after its last word (`TALK_MS`), a day while a machine still works for it; 30 turns, 20,000 characters of one, and it says where the rest is.
      Its slot leaves the shelf after a day, not two weeks: answers stand in it, not only typed words.
    - Loaded anew, `loose` says what to ask about again: jobs and groups are followed, Hermes too (`job.door`), and a question without an answer
      is looked up with GET /api/hub/history?id=. For that the machine that answers a Hub question puts the answer into its entry itself
      (`keepAnswer`, lib/hubHistory.ts; `hid` in /api/talos and /api/auto) before it sends it. `working` tells "not yet" from "never sent off".
    - "Start over" works while an answer is on its way (before, only loading the page anew let go of it): `round` goes up, and what was under way
      puts its answer into the history alone. A new async path in the Hub must add its turns with `addTurn`, never with a copy of its own.
    - A session started for a question is put into its entry by the server too (`hid` and `as` in POST /api/hub/sessions, `startedSays`): a page that
      closed in those seconds said that nothing had been sent, and its "Ask again" would have run the job twice. An answer that comes another way
      lets go of the entry's job (`job: null`), or the next look at the jobs puts "It didn't finish" over it.
    - Whoever follows something does it inside `follow(id, …)`: nothing twice, and `useTalk` takes up what nobody follows each time the Hub is opened
      or looked at again. A look has an end (`look`), a line of progress goes through `showTurns`, a job the machine doesn't know is said (`lost`),
      and a card that was decided elsewhere shows that (`freshCards`, `cardSays`). Nobody is asked again by itself after `ASK_ON_MS`.
    - Hermes goes on in its session for 15 minutes after its last answer (`goesOn`). Later it begins a new one and is told what was said
      (`doorPrompt`'s `before`): in a running session a question comes bare, and was answered from an hour ago.
386. **A page that stays open asks for little.** (2027-01-02. The Inbox is the page the owner has open most, on the phone over the web front; it asks every
    ten seconds. Each answer was 146 KB, 126 of it three Autopilot runs, each there twice: on its card and among `pilots`. The Hub's and
    the Board page's /api/board was 99 KB, every 15 and every 6 seconds, runs included that neither page shows. The web front packs answers: a phone
    got 47 KB of the 146 each time. Give a figure as what it counts: what the machine sends, or what reaches the phone.)
    - The three pages look through `useParts` (rule 286): only the parts that changed travel. Measured on real answers: the first look 54 KB, one
      with a turn's news about 30, the usual one 2.6 before and 0.4 after the brief's `since` was held to the minute (a part that holds "now"
      always changes: round it or leave it out). The Board: 24 KB, then 0.2 to 0.9.
    - lib/autopilotViewRules.ts (pure): `lightRun` leaves out `did`, `log` and the steps of `sofar`, most of a run's weight though they stand
      folded, and says in `story` how many lines they make, how much got done and when the newest was. `nameRuns`: a card names its run
      ({ id, host }), which stands once under `pilots`; one that isn't there stays with its card. `putRuns` is the page's side. Anything a page
      wants to say from `did`, `log` or `sofar.steps` has to come from `story` or from the whole run.
    - Opened, “What it got done” asks for the run: GET /api/autopilot?story=<id>&host=&at=. The Board's list answers when it knows at least the
      line the page counts already (`tellsStory`); else the machines are asked.
    - Who sends no `have` gets everything whole, as before: Claude's connector, Hermes, scripts, another machine, an older page.
    - Hidden pages don't ask; a page that comes to the front asks at once.
    - Two looks at a time (`looker` in lib/answerPartsRules.ts): each answer is put into what the page had when it asked. Before, a routine look that
      came in while the page waited for a list made anew had that slow list made twice. Looks that repeat wait for the one before.
    scripts/test-answer-parts.mjs.
387. **Work that a restart cuts off is ended and done again.** (2027-01-02, seen on the owner's Reports page: two December reports said
    "Writing…", one since the day before. An update had restarted the server while it wrote them, and the plan took "running" for under way:
    they would never have been written. And on 20 December one daily report was written seven times.)
    - lib/projectReportRules.ts (pure, scripts/test-project-reports.mjs): `endCut` ends what says "running" though this server isn't writing it
      (`writing` in lib/projectReports.ts, on globalThis), at the start of every pass, on every machine, also while the fleet is paused. A scheduled
      one is due again at once, three times, then every six hours (`cuts`); it doesn't count towards the day's number. One the owner asked
      for says so and waits for them. The new try takes the place of the one that was cut off (`withTry`).
    - `mayWrite` asks the LAST try. `log.find` gave the first: failed once, then written well, it was due again every ten minutes.
    - Whoever keeps "running" in a file needs both: who is at it now (a Set in memory), and what becomes of it when nobody is.

388. **What the owner wrote is never cut, and what is shown cut says so.** (2027-01-02, found while looking for texts that end in the middle
    of a word: an email card on the Inbox ended "the digest shows aut". The Tasks board read 200 characters of a line and wrote the whole
    note back at every change: the rest of a long line was gone, and so was every line written by hand under a task, and the 501st task.)
    - lib/tasks.ts: a note that is read in parts and written back WHOLE must carry what it didn't understand. `Board` = tasks (each with
      `under`, its lines below it), `heads` (lines between a lane's heading and its first task), `preamble` and `tail` (own sections, where
      they stood, with their empty lines). A box further in without an id is a step of the task above, not a task.
    - `changeTasks(change)` is the one way to change it (rule 319's `inTurn`); `runOnBoard`/`runOffBoard` for a run or the Orchestrator. Too
      long (`TITLE_MAX`) is refused with words, nothing is saved and the text stays in the box.
    - Sentences the owner reads are cut with `cutWords` (lib/plainAlertRules.ts), or in a file without imports with its own few signs of it
      (`said` in mailRules, `cut` in agentWaitingRules, `fit` in autopilotRules, `short` in autopilotViewRules): where a word ends, then "…". `cut` also mends one an older version cut.
    - A question for the owner over 600 characters gives way in the middle (`fitAsk`): what the session would choose and the answers in
      brackets stand at its end and make its buttons. A session is shown 300 characters of its open questions, not 200.
    - What a person typed goes through `wholeText(typed, most, what)` (lib/wholeText.ts): whole, or a 413 that says so before anything is saved
      or sent; the page keeps the text. An answer to a run on Autopilot was cut at 4,000 characters, an email to a client at 8,000.
    - Tests: scripts/test-task-board.mjs, test-cut-words.mjs (it also refuses a bare `.slice(0, N)` on such texts in the files that had them).

389. **Inside one computer nothing is handed over in a piece of 64 KB or more.** (2027-01-02. On one Windows 11 PC the data of the Inbox,
    Work and Email pages broke off now and then after 19 seconds. A bare server of ten lines did the same, so it wasn't this app: what is
    written at once to 127.0.0.1 and is longer than 64 KB goes out as ONE packet, and there that packet gets lost again and again until
    Windows gives up (0.3 + 0.6 + 1.2 + 2.4 + 4.8 + 9.6 s). Written whole 16 of 23 answers were lost, in pieces none of 26,000.)
    - lib/smallPieces.ts: `startSmallPieces()` is called in instrumentation.ts before anything else. Node announces each connection
      (`net.server.socket`, `net.client.socket`); `inPieces` puts itself in front of the socket's `_write` and `_writev`, so it holds for
      pages, lists, files, the web front's relay, and for long prompts to a local model or Hermes. No route has to think of it.
    - Only when the other end is this computer (`isHere`); to another computer a build still goes over in one go.
    - Writing in pieces higher up doesn't help: Node gathers what is written in one moment into one piece again.
    - "Broke off after 19 seconds" on 127.0.0.1 in another program = this. Look at the size of what it sends before looking at its code.
    - Tests: scripts/test-small-pieces.mjs.

390. **Asked what waits on you, every question an Autopilot keeps is counted.** (2027-01-02, tried on the real list: "two questions from that
    session" where six stood open. The model got the card's text, all questions in one line, cut at 240 characters.)
    lib/snoozeRules.ts (`waitFacts`, `asks`), lib/talos.ts (`wholePicture`, `WAITS_ASK`); scripts/test-waits-ask.mjs.
    - A list handed to a model goes over as a list, with its count and how many aren't shown. Joined and cut, its length is a guess.
    - Each item that is about a run brings its open questions (`openAsks`), also where the card itself says why the run rests.
    - The same answer named a sign-in that was settled, from a to-do in Work. For what waits, dates and sign-ins come from the Inbox
      and the machines' health, never from a to-do list. And a to-do in docs/changes/build-changes-doc.mjs is such a list: put it right
      when it is settled in part.

391. **An email says who it comes from before the Yes, and never leaves from another address.** (2027-01-02, the owner: "Where do I add the
    email sender?" for a second network. Only product updates could pick one; everything else took the first connected mailbox and no
    card said so. With none connected a Yes failed, and nothing led to the place where one is added.)
    lib/senderRules.ts (pure, no imports), `senders` and `senderFor` in lib/mailAgent.ts, components/hub/FromPick.tsx.
    - `senderFor`: the mailbox asked for, else the usual sender (`MailSettings.sender`), else the first. One that was asked for and isn't
      connected is an error (409). It used to fall back to the first mailbox without a word.
    - What a page sends is the mailbox it SHOWED (`shownBox`), not "the usual one": that may have changed in between.
    - `lost` = the mailbox chosen for it isn't connected: the card offers another and says so. `fixed` = it is chosen elsewhere (an update's
      stream): with `lost` nothing is emailed. `senders()` in lib/mailSend.ts answers undefined when it can't read: that isn't "none".
    - A new thing that emails somebody: show `FromPick` under "To", send its `from`, and return `sentFrom`.
      The updates and the Incidents page were missed at first: the test now finds every page that emails.
    - `stillListed`: somebody taken off a stream's email list gets nothing any more, also not from a draft written before or from Send
      it again. The page, the Inbox card, the Yes and the sending all count that way.
    - Mailboxes belong to a network (rule 84's data stays apart): a second network needs its own sign-in, with the same Microsoft app ID.
    - Tests: scripts/test-sender.mjs.

392. **Every page that stays open is weighed, and a long list brings only what moves.** (2027-01-02. Rule 386 did the Inbox, the Hub and the
    Board. Weighed for a minute each on a real machine, twenty pages: Missions sent 90 MB an hour and Runs 85 while nothing changed, the
    next one 28. Missions asked every 2 seconds while one ran.)
    - lib/liveListRules.ts (pure): `splitLive` gives such a list as { order, live, rest }, each a part of rule 286; `joinLive` is the page's
      side and gives the very same list for the same answer. Who sends no `have` gets the plain list as before.
    - In use: /api/missions (Missions, Arena, Overview) and /api/runs. Fleet's remote actions and the approvals every page asks for go through
      `useParts` too.
    - components/hub/useAgain.ts: look now, then every so often while the page is in front, and at once when it comes back. Use it for a new
      page; a bare `setInterval` keeps asking in a tab nobody sees.
    - Weigh with a browser that counts `encodedDataLength` for a minute after the first 8 seconds. The size of one answer says little: an
      updates page of 1.4 MB asks for almost none of it again.
    - Tests: scripts/test-live-list.mjs.

393. **A question finds its place in every search, also about another network.** (2027-01-02, the owner, for the second time that day:
    "Where do I add the email account for the … network?" Typed in Settings it found nothing, as every word had to stand in one entry;
    Ctrl+K put an unrelated answer first because the network's name stands in it.)
    - `findPlaces` (lib/quickFindItems.ts) is the search of Settings: the engine of rule 296 over SETTING_PLACES, and a place that holds
      every word as typed (`findSettings`) counts more. For a question, or when nothing fits, it hands the words to Ctrl+K.
    - `aboutNetwork` (lib/quickFindRules.ts) takes a network's name out of a question and hands it back. components/netList.ts knows the
      names (NetworkSwitcher keeps them there), and `openIn` opens the place in that network: on the web front in the same tab, from a
      machine on the front in a new one. A new search uses these two.
    - A mailbox belongs to its network (rule 391), so "left to set up" asks for one in a managed network too. Calendars, phone alerts and
      updates stay with the owner's own network.
    - Tests: scripts/test-quick-find.mjs, scripts/test-setup-left.mjs.

## Dev cycle (production server auto-starts at login)

- The **prod** server starts at Windows login via the "Mission Control Watchdog"
  Scheduled Task (`conhost --headless` → `watchdog.ps1`), which starts the task
  "Mission Control Server" (`server.cmd` → `node … next start -H 127.0.0.1`,
  rule 309); the first one re-checks every 5 minutes. No
  .vbs launchers: Smart App Control blocks them.
- Run `stop.cmd` **before** `npm run dev` (port conflict). Note `stop.cmd`
  ends with a `pause` — don't chain it in scripts without piping input.
- After code changes: `npm run build`, then restart (stop port 3000, then
  `Start-ScheduledTask 'Mission Control Watchdog'`) so the boot server serves
  the new code. The running server keeps old bundles until then.
- Dev serving stale CSS/JS after big edits → `rm -rf .next/dev`, restart dev.
- Verify health: `/api/system`, `/api/agents` (cold-boot probes can take ~45s).

## Multi-machine model

Clustering is **ON** (2026-08): roles live in per-machine `data/cluster.json`,
coordination in vault `Agentic OS/Cluster/` (lease + heartbeats). The MASTER
runs schedules, watchers, nudges, pipeline sync, the weekly profile refresh and
approval launches — everything behind `clusterTick()` in `scheduler.ts`.

**The Telegram gateway is independent of the master.** Approvals are vault-backed
(`Agentic OS/Approvals.json`), so any machine can raise or answer one and the
master launches the mission. Put the gateway on the always-on machine; make the
fastest machine master.

Shared via the vault: memory/RAG/goals/journal/tasks/**approvals**/profile.
Per-machine: `data/*.json` (incl. `cluster.json`), `.env.local`, CLI logins.

**Every machine that can become master needs `TELEGRAM_BOT_TOKEN` in
`.env.local`** — the master is what sends, and without it notifications fail
silently while runs still record success. Details: `SETUP-NEW-MACHINE.md`.
