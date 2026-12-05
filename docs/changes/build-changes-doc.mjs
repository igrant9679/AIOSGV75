#!/usr/bin/env node
/**
 * Builds docs/Mission-Control-Changes.docx: what changed in Mission Control over the last week, and
 * what is waiting on the owner. KEEP IT UPDATED: when the owner asks for a change to the app, add it
 * to SECTIONS (or WAITING), add a line to HISTORY, bump META.updated, run this, and commit both files.
 *
 *   node docs/changes/build-changes-doc.mjs        (needs the "docx" package: npm install -g docx)
 *
 * The appendix (every commit in the period) is read from git at build time.
 * The repository is PUBLIC: no emails, keys, tokens or account ids in here.
 */
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const require = createRequire(import.meta.url);
let docx;
let docxRequire = require;
try {
  docx = require("docx");
} catch {
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  docxRequire = createRequire(path.join(globalRoot, "docx", "package.json"));
  docx = docxRequire("docx");
}
const JSZip = docxRequire("jszip");
const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ShadingType, AlignmentType, LevelFormat, BorderStyle, Footer, Header, PageNumber, TabStopType } = docx;

// ─────────────────────────────── CONTENT ───────────────────────────────

const META = {
  title: "Mission Control: what changed this week",
  period: "24–27 November 2026",
  since: "2026-11-20", // git log --since (the last 7 days when first written)
  updated: "5 December 2026",
  version: "3.72",
};

const SUMMARY = [
  "Mission Control had its busiest week yet: 30 updates in four days (24–27 November). The work falls into five themes: running and watching **all your machines from one place**, **project runs** that plan, delegate, check and review real work, **more AI tools on your subscriptions** (Hermes, Gemini CLI and other ACP agents, local models), **reliability** after two crashes on Raider18, and **easier setup** through the Help panel and both installers.",
  "Raider18 runs every change below. The other five machines are still on an older version and need one manual update before most of the cross-machine features work there (see **Waiting on you**).",
];

// Each section: a title, an optional intro, and items { name, what, date }. "what" may use **bold**.
const SECTIONS = [
  {
    title: "Coding from the browser, for you and your assistants (5 Dec)",
    intro: "You asked for Daedalus to be the place you and your assistants build and change apps, with nobody opening the Claude app or a terminal on any machine. These are the pieces, in the order they were built.",
    items: [
      { name: "New project, from the browser", date: "5 Dec", what: "**Projects → + New project**: a name, a machine, and a starting point: empty (a folder with git started), a copy of a GitHub repository, or a starter (web app, single-page app, API, Python service, website, command-line tool) that the coding agent builds, checks and commits. Describe the app in your own words and the first session starts by itself. Each machine keeps projects in its own projects folder (your user folder's Projects unless changed on that machine). Another machine makes one only when it allows file edits from your other machines." },
      { name: "Health proves Claude still runs unattended", date: "5 Dec", what: "Claude Code has said a future version will, by default, stop using your sign-in for runs without a window, which is how Daedalus runs everything. Health now makes one tiny test call per machine for each new Claude Code version (**Claude Code, unattended**). If an update breaks it, you see it on the first machine, with what to do, before the others update." },
      { name: "The pictures Claude sees, in the thread", date: "5 Dec", what: "Screenshots Claude takes, images it reads and pictures you paste now show in a session's thread under the step that produced them; click to enlarge. While a session is working, **What it is looking at** above the thread shows its newest picture. They are read from the machine that has the session (here or over your home network), never copied, and not sent through the web front. It is what Claude saw, not a live view of the machine's screen." },
    ],
  },
  {
    title: "Your GLM Coding Plan in the fleet; answering questions from Daedalus (4 Dec)",
    items: [
      { name: "Windows line: sooner, and honest counts", date: "5 Dec", what: "Each machine now shares its Windows line as soon as its 6-hourly check finishes, instead of up to 15 minutes later. Windows' logs are read up to 200 blocks each, so when a log holds more, the counts show a + (for example claude-mem.exe ×200+) and the tooltip says they are at least that many." },
      { name: "Windows Security, pushed from Fleet → Setup", date: "5 Dec", what: "Each machine's Setup card has a Windows line: whether Smart App Control is on, and which files Windows blocked in the last 7 days (checked every 6 hours, without changing anything), with a plain note when the cause is known (claude-mem, Nahimic, Norton). Two buttons push a fix to that machine: Allow Claude (lets Claude, Node, Git, Codex and Ollama past ransomware protection, stops Defender scanning the Daedalus folder, removes downloaded marks; switches nothing off) and Switch Smart App Control off (the only way to let an unsigned tool such as claude-mem run; Windows only lets you switch it back on by resetting the PC, so it asks first and is per machine). Both need a Yes on that machine's own screen; Daedalus can't press it for you." },
      { name: "Fleet updates no longer stick on an old request", date: "5 Dec", what: "Idris-2 finished an update last night, but the answer never reached Raider18, which kept showing it as sent; every new Update then returned that old request, so nothing went out. Now a sent update counts as over once the machine has rebuilt since, or after 45 minutes, and a new one goes out." },
      { name: "A script for Windows Security blocks", date: "5 Dec", what: "scripts/windows-security-allow.ps1, run by hand on a machine that shows \"Windows blocked\" notices (it asks for administrator approval). It lets Claude (CLI and desktop app), Node, Git and its Bash tools, Codex and Ollama write to protected folders (Controlled folder access), stops Defender scanning the Daedalus folder only, removes the downloaded-from-internet mark from Daedalus, the Claude CLI and Claude plugins, then lists the last 7 days of blocks with the file each one named. It never switches Smart App Control, Defender or the firewall off. On Raider18 the blocks were Nahimic (MSI audio software) trying to load itself into the Claude app; Claude itself was never blocked." },
      { name: "Connections: shared keys, by machine", date: "4 Dec", what: "A new table on the Connections page: one row per service (each model key, plus the web front connection), one column per machine, as the primary machine sees it. Each cell says whether that machine has the primary's key, a different key, none yet, is away (the primary can't reach it on your home network right now) or isn't reporting (an older version). Keys are compared by fingerprint only; no key is ever shown. On the first look it showed that Raider18 and WINAI5 hold a different Grok key from Legion7's (set by hand earlier, kept on purpose) and that Area51 has none of the keys (it's away)." },
      { name: "Every model key is shared the same way (except Anthropic and OpenAI)", date: "4 Dec", what: "Add or change a key in Settings → Add LLM once, on any machine (DeepSeek, Grok, Gemini, OpenRouter, Kimi, Abacus RouteLLM, GLM, a custom endpoint…), and the network's primary machine passes it to the other machines, adding the model where it's missing with the same name and settings (including whether Auto may use it). Each network keeps its own keys. Anthropic and OpenAI keys are never shared: Claude and Codex run on your subscriptions. To be safe with keys you set up by hand earlier: a machine that already has a DIFFERENT key for a service keeps it, until you change that key on any machine; then the new one goes everywhere. Removing a model stays per machine. Same rules as before: home network only, machines must allow changes from your other machines, every copy logged on both ends." },
      { name: "A key added on any machine reaches all of them, CommunityForce included", date: "4 Dec", what: "CommunityForce has no Work home, so it had no primary machine and the GLM key you added there stayed on that one machine. Now a network without a Work home uses its master as the primary, and a machine that holds a GLM key the primary lacks gives it to the primary on its next pass (within 10 minutes); the primary then passes it to the rest. Same rules as before: home network only, edit access needed, logged on both ends." },
      { name: "Legion7 is the primary machine for shared keys", date: "4 Dec", what: "Your Work home, Legion7 (always on), now also keeps the keys the fleet shares: the GLM Coding Plan key and the web front connection. Every 10 minutes, and straight away when a key changes there, it gives them to each of your machines it can reach on your home network that is missing them or has an older one, so a machine that was off gets them when it comes back. Save the GLM key on any machine and it is first sent to Legion7, which passes it on. Only fingerprints are compared, never the keys; machines must allow changes from your other machines, and both ends log every copy. A machine you disconnected from the web front on purpose is left disconnected. CommunityForce stays separate: enter its key on one of its machines." },
      { name: "Type the GLM key once; Daedalus may use GLM by itself", date: "4 Dec", what: "Your two choices. **The key:** Fleet → Agents & fallback has a **GLM Coding Plan key** box: paste it, Save, then **Copy to my other machines**. It goes over your home network only (never the vault, OneDrive, the GitHub backup or the web front), the same way the web front's own key does, to machines that allow changes from your other machines; both ends log it in Remote actions, and a machine that can't take it is named with the reason. The key is never shown back, only a short fingerprint. **Using it:** Auto may now pick the GLM chat model for a task (it counts as cheap, like a local model; switch it off for that model in Settings), and GLM is in every machine's fallback order after Codex, added once to orders you had saved (take it out and it stays out). It is only used where the key is and its plan isn't at its limit." },
      { name: "GLM (Claude Code): your Z.ai plan as an engine for real work", date: "4 Dec", what: "Add the **GLM Coding Plan (subscription)** model with its key in Settings on a machine, and that machine gets both a GLM chat model (now GLM-5.4) and the new **GLM** engine: Claude Code running on GLM, able to read and edit files in its folders. It is offered wherever you pick a tool (Hub Agent mode with Fast / Balanced / Best, Agents, Team, New session, Run somewhere) and can be added to a machine's fallback order; Daedalus never picks it by itself. **Why it has its own settings folder:** Z.ai's own instructions put its address into Claude Code's main settings, and a test showed Claude Code then sends your Claude sign-in token to that address. Daedalus runs GLM from a separate, empty settings folder instead, where only your Z.ai key is sent (checked the same way). Your Claude sessions and limits are untouched; GLM sessions have their own meter. Machines without a key, or on an older Daedalus, are skipped with the reason." },
      { name: "Answer a session's question from Daedalus", date: "4 Dec", what: "When a session asks you to choose (Claude's question cards), the choices on its QUESTION row in Sessions are now buttons: pick one, or one per question when it asks several, and it goes into the reply box. All questions of a card are shown, not just the first." },
    ],
  },
  {
    title: "Name the machines in a request, one request on several machines, Hermes Bots (4 Dec)",
    items: [
      { name: "Name the machines in plain words", date: "4 Dec", what: "On the Hub, write **@legion7** (or any machine's name), start with **\"On Legion7 and WINAI5: …\"** or **\"On all machines: …\"**, or end with **\"… on Area51\"**. Daedalus recognises each machine by its name or computer name in the forms people use (\"legion7\", \"Legion 7\", \"area51\", \"winai5\"), shows which machines it understood before you send, and greys out the machine picker. A name two machines could share is not guessed." },
      { name: "One request on several machines at once", date: "4 Dec", what: "Naming more than one machine (or \"all machines\") runs the request on each of them, one session per machine, with the same tool and access. Machines that can't take it (offline, the tool not installed or signed in, at its limit) are listed with the reason. **Flow** shows the set as one request, **Sent to several machines**, with each machine's progress and result, and a request's trail links the others. Talos and JARVIS can do the same with one confirm card." },
      { name: "Hermes Bots inside Daedalus", date: "4 Dec", what: "Hermes's new Bots are Hermes profiles, each with its own model, persona, memory and skills. Daedalus now finds every Bot on every machine (names and titles only, never their keys) and offers them wherever you pick a tool: the Hub's Agent mode, Agents, Team, New session and Run somewhere (\"Hermes · Researcher (Bot)\"). On Auto only machines that have that Bot are picked, and a machine on an older Daedalus refuses rather than quietly answering as plain Hermes. Sessions from every Bot appear in Sessions and Projects and continue with the same Bot. Not taken over from Hermes: its group rooms as the organiser, its own vault, and its unrestricted actions across devices; Daedalus keeps its own routing, access levels and logs." },
      { name: "Daedalus uses Hermes's new launcher", date: "4 Dec", what: "After you updated Hermes on Raider18 (0.18.2 → 0.23.6), it worked from Daedalus but warned that its packages were built for Python 3.14 while it ran on Python 3.11: Hermes now has its own launcher (in the hermes\\bin folder) that starts it on the right Python, and Daedalus was still using the old one inside hermes-agent. Daedalus now switches to the new launcher by itself at start and after Update Hermes, on every machine that has it, and the installer picks it too. The same warning line is where Legion7's \"3.14\" came from." },
      { name: "Update Hermes no longer trips over the Control Room", date: "4 Dec", what: "WINAI5's update was refused: Hermes won't update while one of its processes runs, and Daedalus keeps one running on every machine (the Hermes dashboard behind the Control Room). Update Hermes now stops that dashboard, updates, and starts it again. It never forces the update, so any other Hermes process (your gateway, a chat) is left alone and named in the error if it is in the way." },
      { name: "Update Hermes from Fleet → Setup", date: "4 Dec", what: "Click a machine's Hermes version chip (↻) to run Hermes's own update there (\"hermes update\"; its profiles, memory and sign-ins are kept). It runs in the background and shows in Recent changes. Legion7's Hermes version also read as 3.14 (the version of its Python); it is now read from Hermes's own line." },
    ],
  },
  {
    title: "Memory check everywhere a local model loads; OneDrive kept running; backup paths (1 Dec)",
    items: [
      { name: "A slow machine's update no longer reads as failed when it worked", date: "3 Dec", what: "Sabine-1's update said \"The update stopped reporting at build\" although it had built and restarted on the new version: its build took 23 minutes, close to the 25-minute limit, and the update script's last progress save can be refused by Windows while Daedalus reads the file. Now the script retries that save, a machine that is already running the version it was building counts as updated whatever the progress file says, and the limit is 45 minutes." },
      { name: "Replies no longer fail with \"EPERM: operation not permitted, rename\"", date: "3 Dec", what: "Sending a reply from Sessions sometimes failed with an EPERM error about data/session-jobs.json. Windows briefly refuses to replace a file that something else has open (a virus scan, the backup), and the job list gave up on the first refusal: Raider18 had 142 leftover copies from saves that failed this way, so some job updates had been lost without a word. Saves now retry for about three seconds, the two parts of the server that write the list take turns, and the leftover copies are cleaned up." },
      { name: "The app is called Daedalus - AI Control Center on every machine and network", date: "3 Dec", what: "The app's name used to come from each network's settings, so CommunityForce and LSI Media could show different names. Now it is always **Daedalus - AI Control Center**: in the browser tab, the sidebar, the header, the Hub, help text and the web front's sign-in page, on every machine in every network. Settings → Network no longer has fields to rename it, and any old custom name is ignored. The network's own name and your name are still set there." },
      { name: "Flow: where every request is, and a Track button on the Board", date: "3 Dec", what: "A new **Flow** page shows every request in the fleet, one lane per machine: its line in order (#1 goes next, and anything held for your approval), what it is running now with the live step (amber when the session waits on you), and its results from the last day. Click a request to see its trail, like parcel tracking: where it was asked (the Hub or Telegram, the Sessions page, LevelUp, Work, a project run, an agent), which machine it went to and why, how long it waited and for what, how long it ran, and the result or the error, with links to the thread and Work. A LevelUp hand-off, its Work task, its job and its session now show as one request. The Board's job and Work cards have a **Track** button that opens the same trail. Fleet updates and setup changes are hidden unless you tick Show fleet upkeep, and a summary shows where the last day's requests came from and how they ended. Each machine reports its own line once it has this update." },
      { name: "Suggested next steps show on Sessions and the Board", date: "3 Dec", what: "When a session finished by offering to carry on (If you want the plan the note asks for, I can start a Claude session on Idris-2… Tell me the folder, or I'll use the MeYouSocial repository), Daedalus rightly didn't call it waiting, but the offer was shown nowhere. Now a finished session whose last reply suggests a next step shows a quiet **↪ Suggested next** line on the Sessions page, worded as a prompt (Start a Claude session on Idris-2-16gb for it. Use the MeYouSocial repository.). Click it and the thread opens with that prompt already in the reply box; nothing is sent until you press Send. The Board lists the same suggestions with the finished work, with Dismiss. They go away once the session moves on, and they never count as waiting. Polite closings such as Let me know if you need anything else are not suggestions." },
      { name: "The Hub can find any task by its title, and say where its output is", date: "3 Dec", what: "Asked on the Hub where the output of the task titled Daedalus Enhancements was, Daedalus couldn't answer. The question went to plain chat, because the Hub didn't recognise a question about a task's output, and even the fleet side only knew about open tasks, while this one was marked done. Now such questions go to the fleet side, which looks the task up among every Work task and LevelUp hand-off, finished and archived ones included, and answers with its status, who it went to, its result and where to see it, or plainly that it never ran. Daedalus Enhancements came from LevelUp on 3 December at 10:49 with the note Give me a plan for all of these before starting work, was proposed for Idris-2, and was marked done by hand at 10:51 before it was approved, so it never ran and there is no output." },
      { name: "The Claude app's branch question shows as waiting for you", date: "2 Dec", what: "A LevelUp session on WINAI5 stopped at the Claude app's Work on a separate branch? card, and the Daedalus panel and Board said nothing was waiting. The app reports that card as needing permission to use Propose Branch, and the Board had dropped every permission notice on the assumption that it already showed the Allow/Deny prompt. Now that card, the folder chooser and plan approval are read for what they ask (Work on a separate branch? suggested: fix/new-note-link-picker, with both choices) and shown as waiting for your answer on the Board, the Claude app panel, Sessions and Projects. A permission notice is now only skipped when its own Allow/Deny prompt is listed. A question you already answered with its buttons no longer counts as waiting." },
      { name: "Sessions: every conversation on every machine, by how recent", date: "2 Dec", what: "A new Sessions page (in the menu under Board, and a chip on the Hub) lists every conversation on every machine in this network, newest first, in bands: Needs you, Running now, then the last hour, 1–4, 4–8, 8–12 and 12–24 hours, then days. Chips at the top choose how far back it reaches (Running, 1h, 4h, 8h, 12h, 24h, 3 days, 7 days, 30 days, All) with a count on each, and it remembers your choice. Running sessions show what they are doing right now; ones waiting on you say what for. Filter by machine, tool, where it was started, or words in the title, project or folder. Click a session to open its full thread, live from the machine it is on, and reply to it there, as on Projects. Area51 was also marked Off-LAN (it is on a different network), so the others stop trying to reach it directly." },
      { name: "Sessions that are waiting for you say so", date: "2 Dec", what: "A session that finished its reply by asking you to do something, such as signing in to a website in the browser pane, approving a step or answering a question, used to look merely idle: Claude Code only calls a session 'waiting' while it sits at a permission prompt. Mission Control now reads the end of each reply as the turn ends, and when it asks something of you the session is marked as waiting for you, with the reason (sign in, go-ahead, answer, something to do) and the sentence that asks. It shows in the Board's Waiting on you column and the top bar's count, as an amber line under the session on the Projects page, as an amber WAITING row at the end of its thread, and in Telegram when waiting alerts are on. Optional offers at the end of a finished reply ('Want me to also…?') don't count. Dismiss on the Board hides one on every machine. Questions the Claude app shows as a card with buttons, such as the ACF JV 'Is acfjvllc.com the domain this site will move to?', count too, and show in the thread as an amber QUESTION row with the choices instead of a plain TOOL row." },
      { name: "No more false 'OneDrive stopped' on Idris-2 and Sabine-1", date: "2 Dec", what: "Health and this morning's briefing said OneDrive had stopped on Idris-2 and Sabine-1 and had been restarted over 40 times. It hadn't stopped: on those machines the vault's account is OneDrive's main one, which runs without the switch the check looked for. The check now also looks at whether that account's sync log is being written, so it only reports, and restarts, a OneDrive that has really stopped." },
      { name: "The fleet talks through the web front, not only OneDrive", date: "2 Dec", what: "Machines now pass their heartbeats and requests to each other through the web front as well as the local network. A machine whose OneDrive has stopped no longer looks switched off, a machine on another network can still be asked, and a second machine no longer takes over as master because the first one's file was slow to sync. OneDrive still carries the notes, and the OneDrive check still tells you when it stops." },
      { name: "Search by meaning, living project pages, and full-transcript search", date: "2 Dec", what: "Search now works by meaning as well as by words: a local model on Legion7, Raider18 and Area51 indexes the vault (nothing leaves your machines), so a question finds the right chat even when it uses different words; the other machines ask one of them. Every project with real activity gets a living page (where it stands, decisions, open items, recent work, systems and files), kept current from the session notes by the master machine; the Hub reads it first when you ask where a project stands. And each machine keeps a word index of its own full transcripts, so a search for an exact error, command or number reaches every session, not just the newest." },
      { name: "Ask about what was said in your chats and sessions", date: "1 Dec", what: "The Hub now answers questions about the content of your chats and sessions, such as 'what did we decide about the Publisher trial cap?' or 'did we ever discuss pricing for Velocity?'. Before answering it searches every session's conversation, the session notes, your imported web chats and Mission Control's own chats, and answers from what was actually said, naming the session, machine and date for each point." },
      { name: "Charts that show the shape of the data", date: "1 Dec", what: "Report charts now take the form that suits the data: trends over time as area charts with the peak and latest value labelled, hours and weekdays as columns with the busiest one picked out, shares as one segmented bar with percentages, and rankings as bars, each with a value on hover. The older reports get the same treatment. A session copied between machines is now counted once, and the project charts leave out sessions with no project (they are still in the totals)." },
      { name: "Reports and analytics on sessions and work, with written insights", date: "1 Dec", what: "Reports has a new Sessions & Work section with seven templates, each for the last 7, 30, 90 or 180 days: Session Insights, What Got Done, Open Loops, Project Pulse, Machine Activity, Topics & Trends and Web Chats. Every report now has an Insights button: Claude reads the report and writes the headline, what it shows, what to watch and the next steps, and these go into the exports and vault notes. Analytics shows sessions across the fleet with a weekday-by-hour heat map." },
      { name: "Web chats are part of what the Hub knows", date: "1 Dec", what: "Conversations had in ChatGPT or Claude.ai, outside Claude Code, now count too. Those services only give your history as a data export, so a ChatGPT or Claude.ai export left in Downloads is picked up within half an hour, read, and distilled into the vault's History notes, with nothing else to do. The Hub searches them next to the session notes and says which each finding came from." },
      { name: "The Fleet remembers every session, and what it did", date: "1 Dec", what: "Asked about sessions, the Hub had answered with a 404 and 'the vault copy is trimmed': a machine that was off or on older code gave nothing, the shared list held only each machine's newest 500 sessions, and nothing knew what a session had actually done. Now every machine keeps a complete list of its sessions in the vault, kept even after a session is deleted, and writes a short note of each one once it has been quiet for 45 minutes: what was asked, what was done, what is still open, files and commits. Notes are written by Claude Haiku with no tools, at most 40 a day per machine, and never while the fleet is paused or Claude is at its limit. A machine that is off is noted from its nightly backup, and its sessions can be read from there. The notes are searchable, so the Hub's box answers 'what did we do about OneDrive last week?', 'what's still open?' or 'where did I leave off? continue that session', and can start or continue a session on the right machine and folder after your yes. A machine on an older version is named as needing an update. Fleet → Session notes shows the progress and has the on/off switch. The notes go to your private vault backup on GitHub, not to the public code repository." },
      { name: "A renamed PC no longer shows twice", date: "1 Dec", what: "CommunityForce's WIN-AI1 showed twice in Fleet → Versions: once live, and once offline as 'older Mission Control'. It was the same PC: its old heartbeat, from before it was renamed from its factory name, stayed in the vault. Each heartbeat carries its install's id, which a rename doesn't change, so a heartbeat with the same id as a newer one, and an hour or more older, is now read as a former name and left out; the PC itself deletes it within the hour. Two PCs that both keep writing under one id (a copied install) are still both shown." },
      { name: "Machine backup: empty folders with long paths removed", date: "1 Dec", what: "WINAI5 showed OneDrive's 'path is too long' box for an empty folder that last night's backup left behind (from before long names were shortened). Every backup run now removes empty folders in that machine's backup, so these go on the next run; a backup can now be asked of a single machine." },
      { name: "Telegram standby on WINAI5", date: "1 Dec", what: "WINAI5 is the Telegram standby: if Legion7 goes quiet for 10 minutes, WINAI5 starts its own Talos and answers on Telegram, and hands back as soon as Legion7 returns. The standby no longer judges from heartbeat files alone: a Legion7 that still answers on the network counts as alive, and a standby whose own OneDrive has stopped (so every heartbeat looks old) doesn't take over, so two machines never answer the bot at once." },
      { name: "OneDrive is started again when it stops", date: "1 Dec", what: "On Raider18 the OneDrive client for LSI Media stopped at 20:58 on 30 November, as the first machine backup was uploading, while the CommunityForce and personal ones kept running. For eleven hours nothing synced, so every machine saw the others as stale, and Idris-2-16gb couldn't see the network. Each machine now checks every five minutes that the OneDrive client for the vault's library is running and starts it if not (at most every 30 minutes); Health says when it had to." },
      { name: "Machine backup: no more 'path is too long'", date: "1 Dec", what: "The Claude app's Cowork folders nest very long names, so 145 backed-up files were over SharePoint's path limit and OneDrive showed an error on every machine (seen on IdrisArea51). Long names in the backup are now shortened, the same way every time; long-paths.json in each machine's folder lists their real paths, and Restore puts them back. Raider18's backup was fixed in place." },
      { name: "Backups stay in SharePoint, not on every machine", date: "1 Dec", what: "The library that holds the vault is kept on every machine, so after the first night each machine was downloading every other machine's backup (16,000 files and 4.8 GB queued on Raider18), and the vault's status files waited behind them. The Machine Backups folder is now online-only on every machine: the files stay in SharePoint and come down only when opened, for example by Restore." },
      { name: "Chats and Auto check memory before loading a local model", date: "1 Dec", what: "Runs and other machines' requests already loaded a local model only if the PC's memory would stay below 93% afterwards (it takes about 1.4 times the model's size). Now a chat, Auto, missions and schedules do too: a model that doesn't fit isn't offered to Auto, and a chat with it says why instead of loading it and risking a crash. A model that is already loaded is always fine." },
    ],
  },
  {
    title: "A new front: Studio look, Hub, Board, Agents, Tools, Connections, Modules (28 Nov)",
    items: [
      { name: "Studio look (now the default)", date: "28 Nov", what: "A calmer interface: a slim top bar with search, light / dark and a count of what waits on you; the menu down the side edge; plain page titles; one violet accent on white or near-black. Every browser moves to it once. The earlier looks are still under Appearance → Presets, and your custom colours, fonts, background and menu order still apply on top." },
      { name: "Hub: one box for everything (the new home page)", date: "28 Nov", what: "Type anything. Auto decides where it goes and tells you first: Fleet (answers from all machines, or a change shown as a card to confirm), Agent (a real session on the best machine, or the one you pick, answer-only or allowed to change files, with Fast / Balanced / Best for Claude) or Chat (the best available model, or the engine you pick). Below: your engines and six machines wired in, live. The old home page is now Overview." },
      { name: "Board: the office and the live board", date: "28 Nov", what: "Everything the fleet is doing or waiting on in one place: Work tasks, LevelUp hand-offs, jobs, runs, missions, approvals, permission prompts and confirm cards. Office view: one room per machine, running work as bots at desks, what waits on you at the front desk. Board view: Waiting on you, Pending, Running, Done, Failed, with the buttons on each card." },
      { name: "Agents: your own standing agents", date: "28 Nov", what: "Name, persona, standing task, tool, machine (or Auto), web and file permissions, helpers, and an optional schedule. Five starters. If Auto lands on a machine where the tool isn't signed in, the run moves to the next machine and says which one needs a sign-in (found in testing: Claude on Sabine-1 isn't signed in)." },
      { name: "Tools: skills as short forms", date: "28 Nov", what: "Eight built-in tools (brief, email, proposal, meeting notes, research, social posts, checklist, second opinion), your own (write a prompt with {name} blanks), and every Claude skill on the machine with one box each. Results are saved to copy or download." },
      { name: "Abacus AI: its models and its coding agent", date: "28 Nov", what: "Abacus.AI is a one-pick provider in Settings (170+ models through one address; your key is saved on Raider18 and Legion7 and answered a test in under two seconds). Its coding agent, which comes with Abacus AI Desktop, is now a fleet tool like Claude Code and Codex: start it from the Hub, give it to an agent, reply into its sessions. Tested on Raider18: a new session, then a reply that remembered the first message. Its account is tracked under Connections. Both spend your Pro plan's monthly credits (a one-line test used 5.58), so nothing uses them unless you pick them." },
      { name: "LevelUp: a Studio look and a redrawn Fleet panel", date: "28 Nov", what: "LevelUp (build 296, live) has a Studio look that matches Mission Control: one violet accent, the same typeface, flat panels, a quiet menu, plain page titles, in light and dark. It is a switch (LevelUp Settings, Appearance, Studio look), off unless you turn it on. LevelUp's Fleet panel now shows four numbers, tabs, and what is waiting on you grouped by repository with search and the next step for each item. LevelUp is connected: Mission Control on Legion7 checks in." },
      { name: "One Abacus login on two machines counts as one account", date: "28 Nov", what: "Raider18 and Legion7 showed as two Abacus accounts although both use the same login. Mission Control now identifies the Abacus account by the login itself, so they count as one under Connections and for pinning." },
      { name: "Asked about open sessions, Daedalus counts the idle ones too", date: "28 Nov", what: "Asked whether any sessions were active, Daedalus said one when five were open: it only counted sessions in the middle of a reply. It now answers from the same live list the Live sessions page shows, and says how many are working, waiting on you and idle, on which machine, and how long since each was last active. This applies to Talos on Telegram and JARVIS as well." },
      { name: "Ask about sessions and chats across every machine", date: "30 Nov", what: "Asked for every chat and session dormant for six months, the Hub said it couldn't: the lists it could read were cut short, left out the machine you were on and couldn't be filtered by date. Now Daedalus asks every machine for its full list, filters it there (how long idle or how recently active, a machine, a tool, words in the title), adds the saved chats, and answers with counts and a list. If a machine can't be asked, it says so and which part may be missing. On the Hub, answers like this come as a list instead of four short sentences." },
      { name: "Machine backup: sessions, Claude data and skills", date: "30 Nov", what: "Fleet → Machine backup. Each machine copies what lives only on it into one folder in your synced SharePoint library, in a folder named after the machine: Claude Code sessions and memory, the Claude app's Code and Cowork sessions, Claude settings, agents, commands and MCP servers, skills, Codex sessions and its own Daedalus data. Every night after the hour you pick, or at once with Back up now (this machine or all of them). Only new or changed files are copied; nothing in the backup is deleted. Sign-in files are never copied and keys in settings files are blanked. Restore (at the machine) copies skills, sessions, agents and commands from any machine's backup onto the machine you're at, only files it doesn't already have." },
      { name: "Fewer manual steps on a new or updated machine", date: "30 Nov", what: "The Daedalus panel in the Claude desktop app now installs itself on every machine after an install or an update (unless you took it off on that machine in Fleet → Setup, which is remembered). The steps that need an administrator, the firewall rule that lets your machines talk directly and setting the clock to sync automatically, are one approval: the installer asks once, and if it was skipped, Health on that PC shows Fix with administrator approval, which asks Windows there and does both. Health also checks the PC's clock against the internet, because a clock a few minutes off makes a running machine look off to the others. Signing in to Claude and the other tools stays with you, because those are your accounts." },
      { name: "Networks: a switcher at the top left, and the new name", date: "30 Nov", what: "Environments are now called Networks everywhere you see them (the page, the menu, Help, the reports). A Network button sits at the top left, under the logo, and says which network you are looking at. Open it to see your own network and every network you manage, such as CommunityForce. On the web front, picking one switches the whole app to it, and the button turns amber while you are away from your own. On one of your machines it opens that network on the web front in a new tab. Manage networks… takes you to the Networks page." },
      { name: "Environments: manage other fleets (such as CommunityForce's) from here, with reports", date: "29 Nov", what: "A new Environments page manages other fleets from this one. Each environment (CommunityForce's machines, say) runs its own copy of the app with its own vault, data and settings. You add it here and get a key once; its machines connect to your web front with that key, and from any browser you switch the web front to it and use its own interface, while its machines still decide what they allow (full, view only, or off). Your passkeys stay with your machines and nothing of theirs is copied here except a summary for the reports. Your master collects each environment's summary every 6 hours (or on Collect reports now) and shows them side by side with this fleet: machines on, sessions working, jobs, what didn't finish, Work open and yours, logins at their limit, backup age and what needs a look. Write a report saves a written cross-environment report in the vault. Work also gained Archive and Delete for dismissed and done tasks: archived ones can be restored, deleted ones are gone for good, and a GitHub sync never brings either back." },
      { name: "Work tidied; project runs and Tools results also go to Fleet Outputs", date: "29 Nov", what: "Work went from 150 open tasks to 60: the 61 tasks of the parked rapidapplications-website were dismissed, 15 finished or out-of-date Daedalus items were closed (and marked done in this write-up so they don't come back), and 14 duplicate or outdated MeYouSocial and Publisher items were closed, keeping this week's list. A finished project run (its delivery and the files its workers wrote) and every Tools result are now copied to Fleet Outputs as well: runs under their client, Tools results under Tools. Tested with a real Tools run." },
      { name: "LevelUp: hear about hand-offs, and a Fleet Overview", date: "29 Nov", what: "While a task you handed off in LevelUp is with the fleet, Daedalus now adds updates to it: still working and for how long, held because the fleet is paused, waiting for its start day, and where its files were saved in Fleet Outputs. LevelUp tells you by your choice (when it needs you, every update, or off), with a pop-up while LevelUp is open and a notice on your phone or computer when its notifications are on; the notice opens the hand-off. LevelUp's Fleet panel has a new Overview tab: machines on and how busy they are, usage per login, what is running, what didn't finish in the last day, Work by area, the scheduled reports and the vault backup. Daedalus sends a fresh picture every four hours, and Refresh there asks for one now (LevelUp build 298)." },
      { name: "Dismiss old items on the Board, one at a time or all at once", date: "29 Nov", what: "Work tasks waiting to start (most were old usip items marked DEFERRED) or waiting for review now have a Dismiss button on the Board and in the Claude app panel. Dismiss all at the top of the Pending and Failed columns clears every item shown, after a second click; search first to clear only some. Dismissed Work tasks stay dismissed through GitHub re-syncs, and Work → show dismissed brings one back." },
      { name: "Raider18 can stay off; scheduled reports get 10 minutes", date: "29 Nov", what: "Everything that has to run while Raider18 is off now runs on Legion7: its own daily GitHub report and the nightly vault backup (Legion7 is signed in to GitHub and made a test copy), and the two repositories that lived only on Raider18 (communityforce-marine, createup) are cloned there, so Work tasks for them don't wait. Legion7 also has the local gpt-oss model, Grok and the Gemini CLI, and WINAI5 has the smaller qwen3:8b model; both lend their model to the fleet for small routine tasks. The LSI Monday Status report had failed with \"timed out\": the same report took 19 seconds one week and over 5 minutes the next. Scheduled reports may now take 10 minutes; a run today was delivered to Telegram." },
      { name: "Outputs filed by client; nightly vault backup to GitHub", date: "29 Nov", what: "Results in Fleet Outputs whose title names one client (LSI Media, CommunityForce, MeYouSocial) now go in that client's folder even when the work was done in another project, and a Work task goes under its repository's client, named after the task; three LSI Media items already there were moved. Your shared brain (the Obsidian vault) is now copied every night to a private GitHub repository, so any note can be brought back from its history: Fleet → Vault backup. The machines' keys and tokens are never copied, and any file that looks like it holds a key is held back and named." },
      { name: "Fleet Outputs: first run of the last 80 days", date: "29 Nov", what: "Fleet Outputs (in the Working Files Idris SharePoint library) is set up and found by every machine at its own path. A first run copies, never moves, the documents your Claude sessions wrote in the last 80 days on every machine (Markdown, Word, PDF, slides, spreadsheets, HTML, images; never code) into a folder per session under its client or project. Your own folders are used, LSI-Media included. Claude keeps conversation transcripts for about 30 days by default, so older sessions may have nothing left to copy." },
      { name: "Project outputs in one SharePoint folder; Help in plain words", date: "29 Nov", what: "Everything the fleet makes for you can now be copied to one folder in your synced SharePoint library: each finished Work task, LevelUp hand-off, agent and Hub agent job gets a dated folder under its client or project, with what was asked, the answer and the files it made. Each machine writes into its own synced copy, so SharePoint brings it to all of them. Set it in Work (or Fleet) → Project outputs, where you can also change how many files and how large one job may copy (40 files, 8 MB each, 40 MB a job to start). The Help panel also has an In plain words section for Work, the Hub, the Board, Fleet, Connections, Agents and LevelUp." },
      { name: "A client's hand-off stays in that client's folders; failed items can be dismissed", date: "29 Nov", what: "An LSI Media hand-off ran, with file edits, in the MeYouSocial repository because its notes mentioned it. A repository that belongs to another area is no longer used: the hand-off goes to its own area's work folder, or is answered in writing, and the plan says why. Failed items on the Board and in the Claude app panel now have a Dismiss button; the three stale ones were cleared. LevelUp build 297 fixed a dark layer that stayed over the screen after Send to the Fleet." },
      { name: "The rest of the YouTube-video list", date: "28 Nov", what: "The smaller pieces left from the Agent OS video are built. The Hub's Agent mode moves on to the next machine when the chosen one isn't signed in. Agents have separate switches for Read files, Run commands, Web and Change files; with Claude Code these are real limits (tested: with reading switched off, Claude said it could not read). A persona can be kept as a note in the vault and shared by several agents. Connections has a Test button per service (all five passed). The menu has a Settings & help group at the bottom. In the office view, a task's bot walks from the inbox to its desk." },
      { name: "A reply to an open session goes into that session's own window", date: "28 Nov", what: "Replying from Daedalus to a conversation that was open in the Claude app used to start a second copy of Claude on its history, so the open window never saw the question or the answer. With the Claude app panel installed on that machine, the reply is now typed into the open window within a few seconds and answered there: one conversation, no new session, no branch, no waiting for the window to close. As a new branch still makes a copy when you tick it." },
      { name: "What you asked, and the answer, on the Board and in the Claude app panel", date: "28 Nov", what: "A reply or new session sent from Daedalus used to show only the session's name. The Board card and the Claude app panel now show what you asked and how the answer starts, with a link to read the whole answer. The panel has a new section, Answered lately, for the last twelve hours." },
      { name: "Help brought up to date", date: "28 Nov", what: "The Help panel (F1, or Help at the top right) now teaches the app as it is today. Start here is a nine-step tour beginning at the Hub; Which page do I use adds the Hub, Board, Work, LevelUp, Agents, Tools, Connections, the web front, the Claude app panel and Talos; nineteen new how-tos cover handing off work, LevelUp, agents, tools, the phone, the Claude app, Telegram, keeping work on one account, reply options, Abacus and OneDrive not syncing; twenty new glossary terms; and the guide has a new chapter, Use it from anywhere." },
      { name: "Daedalus can install its Claude app panel on your other machines", date: "28 Nov", what: "The panel now ships with the app, and Fleet, Setup has an Install the Claude app panel button per machine. Each machine installs its own copy with Claude's own installer, so nothing is copied between machines and an app update updates the panel. It appears the next time the Claude app starts a session there." },
      { name: "A Daedalus panel inside the Claude app", date: "28 Nov", what: "On Raider18 the Claude desktop app now shows a Daedalus panel beside every conversation: what is running, what waits on you with its buttons, what did not finish, and Yes / No buttons for changes Claude proposes. Accepting a finished task from the panel was tested and landed in Work. Asking Daedalus from the chat works too (say ask Daedalus ...): tested in a fresh session, where it listed seven open sessions across four machines. The first version of that tool never loaded, because of a fault in the Claude app's own tool hook, so it was rebuilt as a standard connector that ships with the panel." },
      { name: "Choosing an area in Work now sticks", date: "28 Nov", what: "Picking an area for a repository sometimes did nothing and stayed on no area. Work is kept on Legion7, and a quick background check to Legion7 that timed out (it was busy for a couple of seconds) made Raider18 refuse every request to it for the next minute, including your click. Requests you make yourself now always go through, the wait after a failed check is shorter, and the result of a change in the Areas box is shown right there instead of only at the top of the page." },
      { name: "Replies continue the session unless you ask for a branch", date: "28 Nov", what: "Under a reply, as a new branch is now off by default. A reply continues the session itself, also when that session is open in an app or terminal but idle (that window shows the reply after it is reopened). Only a session in the middle of a reply still forces a branch, because two replies at once would collide. Two more defaults changed at your request: when it's free is ticked by default (a reply waits its turn and then continues the session), and Can edit files is the default wherever that machine allows edits." },
      { name: "Web front: failover and live replies proven, key settings hidden", date: "28 Nov", what: "Tested on the live web front: with Legion7 switched out, Raider18 answered within seconds and Work still loaded; Legion7 took over again when switched back. A chat reply streamed through in 79 pieces over eight seconds. The settings that take keys or only work at a machine (adding a model, MCP servers, network settings, phone access, machine setup, sharing, connecting LevelUp, open-in-terminal buttons) are now hidden on the web front with a note saying where to do them. Running a check a machine already defines is allowed from the web front; defining one is not." },
      { name: "A bigger logo with AI Control Center under the name", date: "28 Nov", what: "The logo at the top of the menu and on the Hub is larger, and the menu shows AI Control Center under the name, above the machine's name." },
      { name: "The pages fit a phone", date: "28 Nov", what: "On the web front the new pages were too wide for an iPhone: the top bar was cramped, the engine picker ran off the edge, and the Hub's diagram pushed the machines off the screen. The top bar now shows its controls as icons, rows of choices scroll inside themselves, the Hub's diagram stacks, tables scroll in their own box, and the Board opens as a list on a phone (the office drawing is still there and scrolls sideways). Eighteen pages checked at iPhone Pro Max width: none is wider than the screen." },
      { name: "The app is now called Daedalus", date: "28 Nov", what: "The name shown in the app, the browser tab, the web front's sign-in page, the guide and Telegram messages is Daedalus (tagline: One mind, many machines). It is a network setting, so every machine follows it. The folder names, the GitHub repository and the Railway project keep their old names, and this document still says Mission Control where it describes earlier work." },
      { name: "A machine that is on with OneDrive stopped no longer shows as offline", date: "28 Nov", what: "Idris-2-16gb looked offline everywhere for two hours although Mission Control was running: its OneDrive had stopped syncing. Mission Control now checks over your home network before calling a machine offline. A machine that answers but whose shared files are old shows in amber as OneDrive not syncing, Health reports it on both ends with how to fix it, and Talos tells you once a day instead of saying it is offline." },
      { name: "A web front: Mission Control from any browser", date: "28 Nov", what: "Mission Control can now be reached through a web address of your own (to be hosted on Railway). Your machines call out to it, so nothing on the internet can call in to them. You sign in with a passkey, set up with a one-time code made on a machine. It shows the full interface; settings that take keys or passwords stay on the machines. Each machine has a switch (Full, the default; View only; Off), and backups stand in when the master is off. Tested on Raider18 against a local copy of the web front: sign-in is enforced, pages and actions work, and key settings are refused. Live on Railway since 28 Nov; five of six machines connected." },
      { name: "Work and project runs can be kept on one account", date: "28 Nov", what: "Work has a Keep Work on choice per tool (shown when your fleet has more than one login for it): automatic assigning then uses only machines on that login, and a task assigned to a machine on another login won't start. A new project run has the same choice, and its tasks then go only to machines signed in to it." },
      { name: "The usip tasks moved from Raider18 to Legion7", date: "28 Nov", what: "Raider18 is usually off and was the only machine with the usip repository, so its 18 waiting tasks could not run. Legion7 now has a fresh copy of the repository from GitHub and those 18 tasks are assigned to it. One task with a finished result waiting for your review stayed where it is." },
      { name: "Mixed accounts across the fleet", date: "28 Nov", what: "Several logins of the same tool can run side by side: today two Claude accounts (Max on four machines, Team on two) and two ChatGPT accounts. Each has its own limit, so one at its limit doesn't stop the others. Connections → Accounts lists every login with its machines and lets you name it; the Hub's Agent mode and each agent can choose an account so the work stays on that login. Gemini sign-ins are now tracked too. The earlier logo (the orbital emblem) is back, in the sidebar and on the Hub." },
      { name: "Connections and Subscriptions", date: "28 Nov", what: "Every AI sign-in by machine with its plan and usage, the services (vault, GitHub, Telegram, LevelUp, Work home), extra models, and a subscriptions list: monthly cost, renewal date and what each plan is doing right now." },
      { name: "Modules, with LevelUp as its own page", date: "28 Nov", what: "Switch LevelUp, GitHub, Studio and content, Arena and evals, JARVIS, Hermes Lab, and Graph / journal / goals off or on for every machine. Off hides the pages and stops any background checking; nothing is deleted. LevelUp has its own page: connect, approve, follow, review, by area." },
    ],
  },
  {
    title: "Your machines, managed from one place",
    intro: "Fleet now shows and controls every computer in the group, not just this one.",
    items: [
      { name: "Update every machine (Fleet → Versions)", date: "26 Nov", what: "Shows which build each machine runs and how far it is behind GitHub. **Update** or **Update all** pulls, builds and restarts Mission Control there, after waiting until nothing is running. A failed build rolls back and the old version keeps serving." },
      { name: "Load per machine", date: "26 Nov", what: "CPU, memory (the Windows commit charge, which is what predicts a crash) and GPU for every machine, every minute. A machine with memory nearly full is given no new work from other machines." },
      { name: "Fleet pause", date: "26 Nov", what: "One switch holds all automatic work on every machine (schedules, watchers, project runs, hand-offs) for 1 hour, 4 hours or until resumed. Work you start by hand still runs." },
      { name: "Setup view (Fleet → Setup)", date: "26 Nov", what: "Every machine's MCP servers, plugins, skills, CLI versions and Ollama models side by side. Turn an MCP server or plugin off or on per machine, and **copy a skill** to a machine that lacks it (checked on arrival; the receiving machine must allow file edits)." },
      { name: "Usage per account (Fleet → Accounts)", date: "26 Nov", what: "One row per Claude or ChatGPT login, adding up every machine that uses it. When one machine hits a login's limit, work stops going to every machine on that login until it resets." },
      { name: "Remote actions log", date: "26 Nov", what: "Every request one machine makes of another (replies, stops, moves, updates, setup changes, skill copies) is recorded on both ends. A request that names a sender with no record of sending it is flagged: the sign of something writing fake requests into the shared vault." },
    ],
  },
  {
    title: "Project runs: real work, planned and checked",
    intro: "Describe a goal; Mission Control plans it into tasks, gives each to the cheapest suitable worker, checks and reviews the work, and delivers.",
    items: [
      { name: "Plan, delegate, review (phase 1)", date: "24 Nov", what: "A brief becomes tasks with tiers and dependencies. The plan waits for your approval, then each task is done by a real session: Hermes on a free model for routine work, Codex for standard, Claude for hard. Work is reviewed from a tier above, sent back with the reviewer's words, and moved up a tier after two rejections." },
      { name: "Checks the machine runs itself (phase 2)", date: "24 Nov", what: "A project lists the commands it trusts as proof (tests, a build, a type check). Mission Control runs them after the worker finishes, and only passing work goes to review. The list is per machine and can't be changed from anywhere else." },
      { name: "Local model as a worker", date: "25 Nov", what: "The smallest text-only tasks go first to a local model (Ollama) for free; it gets no tools and can't write to shared memory. If its answer is rejected, the task goes to the normal workers without losing an attempt." },
      { name: "Spread, learn, and branch (phases 3–5)", date: "25 Nov", what: "Answer-only tasks can run on a less busy machine; one that doesn't pick a task up in time is skipped. Every run leaves lessons that the next plan for that project reads. In a clean git repository each run works on its own branch, one commit per accepted task, and reviewers see the real diff." },
      { name: "Runs outlast one sitting", date: "26 Nov", what: "A long Claude task stopped for time carries on in the same session instead of starting over. Run work starts without your MCP servers (two WanGP servers used about 8 GB per run and crashed Raider18), and processes left behind by a crash are stopped on the next start." },
      { name: "Another machine's local model", date: "27 Nov", what: "When the machine running a run has no local model it can use, a routine text task can go to another machine's (for example inkling-2-mini on a stronger PC). Each machine shares which model it lends and whether it can load it right now; LAN machines with the most free memory are preferred." },
    ],
  },
  {
    title: "More AI tools, all on your subscriptions",
    intro: "Mission Control uses your Claude, ChatGPT, Gemini and Kimi plans, never pay-per-token API keys.",
    items: [
      { name: "Auto on subscriptions only", date: "24 Nov", what: "Auto no longer reaches for a pay-per-token model on its own; a model with an API key is used only if you opt it in. Auto gained Hermes (free model) and Codex (ChatGPT plan) as workers." },
      { name: "Hermes sessions", date: "24 Nov", what: "Hermes joined Claude Code and Codex: its sessions can be listed, read, replied to and started from any machine. What it may do is set by the toolsets it is given, because it can't stop to ask." },
      { name: "ACP agents: Gemini CLI, Kimi CLI and others", date: "26 Nov", what: "Agents that speak the Agent Client Protocol are now session tools (Fleet → Agents & fallback): New session, Run somewhere, Team and the fallback can use them. Mission Control answers their permission requests for you (reading allowed; editing only with “Can edit files”; commands and deletions always refused) and never signs an agent in. Verified with Gemini CLI." },
      { name: "When a plan hits its limit", date: "26 Nov", what: "A reply or new session that fails because its plan is at its limit carries on with the next ready tool (default Claude Code → Codex → local model), in the same folder, with the conversation so far. You set the order per machine." },
      { name: "Send when free", date: "26 Nov", what: "Tick “when it's free” under a reply: the message waits until the session is closed, earlier messages to it have finished, and its plan isn't at its limit, then continues the session itself. Gives up after 24 hours; can be cancelled." },
      { name: "Team (Command → Team)", date: "26 Nov", what: "Named teammates, each with a role, a tool, a machine and a folder, each in its own session. Write “@Ada fix the test”; a teammate whose reply ends with “@Linus: review it” hands work on. Chains stop after 6 hand-offs without you and wait while the fleet is paused. A teammate whose plan hits its limit keeps its role on the next tool." },
    ],
  },
  {
    title: "Reliability and safety",
    items: [
      { name: "Vault search could see the whole vault again", date: "24 Nov", what: "Search had silently stopped indexing most folders (Missions, Journal, Chats, Agents) because one cap filled up inside the session notes. Each folder now has its own budget, newest first." },
      { name: "Agent rules in one note", date: "24 Nov", what: "Agentic OS/Rules.md is given to every agent on every call: changing how all agents behave is an edit to one note, with no rebuild." },
      { name: "Weekly roll-up and archive", date: "24 Nov", what: "A weekly note per finished week (memory, journal, missions, machines), and logs older than 30 days move to Archive once their week is summarised." },
      { name: "Local models load only where they fit", date: "27 Nov", what: "On Windows a local model takes about 1.4 times its size in memory even when it runs on the graphics card (gpt-oss:20b took Raider18 from 69% to 94%). Every place that loads one now checks first that memory will stay under 93%." },
      { name: "Is the Telegram gateway really working?", date: "27 Nov", what: "Each machine's health check now asks its OpenClaw gateway which chat channels are connected, and shares the answer: the primary shows whether Talos is running and connected to Telegram (or why not), and any other machine with a Telegram gateway is flagged, since two machines polling one bot take each other's messages. Raider18's own gateway has no Telegram channel, so it doesn't compete with Legion7." },
      { name: "Silent server crashes investigated", date: "27 Nov", what: "Raider18's server had died six times (code 0xC0000409) with nothing logged. Cause still unknown, but: Node.js updated 24.15 → 24.22.3 on Raider18, the server now starts without npm (whose exit could take it down), and Microsoft ProcDump is attached so the next crash leaves a dump. The server has run cleanly since." },
    ],
  },
  {
    title: "GitHub dashboard",
    intro: "One page for every repository on both GitHub accounts (igrant9679 and sgrant5724).",
    items: [
      { name: "Work lives on Legion7 (the Work home)", date: "28 Nov", what: "Work is now kept on one machine, Legion7, because Raider18 is often off. Before, three machines each kept their own copy of the same tasks. Work looks and works the same from any machine: elsewhere you see Legion7's list over your network. Raider18's tasks, assignments, notes, areas and GitHub report moved there. Legion7 keeps Work in step with your repositories using the newest GitHub report any machine made, until it has its own GitHub sign-in. The LevelUp connection is also kept on Legion7, so connect from any machine." },
      { name: "Talos: control the whole fleet from Telegram (Fleet → Talos)", date: "28 Nov", what: "Talos can now read anything in Mission Control on any machine and run any change you approve with a Telegram yes, as if you were using Mission Control directly. Questions get exact answers from one fresh picture of the whole fleet: machines, plan limits, sessions, jobs, the 153 Work tasks on Raider18, LevelUp hand-offs, runs, approvals, schedules and GitHub. Changes come as a confirm card saying what will run and where, which runs once and expires after 10 minutes, and is logged in Remote actions. New: Telegram notifications (results to review, failures, permission requests, LevelUp approvals, a machine offline, plan limits), quiet hours, a morning digest, and Telegram failover to a second machine when the Telegram machine goes down. Talos learns every endpoint from a manual Mission Control writes from its own code. JARVIS has the same full control: speak or type any question or command; a change is read out as a confirm card and runs when you say yes (tested: it listed the live sessions it couldn't before, and turned “pause the fleet for one hour” into the right card, cancelled with no)." },
      { name: "LevelUp → the fleet: plan there, approve, the fleet does it (Work → LevelUp)", date: "27 Nov", what: "Hand tasks and projects to the fleet from LevelUp, your planning app, as you plan your day, week or month. Every hand-off has an area: a client (LSI Media, CommunityForce, MeYouSocial) or Personal with the goal it serves. Mission Control checks LevelUp every minute (it never accepts connections), proposes which machine and tool does it and where, and starts it only after you approve, in LevelUp or in Work, on the day you chose. The result comes back to LevelUp to accept or send back. LevelUp's Fleet panel also lists what is waiting on you in Mission Control. Areas: a work folder per area and an area per repository; with no folder chosen a hand-off is answered in writing only. LevelUp's part is built on a branch and not live yet (it goes live to LevelUp's customers when merged, though only you see the Fleet). Tested end to end with a local copy of LevelUp: hand off, propose, cancel, approve, a real run on Raider18, result, accept." },
      { name: "Work: every repository task, assigned to you or the fleet (sidebar → Work)", date: "27 Nov", what: "All the to-dos, next steps, action items and “waiting on you” lines in your repositories' documents, open issues and GitHub's own signals, on one board (Inbox → To do → In progress → Review → Done) or **by project**. Assign each to yourself, a Team teammate, or a machine and tool that has the project's folder, or let Mission Control do it (**Assign for me**; **Smart assign** asks Claude about unclear ones). **Start** hands a task to its AI with its context and follows it to Review with the result. First sync: 153 tasks across 8 projects (42 yours, 32 for the fleet, 79 in projects no machine has). Before a task starts, its folder on this PC is brought up to date with GitHub when nothing local can be lost (Raider18's usip folder was 636 commits behind). Verified with a real task: Claude Code found a usip to-do item already done in today's code (fixed 20 September)." },
      { name: "GitHub page (sidebar → GitHub)", date: "27 Nov", what: "Covers all 23 repositories (12 private, 11 public) with a written report for every one, active or quiet. For the last 7, 14 or 30 days: every repository's commits, pull requests, issues, releases, checks and security alerts, each project's own status documents (“this week”, changes, status, handoff), and your GitHub activity. Claude writes a short report per active repository and an overview with your priorities, with every tool switched off so nothing in a repository can make it act. **Waiting on you** gathers reviews, failing checks, assigned issues, replies owed and the documents' “waiting on you” items in one list. Refreshes daily; private details stay on the computer." },
    ],
  },
  {
    title: "Help, networking and installers",
    items: [
      { name: "Appearance: push a look to the whole Fleet", date: "27 Nov", what: "Appearance → The whole Fleet → Push this look to the whole Fleet: every machine's Mission Control switches to this browser's whole look (presets, theme, custom colours, fonts, background picture, menu) within a few minutes, once; after that each can change again until the next push. A browser can keep its own look instead, and Stop sharing leaves every machine as it is. Machines need this version first (Fleet → Versions → Update all)." },
      { name: "Appearance: customize everything (sidebar → Appearance)", date: "27 Nov", what: "Beyond the presets: any colour for every accent, background, panel, border and text tone (dark and light separately); any font installed on the computer for the interface, headings and code; zoom 70–160%, corner roundness, panel opacity and menu width; a background colour, gradient or your own picture (dimmed and blurred if you like); the menu renamed, reordered and trimmed, groups included, and placed on the left, the right or across the top. Saved looks keep several, and Export / Import copy one to another machine. Applied before the page draws, so there's no flash; every value is checked so nothing unexpected can get into the page's styles." },
      { name: "Help on every page", date: "25 Nov", what: "A Help button (or F1) opens a panel: what this page is for, step-by-step instructions, a “which page do I use?” guide, ~30 searchable how-tos, a glossary, and Ask (answers from the manual)." },
      { name: "Proof that OneDrive works", date: "25 Nov", what: "Fleet → Network shows when each machine was last heard from through OneDrive, and “Test OneDrive” measures a real round trip." },
      { name: "Installers: a better local chat model", date: "24 Nov", what: "gpt-oss:20b replaces llama3.2 (which failed simple tasks), offered according to the machine's graphics card, and the installer adds it to Mission Control automatically." },
      { name: "Installers: the routine-work model", date: "27 Nov", what: "Windows and Mac installers offer inkling-2-mini (18 GB) as the model for routine work, lent to the other machines' runs. Pre-ticked only on big machines (Windows: 24 GB+ GPU and 96 GB+ RAM; Mac: Apple Silicon with 64 GB+)." },
    ],
  },
];

const FINDINGS = [
  "**Raider18 uses a different Claude login** (a Team plan) from the other machines that report one (Max plan). Worth confirming that's intended.",
  "**Idris-2-16gb** used far more Claude tokens than any other machine in the week the Accounts panel first measured (about 48 million in 7 days).",
  "**Gemini CLI on Raider18 was installed from inside the Claude app**, so only that app can see it (the app's private folder). Mission Control finds it anyway, but reinstalling it from a normal PowerShell is cleaner. Same for two other tools installed that way.",
  "**inkling-2-mini can't load on Raider18** at its usual load: it needs about 31 GB free, the PC usually has about 20 GB. Machines with more memory are the right home for it.",
  "**An OpenClaw gateway runs on Raider18** (its own scheduled task). Only one machine should poll the Telegram bot (Legion7).",
  "**OpenBot (openbot.run) was reviewed and not adopted**: its licence is non-commercial only, its agents act without asking, and it would use the same logins without Accounts seeing them. Four of its ideas were built natively instead (fallback, send when free, ACP agents, Team).",
];

// What the owner needs to do or decide. status: "to do" | "decision" | "optional" | "done"
const WAITING = [
  { item: "Update CommunityForce for shared model keys", status: "done", why: "Done 4 Dec: all six CommunityForce machines run it. Its only model key is GLM (on all six); no other CommunityForce machine holds another model key. Add one in Settings on any of them and WIN-AI3 passes it on.", how: "-" },
  { item: "Update CommunityForce so its GLM key spreads", status: "done", why: "Done 4 Dec: CommunityForce has its own GLM key (a different one from your home network's), added on WIN-AI3, which handed it to WIN-04, WIN-06, WIN-AI1, WIN-AI2 and WIN-AI4 within minutes (same fingerprint on all six).", how: "-" },
  { item: "Add your GLM Coding Plan key once and copy it to your machines", status: "done", why: "Done 4 Dec: added on Legion7, which passed it to Raider18, WINAI5, Idris-2 and Sabine-1 within minutes (same fingerprint everywhere). A one-line test on Raider18 answered from GLM-5.4 in about 5 seconds. Area51 is off your home network, so it has no key yet; CommunityForce is separate.", how: "To use it: pick GLM in the Hub's Agent mode (or any tool picker). For Area51: add the key there, or let Legion7 hand it over next time Area51 is on your home network. For CommunityForce: add it on one of its machines." },
  { item: "Update Hermes where it is old, and make a Bot to try", status: "optional", why: "All LSI and CommunityForce machines run the Bots release (f533201, 4 Dec). Raider18 was updated to Hermes 0.23.6 on 4 Dec; WINAI5 has 0.21.3 and Area51 0.22.7. Bots are Hermes profiles; Raider18 has only the default one so far, so there is nothing to pick yet.", how: "Fleet → Setup → click the Hermes chip on a machine to update it. Then in a terminal there: hermes profile create <name> (or Hermes's Bot Mode). It appears as \"Hermes · <name> (Bot)\" within a minute or two." },
  { item: "Rename one of CommunityForce's two NUCBOX PCs", status: "done", why: "Done by 4 Dec: WIN-AI4 now reports its own computer name (WIN-AI4); WIN-AI3 keeps NUCBOX_M7_Ultra. Each writes its own status again.", how: "-" },
  { item: "Connect CommunityForce's machines (network added here)", status: "done", why: "Connected 30 Nov: WIN-AI3 (master) and WIN-06 report in; open it from the Network button.", how: "-" },
  { item: "Sign the GitHub CLI in on Legion7 (for the nightly vault backup)", status: "done", why: "Done 29 Nov: Legion7 is signed in as igrant9679 and made a test backup (same history as Raider18's). With Raider18 off most days, Legion7 now makes the nightly vault backup and its own daily GitHub report, and holds communityforce-marine and createup (cloned there) so Work tasks for them don't wait for Raider18.", how: "On Legion7, in a normal PowerShell window (not inside the Claude app): gh auth login --hostname github.com --git-protocol https --web, as igrant9679." },
  { item: "Web front: create your passkey and try it", status: "done", why: "The web front is live on Railway (project Mission Control Web Front) and five machines are connected; Legion7 answers as master. Area51 is not on the home network, so it was not connected.", how: "On any machine: Fleet, Web front, New setup code. Open the web front address on your phone or laptop, type the code, create the passkey. On Area51, paste the address and key under Fleet, Web front if you want it as a backup." },
  { item: "Abacus.AI: add your key, and install its CLI on one machine", status: "done", why: "Abacus is now a one-pick provider in Settings (its RouteLLM endpoint: 170+ models from your Pro plan's credits). Its coding CLI can become a fleet tool once it is installed somewhere to test.", how: "Settings → Add LLM → Abacus.AI (RouteLLM), model route-llm, paste the key from routellm-apis.abacus.ai. For the CLI, in a normal PowerShell (not inside the Claude app): npm install -g @abacus-ai/cli, then run abacusai and /login." },
  { item: "Sign Claude in on Sabine-1", status: "to do", why: "A test agent sent there failed with “Not logged in”. Auto now moves on to another machine, but that one can't run Claude work until it is signed in.", how: "On Sabine-1, in a terminal: claude, then /login." },
  { item: "Look at the new interface", status: "done", why: "Done: the Studio look, Hub, Board and menu are in daily use.", how: "Open Mission Control: Hub, Board, Agents, Tools, Connections, LevelUp, Modules. Appearance → Presets → MissionCommand brings the old look back if you prefer it." },
  { item: "Add your subscriptions", status: "optional", why: "Connections can show what you pay and when it renews, next to live usage.", how: "Connections → Subscriptions → Add subscription." },
  { item: "GitHub sign-in on Legion7 (optional)", status: "done", why: "Legion7 is now the Work home. It keeps Work up to date from other machines' GitHub reports, but with its own sign-in it makes them itself, even when the others are off.", how: "On Legion7, in a normal PowerShell window: gh auth login --hostname github.com --git-protocol https --web, approve in the browser; run it again for your other account." },
  { item: "Connect LevelUp on Legion7", status: "done", why: "LevelUp hand-offs are handled by the Work home (Legion7).", how: "LevelUp → Fleet → Make a key; then Work → LevelUp → Connect on any machine (it is stored on Legion7)." },
  { item: "Talos: try it, and set notifications", status: "done", why: "Done: Talos answers and notifies on Telegram (the Monday status and permission questions arrived there on 29 Nov).", how: "Ask it something in Telegram (e.g. how many open tasks across how many machines?), then try a change and reply yes. Fleet → Talos: notifications, quiet hours, digest time." },
  { item: "Telegram failover machine", status: "done", why: "Done 1 Dec: WINAI5 is the standby (same bot, only your account; it starts only if Legion7 is really gone for 10 minutes, and hands back when it returns).", how: "On a second machine: add the same Telegram channel in OpenClaw, stop its gateway and turn off its auto-start task, then Fleet → Talos → failover (primary IdrisLegion7)." },
  { item: "Update the machines for the fleet look", status: "done", why: "Done 29 Nov: all six machines run the same build (Fleet → Versions).", how: "Fleet → Versions → Update all (each waits until it is idle)." },
  { item: "LevelUp's Fleet: OK it going live", status: "done", why: "LevelUp's part is on the branch fleet-integration. Merging it to main deploys it to levelupnow.tools, where only you (the owner of your workspace) will see the Fleet.", how: "Say go and it will be merged (after LevelUp's full checks), or look at the branch first." },
  { item: "Connect Mission Control to LevelUp (see: Connect LevelUp on Legion7)", status: "done", why: "Once LevelUp's part is live.", how: "LevelUp → Fleet → Make a key for Mission Control; then Mission Control → Work → LevelUp → paste the address and key → Connect (on Raider18, where Work lives)." },
  { item: "Set areas", status: "optional", why: "Hand-offs that name no repository need a work folder for their area to change files; repositories need an area for the area filter and for LevelUp's list.", how: "Work → LevelUp → Areas: a work folder for LSI Media, CommunityForce, MeYouSocial and Personal, and an area per repository."  },
  { item: "Add igrant9679 back to Git Credential Manager", status: "done", why: "After the two GitHub sign-ins, git on Raider18 only has sgrant5724 saved, so pushes to igrant9679's repositories from any other folder or Claude session are refused (Mission Control's own repository was given a local fix).", how: "In a normal PowerShell window: git credential-manager github login, and sign in as igrant9679." },
  { item: "Look at Work and start some tasks", status: "done", why: "Done 29 Nov: stale tasks dismissed (61 rapidapplications-website, a parked project; old Daedalus items closed); Board and Work have Dismiss / Dismiss all.", how: "Sidebar → Work: check the assignments, then Start (or Start all assigned)." },
  { item: "Sign the GitHub CLI in to both accounts", status: "done", why: "The GitHub page can only see public repositories (11) until the GitHub CLI is signed in to igrant9679 and sgrant5724.", how: "In a normal PowerShell window (not inside the Claude app): gh auth login --hostname github.com --git-protocol https --web, approve in the browser; run it again as the other account. Then GitHub → Refresh." },
  { item: "Update the other five machines", status: "done", why: "They run an older version: Accounts, Remote actions checks, send-when-free, Team, ACP agents and the crash fix only work across machines once they're current.", how: "On each machine run update.cmd in its Mission Control folder once (Idris-2-16gb when it's next on). After that: Fleet → Versions → Update all." },
  { item: "Gemini CLI: reinstall and sign in", status: "done", why: "Done 29 Nov: the Gemini CLI is installed on Legion7 and switched on as a fleet agent (the copy inside the Claude app on Raider18 is no longer needed).", how: "In a normal PowerShell: npm install -g @google/gemini-cli, then run gemini and choose Log in with Google. Then Fleet → Agents & fallback → Test." },
  { item: "Kimi CLI (if you want Kimi as a tool)", status: "optional", why: "Kimi is one of your subscriptions; its CLI isn't installed on any machine yet.", how: "Install Kimi CLI and sign in, then add it in Fleet → Agents & fallback." },
  { item: "inkling-2-mini on the stronger machines", status: "done", why: "Replaced 29 Nov: Legion7 runs gpt-oss:20b and WINAI5 qwen3:8b for routine work, and lend them to the fleet.", how: "Run the installer on each stronger machine and tick “Routine-work model” (or Modify → Tools)." },
  { item: "OpenClaw gateway on Raider18", status: "done", why: "Settled: Raider18's gateway has no Telegram channel, so it never polls the bot; Legion7 is the only one that does. It can stay.", how: "Confirm it should run here, or turn off the “OpenClaw Gateway” task on Raider18." },
  { item: "WanGP MCP servers", status: "done", why: "Done 1 Dec (your yes): both WanGP servers are off on Raider18 (the wangp server and the local-media plugin that brings the other); turn them on in Fleet → Setup when you make video.", how: "Turn them off in Fleet → Setup when you're not generating video, or keep them." },
  { item: "Raider18's Claude login", status: "done", why: "Intended (1 Dec): machines may be on different Claude logins from time to time; Accounts and placement already treat each login separately.", how: "Confirm it's intended, or sign Raider18 in to the same account." },
  { item: "Node.js on the other machines", status: "optional", why: "Only Raider18 has the newer Node (24.22.3, seven months of fixes).", how: "Run the official Node 24 LTS installer on each machine." },
  { item: "Memory check for chats and Auto", status: "done", why: "Done 1 Dec (3.39): chats, Auto, missions and schedules now load a local model only when it fits in memory.", how: "Say if you want the same check there." },
  { item: "Crash-dump registry setting", status: "done", why: "Removed 1 Dec on Raider18 (your administrator approval). ProcDump still catches crashes.", how: "Say if you want it removed (one admin prompt)." },
  { item: "First real Mac install", status: "to do", why: "The Mac installer's new option was tested with a simulated Mac only.", how: "Run it on a Mac and watch the “Local models” step." },
  { item: "Next build to choose", status: "done", why: "Settled: superseded by the builds since (web front, Board, outputs, vault backup, LevelUp overview).", how: "Pick one (or none)." },
];

// Changes to this document itself.
const HISTORY = [
  { date: "27 Nov 2026", change: "First version: changes from 24–27 November, findings, and what's waiting on you." },
  { date: "5 Dec 2026", change: "3.72: New project (lib/projectFolders.ts, setup action project-new, /api/projects, Projects → + New project; rule 79)." },
  { date: "5 Dec 2026", change: "3.71: Health check claude-headless: one unattended call per Claude Code version (rule 78)." },
  { date: "5 Dec 2026", change: "3.70: Thread pictures (session-image endpoint, /peer/image, ThreadImages.tsx; rule 77)." },
  { date: "5 Dec 2026", change: "3.69: winsec published right after each check; capped counts shown with +." },
  { date: "5 Dec 2026", change: "3.68: Fleet → Setup Windows line (lib/windowsSecurity.ts, setup winsec, actions winsec-allow / winsec-sac-off; script -ReportOnly/-Quiet/-SacOff)." },
  { date: "5 Dec 2026", change: "3.67: a sent update whose answer never came back expires (target rebuilt since, or 45 min) instead of blocking new ones." },
  { date: "5 Dec 2026", change: "3.66: scripts/windows-security-allow.ps1 (CFA allow-list, Defender folder exclusion, unblock, 7-day block report)." },
  { date: "4 Dec 2026", change: "3.65: Connections → Shared keys, by machine (fingerprints compared on the server, as the primary sees it)." },
  { date: "4 Dec 2026", change: "3.64: every Settings model key shared by the primary (POST /peer/model-key), except Anthropic / OpenAI; baseline keys only fill gaps." },
  { date: "4 Dec 2026", change: "3.63: primary for shared keys falls back to the master where there is no Work home; a machine gives the primary a GLM key it lacks." },
  { date: "4 Dec 2026", change: "3.62 fix: a GLM job's live key is glm:<id>, and Claude Code's Anthropic-priced cost estimate is not shown for GLM." },
  { date: "4 Dec 2026", change: "3.62: primary machine for shared keys = the Work home (Legion7): hands out the GLM key and the web front connection over the LAN by fingerprint, every 10 min and on change." },
  { date: "4 Dec 2026", change: "3.61: GLM key typed once and copied over the LAN only (POST /peer/glm-key, edit access, logged both ends); GLM chat model in Auto's pool unless switched off; GLM in the fallback order after Codex." },
  { date: "4 Dec 2026", change: "3.60: GLM (Claude Code) engine on the owner's Z.ai Coding Plan, in its own config folder (Claude's sign-in never sent); GLM preset GLM-5.4; question choices clickable in Sessions." },
  { date: "4 Dec 2026", change: "3.59: Update Hermes stops and restarts the Control Room dashboard around the update; a refusal names the processes in the way." },
  { date: "4 Dec 2026", change: "3.58: Daedalus uses Hermes 0.23's own launcher (right Python, no warning) at start and after Update Hermes; the installer prefers it. Tool versions are re-read after a fix or a new launcher instead of after 6 hours." },
  { date: "4 Dec 2026", change: "3.57: Machines named in a request (@name, \"on X and Y:\", \"on all machines:\"); one request on several machines, shown as one in Flow; Hermes Bots in every tool picker; Update Hermes from Fleet → Setup." },
  { date: "3 Dec 2026", change: "3.56: A machine's update counts as done once it runs the new version; the update script retries its progress save; 45-minute limit for slow builds." },
  { date: "3 Dec 2026", change: "3.55: Saving the job list retries while Windows has the file open, so replies no longer fail with EPERM; leftover copies cleaned up." },
  { date: "3 Dec 2026", change: "3.51: The Hub finds any Work task or LevelUp hand-off by title, finished ones included, and says where its output is or that it never ran." },
  { date: "2 Dec 2026", change: "3.50: The Claude app's branch, folder and plan cards count as waiting for you; the Board no longer drops permission-worded notices that have no Allow/Deny prompt." },
  { date: "2 Dec 2026", change: "3.49: A Sessions page: every conversation on every machine in time bands (needs you, running, last 1, 4, 8, 12, 24 hours, days), each one opens with its thread and a reply box." },
  { date: "2 Dec 2026", change: "3.48: Sessions whose last reply asks you to sign in, approve, answer or do something, or that end on a question card, are shown as waiting for you (Board, Projects, thread, Telegram)." },
  { date: "2 Dec 2026", change: "3.47: Fleet traffic through the web front (heartbeats, requests, master check); search by meaning; living project pages; full-transcript word index." },
  { date: "1 Dec 2026", change: "3.46: The Hub answers questions about what was said in chats and sessions, with sources; report charts redrawn by data shape; copies counted once." },
  { date: "1 Dec 2026", change: "3.45: Sessions & Work reports (7 templates, 7 to 180 days) with written insights on every report; session heat map on Analytics; web chat exports imported by themselves." },
  { date: "1 Dec 2026", change: "3.44: Every session kept in a complete record with a note of what it did; the Hub answers from the notes and starts or continues sessions." },
  { date: "1 Dec 2026", change: "3.43: A renamed PC no longer shows twice in the Fleet (CommunityForce's WIN-AI1, old heartbeat under its factory name)." },
  { date: "1 Dec 2026", change: "3.42: Machine backups remove empty folders left with over-long paths (OneDrive's 'path is too long' on WINAI5)." },
  { date: "1 Dec 2026", change: "3.41: WINAI5 is the Telegram standby for Legion7; the standby takes over only when Legion7 is really gone." },
  { date: "1 Dec 2026", change: "3.40: OneDrive for the vault's library is started again when it stops (it had stopped on Raider18 for eleven hours, so every machine looked stale); machine backup paths stay within SharePoint's limit." },
  { date: "1 Dec 2026", change: "3.39: Chats, Auto, missions and schedules load a local model only when it fits in memory; WanGP off on Raider18; the old crash-dump setting removed." },
  { date: "30 Nov 2026", change: "3.38: The Hub answers session and chat questions across every machine (a full inventory, filtered by date, machine, tool and words); each machine backs up its sessions, Claude data and skills nightly into one synced folder, with Restore." },
  { date: "30 Nov 2026", change: "3.37: The Claude app panel installs itself after every install and update; the firewall rule and the clock are one administrator approval (installer, or Health's button); Health checks the clock against the internet." },
  { date: "30 Nov 2026", change: "3.36: A machine whose clock runs ahead no longer shows as last seen in 1970." },
  { date: "30 Nov 2026", change: "3.35: A renamed PC no longer makes its old name look on (the LAN check now asks who answered)." },
  { date: "30 Nov 2026", change: "3.34: Two PCs with the same computer name are reported in Health (they had filled CommunityForce's Fleet with 46 copies); a managed network's pages can be read from here on demand." },
  { date: "30 Nov 2026", change: "3.33: Your own network is named LSI Media (the app stays Daedalus); the web front's Network switcher uses that name." },
  { date: "30 Nov 2026", change: "3.32: A machine whose clock is wrong no longer looks off to the others, and Health names it." },
  { date: "30 Nov 2026", change: "3.31: The web front shows a page with a way back, instead of crashing, when the network you picked has no machine connected; your own network is named by its network name." },
  { date: "30 Nov 2026", change: "3.30: Environments are now called Networks, with a Network switcher at the top left." },
  { date: "30 Nov 2026", change: "3.29: Telegram messages are retried on a passing failure, and a schedule whose message still fails says why (Ops Tuner, 29 Nov)." },
  { date: "29 Nov 2026", change: "3.28: Environments (other fleets managed from here, with reports); archive and delete in Work." },
  { date: "29 Nov 2026", change: "3.27: Work tidied (150 → 60 open); runs and Tools results copied to Fleet Outputs." },
  { date: "29 Nov 2026", change: "3.26: Waiting on you brought up to date (8 items done or settled)." },
  { date: "29 Nov 2026", change: "3.25: LevelUp hand-off updates and notices; Fleet Overview in LevelUp." },
  { date: "29 Nov 2026", change: "3.24: Dismiss and Dismiss all on the Board." },
  { date: "29 Nov 2026", change: "3.23: Raider18 duties on Legion7; local models on Legion7 and WINAI5; scheduled reports get 10 minutes." },
  { date: "29 Nov 2026", change: "3.22: outputs filed by client; nightly private GitHub backup of the vault." },
  { date: "29 Nov 2026", change: "3.21: Fleet Outputs set; first run copies the last 80 days' documents." },
  { date: "29 Nov 2026", change: "3.20: project outputs in one SharePoint folder; In plain words help." },
  { date: "29 Nov 2026", change: "3.19: hand-offs stay in their client's folders; Dismiss for failed items." },
  { date: "28 Nov 2026", change: "3.18: Hub retry, agent tool limits, persona notes, Connections tests, Settings & help menu group, walking bots." },
  { date: "28 Nov 2026", change: "3.17: a reply to an open session is delivered into its own window." },
  { date: "28 Nov 2026", change: "3.16: what you asked and the answer show on the Board and in the Claude app panel." },
  { date: "28 Nov 2026", change: "3.15: Help and the guide brought up to date with everything added this week." },
  { date: "28 Nov 2026", change: "3.14: the Claude app panel can be installed on every machine from Fleet, Setup." },
  { date: "28 Nov 2026", change: "3.13: open sessions include idle ones; a Daedalus panel in the Claude app on Raider18." },
  { date: "28 Nov 2026", change: "3.12: choosing an area in Work sticks; reply defaults." },
  { date: "28 Nov 2026", change: "3.11: as a new branch is off by default." },
  { date: "28 Nov 2026", change: "3.10: web front failover and streaming proven; key settings hidden there." },
  { date: "28 Nov 2026", change: "3.9: the pages fit a phone." },
  { date: "28 Nov 2026", change: "3.8: renamed to Daedalus (display name)." },
  { date: "28 Nov 2026", change: "3.7: OneDrive not syncing is told apart from offline." },
  { date: "28 Nov 2026", change: "3.6: the web front (relay, passkey sign-in, per-machine switch, backups); waiting on a Railway sign-in to deploy." },
  { date: "28 Nov 2026", change: "3.5: Work and runs can be kept on one account; 18 usip tasks moved to Legion7." },
  { date: "28 Nov 2026", change: "3.4: LevelUp's Studio look and Fleet panel; LevelUp connected; one Abacus login counts as one account." },
  { date: "28 Nov 2026", change: "3.3: Abacus AI's coding agent is a fleet tool; its key and CLI are set up (done)." },
  { date: "28 Nov 2026", change: "3.2: Abacus.AI added as a provider preset; waiting item for its key and CLI." },
  { date: "28 Nov 2026", change: "3.1: mixed accounts (name them, choose one for a job), Gemini sign-ins tracked, the emblem logo restored." },
  { date: "28 Nov 2026", change: "3.0: the new front: Studio look, Hub, Board (office), Agents, Tools, Connections and Subscriptions, Modules with a LevelUp page." },
  { date: "28 Nov 2026", change: "2.2: Work lives on Legion7 (the Work home); two new waiting items." },
  { date: "28 Nov 2026", change: "2.1: first morning digest fixed: Work kept on three machines shown once, only real schedule problems listed, a job stopped on purpose not called a failure; the Telegram gateway check no longer reports a slow answer as the gateway being down." },
  { date: "28 Nov 2026", change: "2.0: Talos controls the whole fleet from Telegram (ask, confirm cards, notifications, digest, failover)." },
  { date: "27 Nov 2026", change: "1.9: push a look to the whole Fleet; LevelUp's Fleet is live (merged after its full checks); Talos's notes now explain the fleet." },
  { date: "27 Nov 2026", change: "1.8: Appearance: customize everything (colours, fonts, sizes, background, menu, placement, saved looks)." },
  { date: "27 Nov 2026", change: "1.7: LevelUp hand-offs to the fleet, with client / personal areas; three new waiting items." },
  { date: "27 Nov 2026", change: "1.1: the GitHub dashboard; new waiting item: sign the GitHub CLI in to both accounts." },
  { date: "27 Nov 2026", change: "1.6: the Telegram gateway check in each machine's health." },
  { date: "27 Nov 2026", change: "1.5: all six machines updated to the latest version (done)." },
  { date: "27 Nov 2026", change: "1.4: Git Credential Manager fixed (done); Work brings a folder up to date with GitHub before starting a task." },
  { date: "27 Nov 2026", change: "1.3: Work, the repository task tracker with fleet assignment; new waiting item: Git Credential Manager." },
  { date: "27 Nov 2026", change: "1.2: GitHub sign-in done; the dashboard reports on every repository (23), not only active ones; waiting items ranked by whether they're addressed to you." },
];

// ─────────────────────────────── LAYOUT ───────────────────────────────

const FONT = "Calibri";
const ACCENT = "1F4E79";
const PAGE_W = 12240;
const MARGIN = 1440;
const CONTENT_W = PAGE_W - 2 * MARGIN; // 9360

/** "plain **bold** plain" → TextRuns */
function runs(text, base = {}) {
  return String(text)
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) => (part.startsWith("**") ? new TextRun({ ...base, text: part.slice(2, -2), bold: true }) : new TextRun({ ...base, text: part })));
}
const para = (text, opts = {}) => new Paragraph({ children: runs(text, opts.run), spacing: { after: 120, line: 276 }, ...opts.paragraph });
const bullet = (text) => new Paragraph({ children: runs(text), numbering: { reference: "bullets", level: 0 }, spacing: { after: 80, line: 276 } });
const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)] });
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });

const border = { style: BorderStyle.SINGLE, size: 4, color: "BFBFBF" };
const borders = { top: border, bottom: border, left: border, right: border };
function cell(content, width, { header = false, fill, span, bold = false } = {}) {
  const base = header ? { bold: true, color: "FFFFFF", size: 20 } : { size: 20, bold: bold || undefined };
  const paras = (Array.isArray(content) ? content : [content]).map((t) => new Paragraph({ children: runs(t, base), spacing: { after: 40, line: 252 } }));
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    columnSpan: span,
    borders,
    margins: { top: 80, bottom: 80, left: 110, right: 110 },
    shading: header ? { fill: ACCENT, type: ShadingType.CLEAR, color: "auto" } : fill ? { fill, type: ShadingType.CLEAR, color: "auto" } : undefined,
    children: paras,
  });
}
function table(headers, rows, widths) {
  return new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((h, i) => cell(h, widths[i], { header: true })) }),
      ...rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, widths[i], { fill: ri % 2 ? "F2F6FA" : undefined })) })),
    ],
  });
}
const STATUS_FILL = { "to do": "FCE4D6", decision: "FFF2CC", optional: "E2EFDA", done: "D9D9D9" };

// ─────────────────────────────── BUILD ───────────────────────────────

function commits() {
  try {
    const out = execSync(`git -C "${repo}" log --since="${META.since}" --reverse --format="%h|%ad|%s" --date=format:"%a %d %b"`, { encoding: "utf8" });
    return out
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.split("|"))
      .filter((c) => !/^(NEXT-SESSION|Handoff:|Docs:)/.test(c[2]));
  } catch {
    return [];
  }
}

const children = [];
children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(META.title)] }));
children.push(para(`${META.period}  ·  updated ${META.updated}  ·  version ${META.version}`, { run: { color: "595959" }, paragraph: { spacing: { after: 240 } } }));

children.push(h1("Summary"));
for (const s of SUMMARY) children.push(para(s));

children.push(h1("Waiting on you"));
const open = WAITING.filter((w) => w.status !== "done");
children.push(para(`${open.length} item${open.length === 1 ? "" : "s"} open. “To do” needs an action from you; “decision” needs an answer; “optional” is up to you.`));
children.push(
  new Table({
    width: { size: CONTENT_W, type: WidthType.DXA },
    columnWidths: [2300, 1100, 2980, 2980],
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: ["Item", "Status", "Why", "How"].map((h, i) => cell(h, [2300, 1100, 2980, 2980][i], { header: true })) }),
      ...WAITING.map(
        (w) =>
          new TableRow({
            cantSplit: true,
            children: [cell(`**${w.item}**`, 2300), cell(w.status, 1100, { fill: STATUS_FILL[w.status] }), cell(w.why, 2980), cell(w.how, 2980)],
          }),
      ),
    ],
  }),
);

children.push(h1("At a glance"));
{
  const W = [CONTENT_W - 1300, 1300];
  const rows = [new TableRow({ tableHeader: true, cantSplit: true, children: [cell("Change", W[0], { header: true }), cell("Date", W[1], { header: true })] })];
  for (const sec of SECTIONS) {
    rows.push(new TableRow({ cantSplit: true, children: [cell(sec.title, CONTENT_W, { fill: "DEEAF6", span: 2, bold: true })] }));
    for (const it of sec.items) rows.push(new TableRow({ cantSplit: true, children: [cell(it.name, W[0]), cell(it.date, W[1])] }));
  }
  children.push(new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: W, rows }));
}

children.push(h1("What's new, in detail"));
for (const s of SECTIONS) {
  children.push(h2(s.title));
  if (s.intro) children.push(para(s.intro, { run: { italics: true, color: "404040" } }));
  for (const it of s.items) {
    children.push(new Paragraph({ children: [new TextRun({ text: it.name, bold: true }), new TextRun({ text: `   ${it.date}`, color: "808080", size: 18 })], spacing: { before: 120, after: 40 }, keepNext: true }));
    children.push(para(it.what));
  }
}

children.push(h1("Worth knowing"));
children.push(para("Things the new features turned up about your setup:"));
for (const f of FINDINGS) children.push(bullet(f));

children.push(h1("Document history"));
children.push(table(["Date", "Change"], HISTORY.map((h) => [h.date, h.change]), [1800, CONTENT_W - 1800]));

const list = commits();
if (list.length) {
  children.push(h1("Appendix: every update this week"));
  children.push(para(`${list.length} updates since ${META.since}, oldest first (from the project's history on GitHub).`, { run: { color: "595959" } }));
  children.push(table(["Date", "Commit", "Summary"], list.map(([h, d, s]) => [d, h, s]), [1500, 1100, CONTENT_W - 2600]));
}

const doc = new Document({
  creator: "Mission Control",
  title: META.title,
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: "Title", name: "Title", basedOn: "Normal", next: "Normal", run: { font: FONT, size: 44, bold: true, color: ACCENT }, paragraph: { spacing: { before: 0, after: 80 }, keepNext: true } },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 30, bold: true, color: ACCENT }, paragraph: { spacing: { before: 360, after: 120 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 25, bold: true, color: "2E75B6" }, paragraph: { spacing: { before: 240, after: 80 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: {
    config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] }],
  },
  sections: [
    {
      properties: { page: { size: { width: PAGE_W, height: 15840 }, margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `Mission Control · changes ${META.period}`, size: 16, color: "808080" })] })] }) },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
              children: [new TextRun({ text: `Updated ${META.updated}`, size: 16, color: "808080" }), new TextRun({ children: ["\tPage ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], size: 16, color: "808080" })],
            }),
          ],
        }),
      },
      children,
    },
  ],
});

const out = path.join(repo, "docs", "Mission-Control-Changes.docx");
fs.mkdirSync(path.dirname(out), { recursive: true });
const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
for (const name of Object.keys(zip.files)) if (zip.files[name].dir) delete zip.files[name];
fs.writeFileSync(out, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
console.log(`wrote ${path.relative(repo, out)} (${list.length} commits in the appendix)`);
