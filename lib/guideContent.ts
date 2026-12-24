/**
 * The built-in user manual. Rendered searchably at /guide and exported to the
 * vault (Agentic OS/Guide.md) daily so agents can answer questions about the
 * OS itself via RAG. Keep keywords generous — they feed the guide search.
 */
export interface GuideSection {
  id: string;
  title: string;
  keywords: string;
  body: string;
}

export const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "getting-started",
    title: "Getting Started",
    keywords: "launch start open boot autostart shortcut port 3000 stop restart light dark theme toggle",
    body: `Mission Control is a local AI operating system: one dashboard that drives Claude Code, OpenClaw, Hermes, and any API LLM you add — with shared memory, missions, schedules, and an Obsidian knowledge graph underneath.

**Launching**
- It starts automatically when you sign in to Windows (hidden background server).
- The **Mission Control** desktop shortcut opens it (and starts the server if needed).
- Manual: run \`launch.cmd\` in the project folder, or \`npm run dev\` for development.
- **Stop it** with \`stop.cmd\`. The server binds \`127.0.0.1:3000\` only — nothing on your network can reach it.

**Theme** — the sun/moon button in the header toggles light/dark. Your choice is remembered per browser.

**New here? Press Help.** The **Help** button at the top right of every page (or **F1**) opens a side panel with: *This page* (what the page you are on is for and how to use it, step by step), *Start here* (a short tour and a "which page do I use for…" chooser), *How do I…* (searchable answers with a Go there button), *Glossary* (the app's words in plain language) and *Ask* (type a question in your own words; Claude Haiku answers from this manual, using a little of your Claude plan). A first-time visitor gets a small "New to Mission Control?" card pointing at it, once per browser.

**Finding your way** — press **Ctrl/⌘+K** for the command palette (jump to any page or agent) and **?** for the keyboard-shortcut overlay. The next section, *The Deck*, explains the visual language — what the colors, rings, and animations mean.

**After code changes** — the background server serves a production build; run \`npm run build\` then restart (stop.cmd → desktop shortcut) to pick up changes.`,
  },
  {
    id: "the-deck",
    title: "The Deck — Interface & Shortcuts",
    keywords: "interface ui visual colors accent hero strip nebula sky tint takeover empty state radar shortcuts overlay question mark ticker footer confetti celebration drag drop widgets heatmap funnel equalizer ring gauge",
    body: `The deck has a consistent visual language — once you can read it, every page explains itself.

**Colors mean location.** Every page owns an accent color. The page opens with an **identity strip** (page name + purpose, underlined by a scanning hairline in that color), the sky behind the panels tints toward it, panel titles carry a matching tick, and in light mode each panel's glass is tinted the same way. On **agent chat pages** (Auto, Claude, OpenClaw, Hermes, and any agent you've added) this goes further — a full **theme takeover**: the multicolor nebula crossfades out and a monochrome sky in that agent's color takes over. Navigate between two agents and watch the atmosphere shift.

**Shapes mean status.**
- **Stat tiles** glow from the corner in their metric's color; numbers animate to their values.
- **Ring gauges** fill with a fraction — fleet integrity on Overview, next-run countdowns on Schedule, SEO scores on Content. Lime is healthy, amber is degraded, rose needs attention.
- **Stage rails** (thin segment bars on Mission cards) show one segment per agent — lime done, amber running, rose failed — capped by a violet synthesis segment.
- A card that **breathes amber** is live right now (a running mission, or Pipeline's Human Gate holding items for you). An agent's **avatar pulses** while it's composing a reply.
- **Empty panels show a small radar sweep** ("scanning") instead of blank space — that means the feature works and simply has no data yet.

**Interactions.**
- **?** — keyboard-shortcut overlay · **Ctrl/⌘+K** — command palette · **Esc** closes either.
- The footer's left side is a **live ticker** of the latest event — click it to jump to the page it came from.
- On **Tasks**, drag cards between kanban lanes (the ◀ ▶ buttons still work); the target lane lights up as you hover.
- Finishing a task, landing a mission, shipping a pipeline item, or crowning an Arena winner fires a small **confetti burst** — automatically disabled if your OS requests reduced motion.

**Signature widgets** (each described in its feature's section): Pipeline's **Flow funnel**, Journal's **12-week writing heatmap + streak**, Analytics' **month-end spend projection**, Auto's **Recent Routes**, Arena's **VS strip + podium**, and JARVIS's **arc-reactor + live mic equalizer**.`,
  },
  {
    id: "appearance",
    title: "Appearance — Theme, Colors, Fonts & Layout",
    keywords: "appearance customize look feel custom colour color picker any font installed font background image picture wallpaper gradient menu order rename hide reorder top menu placement zoom radius opacity saved looks export import theme dark light system palette colors missioncommand teal maroon plus jakarta sans neon deck ocean sunset forest pastel terminal monochrome font inter plex serif readable atkinson monospace size zoom scale density compact spacious sidebar icons right width corners rounded sharp panels glass solid outline flat glow shimmer animation motion reduced start page preset reset",
    body: `**Appearance** (Workspace → Appearance, or Ctrl/⌘+K → "appearance") changes the whole deck live — no reload.

**Default look: MissionCommand** — deep teal, maroon, gold, navy and green on light grey with white cards and a dark teal title band, set in **Plus Jakarta Sans** (numbers too; code and tool output stay monospace). Light mode by default; the same colors work in dark mode. Every browser was switched to it once; pick *Neon deck* to go back to the original. Each page's title band takes that page's own color. Charts: **Command** shows new sessions per day stacked by machine (last 14 days; hover a day for the breakdown, **Table** for the numbers) and 7-day mini bars in the Done today / Memories tiles; each **Projects** row has an 8-week strip of when its sessions were last active.

**Presets** — one click: *MissionCommand* (the default), *Neon deck* (the original dark neon look), *Calm*, *Terminal*, *Paper*, *Focus*, *Easy reading*. **Reset to default** undoes everything.

**Look** — Theme (dark / light / match system) · Color palette (MissionCommand, Neon, Ocean, Sunset, Forest, Pastel, Terminal, Monochrome — monochrome keeps amber/lime/rose so status still reads) · Background tone (MissionCommand teal, cool blue, neutral gray, warm, pure black/white) · Text contrast · Panel style (glass, solid, outline, flat) · Panel accent stripe · Corners (sharp → extra round) · Background effects (full, subtle, plain) · Glow and shimmer.

**Type** — Interface font (Plus Jakarta Sans, Space Grotesk, Inter, IBM Plex Sans, Atkinson Hyperlegible, Source Serif, Segoe UI, or monospace everywhere) · Code and data font (same as the interface — code stays monospace —, JetBrains Mono, IBM Plex Mono, Fira Code, Cascadia/Consolas) · Label style (SPACED CAPS or normal case) · Interface size (90–125%).

**Layout** — Density (compact, comfortable, spacious) · Sidebar (full, compact, icons only — hover an icon for its name) · Menu position (left, right, or **across the top**) · Content width (focused, standard, full width) · Footer ticker.

**Behavior** — Animation (full; reduced stops looping effects; none) · Start page (Overview, Command, Timeline, Projects or Board — applied once per browser tab, so Overview stays reachable).

**Customize everything** (below the presets; these win over them):
- **Colors**: pick any color for each of the six accents, the page background and its second tone, panels, borders and the three text tones. The dark and light themes have separate sets, and **reset** next to a color returns it to the preset.
- **Fonts and sizes**: any font installed on the computer for the interface, headings and code (type its name; suggestions are offered). Also **Size (zoom)** from 70% to 160%, **Corner roundness** 0–32 px, **Panel opacity** and **Menu width**.
- **Background**: the preset, plain, a color, a gradient (two colors and an angle), or **your own picture**. A picture is shrunk to 2560 px and kept in this browser; it can fill, fit or tile, and be dimmed and blurred so text stays readable.
- **Menu**: rename the groups and every item, move them up and down, hide what you don't use, and hide the small line under each name or the Host box. Appearance always stays in the menu.
- **Saved looks**: name and save the whole look (presets, theme and custom settings) and switch between saved looks. **Export file** / **Import file** carry a look to another machine.
- **The whole Fleet**: **Push this look to the whole Fleet** sends this browser's whole look (picture included) to every machine through the vault. Each machine's Mission Control applies it once, within a few minutes, and after that it can be changed there again until the next push. A browser can untick **this browser takes looks pushed to the Fleet** to keep its own. **Stop sharing** leaves every machine with the look it has.

Settings are stored in this browser (\`localStorage\`: \`mc-appearance\`, theme in \`mc-theme\`, custom look in \`mc-look-custom\`, saved looks in \`mc-looks-saved\`) and applied before first paint, so there's no flash. Each machine/browser keeps its own look; use Export / Import to copy one.`,
  },
  {
    id: "second-brain",
    title: "Second Brain — Command, Timeline, Projects, Fleet, Board",
    keywords: "second brain hub command center timeline activity stream projects fleet board sessions claude code codex kimi subscriptions usage limits rate limits native sessions machines accounts manager worker reviewer roles reply resume continue session full thread tool calls open terminal vs code folder hide move new session fork branch remote replies other machines",
    body: `The **Second brain** group at the top of the sidebar is one place for *all* your AI activity — not just what runs through Mission Control, but the Claude Code and Codex sessions you run anywhere on this machine (terminal, desktop app, IDE).

**Where the data comes from (read-only)**
- **Claude Code** — \`~/.claude/projects/**/*.jsonl\` (one file per session) and \`~/.claude/sessions/*.json\` (which sessions are open right now, busy or idle).
- **Codex** — \`~/.codex/sessions/**/rollout-*.jsonl.zst\` plus \`session_index.jsonl\` for thread titles. Codex also records your ChatGPT plan's **usage limits**, which power its subscription meter.
- **Mission Control** — chats, missions, orchestrations, approvals, Needs Attention, and \`Memory.md\`.
- Login files are never opened: not \`~/.claude/.credentials.json\`, not \`~/.codex/auth.json\`, not the \`.key\` files in \`~/.claude/sessions\`.
- Session history can be gigabytes, so summaries are cached in \`data/sessions-cache.json\` (per machine, safe to delete — it rebuilds). The first visit indexes newest-first for a few seconds per refresh; older sessions fill in over the next refreshes.

**The five pages**
- **Command** — status first: the **Health** panel, then running now, waiting on you, done today, memories saved today; Needs you, Live now, and subscription meters.

**Health** (top of Command) — checks the things that make Mission Control quietly stop working, every 10 minutes on every machine:
- **Startup files** — server.cmd, watchdog.ps1 and the other files that start, restart and update Daedalus. Every 5 minutes each machine asks git whether any of them is missing and puts it back from git (nothing else is touched, and nothing waits on you). You get one Telegram message when that happens, and Health says so for a day, because something removed it: usually antivirus quarantine. Look in Windows Security → Protection history and your antivirus's history (Norton: Security → History → Quarantine), restore the file there and exclude the Daedalus folder. A file that disappears 3 times in a day is left missing and the check fails, so the antivirus can be dealt with rather than fought. Without these files a machine doesn't come back after a restart or power cut (Legion7, 21 December).
- **llama.cpp** — the server that runs Qwen 4 on a machine where it's switched on (Fleet → Setup → Local AI). If it stops by itself, Daedalus starts it again within about 4 minutes and the llama.cpp line in Health says when. It tries 3 times in an hour at most; after that the line says it keeps stopping, and switching it off and on in Fleet → Setup starts it again. Switching it off, installing it or adding a model stop it on purpose, and Daedalus leaves it alone then.
- **Claude Code CLI login** (claude auth status) — the CLI's own login, separate from the desktop app's. When it's signed out, agents, missions, scheduled jobs, Board and Group with AI all fail. Fix: run claude in a terminal and type /login.
- **Subscriptions, not API tokens** — agent CLIs (Claude Code, Codex, and any command agent) run on the login they were signed in with. Provider API keys in the environment or in .env.local (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, GOOGLE_API_KEY, MOONSHOT_API_KEY, KIMI_API_KEY…) are **never passed to them**, so a key you added for Studio images or voice can't silently switch Claude or Codex to per-token billing. This check says which keys are being held back, warns if Claude or Codex is signed in with an API key instead of a subscription, and lists the agents you added by API key (those are billed by their provider). Only \`MC_ALLOW_API_KEYS=1\` in .env.local lets keys through, for a machine that really must run a CLI on one.
- **Hermes sign-in** — installed is not signed in. Hermes signs in to a provider of its own (Nous Portal, or a plan chosen in \`hermes model\`), and a signed-out Hermes looks fine until a run fails with "No access token found". This asks Hermes itself (\`hermes auth status\`) and tells you which command signs it back in.
- **Codex CLI login** (codex login status), **Scheduled jobs** (last run failed — the reason is now saved, not just "mission failed"; on a machine that isn't master these are shown as history), **Scheduler** (jobs overdue), **Obsidian vault**, **companion daemons** (Hermes, Ollama), **Watchdog** task, **Machine group** (offline machines, no master), **Free disk space**, **Memory**, **Claude sessions** (more open Claude sessions than the machine carries comfortably, naming the ones idle for over 2 hours) and **Fleet pause**.
- **Memory** — on Windows this is the *commit charge* (RAM plus page file), because that is how Windows actually runs out: it refuses memory at 100% even with RAM free, and Mission Control, Ollama and agent runs crash. Amber at 85%, rose at 93%, with the biggest users named (python and node show the script they run, e.g. *wgp.py ×2 7.7 GB* is WanGP's MCP server, which every Claude session that loads your MCP servers starts). Sampled every minute; Health re-runs at once when memory crosses a line.
- **Fleet pause** — amber while the fleet is paused (see below), so a forgotten pause is never invisible.
- All clear collapses to one line; problems open the panel with the fix and what stops working meanwhile. **Re-check** runs it now; **All checks** shows the passing ones too. Each check gets 90 seconds: on a machine too busy to finish one, that line keeps its last answer (and says so) and the rest still arrives. When a run took over a minute it says how long, and hovering over *checked ... ago* names the slowest checks. The fleet list behind most checks is read once and shared for a few seconds, so a busy machine no longer reads the vault once per check. Checks that start another program (the firewall rule, the watchdog task, Hermes's sign-in) reuse a good answer for a while between background runs; **Re-check** always asks again.
- **Machines** — each machine publishes its report to the vault (Agentic OS/Cluster/health), so you see the whole group's health from any machine. A machine shows "no report" until it runs this version.
- **Telegram alerts** (off by default) — one message when a check starts failing and one when it recovers, never repeats. Turning it on reports anything already failing once. Results live in data/health.json.
- **Timeline** — every action from every tool in one stream, filterable by tool, machine, project and **Started in** (Desktop app, Terminal, IDE, or Background — headless claude -p / codex exec runs, which is where Mission Control's own agents and schedules show up), with search. Session rows on Command, Timeline and Projects carry the same tag.
- **Projects** — the brain by project: every session in it from any tool (Claude Code, Codex and Hermes), with created / last changed / last opened times, memories that mention it, and a vault search scoped to it. You can work from it, not just read it:
  - **Click a session** to open it. You get the **complete thread**: every message and reply, plus every tool call (commands, file reads and edits, searches) as a collapsible row with its input and result. The newest 600 entries load first; **Load all** fetches the rest. While the session is open somewhere it refreshes every 10 seconds. Long outputs are clipped and likely secrets are redacted.
  - **Reply** — the box under the thread continues the real session with your subscription (claude -p --resume, codex exec resume, or hermes chat --resume), in the session's own folder. The reply is saved in the session itself, so the Claude app, the terminal, the Codex app or Hermes shows it too. **Hermes is different in one way:** it can't stop and ask, so a run started from here never gets Hermes's terminal, browser, desktop, scheduling or sub-agent tools at all. *Answer only* gives it the web and its memory; *Can edit files* adds file access and its skills. To let Hermes run commands, open the session in a terminal. **Answer only** (default) lets it read and answer, but refuses anything that needs approval; **Can edit files** allows file edits (commands still need approval). A Claude session that is open right now is continued **as a new branch** (--fork-session), so the two can't collide; you can also choose that for any session. Ctrl+Enter sends.
  - **Open in terminal** (resumes it interactively — Windows Terminal or Terminal on a Mac), **Open folder**, **VS Code**, **Copy resume command** (for running it on another machine), **Move to project…**, **Hide** (nothing is deleted; "show hidden" brings them back).
  - Project buttons: **+ New session** starts a Claude Code, Codex or Hermes session in the project's folder; **Terminal**, **Open folder** and **VS Code** open it on this machine.
  - **Sessions on your other machines** — you see the conversation they share (messages only). To also load their full thread, reply to them, or start sessions in their folders, THAT machine's **Replies from my other machines** setting (Fleet → Sharing across machines) has to allow it: **Answers only**, **Answers + file edits**, or **Off**. It is **on by default at Answers only**, so a machine that joins the group can be worked from the others straight away; a machine where you ever saved this setting keeps what you saved. Requests travel through the vault (Agentic OS/Cluster/requests/<machine>/), so anything that can write to your vault could use it — which is why the default lets a request read and answer but never do anything that needs approval, and why file edits stay a choice you make per machine. The machine only acts on sessions and folders it really has, uses the session's real folder (never one named in the request), and never grants more than its setting. Results come back through OneDrive, usually within a minute or two; unanswered requests expire after 30 minutes.
  - Runs started here are listed in data/session-jobs.json (at most 2 run at once per machine, 20-minute limit each).

**Sharing across machines** (needs the machine group on, Settings → Machines) — every 5 minutes each machine shares through the vault, so every Mission Control shows the whole group. No ports or server: it rides the same OneDrive sync as the vault.
- **Session summaries** (always, while the group is on) — titles, projects, folders, times, tokens, status and launch point of every Claude Code, Codex and Hermes session, plus subscription meters → Agentic OS/Cluster/sessions/<machine>.json. Timeline, Projects, Fleet and the Machine filter then cover all machines; Fleet's cells fill in with each machine's sessions and meters.
- **Conversations** (on by default, per machine) — your messages and the replies, without tool calls or tool output, with likely secrets (API keys, tokens, private keys, passwords) redacted → Agentic OS/Sessions/<machine>/<date> <title> <id>.md. They're ordinary vault notes: readable in Obsidian, found by vault search, usable as agent context. The **Read** button on a Fleet session row (and a session from another machine on Projects) opens one — live from this machine, or from the note another machine shared. Mission Control's own background runs are skipped (their results are already in the vault).
- **Tool memory** (on by default, per machine) — read-only copies of Claude Code's CLAUDE.md and per-project memory and Codex's AGENTS.md / memories → Agentic OS/Tool Memory/<machine>/. Originals are never changed.
- Already shared by the vault itself: Memory.md, your profile, journal, goals and Mission Control chat logs.
- Turn conversations or tool memory off per machine on Fleet → Sharing across machines; **Share now** runs a pass immediately. Health shows when this machine last shared and which machines it receives from. A machine running an older Mission Control shows dashed cells until you run update.cmd there.
- Renames and Group with AI on any machine apply to every session it can see, including other machines' sessions (stored in that machine's data/session-names.json).

**How sessions and projects get their names**
- **Session titles**, best first: your rename here → a rename in the Claude desktop app or /rename → Mission Control job name ("Chief of Staff · Nov 4") → Codex thread name → AI name → the auto-title → the first prompt.
- **Projects**, best first: your rename → the folder the session was started in, if it's a real project → the project folder holding most of the files the session read or edited (the outermost folder with .git / package.json / CLAUDE.md, so a monorepo's apps/web counts as the monorepo) → **Mission Control jobs** for scheduled runs → **Group with AI** → **Unsorted**. Home folders, Documents, desktop-app scratch folders and Codex Desktop's dated chat folders are never used as project names.
- **Group with AI** (Projects page) — one short Claude Haiku run on your subscription that puts Unsorted sessions into named projects and renames sessions whose title is really a pasted prompt. It never changes a name you set. Needs the Claude Code CLI signed in on this machine (run claude in a terminal, then /login).
- **Rename** — the ✎ next to a project or session name. Saving an empty name goes back to the automatic one. Renames and AI names live in data/session-names.json.
- **Sorting** — the Sort menu on Timeline, the project list, a project's sessions, Fleet's session list and Command's Live now: last changed, created, last opened, title, project, prompts, tokens or status (lists differ slightly). The arrow flips the order; "reset" goes back to the default. Time sorts keep Timeline's day headings; other sorts show one flat list. Your choice is remembered per list in this browser. Unsorted always stays at the bottom of the project list.
- **Times** — created = first message, last changed = last activity in the session file, last opened = when you last had it open in the Claude desktop app (only the desktop app records this).
- **Fleet** — machines × subscriptions. This machine's cells are live; other machines in the machine group show their heartbeat until session summaries are shared through the vault.
- **Board** — give the fleet a goal; the manager (Claude) splits it into subtasks, workers run them (Auto router or pinned agents), the reviewer (Claude) passes them or sends them back. Same engine as the Orchestrator on Tasks.

**Subscription meters** — ChatGPT/Codex shows real % used, window and reset time. Claude Code doesn't write its limits to disk, so its meter shows tokens used in the last 5 hours / 7 days instead. Kimi shows "not set up" until its CLI is installed.`,
  },
  {
    id: "fleet-control",
    title: "Run every machine's sessions from here — live view, alerts, LAN link",
    keywords: "team teammates roles hand off handoff channel mention fallback backup provider limit reached carry conversation acp agent client protocol gemini kimi goose qwen opencode send when free queue hold message wait live sessions stuck looping stop session needs you waiting permission alerts hook notification telegram browser notification long run finished lan off-lan network firewall 3101 peer direct onedrive fallback hand off move session another machine bring here run somewhere dispatch pick machine search all sessions saved filters bulk select hide move daily summary load cpu memory commit gpu ram crash pause fleet pause hold schedules resume setup mcp server plugin skills turn off disable wangp cli versions drift claude.md versions update all machines upgrade latest version github behind rollback self-update",
    body: `Everything below works across your machines. Machines on the same local network talk to each other **directly** (seconds); the rest go through OneDrive (1-2 minutes).

**Versions — update every machine from here** (Fleet → Versions)
- **One release a day**: changes are built and tested on a branch and released to every machine at most once a day, and only when every test passes (a repair of that day's release is the one exception). Versions says when the last release was and whether the next one waits until tomorrow.
- **Schedules wait for an update**: while a machine is updating itself, its schedules and standing agents' timed runs wait and then run as soon as the new version is up, a few minutes late, instead of failing halfway through.
- One row per machine: the version it is running (the commit it was built from, with its date), and how that compares with GitHub: *up to date*, *N commits behind*, or *local commits not on GitHub* (a machine where code was changed by hand, which is left for you to update yourself so nothing is lost). **Check GitHub** looks again now; otherwise it looks every 30 minutes.
- **Update** on a row (this machine included) asks that machine to update itself. It waits until nothing Mission Control started is running there (session runs, missions, orchestrations, project-run steps, agent processes) and starts nothing new while it waits; the row shows what it is waiting for. Then it gets the latest code from its own GitHub branch, installs packages if they changed, builds, and restarts through the watchdog, usually in 2-4 minutes. **Update all N behind** does every machine that is behind, in two steps: the biggest machine that is behind goes first, and the others are sent the update only once it is running the new version. If its update fails, the others keep the version they have and the panel says why, with **Send to the rest anyway** and **Cancel**. A machine left with an incomplete build by an update that didn't finish shows that in red; it updates itself after 10 minutes.
- **Stop update** appears under a machine whose update is building (or waiting for a build from another machine) and runs this version or later. It stops that update there and then: the machine keeps running the version it had, and if its build folder was left part-written it repairs itself with a new update. Getting the code, installing packages and restarting can't be stopped half-way, so the button shows only while it builds. Machines with under 24 GB of memory build with webpack, which needs about 2.6 GB, instead of Turbopack, which needs about 20 GB, and a smaller machine's own build is stopped at 45 minutes so it can take the build from a bigger one.
- **A machine that is switched off** shows *offline* and when it was last heard from. If it is behind, its button reads **Update when it's back on**: press it and the machine is updated by itself the next time it is on, with nothing more to do (the row says so, with **Cancel**; it waits up to 30 days, and tries again if that update fails). **Update all** includes machines that are off in the same way.
- **A machine that is on but too busy to answer** (or on Wi-Fi that keeps dropping): when an update can't reach it in time and has to go through the vault, the machine is also noted as owed an update, the same way. It starts the update itself as soon as it sees the note, and the update is sent again until it lands, so it isn't lost when the request runs out after 30 minutes. The row shows the wait, with **Cancel**.
- **Document-only changes don't count as behind.** When the only newer changes on GitHub are documents (the changes write-up), the row reads *up to date (1 newer document-only change on GitHub)* and nothing needs installing.
- **Local changes are named.** A machine whose copy of the app was changed by hand shows *local changes:* and the files, so you can see what differs without going to it (after that machine's next update or build).
- **If the new version doesn't build**, the machine goes back to the version it had, rebuilds that and keeps running it; the row says so in rose. Its full output is data\\update.log on that machine.
- An update request carries no code and no commands: it can only make a machine install what is already on its own GitHub branch. Each machine decides for itself with **Updates from my other machines** (on by default; it also needs *Replies from my other machines* to be on).
- A machine on a version from before this feature shows *older — run update.cmd there once*. Double-click update.cmd in its Mission Control folder one time; from then on it can be updated from here. (Macs update through update.sh the same way, without the automatic going back.)

**Setup — every machine's AI tools side by side** (Fleet → Setup)
- **Which model Hermes runs, everywhere:** the first line, **Hermes runs**, groups your machines by the model Hermes itself is set to. Each machine's **Hermes** line shows that model and its provider, then each of its Bots. Amber means no model or no provider is picked there, which is how Hermes is left after signing out: run \`hermes portal\` on that machine (Health gives the full command). A change you make on a machine shows here within a few minutes. To change the model, use that machine's Hermes page or its own command.
- Per machine: the versions of Claude Code, Codex, Hermes, Gemini, Ollama, Node and Git (amber = older than the newest in the fleet); its **MCP servers** (your own, ones that come with a plugin, and Mission Control's own); its **plugins**; how many **skills** it has, which skills the others have that it lacks, and which only it has; its Claude Code hooks; and whether its CLAUDE.md differs from most machines.
- **Turn an MCP server or a plugin off or on** by clicking it, then confirming. One of your own MCP servers is turned off with Claude Code's own command (claude mcp remove) after its settings are saved on that machine (data/mcp-parked.json), so turning it back on restores it exactly. A server that comes with a plugin is turned off with its plugin (claude plugin disable), which also turns off the plugin's skills. New Claude sessions get the change; sessions already open keep what they started with until they end. This is the way to stop WanGP's MCP servers (about 3.9 GB each, two on a machine with the local-media plugin) loading into every Claude session while you're not making video.
- On this machine changes apply at once. On another machine they need that machine's *Replies from my other machines* set to **Answers + file edits**, because they change its configuration; otherwise its card is view-only.
- **Copy a skill** to a machine that lacks it: its card lists the skills the others have as amber **+ name** chips; click one and confirm. It comes from this machine when this machine has it, otherwise from the first machine that does (fetched directly over the LAN). A **≠ name** chip on another machine's card means its copy of that skill isn't the same as this machine's; clicking it replaces theirs with this machine's copy, and theirs is kept in ~/.claude/skills-replaced there (outside the skills folder, so Claude doesn't load it). Only your own skills (~/.claude/skills) are copied; plugin skills come with their plugin. A skill can carry scripts Claude may run, so the receiving machine must allow **Answers + file edits**, and you should copy only skills you trust. Limits: 400 files, 8 MB; .git, node_modules and Python caches are left out; links are never followed. A copy is checked on arrival (no paths outside the skill folder) and moved into place in one step.
- **Local AI** — the models in each machine's Ollama, with their size on disk, so you can see which machines have a given local model (inkling-2-mini, say). "Ollama not running" can also mean an older version. **+ Add a model** downloads one from Ollama's library (type its name, e.g. qwen4 or gpt-oss:20b) on that machine and adds it as an agent; the row shows how far the download has got, and the result says whether the model fits the machine's graphics card or will run partly on the processor (slower). A big model takes a while: Qwen 4 is about 36 GB. A model that needs a newer Ollama says so: click the **Ollama** chip under tools to update Ollama there first (its own installer, through Windows' package manager; models are kept). Click a model to **test** it: it is asked one short question on that machine, and Recent changes shows the answer, how long it took and how fast it was (tokens a second). A model that wasn't loaded takes a while to load and is unloaded again afterwards so it doesn't hold the memory. From the same click you can **keep it loaded** on that machine, so it answers without waiting for it to load; the chip then says "kept loaded". Daedalus also watches memory: when a machine gets nearly full (92%), it unloads the biggest local model nobody is using, and Health → Memory says so. A kept model is unloaded too if it comes to that, and loaded again 2 hours later. Another machine accepts either only if it allows changes from your other machines.
- **llama.cpp** — a second local engine, for Unsloth's versions of Qwen 4 35B-A3B. **+ Install llama.cpp** installs it on that machine through Windows' package manager (ggml-org's official build; no administrator prompt; click its version later to update it). **+ Qwen 4** picks a size (the one that suits the machine's memory is marked suggested; sizes too big for it can't be picked) and downloads it: tens of GB, so it can take hours, and the row shows how far it has got. It is then served on that machine at 127.0.0.1:9931 for Hermes, Pi and Daedalus together: it loads when something asks for it and unloads after 15 minutes idle, so the memory is free the rest of the time. It runs text only with a 64k context (Hermes needs at least that), and on a 24 GB graphics card part of the model stays on the processor so Windows' memory commit keeps room (tuned on Area51: about 685 tokens a second reading a prompt, 43 writing). Click the Qwen 4 chip to **test** it: one question with a tool on offer, answered with its speed and whether it made the tool call (agents need that). **Hermes · qwen** (where Hermes is installed) makes a Hermes Bot named qwen that runs on it: pick \"Hermes · qwen\" wherever you choose a tool. **+ Install Pi** installs Pi, a lean coding agent, from npm (its official package, about 25 MB): pick **Pi (Qwen 4)** as the tool in the Hub, Sessions or an agent and it works in the project on that machine's Qwen 4, for free. Answer only lets it read; edit files lets it change files; run commands also lets it run commands, only where the machine allows commands (Pi has no safety check of its own). If memory gets nearly full while the model is idle, Daedalus unloads it (it loads again when next asked). **Stop server** / **Start server** switch it off and on there; the model stays downloaded.
- Each machine shares its setup every 15 minutes (**Re-read this machine** does it now), as names and versions only: never an MCP server's settings, arguments or keys. A machine on an older version isn't listed until it is updated.

**Accounts — usage per login, not per machine** (Fleet → Accounts)
- The same Claude or ChatGPT login on several machines shares ONE set of limits, but each machine only sees its own sessions. Accounts adds them up: one row per login, with the tokens used on every machine in the last 5 hours and 7 days, and which machines use it.
- **The limit**: for ChatGPT/Codex, the newest usage figure any machine has seen (Codex records it in its session files), the window it belongs to and when it resets, plus *at this pace it fills in …* when the current rate would use it up before the reset. Claude Code doesn't record how much of its limit is used, but it does record the moment you hit it ("You've hit your session limit · resets 6:10pm"), so a Claude row turns rose with the reset time as soon as any machine on that login hits the limit.
- **Limited on one machine = limited on all of them.** Run somewhere and project runs treat every machine on that login as limited until the reset, and rank by the newest usage figure seen anywhere, so work isn't sent to another machine on the same exhausted account.
- How logins are matched: each machine shares a short fingerprint of its account id (a one-way hash; never the email, never a token). A machine on an older version reports none and shows as "this machine only" until it is updated.

**Remote actions — the log of what machines asked each other to do** (Fleet → Remote actions)
- Every request one machine makes of another is recorded on both ends: replies, new sessions, Stops, moving sessions, permission answers, updates, setup changes and skill copies, with where it came from, how it travelled (LAN or vault), whether it could edit files, and whether it was carried out, refused (and why) or ended with an error. Opening or reading a conversation isn't recorded.
- Each machine keeps its log in data/remote-actions.jsonl and shares its newest 300 entries in the vault (Agentic OS/Cluster/actions/) whenever something new was logged, at most every 10 minutes. This machine's own log is shown live.
- **Flagged** (rose): a request a machine carried out that names a sender whose own log shows no such request. Requests can travel through the vault's Cluster/requests folder, which anything syncing the vault could write to, so a flag means a request that machine never sent. It is only judged when the sender's log is recent and reaches back that far, so a machine on an older version (no log) or a slow sync raises no false alarm. Filters: **all**, **refused**, **flagged**.

**Network — LAN and Off-LAN** (Fleet → Network)
- Each Mission Control runs a small listener on **port 3101** that only answers other Mission Controls (they share a key kept in the vault, Agentic OS/Cluster/peer-key.txt). The app itself stays on 127.0.0.1:3000, unreachable from the network.
- Per machine choose **LAN** (direct, falls back to OneDrive when it can't be reached), **Off-LAN** (OneDrive only — a laptop away from home) or **Auto** (same as LAN). Machines report their own LAN addresses; you can also set a fixed address. The setting is shared by all machines.
- **What the status means.** Green *LAN ✓* = direct. Violet *other network → via OneDrive* = the machine is online but its address is not on this PC's network (typically it is plugged into a different router — for example the internet provider's own box rather than your main Wi-Fi — a guest network, or another building); everything works, 1-2 minutes slower; connect it to the same network to make it direct. Under each machine, **OneDrive: last heard from it N s ago** is when its latest heartbeat arrived here through OneDrive (it writes one every 30 s), so a small number proves that direction works. **Test OneDrive** checks both directions: it leaves a tiny test request in that machine's folder in the vault and shows "✓ round trip through OneDrive in …" when the answer syncs back (usually 1-4 minutes). Nothing is run on the other machine. A machine on older code answers "unknown request", which still proves the round trip. Amber = worth a look: *offline* (no heartbeat lately) or *LAN not answering* while on the same network (usually the firewall on that machine, or Mission Control not running there).
- Windows: the installer allows TCP 3101 in Windows Firewall on private/work networks (Windows asks for permission once — click Yes; on an existing install run the installer → Update, or Modify → Auto-start). Health shows **LAN link**: whether the listener is up, the firewall rule exists, and which machines answer.

**Command → Needs you, from every machine** (session alerts)
- A tiny hook (scripts/mc-hook.mjs) in Claude Code's settings tells Mission Control when a session **waits for you** (a permission prompt or a question), **finishes a turn**, or closes. Mission Control installs it on every machine and keeps your own hooks (Fleet → Session alerts → "Install the hook on every machine"; turn it off to remove it everywhere). Codex reports finished turns too, unless Codex already uses its notify setting for something else (the Codex app does on some machines). A settings file saved by Windows PowerShell (it starts with an invisible marker) is read normally; one that isn't valid JSON is left alone, and Health says so as a warning until you correct it.
- Needs you lists waiting sessions (until they move on, you dismiss them, or 6 hours pass) and **long runs** that finished (default 5+ minutes, with files changed). Click one to open the session; ✕ dismisses it.
- **Browser notifications** (per computer) and **Telegram** pings (sent by the master for every machine; off by default) are on Fleet → Session alerts.

**Command → Live sessions** — every open session on every machine: its current step ("Running Bash: npm run build"), the latest lines of its reply, how long this turn has run and its tokens. Flags: **Stuck?** (says it's working but nothing changed for 10+ minutes) and **Looping?** (the same tool call failed 3+ times this turn). **Stop** ends a session or a Mission Control run — it asks first when the session is open in the Claude app, a terminal or Codex (Codex app sessions must be stopped in the app).

**Command → Run somewhere** — describe a task, optionally pick a project and the tool; Mission Control ranks the machines (online, accepts work, has the project's folder, subscription not at its limit — counting the whole login, see Accounts — fewest busy sessions; LAN machines and this one preferred) and runs it on your pick. The result appears below and as a normal session in the project. An ACP agent (Gemini CLI, say) can be picked too: only machines that have it switched on qualify.

**Command → Team — named agents with roles that hand work to each other**
- Add a **teammate**: a one-word name (how you @mention it), a role (its instructions), a tool (Claude Code, Codex, Hermes or an ACP agent), a machine, a project folder and what it may do (Answer only / Can edit files, within what that machine allows).
- Write **@Ada fix the Safari sign-in test** in the channel. Ada's first message starts a real session for her, opened with her role and the team list; after that each message is a reply to her session, **held until it is free** (see *Send when free*). Every teammate's session is a normal one on the Projects page.
- **Hand-offs**: a teammate whose reply ends with a line **@Linus: review session.ts** hands that to Linus, whose reply can hand on again. A chain stops after **6 hand-offs** without you (the channel says so; reply to carry on), a teammate can't hand work to itself, and hand-offs are **held while the fleet is paused** (they are work nobody asked for directly). Your own messages always go.
- **Change the provider, keep the agent**: when a teammate's plan hits its limit and another tool takes over (see *When a plan hits its limit*), the teammate moves to the new session, keeping its name and role; the channel says "Ada now uses Codex". A local-model answer isn't saved in a session, so the teammate stays where it was.
- **New session** on a teammate's card starts it fresh (its role is sent again); changing its tool, machine or folder does too. **Clear** empties the channel, not the sessions.
- The channel and team list live on this machine (data/team.json); teammates can work on any machine that accepts requests from this one. Hand-offs are sent by the background tick, every 15 seconds.

**Send when free — a reply that waits for the session**
- A reply starts with **Can edit files** chosen (where that machine allows edits) and **when it's free** ticked; change either before sending.
- **A session that is open in the Claude app takes your reply itself.** With the Claude app panel installed on that machine (Fleet → Setup), a reply you send from here is typed into the open window within a few seconds and answered there, in the one conversation: no new session, no copy, no waiting for the window to close. If it is in the middle of a reply, yours goes in when that ends. What it may do is that window's own permission setting. Without the panel, an open session can only be continued by a second copy, which the open window doesn't see.
- **As a new branch** is off unless you tick it: a reply continues the session itself. Ticked, it goes into a copy and the original stays as it was. If the session is in the middle of a reply the box is ticked for you (two at once would collide); if it is open in an app or terminal but idle, the reply still continues it, and that window shows the reply once reopened.
- Tick **when it's free** under a reply. Instead of going into a new branch now (what a reply to an open session does), the message is held on the machine that has the session until: no earlier message to that session is still running or waiting (they go **in order**), the session is closed in the app or terminal, and its plan isn't at its limit on that machine (it waits for the reset). Then it continues the session itself.
- While it waits, the bubble says what for ("waiting for the session to close", "for Claude's limit to reset (6:10pm)"), with **cancel**. After 24 hours it gives up and says so.
- A machine on an older version can't hold a message, so the box is greyed out for its sessions until it is updated.

**When a plan hits its limit — carry the conversation on** (Fleet → Agents & fallback)
- A reply or a new session that fails because its plan hit its limit (or the provider is overloaded) goes to the **next ready tool** in this machine's order (default: Claude Code → Codex → local model), in the same folder, with **the conversation so far** in its first message: who it is taking over from and why, the history (the newest kept if it has to be shortened, and it says so) and your message. It becomes a normal new session; the bubble says "Claude Code hit its limit, so Codex took over".
- **Ready** means installed, signed in (for Codex: its sign-in file exists; it is never read) and not at its own limit on this machine. Each step shows ready / why not; reorder with ↑ ↓, leave one out with ✕, add Hermes or an ACP agent with **+**. Hermes isn't in the default order because it may run on Nous credit.
- The **local model** only answers: it is never given a task that may edit files, gets a short version of the conversation, writes nothing to the shared memory, and no session holds its answer. With several local models, \`"local": "<model>"\` in data/worker-models.json picks which (inkling-2-mini, say).
- Each machine decides for itself: the fallback runs where the conversation was, with that machine's tools. Project-run workers are left out: runs place their own tasks and already skip a login at its limit.

**ACP agents — Gemini CLI, Kimi CLI, Goose and others as session tools** (Fleet → Agents & fallback)
- Agents that speak the **Agent Client Protocol** can be added per machine: presets for Gemini CLI (\`gemini --acp\`), Kimi CLI, Qwen Code, Goose and OpenCode, or any other with **custom command**. **Test** starts it and opens a session without sending anything, and says what it is, whether it can continue sessions, and, if it isn't signed in, how to sign in. (Verified with Gemini CLI 0.71.1; the other presets' arguments come from their documentation and aren't tested here.)
- Then **New session**, **Run somewhere**, **Team** and the fallback order can use it, and its sessions appear on the Projects page (ACP has no standard way to list an agent's sessions, so Mission Control keeps its own record of the turns it ran, in data/acp-sessions). A reply reopens the agent's own session when the agent can (\`session/load\`); otherwise the conversation is carried into a new one.
- **Install it from a normal PowerShell or Terminal**, not from a terminal inside the Claude desktop app: on Windows that app is packaged, so an \`npm install -g\` run inside it lands in the app's private folder, where only the app can see it. Mission Control looks there as a last resort, but a normal install is cleaner.
- **Sign-in is yours**, in the agent's own terminal (\`gemini\` → Log in with Google). Mission Control never signs an agent in: Gemini, for one, also offers a billed API key, and the rule here is plans, not per-token billing. API keys and Google Cloud project settings are stripped from what the agent is started with.
- **What it may do**: Mission Control answers the agent's permission requests for you. Answer only allows reading, searching and fetching; Can edit files also allows editing and moving files; running commands, deleting and anything it can't classify are always refused, and only ever "allow once" (an "always" answer could be saved in the agent's own settings). Files it reads or writes through Mission Control must be inside the session's folder. The reply lists what was refused. An agent whose own settings approve tools without asking isn't stopped by this, so check its settings.
- Another machine learns only each agent's id and name, never its command, and can't change a machine's list: commands are set on the machine itself.

**Projects**
- **Search every session on every machine** — messages, replies, commands, file names, errors. LAN machines search their full threads; Off-LAN ones their shared conversations.
- **Filters** — open/closed, machine, tool, where it was started; **Save filter** keeps one as a chip ("Open sessions on IdrisLegion7").
- **Select** sessions with their checkboxes to hide, unhide or move them to a project together.
- **Move to another machine…** (a Claude Code session on this machine) / **Bring to this machine…** (one on another machine) — copies the whole conversation into Claude Code there, with folder paths changed to where the project lives on that machine, optionally opens it in a terminal there, and hides the original. The project files aren't copied: the folder must exist there.
- Links like /projects?session=<id> (from alerts and notifications) open that session directly.

**What the other machine must allow** — replies, new sessions, full threads, Stop and moving sessions all need **Replies from my other machines** turned on on the machine that has the session (Fleet → Sharing): **Answers only** or **Answers + file edits**. Each machine only acts on its own sessions and folders and never grants more than its setting.

**Load per machine** (Fleet grid, under each machine's name) — CPU, memory and GPU, sampled every minute and carried in the heartbeat, so every machine sees every other's. Memory turns amber at 85% and rose at 93% (the commit charge on Windows; hover for RAM, commit, GPU memory and the biggest processes). Run work and **Run somewhere** use it: a machine whose memory is nearly full gets nothing new from another machine, and fuller machines rank lower. A machine on an older version shows no load until it is updated.

**Fleet pause** (Command → Fleet pause; a banner on every page while it lasts) — holds the autonomous work of EVERY machine for 1 hour, 4 hours or until you resume: no schedules, watchers, approved missions, pipeline builds, bridge work or profile refresh start, project runs don't advance, and queued run work waits. What is already running finishes; chats, replies, Run somewhere and missions you start yourself still run; updates (Versions) still run, so *pause → update all → resume* works. It is a file in the vault (Agentic OS/Cluster/pause.json), so every machine sees it within a minute or two and any machine can resume it. Health shows it in amber everywhere while it lasts.

**Daily summary** — each morning the master writes what every machine did yesterday to Agentic OS/Daily Summaries/<date> Machines.md (sessions per machine, projects, long runs, times sessions waited on you, runs started here). Preview it on Fleet → Session alerts; Telegram copy optional.`,
  },
  {
    id: "remote-control",
    title: "Remote Control: Live Sessions, Permission Prompts & Phone Access",
    keywords: "remote control live stream streaming watch session real time permission prompt approve allow deny always allow hook PermissionRequest phone mobile pin tailscale lan 3101 sign in drawer menu",
    body: `Manage Claude Code sessions on any machine as they run - from any machine on the LAN, or your phone.

**Watch live**
- A reply or new session started from Mission Control streams while it runs: the reply bubble shows each step (\`$ npm test\`, \`Edit page.tsx\`, searches) and the text Claude has written so far, updated about every second - on this machine or another one over the LAN.
- Open any session (Projects): if it's still running, the thread refreshes every few seconds ("● live"). Sessions on another machine are read straight over the LAN when it's reachable ("live from <machine> over the LAN"); otherwise use *Load full thread* (through OneDrive).

**Answer permission prompts from the app** (Fleet → Session alerts → *Permission prompts from the app*, shared by every machine)
- When Claude Code wants permission (run a command, edit a file…), a card pops up on every page of every machine's app: **Allow**, **Always allow** (adds Claude Code's suggested rule so it stops asking for that), or **Deny** - with a countdown and the full details.
- *Off* - answer at the machine; the app's own runs can't ask (anything needing permission is denied).
- *Mission Control's own runs* (default) - replies and new sessions started from the app wait up to 10 minutes for your answer. Terminal sessions answer in the terminal as usual.
- *All sessions, terminals too* - a terminal session waits the chosen time (15 s - 10 min) for your answer from the app, then shows its normal prompt. While it waits, the prompt isn't shown at the machine.
- Answering a session on another machine needs that machine's *Replies from my other machines* on (Fleet → Sharing). Optional Telegram ping when a prompt is waiting.
- **Sign in again** cards (rule 200): Claude Code's own sign-in on a machine (the command line's, not the Claude app's) runs out after a while and isn't renewed, and from then on every task sent there fails. Each machine's Health notices (signed out, or "says signed in but its tasks fail to sign in") and the Board, Inbox and your phone get **Sign in to Claude again on <machine>**, with the account it had and the exact command to run there. The networks you manage are asked every 15 minutes, so their machines' cards reach your own Inbox too (yours only, not your assistants'). If PowerShell says it doesn't know claude, the card gives the full-path command.
- **Bypass permissions** (same panel, per machine, off by default): *Daedalus's own runs answer themselves* allows the app's runs' requests at once; *Every session answers itself* does it for terminal sessions sent to the app too. What a run may do is still what it was started with (answer only stays answer only). Deleting a drive or home folder, formatting, force-pushing, hard resets, deleting registry keys and shutting down always ask. Another machine can be switched from here only when it allows changes from your other machines (logged on both); never from the web front.
- How: Claude Code's PermissionRequest hook (installed with the alert hook, \`~/.claude/settings.json\`). If Mission Control isn't running, the hook steps aside at once.

**Phone access** (Settings → Phone access, per machine, off by default)
- Set a PIN (6+ characters), turn it on, and open the address it shows on your phone - e.g. \`http://192.168.4.28:3101/\` - on the same Wi-Fi/LAN. Sign in with the PIN; "Add to Home Screen" gives it an icon. On a phone the menu is a ☰ drawer.
- It uses the LAN link's port 3101 (already allowed in the firewall), so nothing new is opened. Every page works: sessions, live threads, replies, permission cards.
- Safety: sign-ins last 30 days in an HttpOnly cookie (only a hash is stored); five wrong PINs lock that address out for 15 minutes; a new PIN or *Sign out all devices* signs every phone out; turning it off answers "phone access is off".
- Away from home: install Tailscale on the computer and the phone and open \`http://<the computer's Tailscale IP>:3101/\` - no ports opened to the internet. (If Windows treats the Tailscale network as Public, allow port 3101 for it.)

**Compared with Claude's own Remote Control**: Remote Control attaches to one running terminal session (live typing, interrupt). Mission Control covers the whole fleet - every machine's sessions, live progress, permission prompts, replies, moving sessions - but a reply from here is a new turn in the session (\`claude --resume\`), not a keystroke into an open terminal. If a session is open in a terminal, reply with *Fork* or wait until it's idle.`,
  },
  {
    id: "agents",
    title: "The Agent Fleet",
    keywords: "agents fleet status orb online offline claude openclaw hermes deepseek llm sidebar",
    body: `Every agent gets its own chat page in the sidebar. Status orbs: **green** ready · **amber** working · **red** offline.

| Agent | Engine | Notes |
| --- | --- | --- |
| **Claude** | Claude Code CLI | The operator — full tools, file access, MCP servers, permission modes |
| **OpenClaw** | Gateway on this PC | Also lives on your Telegram (same brain, shared session memory) |
| **Hermes** | Nous Research agent | One-shot per message (no cross-message memory of its own) |
| **API LLMs** | Any OpenAI-compatible API | DeepSeek, Kimi, Grok, Gemini… added in Settings |
| **Auto** | Virtual router | Picks the best real agent per task (see Smart Routing) |

Every agent page has an **Activity Log** panel showing that agent's recent events. Agents that look offline right after a PC boot recover automatically within a minute (slow cold starts are re-probed).`,
  },
  {
    id: "claude",
    title: "Claude & Permission Modes",
    keywords: "claude bridge cli permission mode safe plan auto-edit full access bypass session resume model picker cost",
    body: `The Claude page pipes messages into the local \`claude\` CLI with live streaming — tool activity, session continuity, and real dollar costs per run.

**Permission modes** (toolbar above the composer) are the autonomy slider:
- **Safe** — tools that need approval are declined (default)
- **Plan** — read-only planning mode
- **Auto-Edit** — file edits auto-approved
- **Full Access** — every tool auto-approved. *Trusted prompts only — this can run commands on your PC.*

The **model picker** chooses Sonnet / Opus / Haiku per conversation. Sessions resume automatically across messages; the trash icon starts a fresh session. Each run's cost, tokens, and duration feed the Session Telemetry dials and the Analytics ledger.`,
  },
  {
    id: "telegram",
    title: "OpenClaw & Telegram",
    keywords: "telegram bot phone IdrisGV75_bot pairing approve reject remote message gateway",
    body: `OpenClaw's gateway connects to your Telegram bot (**@IdrisGV75_bot**). The dashboard's OpenClaw page and your Telegram chat share the same session — context carries across.

**From your phone you can:**
- Chat with OpenClaw normally
- **Answer approval requests** — when an agent requests a mission, you get a 🚦 notification; reply \`approve <id>\` or \`reject <id>\` and OpenClaw executes your decision against the local API
- Receive scheduled mission results and watcher alerts

The gateway runs as a Windows Scheduled Task (starts on boot). If the bot goes silent, check \`openclaw gateway status\` in a terminal. Note: only **dashboard** conversations are logged to the vault — Telegram-side chats live in OpenClaw's own memory.

**Sending and receiving are separate — this matters in a machine group.** Schedules, watchers and nudges run *only on the cluster master*, so the master is the machine that has to SEND. Set the bot token once in **Settings → This network → Telegram** (stored in the vault, so every machine that can become master has it — or per machine as \`TELEGRAM_BOT_TOKEN\` in \`.env.local\`) and it posts to the Bot API directly — no OpenClaw needed there, and no clash with the gateway (the single-consumer limit applies to polling, not sending). Without the token on a master that lacks OpenClaw, notifications fail *silently*: the send returns false and the run is still marked successful.

RECEIVING (answering approvals from your phone) needs the gateway, and **only one machine may poll the bot** — two conflict, Telegram 409s the loser. But the gateway no longer has to be the master: approvals live in the **shared vault** (\`Agentic OS/Approvals.json\`), so it can action an approval raised on any machine, and the master launches the resulting mission. Keep the gateway on whichever machine is most reliably on — that's usually the desktop, not the fastest laptop.`,
  },
  {
    id: "api-llms",
    title: "Adding LLMs (Kimi, Grok, Gemini…)",
    keywords: "add llm api key provider preset openrouter deepseek kimi moonshot kimi-for-coding coding plan subscription quota glm glm-5.2 z.ai zai zhipu coding endpoint grok gemini sakana fugu ultra cyber custom settings insufficient balance 402 401",
    body: `Settings → **LLM Connections** → pick a provider preset (OpenRouter, DeepSeek, Kimi, GLM, Grok, Gemini, Sakana Fugu, or Custom for any OpenAI-compatible endpoint), paste your API key, choose an accent color. The agent appears in the sidebar instantly.

- Keys are stored **server-side only** in \`data/registry.json\` (git-ignored, never sent to the browser).
- **To edit an agent**: click the pencil icon on its row in Settings → LLM Connections — every field is editable in place (name, provider, base URL, model, API key, system prompt, accent). Leave the key blank to keep the current one; tick **remove key** when switching to a keyless localhost endpoint. Switching accounts = paste the new key (and base URL if the provider changed).
- Error cheat-sheet: **401** = bad key · **402** = valid key, no credit (DeepSeek is prepaid — top up at platform.deepseek.com) · **429** = rate limit.
- **Gemini** has a free tier: aistudio.google.com, no card required.
- **Kimi — two different products, don't mix them up.** *Kimi for Coding (subscription)* is the flat-rate plan: base URL \`https://api.kimi.com/coding/v1\`, model \`kimi-for-coding\`, key from the **Kimi Code console**. It bills against a quota that refreshes weekly, **not** per token, so Auto treats it as the cheapest agent available (cost rank 1) — it's already paid for. *Kimi (Moonshot)* is the separate pay-per-token API at \`api.moonshot.ai\` with a key from platform.moonshot.ai. Different console, different key, different billing. The consumer **Kimi chat/assistant** subscription has no API at all and can't be connected to anything. ⚠ If you ever wire Kimi through **Hermes** instead, note its built-in \`kimi-coding\` provider hardcodes the *metered* \`api.moonshot.ai/v1\` base URL — you must override \`base_url\` to the coding endpoint or it silently bills per token.
- **GLM (Z.ai) — same trap, same shape.** Z.ai has **two OpenAI-compatible endpoints and they are NOT interchangeable**. *GLM Coding Plan (subscription)* = \`https://api.z.ai/api/coding/paas/v4\`, model \`glm-5.4\`, key from the **Coding Plan console** — flat monthly fee, so Auto ranks it cheapest (rank 1). *GLM (Z.ai) — pay per token* = \`https://api.z.ai/api/paas/v4\`, billed ~$1.40/$4.40 per M. Pointing a Coding Plan key at the general endpoint does **not** quietly bill you — it fails closed with **\`429 code 1113 "Insufficient balance or no resource package"\`**, because the Coding Plan doesn't fund the metered endpoint at all. If you see that error it's the wrong base URL, not a bad key: the same key works the moment you switch to \`/api/coding/paas/v4\`. The plan is **credit based, not unlimited** (per 5 hours / per week: Lite 2,000 / 10,000, Pro 12,000 / 60,000, Max 28,000 / 140,000; half price off-peak) — a great default agent, a poor bulk worker. The same key also runs the **GLM (Claude Code)** engine on that machine (see Hub, Board, Agents). ⚠ Hermes's built-in \`zai\` provider also hardcodes the metered \`/api/paas/v4\`, so wire the subscription here in Settings rather than in Hermes.
- **Sakana Fugu** — key from console.sakana.ai, models \`fugu\` · \`fugu-ultra\` · \`fugu-cyber\`. Fugu is an *orchestrator*: one request fans out to several frontier models, verifies, and synthesises one answer. Sakana says it does **not** stack fees for that — "you pay a single rate based on the top tier model involved". Even so, at $5/M in and $30/M out Fugu Ultra is the **priciest agent in this fleet** (above Claude Opus 4.8's $25 out, ~10× GLM 5.2), so Auto is told as much (cost rank 10, above Claude) and won't reach for it to save money. A console.sakana.ai **subscription is not confirmed to cover API-key usage** — their pricing page lists "Pay as you go" and "Subscription" as separate things, so check the console before assuming your plan makes this flat-rate.
- **Ollama (local models)**: install from ollama.com, \`ollama pull gpt-oss:20b\` (14 GB; wants a GPU with 16 GB+ of memory — on a smaller machine pull a small model such as \`llama3.2\` instead and expect much less of it), then add a Custom LLM with Base URL \`http://localhost:11434/v1\`, model = the model you pulled, and **no API key** (localhost endpoints don't need one). Free, private, offline.
- **OpenAI / Codex models**: Custom preset with Base URL \`https://api.openai.com/v1\` + your OpenAI key. The Codex **CLI** plugs in as a Command Agent instead (template \`codex exec --skip-git-repo-check {input}\`).

Every API LLM automatically gets: shared memory + vault RAG context, **native function tools** (see LLM Tools), session compaction for long chats, voice in/out, and vault chat logging.`,
  },
  {
    id: "local-and-coding-agents",
    title: "Ollama, Codex & Local Models",
    keywords: "ollama local model llama qwen mistral free offline private lm studio codex openai cli coding agent gpt keyless no key localhost 11434",
    body: `**Ollama — free, private, offline models on your own hardware**

1. Install from **ollama.com**, then pull a model in a terminal: \`ollama pull gpt-oss:20b\` — the model the installer offers: 14 GB, good at ordinary tasks and at using tools, and it wants a GPU with 16 GB+ of memory (or an Apple Silicon Mac with 24 GB+). On less hardware pull something small such as \`llama3.2\` (2 GB), but know its limits: in testing it repeated a sentence it was asked to summarise and could not do a two-step sum. Coding-focused alternatives of similar size: \`devstral\`, \`qwen3-coder:30b\` (19 GB, tight on a 24 GB GPU)
2. If the installer pulled it, it has already added it to Mission Control for you (as "Local (gpt-oss 20b)") — skip to step 3. Otherwise Settings → Add LLM → provider **Custom**:
   - Base URL: \`http://localhost:11434/v1\`
   - Model: the model you pulled (e.g. \`gpt-oss:20b\`)
   - API key: **leave blank** — localhost endpoints don't need one
3. The agent appears in the sidebar instantly, with everything included: streaming chat, shared memory + vault RAG, the function-calling tool loop (tool-capable models like llama3.1+ and qwen2.5 can search your vault and file goals), Arena, MoA, debate, and Auto routing — at $0.00 per token.

**While a machine updates**, a page you have open on it says so at the bottom ("This machine is updating Daedalus…"): pages you haven't opened yet may not open for a few minutes. When the new version is up the page reloads by itself, unless you are typing in a box, in which case it shows a **Reload** button and waits for you. It also says so when Daedalus on that machine stops answering, and reloads when it is back. A page open on the **web front** does the same for the web front, which gets a new version each time Daedalus changes: it reloads by itself once the new one is running, and says "The web front isn't answering" if your connection or the front drops. A page you come back to on a phone checks the moment you look at it again. If a page breaks outright ("One moment" instead of the page), it checks why: when Daedalus was updated while it was open it loads the new version by itself, and while an update is still running it says so and waits for it. Only a fault in the page itself stays on screen, with **Try again**, **Reload the page** and the error underneath.

Daedalus starts Ollama by itself when it isn't running, out of sight. If blank windows flash up and vanish on a machine about once a minute, that machine's Ollama was started by an older version of Daedalus: updating it (Fleet → Versions) restarts Ollama the right way within a few minutes, as soon as no local model is in use. Health's Ollama line says which it is: "out of sight", or waiting for the local model to be free.

**Wake & power cuts** (Fleet) lists every machine with two lines: whether Daedalus can wake it over the network, and what happens to it after a power cut. A machine that is off has a **Wake** button: Daedalus sends the wake signal (a "magic packet") from a machine on its network, so it works from Area51 or the web front too, as long as one machine at home is on. From a machine away from home that can't reach the others directly (Area51, which isn't on the web front), the request goes through the vault and a machine at home sends the signal within a few minutes. For it to work the PC must be plugged into the router with a cable (Wi-Fi can't wake a PC that is off), "Wake on Magic Packet" must be on for its network card, and Wake-on-LAN allowed in its BIOS. Each machine records its own cards while it is on, so one that has never run this version can't be woken yet: switch it on by hand once. To come back by itself after a power cut with nobody there, a PC needs "Restore on AC power loss: Power On" in its BIOS, and Windows must sign in by itself, or Daedalus waits at the sign-in screen; **what to change** lists the steps for that machine. Health shows the same as "Wake from Daedalus, power cuts". You can also ask the Hub or Talos to "wake Legion7".

**Kept awake** — the machines the fleet depends on (the Work home, and each network's primary and backup) don't go to sleep while plugged in: Daedalus asks Windows to stay awake the way a video player does. The screen still turns off, no Windows setting is changed, and the request ends the moment Daedalus stops. Through a power cut they stay awake on battery too until it is down to 30%, then Windows' own settings apply: before this, a laptop that never sleeps plugged in went to sleep seconds after the power went, because Windows counted it idle for hours, and stayed asleep after the power came back. Health and Wake & power cuts say when a power cut put a machine to sleep this week. Each machine's row in **Wake & power cuts** says whether it is kept awake and why; on the machine you are using, choose **Auto** (the default), **Always awake** or **Let it sleep**. Health's "Restarts and sleep" line says the same. (Legion7 slept for 40 minutes in a power cut, and OneDrive jammed as it went down and uploaded nothing for four hours.)

**Cable or Wi-Fi** — every machine reports how it's connected: a network cable, or Wi-Fi with its signal strength and how many times it dropped in the last day. Health → Network connection says when the Wi-Fi is weak or unsteady (and whether the machine has a free cable port), and Fleet shows it next to the machine's CPU and memory when it's a problem. A machine that keeps dropping off can't be reached or updated, and can look switched off. The network's name never leaves the machine.

**When a machine goes quiet** — if the master, the backup, or a machine that was struggling (memory nearly full, CPU at 100%, too many Claude sessions) stops checking in for 15 minutes, one machine tells you on your phone and on Telegram, and again when it's back. The message says what was wrong when it was last heard from, whether it still answers on the network (Windows is up but Daedalus froze: restart it) or not (off or asleep: Fleet → Wake & power cuts can try), and whether it was the master or the backup. Several machines at once is one message (a power cut or the network). The message comes from the master when it is on (then the backup), so you're told once. Switching off a healthy workstation says nothing. The Board shows it until the machine is back.

**When nothing is master** — if the master goes off and no machine takes over for 10 minutes, one machine tells you on your phone and on Telegram ("Nothing is master since 2:35 PM"), and again when a master is back. Health → Machine group and the Board say the same. To have a machine take over, give one that stays on the role **Backup** (Settings → Machine Group & Roles): it keeps a copy of the master's schedules and runs them while the master is off, and a schedule it ran isn't run again when the master comes back. When the master is back it takes over any schedule you added, changed or deleted while the backup was in charge, and Health → Machine group says what it took back.

**Windows popping up?** (Fleet) finds out what opens windows on any machine. Pick the machine and a length (one to ten minutes) and press **Record**. For that time Daedalus notes every window that appears there and, for terminal windows and message boxes, the programs that started at that moment and what started them; then it says it in a sentence ("2 terminal windows in 3 minutes: llama-server.exe, started by ollama.exe") with the detail underneath. Use the machine as usual meanwhile: a window has to appear to be seen. Pick **Every machine that is on** to record on all of them at the same moment: one line per machine says what it saw, with **Detail** for the rest. When several programs are listed, the first is the likely cause; the others may only have started at the same time. The recorder only looks. Nothing on the machine is changed, the result is kept on that machine, and only you (the owner) can run or read it. You can also ask the Hub or Talos "what is opening windows on Sabine-1?".

Notes: local speed/quality depends on your hardware — 7–8B models run comfortably on 24 GB RAM. **LM Studio** works the same way (Custom, \`http://localhost:1234/v1\`, no key).

**Codex — OpenAI's coding agent**

- **Codex CLI** (the agent, like Claude Code): install (\`npm i -g @openai/codex\`) and authenticate (\`codex login\`, ChatGPT account), then Settings → **Command Agents** → name \`Codex\`, command template \`codex exec --skip-git-repo-check {input}\` (the flag is required — the app spawns it outside a git repo). It becomes a chat page, mission participant, and arena fighter. Note: OpenAI merged the Codex *desktop app* into the ChatGPT desktop app (July 2026) — the **CLI is separate, still maintained, and is what Mission Control uses**; desktop-app sign-in does NOT authenticate the CLI. Its green orb only means the binary exists — if runs 401, check \`codex login status\`.
- **OpenAI API models**: Settings → Add LLM → Custom → Base URL \`https://api.openai.com/v1\` + your OpenAI key. Full tool-loop citizen like any other API LLM.`,
  },
  {
    id: "llm-tools",
    title: "LLM Tools (Function Calling)",
    keywords: "tools function calling search_vault read_note save_memory add_goal list_goals append_journal request_mission agentic loop web_search brave internet web access",
    body: `API LLMs aren't just chatbots — each chat runs an agentic tool loop with native tools, executed locally:

| Tool | Effect |
| --- | --- |
| \`web_search\` | search the live web via Brave — **only appears once a Brave key is set** |
| \`search_vault\` | search your entire Obsidian vault |
| \`read_note\` | read any vault note by path |
| \`save_memory\` | write to shared memory |
| \`add_goal\` / \`list_goals\` | manage your goals |
| \`append_journal\` | timestamped journal entry |
| \`request_mission\` | request a background Claude mission — **goes through your approval gate** |

Tool activity streams into the chat as dim cards (call → result), then the model continues its answer. Models can chain up to 5 tool rounds. Providers without tool support get a transparent retry without tools.

**Web access is off by default.** Every tool above except \`web_search\` is local — nothing leaves the machine — which is why an API LLM will otherwise tell you it can't browse. Add a **Brave Search** key in Settings → Service Keys (or \`BRAVE_API_KEY\` in \`.env.local\`) and \`web_search\` is offered to every API LLM at once, no per-agent setup. Keys are per-machine, so do it on each. Free tier: 1 query/second, 2,000/month — a burst of parallel chats can trip a **429 rate limit**, which surfaces in the tool card rather than failing the whole reply. Until a key exists the tool isn't advertised at all, so models don't waste a round discovering it's missing. Claude and the command agents are unaffected — they bring their own web access.`,
  },
  {
    id: "auto",
    title: "Auto — Smart Routing",
    keywords: "auto router routing tier simple standard hard failover cheapest arena win rate health pool benched models in pool",
    body: `**Auto** is a virtual agent that picks the right real worker per task, **cheapest first and dearer only when the task asks for it**:

- **Simple** (short, factual) → the cheapest ready worker: **Hermes on a free Nous Portal model** (with web search switched on when the question needs current information), or a local model
- **Standard** → the best proven performer by Arena win-rate; until there is arena data, a subscription tool you already pay for (**Codex** on your ChatGPT plan), else Claude
- **Hard** (code, analysis, writing) → the reigning Arena champion; until there is arena data, the strongest tool available (**Claude**, or Codex if Claude is benched)

**Auto spends subscriptions and free models, not API credit.** A model you added by API key is billed by its provider, so Auto leaves it out of the pool until you opt it in: Auto page → **Who Auto Can Use** → tick the model. Local models (Ollama) are free and always eligible. You can still chat with a keyed model directly on its own page whether or not Auto may use it.

**Which Nous model Hermes uses** is chosen for you from Nous's public price list (refreshed twice a day, cached in data/nous-models.json): the free model for a task that needs no internet, the cheapest model that can make tool calls for one that does (Hermes reaches the web through tool calls; the free models can, so this is normally still free), with the next-cheapest as fallbacks because free tiers are rate-limited. Hermes's own default model is never inherited, and Claude or GPT models are never run *through* Nous — you already pay for those by subscription. To pin a model or park one that misbehaves, create data/worker-models.json: \`{ "routine": "<model id>", "web": "<model id>", "avoid": ["<model id>"] }\`.

It also reads the usage ledger for **health** — models failing more than half their recent runs are skipped — and if the chosen worker errors it **climbs one rung at a time**: another free worker first (a local model when Hermes's free tier is rate-limited or the machine is offline), then a subscription tool, then Claude. **Test failover** (Auto page → How Routing Works) proves it: it asks Auto a one-word question and tells the worker Auto picks to fail on purpose, then shows who answered instead. Nothing is changed, and the drilled failure doesn't count against that worker's health.

**Local models (Ollama).** Add one in Settings → LLM Connections (base URL http://localhost:11434/v1, no key) and it joins Auto's pool as a free worker and gets its own chat page. A local model can **read** shared memory and the vault but **cannot write** to them: it is not given the save-memory, goal, journal or mission tools and is not taught the OS-verb tags. (A 3-billion-parameter model, asked a plain question, saved a textbook definition to shared memory and announced it had done so.) Small local models are useful for look-ups and drafts and unreliable beyond that; with a strong GPU a larger model is worth pulling. Health is deliberately **recency-weighted**: a run's weight halves every 7 days, and same-outcome runs inside a 5-minute window count as *one* event. That matters because an outage fails however many jobs happened to be in flight — 11 missions dying in one minute is one broken credential, not 11 votes — and because a fixed agent should be able to prove it works again in a run or two rather than waiting a month for the average to recover. Every answer shows a routing line: who answered and why. Auto works in chat, missions, and schedules. It gets smarter as you crown Arena winners and accumulate usage data.

The Auto page keeps a **Recent Routes** panel — the last few routing decisions with the chosen model and the router's stated reason, so you can see the routing brain at work (and catch it picking expensive models for cheap questions).

**"N models in pool"** in the page header is the router's *live* pool, not a count of what you've configured — Claude plus every ready LLM, minus anything the health filter has benched. A **"· N benched"** suffix appears when models were skipped; hover the badge to see which ones and their success rate. So a low number means one of two different things: either that machine's registry is thin (**API keys are per-machine** — re-enter them in Settings after installing on a new machine), or a model has been failing and Auto stopped reaching for it. The pool is: Hermes on a free model (when Hermes is installed), Codex (when its CLI is installed), Claude, local models, and any API-key model you opted in. Talos and other command agents are not in it.`,
  },
  {
    id: "chat-features",
    title: "Chat Features (Voice, Markdown, More)",
    keywords: "voice mic speech dictation tts read aloud speaker markdown code table wikilink obsidian clear chat typing",
    body: `Every chat composer supports:

- **🎤 Voice in** — click the mic, talk, click again to stop. Browser-native, no API keys. Works on chats, goals, journal, memory, missions, and arena.
- **🔊 Voice out** — hover any agent reply for a read-aloud button, or flip the speaker toggle (top of the thread) to speak every new reply automatically. Markdown is flattened; code blocks are skipped.
- **Rendered markdown** — headings, tables, task lists, syntax-styled code. \`[[wikilinks]]\` are clickable and open the note **directly in Obsidian**.
- **Enter** sends · **Shift+Enter** newline · trash icon clears the chat (and Claude's session).
- The agent's **avatar pulses** while it's composing, and the whole page's sky wears that agent's color (see *The Deck*).

Long API-LLM chats **self-compact**: past ~16 turns, older messages fold into a rolling summary (you'll see a "context compacted" divider) so conversations never outgrow the model's context.`,
  },
  {
    id: "os-verbs",
    title: "OS Verbs (Agents Driving the OS)",
    keywords: "verbs remember goal journal mission tags harvest inline agent actions",
    body: `Any agent can drive the OS by including tags in a chat reply — the dashboard executes them and strips the tags:

| Verb | Effect |
| --- | --- |
| \`<remember>fact</remember>\` | saves to shared memory (attributed + wikilinked) |
| \`<goal>task</goal>\` | adds a checkbox goal in your active workspace |
| \`<journal>note</journal>\` | appends a timestamped note to today's journal |
| \`<mission>task</mission>\` | **requests** a background Claude mission — you approve first |

Try: *"add a goal to review the migration plan"* — the agent files it for real. Verbs only execute from interactive chats; mission outputs are never harvested (so agents can't recursively spawn missions).`,
  },
  {
    id: "missions",
    title: "Missions & Strategies",
    keywords: "missions orchestration moa mixture of agents pipeline debate single judge synthesizer verdict archive",
    body: `**Missions** (🚀 in the sidebar) run one task across multiple agents:

- **Mixture of Agents** — everyone answers in parallel; a synthesizer merges the best of each. Best for hard questions.
- **Debate** — two rounds (openings, then rebuttals) and a **judge** delivers a verdict + merged answer. Best for contested questions.
- **Pipeline** — agents run in your selection order, each improving the last output. Best for writing/code.
- **Single** — one agent.

Missions run **server-side** — close the tab, they keep flying. Each agent gets relevant shared memory injected. Results show per-agent timing and outputs (with \`auto → whoever\` routing labels), and every finished mission is archived to \`Agentic OS/Missions/\` in your vault with wikilinked attribution.

**Reading the Mission Log** — every card carries a **stage rail**: one thin segment per agent (lime done · amber running · rose failed) plus a violet cap for the synthesis/verdict step, so you can see exactly where a mission is without expanding it. Running missions **breathe amber**, working agents' avatars pulse, and a mission landing fires a confetti burst.`,
  },
  {
    id: "schedules",
    title: "Schedules & Prompt Variables",
    keywords: "schedule cron hourly daily weekdays weekly monday friday recurring librarian ops tuner chief of staff morning brief telegram delivery run now prompt variables recent_notes ops_digest today",
    body: `Switch the mission launcher to **"On a schedule"**: hourly / daily / **weekdays (Mon–Fri)** / weekly, delivered to **Telegram** or vault-only. The Schedules panel shows next-run time, last outcome, ON/OFF toggle, ▶ Run now, and delete.

**Prompt variables** (expanded at run time):
- \`{{today}}\` → the date
- \`{{recent_notes}}\` → digest of vault notes modified in the last 7 days
- \`{{ops_digest}}\` → usage/arena/evals/schedules/watchers operations summary

**Pre-installed:**
- **📚 Vault Librarian** (Sun 18:00) — reads the week's notes, writes a wikilinked Weekly Synthesis to Missions/; the weekly roll-up then lifts it into that week's note in Weekly/
- **🛠 Ops Tuner** (Sun 19:00) — reviews the ops digest and sends tuning recommendations to your Telegram

Schedules fire whenever the PC is on (30-second background tick). Claude (and the other command-line agents) run from inside the vault folder, so a prompt can name notes by their vault path, e.g. \`Workspaces/<name>/Project Overview.md\`.`,
  },
  {
    id: "watchers",
    title: "Watchers (Event Automations)",
    keywords: "watcher trigger event file folder goal done memory mention automation reactive cooldown",
    body: `**Watchers** (panel on the Missions page) fire a mission when something happens:

- **New file in a folder** — point it at any path (Downloads, an inbox folder…)
- **Goal completed** — fires when you check off a goal
- **Shared-memory mention** — fires when a new memory matches a keyword (or any new memory)

The mission prompt can use \`{{event}}\` for what happened. Results ping your **Telegram**. The first check silently baselines (no firing on pre-existing files), and a cooldown (default 10 min) prevents spam. Watchers run on the same 30-second tick as schedules.`,
  },
  {
    id: "conversations",
    title: "Searching Conversations",
    keywords: "search conversations chats history find topic keyword which agent when machine summary output open obsidian across agents locations",
    body: `**Conversations** (sidebar) searches everything you've discussed with every agent, by topic or keyword. It reads the daily chat logs in your vault (\`Agentic OS/Chats/\`), so it spans every agent and — because the vault is synced — every machine.

**What you get per result:** the agent, the date and time, the **machine** it happened on (🖥), your opening line as the title, a snippet with your keywords highlighted, and the word count. Expand any result to read the full exchange, then **Open in Obsidian** to keep working on that topic.

**Organize / filter:** click the **AGENT** chips to see only a given agent's chats, or the **MACHINE** chips to filter by where the conversation happened. Toggle **Exchanges** vs **Sessions** — Sessions groups a day's back-and-forth with one agent into a single card (with the exchange count and time range). Leave the search box empty to browse everything newest-first.

**AI summaries:** hit "AI summary" on any result (or "summarize N" to do a batch) to generate a one-line summary of what that conversation was about — cached so it's only generated once.

**Analytics tab:** switch to **Analytics** for the big picture — totals (exchanges, sessions, words, agents, machines), an activity-over-time chart, chats by agent and by machine, your most-discussed **topics** (click one to search it), and highlights (busiest day, top agent, deepest chat, avg words).

Chats are tagged with their machine automatically going forward; older exchanges from before this feature show as "unknown" machine but are still fully searchable.`,
  },
  {
    id: "install",
    title: "Install, update & uninstall (Windows and Mac)",
    keywords: "install installer setup exe windows mac macbook macos uninstall reinstall modify update repair new machine computer brew homebrew launchagent watchdog autostart start at login vault onedrive role primary backup workstation hermes openclaw codex ollama troubleshooting not recognized tracking information untracked",
    body: `One installer does everything on a machine: **install**, **update / repair**, **modify**, **reinstall** and **uninstall**. Run it again any time — on a machine that already has Mission Control it asks which of those you want.

**Windows**
- **MissionControlSetup.exe** — double-click. Windows may say "Windows protected your PC" because the file isn't code-signed: choose **More info → Run anyway**. It always fetches the newest installer from GitHub (or uses the copy inside it when offline).
- Or in PowerShell: \`irm https://raw.githubusercontent.com/igrant9679/AIOSGV75/main/install.ps1 -OutFile "$env:TEMP\\mc-install.ps1"; powershell -ExecutionPolicy Bypass -File "$env:TEMP\\mc-install.ps1"\`
- On a machine that already has it: double-click \`install.cmd\` in the Mission Control folder.

**Mac**
- In Terminal: \`curl -fsSL https://raw.githubusercontent.com/igrant9679/AIOSGV75/main/install.sh -o /tmp/mc-install.sh && bash /tmp/mc-install.sh\`
- Or double-click **MissionControlSetup.command** (the first time: right-click → **Open** → **Open**, because it was downloaded).
- On a Mac that already has it: \`bash ~/Documents/mission-control/install.sh\`

**Choose what to install** — at the start of an install, update or reinstall, a checklist lists the optional parts: **Ollama**, its **local models**, the **Codex CLI**, **Hermes**, **OpenClaw** and (Windows) the **LAN link** firewall rule. Type a number to tick or untick it, Enter to continue. Everything optional starts unticked except the LAN link; items already on the machine are kept. Required parts always install: Git, Node.js, the app, Claude Code and auto-start. Unattended: -Components ollama,codex (Windows) or --components ollama,codex (Mac); "none" for only the required parts. Add things later with Modify.

**What a full install does** (each step checks first, so re-running is safe)
1. **Tools:** Windows — winget, Git, Node.js 22.15+; Mac — Homebrew (asks for your Mac password), Git, Node.js.
2. **Ollama**, and two separate items you can tick or leave: the **search model** (nomic-embed-text, 0.3 GB — makes vault search understand meaning; worth having everywhere) and the **local chat model** (gpt-oss:20b, a 14 GB download). The installer looks at the machine first: the chat model is pre-ticked only where it will run well (an NVIDIA GPU with 16 GB+ of memory, or an Apple Silicon Mac with 24 GB+) and is left unticked, with the reason shown, on anything smaller. You can still tick it there, or force it either way with \`-InstallChatModel\` / \`-SkipChatModel\` (\`--install-chat-model\` / \`--skip-chat-model\` on a Mac). Once it is pulled the installer also adds it to Mission Control as an agent ("Local (gpt-oss 20b)"), so there is nothing to set up in Settings; it does this again harmlessly on every run, never touches an agent that has an API key, and leaves registry.json alone if it cannot read it. An old local agent still pointing at llama3.2 is switched to the new model rather than duplicated. **Both installers also offer the routine-work model** (inkling-2-mini, an 18 GB download): the model a machine uses for routine work — project runs give it their smallest text tasks — and lends to your other machines' runs. It is pre-ticked only on a big machine (Windows: an NVIDIA GPU with 24 GB+ and 96 GB+ of RAM; Mac: Apple Silicon with 64 GB+, whose GPU shares that memory): loading it takes about 1.4 times its size in memory even on the GPU, and Mission Control loads it only when memory would stay below 93%, so on a 64 GB PC it works only while that PC is mostly idle (the reason is shown next to the item). Force it with \`-InstallInkling\` / \`-SkipInkling\` or \`-Components …,inkling\` (Mac: \`--install-inkling\` / \`--skip-inkling\`, \`--components …,inkling\`). Once pulled it is added as its own agent ("Local (inkling-2-mini)", next to the chat model, never replacing it) and set as the routine-work model (\`"local": "inkling-2-mini"\` in data/worker-models.json, other settings there kept). Already pulled but left unticked, it is not set up. Set to start at login (Windows: Startup entry; Mac: \`brew services\`).
3. **The app** — clones from GitHub, or repairs an existing copy: re-links the branch to GitHub, switches to main, and moves hand-copied files that block the update into a \`mc-untracked-backup-…\` folder. Then \`npm install\` + build.
4. **Claude Code** (required) and **Codex** (optional) CLIs.
5. **The vault** — finds the OneDrive folder that contains \`Agentic OS\`, offers to pin it to the device (Windows; on Mac use Finder → "Always Keep on This Device"), and writes \`VAULT_DIR\` into \`.env.local\`.
6. **Machine group** — display name and role. **Workstation** (shares + works, never runs scheduled jobs) is the default; **Backup** also takes over jobs while the primary is down; only ONE **Primary** (Legion7 today).
7. **Companions** — offers the official **Hermes** and (on the primary) **OpenClaw** installers, with links; wires them into \`.env.local\`. See *Installing Companions*.
8. **Sign-ins** — opens the official \`claude auth login\` / \`codex login\` browser flows if signed out. The installer never sees a password.
9. **Starts automatically** — Windows: the "Mission Control Watchdog" Scheduled Task starts it hidden at login and restarts it within 5 minutes if it stops (no .vbs launcher, so Smart App Control doesn't block it); Mac: a LaunchAgent that starts it at login and restarts it if it stops. Mission Control itself then starts Ollama and Hermes's dashboard when it boots.
10. **Starts it now**, runs the **Health** check and opens Command. The summary lists anything left for you, plus optional next steps with links.

**The modes**
- **Update / repair** — newest code, fix git problems, rebuild, re-check everything. Same as \`update.cmd\` (Windows) or \`update.sh\` (Mac), which now repair the git link themselves.
- **Modify** — pick what to change: machine name/role, vault folder, tools (Codex, Ollama, models), companions (Hermes, OpenClaw), sign-ins, auto-start on/off, or update the code too. Everything else is left alone; Mission Control restarts so the change applies.
- **Reinstall** — moves the current folder aside (\`mission-control.old-…\`), installs a fresh copy, and carries over \`data\\\` and \`.env.local\` (your settings and keys). Delete the old folder once everything works.
- **Uninstall** — type UNINSTALL to confirm. Stops Mission Control, removes auto-start (and the watchdog on Windows), offers to take the machine out of the machine group (and optionally delete its shared conversations / tool memory from the vault), offers a **backup of data\\ and .env.local** (it contains API keys — keep it private), deletes the app folder, and optionally removes Codex / Ollama. Your vault, Claude Code, Git and Node are left alone.

**Flags** (Windows \`-Name\`, Mac \`--name\`): Mode install/update/modify/reinstall/uninstall · DryRun (show what would happen, change nothing) · Yes (accept defaults) · Label · Role · Vault · RepoDir · SkipModels · SkipOllama · InstallCodex / NoCodex · InstallHermes · InstallOpenClaw · NoCompanions · NoLogin · NoStart · RepairOnly (fix and update the code only).

**Troubleshooting**
- *"update.cmd is not recognized"* in PowerShell → run \`.\\update.cmd\` (PowerShell needs the \`.\\\`), or double-click it.
- *"'git' / 'npm' is not recognized"* → close the window, open a new one (so it sees newly installed tools), run the installer again.
- *"There is no tracking information for the current branch"* or *"untracked working tree files would be overwritten"* → run the installer and choose **Update / repair**; it fixes both.
- Pages say **Vault offline** → \`VAULT_DIR\` doesn't point at the folder containing \`Agentic OS\`; run the installer → **Modify → Vault**.
- Every run writes a log (the path is printed at the top and bottom of the window).`,
  },
  {
    id: "bridge",
    title: "Bridge for Claude Duet & OpenAI Dots",
    keywords: "bridge claude duet openai dots chatgpt dots proactive agent always-on onedrive sharepoint connector inbox outbox status.md task approval external agent integration",
    body: `**Claude Duet** (Anthropic) and **OpenAI Dots** are always-on cloud agents with no public API, so Mission Control can't connect to them directly. The **bridge** connects them through your OneDrive vault instead — no ports, no keys:

- **Agentic OS/Bridge/Status.md** — Mission Control writes it every 10 minutes: what needs you (approvals, waiting sessions, failures), sessions running on each machine, machine health, results from the last 24 hours, scheduled jobs and active projects.
- **Agentic OS/Bridge/Inbox/** — the agent drops a task as a Markdown file (optional \`from:\` and \`title:\` at the top, then the request in plain language).
- **Agentic OS/Bridge/Outbox/** — Mission Control writes the result under the same file name; its \`status\` moves through awaiting-approval → running → done (or failed / rejected / expired).
- **Agentic OS/Bridge/README.md** — the instructions, written for the agent.

**Setting it up**
1. In Claude Duet / your Dot, connect the **OneDrive / SharePoint** connector (Microsoft 365) so it can read and write the vault.
2. Fleet → **Bridge for Claude Duet & OpenAI Dots** → copy the sentence under "Tell Duet or your Dot" and send it to the agent.
3. Try it: ask the agent for "a summary of what my AI tools are doing" (it reads Status.md), or to "have Mission Control draft X" (it drops a task).

**Safety and limits**
- Only the **master** machine (Legion7) processes the bridge, so a task runs exactly once. Tasks run as a normal Mission Control mission on your subscription (Claude by default, or the Auto router).
- **Ask me before running a task** is on by default: each task becomes an approval (Command → Needs you, the approvals list on Overview, or Telegram). Turn it off only if you trust everything that can write to your vault.
- A **daily limit** (default 20) protects your subscription; extra tasks are rejected with a note. Requests over 8,000 characters are rejected. Files starting with \`_\` are ignored (drafts).
- Tasks are told not to send messages, pay, or delete anything.
- Duet and Dots' own conversations stay in the Claude and ChatGPT apps — the bridge carries tasks and status, not their chat history.
- Settings are shared by the whole machine group (Agentic OS/Cluster/bridge-settings.json); a task's state lives in its Outbox file, so the bridge keeps working if the master changes.`,
  },
  {
    id: "companions",
    title: "Installing Companions (Hermes & OpenClaw)",
    keywords: "install hermes openclaw talos telegram gateway companion agent setup npm venv approvals bot dashboard control room checklist full stack",
    body: `To run the full stack on a machine — Hermes (goal mode + Control Room) and OpenClaw/Talos (Telegram gateway + approvals) — install these two companions. They're optional: without them Claude, your API LLMs, and Ollama still work everywhere. Install them on **each** machine you want to run them (the group role doesn't install anything).

**Easiest way:** run the Mission Control installer again and choose **Modify → Companions**. It runs each project's official installer for you and wires the result into \`.env.local\`, so Mission Control starts Hermes's dashboard automatically. The **Health** panel on Command also lists any companion that's missing under **Optional installs**, with the exact command and links. Manual steps follow.

**OpenClaw (Talos) — Telegram gateway + approvals** · [install guide](https://docs.openclaw.ai/install) · [getting started](https://docs.openclaw.ai/start/getting-started) · [GitHub](https://github.com/openclaw/openclaw)
1. Install with the official installer — Windows PowerShell: \`iwr -useb https://openclaw.ai/install.ps1 | iex\` · Mac: \`curl -fsSL https://openclaw.ai/install.sh | bash\`. It provisions its own Node.js and starts the onboarding wizard. (Already managing Node 24.16+? \`npm install -g openclaw@latest --allow-scripts=openclaw\`, then \`openclaw onboard --install-daemon\`.)
2. Finish OpenClaw's onboarding (model/keys and main agent). \`openclaw onboard --install-daemon\` makes the gateway start automatically. Optionally name it Talos in \`~/.openclaw/workspace/IDENTITY.md\`.
3. Pair your Telegram bot with the gateway (bot token + your owner id).
4. In Mission Control's \`.env.local\`, uncomment: \`OPENCLAW_CMD=openclaw agent --agent main --message {input}\`
5. Teach it the approval protocol — add the "Mission Control" section to \`~/.openclaw/workspace/TOOLS.md\` (curl PATCH to \`127.0.0.1:3000/api/approvals\`) so you can approve missions from Telegram.
6. Start the gateway (\`openclaw gateway start\`, or its scheduled task). **Only ONE machine may run the Telegram gateway at a time** — two polling the same bot steal each other's updates.
7. Rebuild + restart Mission Control → the OpenClaw orb turns green.

**Hermes (Nous Research agent) — goal mode + Control Room** · [install guide](https://hermes-agent.nousresearch.com/docs/getting-started/installation) · [GitHub](https://github.com/NousResearch/hermes-agent)
1. Install with the official installer — Windows PowerShell: \`iex (irm https://hermes-agent.nousresearch.com/install.ps1)\` · Mac: \`curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash\`. On Windows it lands at \`%LOCALAPPDATA%\\hermes\\hermes-agent\\\` with a Python venv; its binary is \`…\\venv\\Scripts\\hermes.exe\`. (Antivirus sometimes flags its bundled \`uv.exe\` — see the install guide.)
2. In \`.env.local\`, set both (write the **full path** in each — this file does no variable expansion; adjust the username):
   \`HERMES_BIN=C:\\Users\\<you>\\AppData\\Local\\hermes\\hermes-agent\\venv\\Scripts\\hermes.exe\`
   \`HERMES_CMD=C:\\Users\\<you>\\AppData\\Local\\hermes\\hermes-agent\\venv\\Scripts\\hermes.exe -z {input}\`
   Hermes 0.23 and newer also has its own launcher, \`%LOCALAPPDATA%\\hermes\\bin\\hermes.exe\`, which starts it on the Python its packages were built for. When it exists, Mission Control uses it by itself (at start and after Fleet → Setup → Update Hermes) in place of the venv path above, so there is nothing to change.
3. Confirm it runs: \`hermes --version\`.
4. Rebuild + restart Mission Control. Hermes turns green; Hermes Lab works and the Control Room dashboard **auto-starts** (the service supervisor launches \`hermes dashboard --skip-build --no-open\` on boot; there's also a Start button).

After either install, run \`npm run build\` and restart so the new \`.env.local\` is picked up.`,
  },
  {
    id: "multi-machine",
    title: "Multi-Machine & Sync",
    keywords: "sync onedrive obsidian sync multi machine second laptop network internet lan chats sessions shared brain vault_dir git pull update railway cloud hosting tailscale primary workstation conflict one engine",
    body: `Mission Control runs a **full instance on each machine**, all sharing one brain. Two channels do the work — and neither needs the machines on the same network:

- **GitHub** ships the *code*: set up a brand-new machine with the one-shot installer — \`install.cmd\` in the repo (or the public bootstrap one-liner in SETUP-NEW-MACHINE.md) installs Git, Node, Ollama, the app, models, Claude/Codex, and auto-start. To update an existing machine, double-click **\`update.cmd\`** in the repo — it runs \`git pull\` → \`npm install\` → \`npm run build\` and restarts the server. (Manual equivalent: \`git pull && npm install && npm run build\`, then restart.) Machines never talk to each other; each runs its own server at its own \`127.0.0.1:3000\`. After updating a *different* machine, re-enter its per-machine secrets in Settings (Studio API keys, WordPress connection) — those never sync.
- **OneDrive** ships the *brain*: the vault lives inside the OneDrive (LSI Media LLC) folder — \`…\\AI Mission Control\\IdrisGV75\` — so shared memory, RAG, goals, the task board, journal, chat logs, mission archives, and this Guide sync through the cloud. New machine = sign into the same OneDrive, sync the library, point \`VAULT_DIR\` in \`.env.local\` at it, and mark it "Always keep on this device".

**One sync engine, ever.** OneDrive is the chosen mechanism — leave Obsidian's built-in Sync core plugin OFF. Two engines rewriting the same files fight each other and breed conflict copies.

**Chats & sessions across machines** — three layers:
1. *Live threads and CLI sessions are per-machine* (Claude's resumable sessions live in that machine's ~/.claude).
2. *Chat records are shared* — every finished exchange lands in \`Agentic OS/Chats/\` and is readable anywhere (Library page) and searchable via RAG.
3. *The useful contents are shared* — memory facts, goals, journal entries reach every agent on every machine. End sessions with "Remember: … / goal / journal" and any machine picks up the thread.

**Deliberately per-machine:** schedules & watchers (one master runs them — duplicates double-fire), API keys, arena standings, and the usage ledger (each machine's Auto learns its own history).

**Machine group & master failover** (Settings → **Machine Group & Roles**) — instead of picking the master by hand, enable clustering and give each machine a role: **Primary** (preferred master), **Backup** (takes over if the primary goes down), or **Workstation** (never master). Machines coordinate through a lease file in the shared vault — the master renews it every ~30s; if it stops (machine off), a backup claims the expired lease and starts running the schedules/watchers/automations. It's eventually-consistent (OneDrive-synced), so failover takes a couple of minutes and a brief overlap is possible by design. If two machines both end up master (OneDrive stopped carrying the lease between them), the one that hears a higher-ranked master on the web front steps down by itself: the primary over a backup, else the lower computer name. The panel shows every machine, who's online, who holds master, and each install's folder; you can force "make this machine master" or "step down". With every component installed on each machine, a backup that takes over runs the full stack — schedules, watchers, Hermes, and Telegram delivery. Just keep only ONE Telegram gateway (OpenClaw) polling the bot at a time, since two conflict. Off by default — a lone machine just runs everything.

**Retiring a machine** — the trash icon next to a machine in Settings → Machine Group & Roles retires it: its heartbeat is removed and it's added to Agentic OS/Cluster/retired.json, which every machine reads. A retired machine never shows on Fleet, Health or Timeline's Machine filter, its shared sessions are ignored, and if it's ever switched back on it can't rejoin or become master. Activity it recorded earlier stays in your history, labelled "<name> (retired)" and filterable with Timeline's **Retired** chip. To bring a machine back, delete its entry from retired.json. (The GV75 desktop, DESKTOP-K82OGAE, retired 2026-08-27, is on the list. The vault folder "IdrisGV75", the @IdrisGV75_bot Telegram bot and the AIOSGV75 GitHub repo keep their names — they're still in use.)

**Two things that must be right on every machine that can become master**, because both fail *silently* otherwise:
1. **\`TELEGRAM_BOT_TOKEN\` in \`.env.local\`** — schedules/watchers/nudges run on the master, so the master is what has to send. Without the token on a master lacking OpenClaw, every notification vanishes while runs still record success.
2. **The install must be up to date.** A master running old code is the whole fleet's behaviour. Run \`.\\update.cmd\` after any change lands.

The **gateway** and the **master** are now independent — approvals are shared through the vault, so put the gateway on the always-on machine and let the fastest machine be master.

**Why not host it in the cloud (Railway etc.)?** The server is the engine room — it spawns local CLIs, reads the vault from disk, and talks to localhost Ollama; none of that exists in a cloud container, and the dashboard has no auth layer (it can run commands, so it binds 127.0.0.1 only). Remote access, when wanted, = **Tailscale** private mesh, not public hosting.

Full walkthrough for a new machine: **SETUP-NEW-MACHINE.md** in the repo.`,
  },
  {
    id: "new-network",
    title: "Set Up a New Network",
    keywords: "new network second office another lan new vault new onedrive new telegram bot botfather chat id owner name app name settings this network fresh workstations separate fleet",
    body: `One **vault = one network**. Every machine that uses the same OneDrive vault shares the brain, the machine group, sessions, the LAN link key and the network settings. To run a separate network (another office or LAN, other workstations, its own Telegram bot), give it its **own vault** — the app code is the same and updates from the same GitHub repo.

**First machine (becomes the primary)**
1. Sign in to OneDrive on the PC (the account that will own the new vault).
2. Run **\`1 - First machine - Start a new network.cmd\`** from the "Agentic Operations Control - New Network Installer" folder (or \`install.ps1 -NewNetwork\`, or the normal installer → type **N** at the vault step).
3. The installer installs everything, lists your OneDrive folders (including synced SharePoint libraries), creates the new vault folder, makes this PC the network's **primary**, and asks for: network name, your name, app name and subtitle, and (optional) the Telegram bot.
4. Optional: in Obsidian, *Open folder as vault* → the new vault folder.

**Telegram for the new network**
1. In Telegram open **@BotFather**, send \`/newbot\`, follow the steps → it replies with a **bot token**.
2. Paste it in the installer, or later in **Settings → This network → Telegram**.
3. Open your new bot in Telegram and press **Start** (or send it any message).
4. Click **Find my chat**, pick your chat, **Save**, then **Send test**.
The token is stored in the vault, so any machine that takes over as master can send. Replies from your phone (approvals, chatting with agents) need OpenClaw on the primary, paired with this same bot during \`openclaw onboard\` — only one machine may run the gateway for a bot.

**Each additional machine**
1. Give it the vault: same Microsoft account → it's already in OneDrive; a different account → on the first PC right-click the vault folder → *Share* (can edit), then on the new PC open OneDrive on the web → *Shared* → *Add shortcut to My files*.
2. Wait until the \`Agentic OS\` folder appears in File Explorer (right-click → *Always keep on this device*).
3. Run **\`2 - Add a machine to this network.cmd\`** (or the normal installer) and pick that vault. Role: *workstation* (or *backup* to take over jobs if the primary is down).
4. The installer adds the LAN link firewall rule; mark machines outside this LAN as Off-LAN on **Fleet → Network**.

**Change it later: Settings → This network** — network name, your name (used in agent prompts), app name and subtitle (header and tab title), Telegram bot token + chat, and this machine's vault folder (switch to another vault, or *Create a new vault here* to start a network from the app; then **Restart now**).

**What stays per machine**: \`.env.local\` (API keys; a \`TELEGRAM_BOT_TOKEN\` / \`TELEGRAM_TARGET\` set there overrides the network's) and the \`data\\\` folder (schedules, chats, settings). Schedules are kept per machine and only the master runs its own list. You don't have to go to the master for them: on any other machine the Schedule and Missions pages show the master's list, and what you create or change there is created or changed on the master.`,
  },
  {
    id: "ops-pages",
    title: "Task Board, Schedule Calendar & Library",
    keywords: "tasks kanban board pending in progress done operator schedule calendar cron timeline next run library content docs documents viewer download obsidian ops pulse queue integrity disk uptime",
    body: `Three operations pages (inspired by command-center dashboards) round out the workspace:

**🛠 Tasks (/tasks)** — a personal kanban board: **Pending → In Progress → Done**, each lane color-coded (amber / cyan / lime). Add tasks with Enter, **drag cards between lanes** (or use ◀ ▶), delete on hover; dropping into Done fires confetti. The stat row shows board totals, scheduled-job count, and the **next cron countdown**. Stored in the vault as \`Agentic OS/Tasks.md\`, so it **syncs across machines** like shared memory and goals — and it's a normal Obsidian note: add a \`- [ ] task\` line under a lane heading by hand and the app adopts it; check a box in Obsidian and it lands in Done.

**📅 Schedule (/schedule)** — the cron calendar: every schedule grouped by frequency (hourly / daily / weekdays / weekly) with time, delivery target, and a **countdown ring** filling toward its next run; watchers listed alongside; a **7-day timeline** showing exactly what fires on which day, with today's row highlighted and a glowing marker tracking the time of day. Run-now and on/off toggles work right from the cards, and the **✎** beside a name renames that mission. Each card says how its last run went. Creating/editing schedules still happens in the Missions launcher.

**Schedules run on the master only.** On the master this page shows its own list. On any other machine it shows the **master's** list, read from it, with a line at the top saying so ("Schedules run on IdrisLegion7, the master. This is its list; what you change here is changed there."): run-now, on/off, rename, and creating or deleting on the Missions page are all carried out on the master, and logged under Fleet → Remote actions. If the master can't be reached the page says why and shows nothing rather than something that looks live. A machine that used to be the master may still hold schedules of its own; they don't run while it isn't the master, the page says how many there are, and **Show the ones stored here** lists them (▶ run starts one on this machine, once). A failed schedule is raised under Needs attention on every machine, named with the machine it ran on.

**📚 Library (/library)** — every markdown document the OS has written into the vault (mission archives, weekly syntheses, chat logs, journal, the Guide), filterable by folder, rendered in a full viewer with **open-in-Obsidian** and **download**. This is the "content folder" pattern: agents save long-form output to files instead of bloating chat context — and the Library is where you read it.

**Overview upgrades** — Host Vitals reports **disk usage** and **data-store size** alongside CPU/RAM/uptime (your VPS/Local Computer at a glance). **Ops Pulse** shows the mission queue (live pulse dots while work runs), today's runs with a 2-hour sparkline, today's errors, and fleet integrity as a **ring gauge** (lime/amber/rose by how many responders are up). **Needs Attention** shows a pulse-ring "ALL SYSTEMS NOMINAL" check when nothing is blocked on you. **Fleet Activity** charts 7 days of per-agent runs with success rates from the usage ledger.`,
  },
  {
    id: "github-dashboard",
    title: "GitHub — every repository, what changed, what's waiting on you",
    keywords: "github repos repositories dashboard commits pull requests prs issues releases checks ci security alerts waiting on you this week status documents gh auth login igrant9679 sgrant5724 activity report",
    body: `**GitHub (/github)** — every repository your GitHub accounts own or belong to (owner, organisation member or collaborator), in one dashboard, with reports in plain language.

**Sign in first** — Mission Control uses the official GitHub CLI's sign-ins, one per account. In a **normal PowerShell window** (not a terminal inside the Claude app, whose settings Mission Control can't see) run \`gh auth login --hostname github.com --git-protocol https --web\` and approve in the browser; run it again signed in to the browser as your other account. Mission Control asks the CLI for each account's sign-in while it collects and keeps it in memory only: it is never stored, shown or sent anywhere but GitHub. Without a sign-in the page lists public repositories only.

**What it collects** (Refresh, or by itself once a day on a computer whose GitHub CLI is signed in; not while the fleet is paused) for the chosen period, 7, 14 or 30 days:
- per repository: commits on the main branch (who, what, lines changed, per day), pull requests opened, merged and closed, issues opened and closed, releases, the main branch's checks, recent branches and open security alerts
- each repository's **status documents** — files whose names say "this week", weekly, changes, status, handoff, next session, to-do or waiting (Markdown, text or Word .docx, in the top folder or docs/, doc/, notes/) — and the items under their **Waiting on you / For you to do / Next steps / Action items** headings (bullets, numbered items, unticked boxes and table rows; rows marked done are left out)
- your accounts' own GitHub activity (pushes, pull requests, reviews, comments, releases)

**Waiting on you** — one list across every repository, most urgent first: reviews asked of you; your pull requests with changes requested or failing checks (do soon), approved and ready to merge, or idle for two weeks; pull requests from others to your repositories; issues assigned to you or where someone else spoke last; a main branch failing its checks; security alerts; and the status documents' waiting items. Reviews and assignments in repositories you don't own are found by a GitHub search and shown too.

**The reports** — for every repository with something in the period, Claude Haiku writes what happened (features and outcomes, not hashes), what is waiting on you and its health, and marks it active, quiet or needing attention; Claude Sonnet then writes the overview with your priorities. They run with **every tool switched off** and in an empty folder: commit messages and documents are written by others and may contain instructions, so the writer can only read the data it is given and write words. Your Claude subscription pays (Haiku is light); nothing it writes is acted on.

**Where it lives** — data/github-report.json on this computer only; private repositories' details never go to the vault. Each computer makes its own report if its GitHub CLI is signed in.`,
  },
  {
    id: "hub-board-agents",
    title: "Hub, Board, Agents, Tools, Connections and Modules",
    keywords: "hub one box ask auto fleet agent chat engine model machine @mention on all machines several machines fan out group hermes bot profile board office city bot room kanban waiting on you pending running done failed approve agents persona task schedule sub agents starter tools library form skill offer email proposal connections sign-in key service subscription cost renewal modules switch on off levelup studio look",
    body: `**The Studio look** is the default: a slim top bar with search (Ctrl/⌘ K), light / dark, how many things wait on you, and the menu down the side. The older looks are still in Appearance → Presets, and Appearance → Frame switches between Studio and Deck.

**Hermes answers the Hub.** Hermes is what you talk to; Daedalus is the layer under it that knows your machines. When your front door is ready (one Hermes Bot on your always-on machine, with Daedalus's tools connected), **Auto** sends your questions to it, and **Hermes** is also a choice of its own. It can read everything Daedalus knows and do routine work for you (start, reply to and stop sessions, Work tasks, run a schedule now); anything bigger still comes back as a card for your Yes. The answer shows who gave it, on which machine and how long it took. Daedalus keeps a line open to Hermes on that machine, so a simple answer takes a few seconds and you watch it being written, with the step it is on; a question that needs many look-ups can still take a minute or two. **Fleet** and **Chat** are still there for a quick answer the old way. If Hermes can't answer (the machine is off, or it is signed out), Daedalus answers instead and says so. A follow-up continues the same Hermes conversation. Only you (the owner) can use it. Which machine and Bot is the front door is picked by itself (the machine that hands out shared keys); ask the Hub to change it. Telegram reaches the same Hermes: Talos hands your message to the front door and sends back its answer (a plain question Talos asks Daedalus on your behalf goes there too, whichever way Talos asks), and a change that needs your Yes still arrives as a card you answer with yes, as before. If Hermes is slow or can't answer, Talos answers the old way. A standby: when the usual machine is off, or its Hermes is signed out, another machine whose Hermes is connected and signed in answers in its place (the backup first), and the Hub says it is standing in and why. The conversation starts fresh there, because Hermes keeps a conversation on the machine it began on. If you chose the front-door machine yourself, nothing stands in for it. Simple text work goes to your local model: when you hand Hermes a low-complexity task (summarise this, rewrite that, sort these into groups, draft a short note), it passes it to the local model the machine keeps loaded (Fleet → Setup → Local AI → Keep it loaded; Qwen 4 on Legion7), checks the result and says the local model did it. That costs nothing and uses no plan allowance. The local model sees only the text it is given: no tools, no files, no web, nothing about your machines, and it writes nothing to shared memory.

**The daily self-test.** Once a day your master machine proves the four things Daedalus is for, on every machine that is on: a small task reaches it and the answer comes back (orchestration), a note written on the master can be read there (shared memory), a new session there would be told about earlier work in a project (context), and the fleet report has fresh figures from it (reporting). A pass is silent. A failure sends one message to your phone and Telegram naming the part, the machine and the reason, and shows on the Board, in Health and on Fleet until the next run passes. **Fleet → Daily self-test → Details** (or search "self-test") shows what every machine answered and the last 30 days; **Run it now** runs it again after you fix something, and the hour (06:00 by default) or an off switch are on the same page. Its own small tasks are kept off the Board and out of Flow and your session history.

**Self-healing.** Your master fixes two common problems by itself before telling you. When a machine's OneDrive stops carrying its updates (it answers on the network but its heartbeat stops arriving), OneDrive is restarted there after 20 minutes, at most every 2 hours and 3 times a day, and checked again half an hour later. When a machine is still on an older version than the master, and the master has run the new one without trouble for two hours, that machine is asked to update (once per version; a new release still reaches Legion7 first). And when the daily self-test fails on shared memory or reporting because a machine's OneDrive is behind, it restarts OneDrive there and looks again for up to 40 minutes: if that fixes it you hear nothing, otherwise you get the usual failure message saying what was tried. You are told only what it couldn't fix, once a day per machine and problem. The **Self-healing** panel on the self-test page (Fleet → Daily self-test → Details) lists everything it did and has switches for the whole thing, for OneDrive restarts and for catch-up updates. Health shows a "Self-healing" line too.

**The short menu.** The menu lists the pages of the fleet layer: Hub, Board, Inbox, Sessions, Flow, Projects, Work, Agents, Fleet, Networks, Reports and the settings pages. **Show everything** at the foot of the menu brings back all the others, and **Show less** puts them away again; the choice is kept in that browser. Nothing was removed: every page still opens from search (Ctrl/⌘ K) or its address, and everything that ran in the background still runs.

**Hub** (the home page) — one box for everything. **Auto** decides where your request goes and tells you before you send: **Fleet** answers from all your machines or proposes a change as a card (nothing runs until you press Yes); **Agent** starts a real session on a machine (pick the tool, the machine or Auto, whether it may change files, and for Claude the model: Fast, Balanced or Best; on Auto, a machine that hasn't started it in 4 minutes has it taken back and the next machine tried (even with the page closed), and a machine you picked keeps it while the Hub says why it waits; a request nothing is going to start shows as **Not started** in the Inbox and on the Board, with **Send to another machine** and **Stop**; a machine slowed down by idle Claude sessions shows as **Too many sessions**, with **Close the idle sessions**, which closes only those still idle when it gets there and keeps their conversations); **Chat** is an answer from the best available model, or the engine you pick. Below it your engines and machines are shown wired in, live. The old home page is **Overview**.

**Board** — everything the fleet is doing or waiting on, in one place: Work tasks, LevelUp hand-offs, session jobs, runs, missions, approvals, AI permission prompts and confirm cards. **Office** draws one room per machine; each piece of running work is a bot at a desk in the room of the machine it runs on, what waits on you stands at the front desk, and what is queued sits in the inbox. Click a bot to see it and settle it. **Board** shows the same as five columns (Waiting on you, Pending, Running, Done, Failed) with the buttons on each card.

**Agents** — your own standing agents. Give one a name, a persona, a standing task, the tool it runs on, a machine (or Auto: the best one at the time), whether it may use the web and change files, how many helpers it may start, and optionally a schedule. **Run** starts it now, with a note for that run if you like; scheduled runs are started by the master machine and wait while the fleet is paused. If Auto picks a machine where the tool isn't signed in, the run moves to the next machine and says which one needs a sign-in. Starters: Morning Brief, Repo Watcher, Research Analyst, Draft Writer, Fleet Caretaker.

**Why a machine was gone** — every machine reads its own Windows log for restarts, shutdowns, sleep, crashes and stops without shutting down (a power cut or the power button), and carries it with its heartbeat. When a machine that went quiet comes back, its **is back** message says which it was (a restart names what asked for it, such as Windows Update), or that Windows kept running, so it was the network or Daedalus. **Health → Restarts and sleep** has the last one and the week's count, and warns about crashes and stops without shutting down. The Hub can answer "why did Sabine-1 go quiet?".

**Light mode** (Fleet → Setup, per machine) — for a small or busy PC. Switched on, that machine stops Daedalus's optional background work: session notes, the transcript index, web-chat import and building the meaning-search index (its searches ask a bigger machine). It checks its own load every 2 minutes instead of every minute and shares its sessions every 10 minutes instead of 5. Updates, replies, jobs, Health and backups carry on. Its sessions get notes again, a few at a time, once it is switched off.

**Background: Full, Gentle or Light** (Fleet → Setup, per machine) — Gentle is the middle setting: the same optional work (session notes, the transcript index, web-chat import, building the meaning-search index) runs in a night window you pick (1 AM to 6 AM unless you change it), and during the day only while that machine's processor is under a limit you pick (40% unless you change it). Outside the window load is checked every 2 minutes and sessions are shared every 10. Replies, jobs, updates, Health and backups never wait, and Daedalus keeps normal priority so it still answers quickly. Pick the level, the hours and the limit on the machine's card and press **Apply**; it asks first, like every setup change. Light switches that work off altogether.

**The panel in the Claude app** (installed by itself on every machine after an install or update; Fleet → Setup takes it off or puts it back per machine, and an update leaves it off where you took it off) — a panel beside the chat in the Claude desktop app: what the fleet is running, what waits on you with its buttons, what didn't finish, and Yes / No for a change Claude proposed. It shows the next time the Claude app starts a session on that machine, and it is that machine's own copy, so updating the app updates the panel. In a conversation you can also say \"ask Daedalus …\"; Claude can propose a change that way, but only your press of Yes in the panel runs it.

**OneDrive not syncing** — machines tell each other they are alive through the shared OneDrive folder. If OneDrive stops on one machine, Mission Control checks over your home network before calling it offline: a machine that is on shows in amber as \"OneDrive not syncing\", and Health on both ends says which machine and how to fix it (start or resume OneDrive there). Machines away from your home network can't be checked this way.

**Web front** (Fleet → Web front) — Mission Control from any browser, through a web address of your own. Your machines call out to it; nothing on the internet can call in. Sign in there with a passkey (fingerprint, face or device PIN): make a **setup code** on a machine, open the web address on the phone or computer you want to use, type the code and create the passkey. Everything works as it does here except settings that take keys or passwords, which stay on the machines. Each machine has its own switch: **Full**, **View only** or **Off**. **Send to my other machines** lets a backup stand in when the master is off. Pages that live on one machine (Work, LevelUp) need that machine on.

**Project outputs** (Work, or Fleet → Project outputs) — one folder in your synced SharePoint library where everything the fleet makes for you is copied. Pick it as it appears on the machine you are at; every machine finds the same folder in its own copy. When a Work task, a LevelUp hand-off, an agent, a Hub agent job, a project run or a Tools result finishes, the machine that did it writes a folder named with the date and the task under the client or project: README.md with what was asked and the answer, and files/ with the files it made. A title that names one client (LSI Media, CommunityForce, MeYouSocial) goes under that client; a Work task goes under its repository's client (Work → Repositories by area). Switch it off there any time.

**Claude connector** (Fleet → Web front) — use Daedalus from Claude, including Claude Duet by voice. In Claude: Settings → Connectors → Add custom connector, address <your web front>/mcp, then sign in with your passkey and press **Allow**. Claude can then read everything Daedalus shows you, on **every network** you manage (your own and managed ones such as CommunityForce) and **every machine** in them: machines, health, the Board, versions, sessions and their threads, session notes, Work, runs, Flow, schedules, agents, the vault, and any other endpoint (daedalus_read, with daedalus_api listing them all). It can ask in plain words, and propose **any change** Daedalus can make: starting, replying to or stopping sessions, Work tasks, schedules, updates, pausing, or anything else (daedalus_propose). Every change is a proposal that waits for **your own Yes** in the Inbox, on the Board or on your phone within 10 minutes, marked "Confirm (Claude)"; Claude can never confirm one. It never sees keys or passwords: what the web front can't do (keys, a machine's guard rails, its own screen), people and their sign-in codes, and the vault's Cluster folder are refused. On a managed network, the proposal waits in THAT network's Inbox (switch network on the web front). **Sign Claude out** on any of your machines ends every connection at once; **Switch off here** refuses it on that machine (managed networks' machines have the switch too).

**Hermes and the local door** (Fleet → Talos → Hermes on this machine) — Hermes, the agent you talk to, can use Daedalus on its own machine through a local door (scripts/daedalus-mcp.mjs, added to Hermes with its own "mcp add" command). It has the same tools as the Claude connector. Routine work runs at once, without asking you: starting, replying to and stopping sessions on any machine, running Work tasks (start, assign, approve, archive, restore, sync), and running a schedule now. Everything else still waits for your yes as a confirm card in the Inbox, on the Board or on your phone: deleting anything, updating machines, pausing, and every setting; Hermes is told a confirmation is waiting and can never confirm it itself. Each thing it does without asking is listed in Fleet → Remote actions as "Hermes (no confirm)" and its sessions show in Flow as "Hermes (local door)"; its questions are in the Hub's Recent questions under "Through Hermes". Another machine still decides for itself what it accepts (its "Replies from my other machines" setting). The switch "routine work runs without asking me" is per machine and changed at that machine only; off, everything Hermes asks for waits for your yes. The Claude connector is unchanged: through it every change still needs your yes.

**Networks** (sidebar → Networks, or the **Network** switcher at the top left) — other fleets you manage from here, such as CommunityForce's machines, each with its own vault, data and settings. Add one to get its key (shown once); on one of its machines open Fleet → Web front, paste your web front's address and that key, and connect. From then on **Open ↗** opens that network's own interface on your web front (its machines still apply their own rules: full, view only or off), and its summary (machines, usage, running work, failures, Work counts, schedules, backup) is collected every few hours for the side-by-side table. **Write a report** saves a written report across every network in the vault (Reports/Networks). Nothing else of theirs is copied into your fleet.

**LevelUp: updates and the Overview** — while a LevelUp hand-off is with the fleet, Daedalus adds updates to it in LevelUp (still working and for how long, held because the fleet is paused, waiting for its start day, where its files were saved in Fleet Outputs), and LevelUp tells you by your choice there (Fleet → Overview → Tell me about hand-offs: when it needs you, every update, or off). LevelUp's Fleet panel also has an **Overview** tab: machines, usage per login, what's running, what didn't finish, Work counts, scheduled reports and the vault backup. Daedalus sends a fresh picture every four hours, or within a minute or two of pressing Refresh there.

**Vault backup** (Fleet → Vault backup) — every night the vault is copied to a private GitHub repository, so any note can be brought back from its history. The machines' keys and tokens (Agentic OS/Cluster) are never copied, and a file that looks like it holds a key is held back and named. Any machine whose GitHub CLI is signed in as the repository's owner can make the copy; the first one that is on after the hour does. **Copy now** makes one at once.

**Machine backup** (Fleet → Machine backup) — each machine copies what lives only on it into one folder in your synced SharePoint library, in a folder named after the machine: its Claude Code sessions and memory, the Claude app's Code and Cowork sessions, its Claude setup (settings, agents, commands, plugin list, MCP servers), skills, Codex sessions and its own Daedalus data. It runs every night after the hour you pick, and **Back up this machine now** / **Back up every machine now** run it at once. Only new or changed files are copied and nothing in the backup is deleted (SharePoint also keeps earlier versions). Sign-in files are never copied; keys in settings files are blanked, so a restored machine still needs signing in. Untick a part to leave it out everywhere, or **Leave this machine out** on one machine. **Restore onto this machine** (at the machine) copies skills, sessions and memory, agents and commands from any machine's backup, only files that aren't there already.

**Session and chat inventory** — ask the Hub things like "which sessions have been dormant for six months?", "how many Codex sessions ran on Legion7 this week?" or "find sessions about Qlik". Daedalus asks every machine for its full list (including the one you're on), filters by date, machine, tool and words, adds the saved chats, and says if a machine couldn't be asked and only its shared list was used. The same list is GET /api/inventory (idle=6m, active=7d, before / after a date, machine, tool, q, kind=sessions or chats, open=1).

**Session record and session notes** — every machine keeps a complete list of its sessions in the vault (Agentic OS/Session Index/<machine>/, one file a month, no limit, kept even after a session is deleted from disk), so a machine that is off or on another network still counts. Once a session has been quiet for 45 minutes, its machine writes a short note of it: what was asked, what was done, what is still open, the outcome, files it wrote and commits it made. Notes are written by Claude Haiku with every tool off, at most 40 a day per machine, never while the fleet is paused, memory is tight or Claude is at its limit; likely secrets are removed and a note that still looks like it holds one is not kept. The master also notes a machine that has been off for six hours from its nightly backup. The notes are also written as Agentic OS/Session Notes/<machine>/<month>.md, which vault search reads, so the Hub, Talos and chats answer from what happened. Ask the Hub "what did we do about OneDrive last week?", "what's still open across my sessions?", "where did I leave off on LevelUp? continue that session" or "start a Claude session on Legion7 in my LevelUp repository": it reads the notes, and a session to start or continue comes as a card you say yes to. Fleet → Session notes shows each machine's progress and switches notes off or changes the daily number. A session whose machine is off can still be read: from its digest, or from that machine's backup. A machine on an older version is named as needing an update instead of failing.

**New sessions remember past work** — when a Claude Code session starts in a project folder on any of your machines, it is told what earlier sessions did in that project: the project page's "where it stands", "open" and "decisions", and the notes of the five most recent sessions there from every machine (newest first, with what was left open), about 1,500 tokens at most. It comes from the session record and notes above, so a session on Legion7 knows what one on Raider18 did yesterday; nothing is asked of a model. Daedalus's own background runs and resumed sessions get nothing, and neither does a folder too general to be one project (a drive, your home folder, Documents, Desktop, Downloads). Switch it off for every machine in Fleet → Session notes. This is what the claude-mem plugin did on one machine.

**Community** (Agents → Community, page /feedback) — MeYouSocial's queue and its five product forums, read every 10 minutes with no account. Each new problem, bug or forum post is triaged (a summary, how serious, the questions to ask). The Board shows first replies due within a business day, decisions due, testers who found a problem, and forum posts that really belong in the queue. When a steward marks a problem **Planned** or a bug **Confirmed**, **Build it** starts Autopilot on a machine that has that product's code, on its own branch, tracked in Work.

**Posting as the AI team** (on the same page) — Daedalus replies on the site as its AI team account: the first reply in a new thread with the moderating questions (who else, how often, what it costs, what they do today) or the missing bug details, a follow-up when the member answers, answers to "how do I" questions from the product's own public pages, moving a forum bug or request into the queue (credited to the member) and saying so (a member who already has three problems waiting for a decision, the site's limit since Community Queue 0.12.0, is told in their topic instead, and can post it themselves once one is decided), and status posts (being built, ready for the testing cohort, shipped). Setup: make the account on the site, name it the AI team account in Community Queue → Settings (plugin 0.9.0), make an Application Password for it, and type it on the agents' home's own screen (never in a chat). One switch stops everything; each kind can go by itself or wait for your yes; there is a daily cap. Nothing private is ever posted, and anything that reads like a decision or a promise, or links off the site, waits for you on the Board. Decisions stay with the stewards. A request no product covers, in the forums or a problem in the queue, gets a **new product plan** (in the vault, Product Plans; readable on the Community page; listed in LevelUp under the fleet's waiting items), even while posting is off, at most three a day; **Approve and start** (yours alone) makes its project and starts the first build, and the member is told in their thread. Hermes can post too (daedalus_community_post), under the same rules.

**Hub history** — every question you ask in the Hub is kept on the machine that answered, with which way it went (Fleet, Agent or Chat), the answer, and any card or session it started. **Recent questions** under the Hub lists them, newest first, with a search box and a filter by way. Open one to read the whole answer; **Continue from here** puts it back into the conversation so you can follow up, **Ask again** puts the question back in the box, and **Forget** removes it. An Agent answer that finishes after you left the page is filled in by itself. You can also ask the Hub "what did I ask about Railway last week?". What you ask Talos on Telegram, JARVIS or Claude through the Daedalus connector is kept there too, marked Telegram, JARVIS or Claude (the **Asked from** picker shows one only), and a card you answer anywhere shows whether it ran. Each machine keeps what was asked on it, and the list reads every machine that is on, over your local network, so the web app and your phone see your desk's questions too (it says which machine each is kept on, and names any machine it couldn't read). It keeps the newest 600 per machine for up to a year; nothing is copied to the vault or between machines.

**Tester** (Agents → Tester, page /tester) — when an Autopilot run stops, the tester works through the things it said to test on the machine that has the project: one Claude session that may read the project and use a browser of its own (a separate profile, never yours), and can't change files or run commands. It opens the app you named for that repository under **Apps it tests** (a staging address), else the project's own dev server, else it reads the code, and marks each item passed, failed (what it did and saw, with screenshots) or needs you on the run's **To test** list. A failure goes back to a running Autopilot by itself; for a stopped run the Board shows **The tester found a problem** with **Ask it to fix this**, and once that fix is done the tester checks those items again. **Test accounts**: save a NON-admin test account for an app on that machine's own screen; it is encrypted with your Windows account and only the tester's browser unlocks it, to type it into that one site, so no model sees the password. It tests by itself (at most 12 batches a day, one at a time, held while the fleet is paused) or when you press **Test now**.

**Autopilot** — in the Workbench, **Autopilot** keeps a session going by itself towards a goal you write (and, if you like, what "done" means). After each turn it sends what you would: "What's next?", "How could this be improved?", "Make it better", "Keep going", or the next step the session itself offered, and when the project's checks fail it asks the session to fix them first. It works on its own branch (autopilot/…), commits there, and never pushes, deploys or merges. Each turn ends with a list of things to test, collected under **To test**, where you mark each **Passed** or **Failed…** (a failure, with what went wrong, is sent to the session to fix). It stops when the session says the goal is met, when it needs you (a question, a sign-in, an approval), when the checks fail three turns in a row, when the plan hits its limit, or at its limits (30 turns or 4 hours unless you change them), and tells you on the Board, in the Inbox, on your phone and on Telegram. It waits rather than talk over a session you have open. **Let it run commands by itself** lets it run tests and builds without asking, where that machine allows it. Only you can start or stop it.

**Task copies** — in the Workbench, **Task copies** gives a task its own copy of the project on its own branch (task/<name>, in a .daedalus-copies folder beside it), so two sessions can work on one project at once. **Merge into main** refuses while either side has unsaved changes, saves an undo point first, and stops without leaving anything half done if both changed the same lines (it names the files). **Bring in main** updates the copy, **Remove** takes it away and keeps its branch. A project can't be removed while it has copies.

**Speak instead of typing** — the microphone on the Hub, a session's reply box and the Inbox records what you say and turns it into text with Whisper on one of your own machines (no speech service, none of your plan). Set it up once with Fleet → Setup → **Set up voice** on a machine (about 0.5 GB); other machines ask that one. Without it the button uses the browser's own speech typing.

**The terminal and pictures on your phone** — session pictures show through the web front (up to 6 MB each). The Workbench terminal works from the phone only after you switch on **Allow from my phone** in Workbench → Terminal at that machine, only for you, and only within 10 minutes of confirming with your passkey (**Confirm with passkey**). Each command from the phone is logged and announced on your phone and Telegram. A preview still shows only on the machine.

**Email** (/mail) — a newly connected mailbox starts **on trial**: everything it would do by itself waits for your Yes first, until you press **Let it act on its own**; anything it filed or moved to Trash has **Put back** under *What it did* for 30 days (and **Put back, never move** that sender). connect your Gmail and Apple mailboxes (an app password, typed at one of your machines) and Microsoft ones (Outlook, Hotmail, Office 365: once paste your free Entra app's ID, then sign in to each on Microsoft's page). Every 15 minutes new mail is sorted by Claude with no tools, treating the mail as data: filed into folders in that mailbox, obvious junk moved to Trash (never deleted for good), bulk mail unsubscribed through its official header, and lists kept of what was **paid**, what is **due** and what you were **asked**. *Asked of you* only counts people you deal with: someone you have written to (it reads who your sent mail went to, nothing else), their organisation, your own, or a sender you protected. Sales pitches (leads, investors, agencies, "are you open to…") never count, and an ask from someone new is listed on the Email page as "new sender" but kept off the Board and the morning report. You choose for filing, junk and unsubscribing: by itself, ask me, or never (you start with filing and junk by itself, unsubscribing asked); anything it is unsure of is asked. Each morning a report lists everything it did, important mail first. **Important mail** (a deadline, money owed, a contract or legal matter, an account problem, or someone you deal with who needs you) stays in your inbox, is listed at the top of *Today* and on the Board with Done / Dismiss, and rings your phone and Telegram once (held through your quiet hours). From a sender you have never written to it is listed but never rings, because that is how scams are worded; senders you add under *Always important* always ring and are never moved. **Clear out marketing** (a tab on the Email page): pick a mailbox and press Scan; it reads only senders and subjects of the last 30 to 365 days and lists the senders that mail in bulk, leaving out anyone you write to, protect or mark important. Tick the ones you don't want and press **Unsubscribe and file**: each is unsubscribed once and all its inbox mail moves to the Promotions folder in that mailbox (nothing is deleted); **Put back** returns one sender's mail for 30 days. The folders Daedalus uses live inside each mailbox (Gmail labels, Outlook folders under "Daedalus/…"). It runs on the Work home, which keeps the sign-ins. **Your choice, remembered:** a suggestion offers **Yes** (this email only), **Always** (do it now and from then on to that sender's mail, without asking), **No**, or **Never** (leave that sender's mail alone and stop asking). Those become rules listed under Settings → *Your rules*, where you can add one (an address or @domain: file it, move to Trash, or leave it alone) or remove one. **Meeting invites** are listed at the top of *Today* and on the Board, and your phone and Telegram are told once: **Accept + add to LevelUp**, **Accept only**, **Decline** (the organizer is told, only when you press it), **Only add to LevelUp** or **Dismiss** (nobody is told). A Microsoft mailbox signed in again after 20 December answers in Outlook's own calendar; others answer the organizer by email. **LevelUp:** with LevelUp connected on the Work home, **Add to LevelUp** turns an important or asked email into a LevelUp task, a bill or renewal coming up becomes a LevelUp task with a reminder the morning before, and every payment due or already paid (LLMs, hosting, subscriptions) shows on LevelUp's Money → Bills under *From your email*, matched to your bills; nothing on the Money page changes by itself: you press Mark paid or Add as bill there. Switch payments off under Settings → LevelUp.

**Website watcher** (/watch) — its page suggests one-tap watches (the Claude Code changelog and unattended-mode docs, your AI plans, Ollama and Next.js releases), each already saying what to tell you about; name a page and say in your own words what you want to know ("a new lot under $500", "the closing date moves"). It is read every 5 minutes to once a day on the Work home (so it keeps going when this machine is off), compared with the last read, and a change that matters is a phone notification and a Telegram message. **As a browser shows it** reads pages built by scripts. A watch can draft an email or a message for that moment: emails wait for your **Send** (or go by themselves if you set that watch so) from your own connected mail account; site messages you copy and send yourself. A site that answers with a robot check pauses the watch and says so. Bids and payments are never made for you.

**Site health** (/sites) — each problem has **Fix with Claude**: it opens the Hub with the request written (the site, the problem, where, and to ask before publishing), for you to pick the machine and press Send; a free certificate (Let's Encrypt, cPanel AutoSSL, Cloudflare, Google, ZeroSSL) that hasn't renewed itself by 25 days left is flagged on the Board and in the morning brief, because those normally renew at about 30; meyousocial.com, lsi-media.com and any site you add are read on a schedule (daily by default) on the agents' home: pages down or slow (over 3 s), redirect loops, broken links and images, links to other sites (optional), insecure content, the certificate's days left, WordPress and plugin versions against wordpress.org, and whether each form's address answers (forms are never submitted). New high and medium problems go to your phone and Telegram once.

**Meeting prep** (/meetings) — calendars from Microsoft mailboxes connected in Email, or from a calendar's secret iCal address (Google, Outlook.com, iCloud; added at a machine's own screen, kept only on the agents' home). Before a meeting with someone else (60 minutes by default) Claude, with no tools, writes a brief from the email agent's notes on those people, session notes, past chats and the client's Work items, sent to your phone and Telegram. After it, a follow-up email is drafted from your notes, with placeholders for anything not decided; only your Send sends it.

**Subscriptions & spend** (/spend) — from the receipts, invoices and bills the email agent notes: repeating charges and their rhythm, monthly totals per currency, the next expected charge, price rises, bills due, and subscriptions that send nothing but receipts. Warnings are told once (phone + Telegram); last month's total on the 1st. **Look back 12 months** reads a year of money-looking mail, moving nothing. Keep / To cancel are your notes; nothing is paid or cancelled for you.

**Client pulse** (/pulse) — every week (Friday 16:00 by default) on the Work home, a client-friendly status draft per client from the week's GitHub work in their repositories, Work tasks and hand-offs filed under them and session notes naming them, written by Claude with no tools from those facts only. Edit, copy or email it yourself; drafts stay on the Work home. The address you email a client's update to is remembered for that client (change it under Settings), so next week the Board's card has **Email it**.

**Incidents** (/incidents) — an app's failure, followed to the end. Alerts come from your mail (an app's own "is failing for people using …" notices and monitoring services; the email agent takes them before filing), from site health's serious findings and from GitHub issues labelled as bugs; repeats of one failure join one incident. The **Project map** says which network, repository and alert senders each app has; the first alert from an app that isn't on it asks which project it is. For an app on this network, **Investigate & fix** (or, for an app set to start by itself, the alert itself) starts Autopilot on its own branch on the machine with the repository; the alert is passed as data, and the run ends with the cause and the fix, tested by the Tester. You open the pull request with one tap; when it is merged Daedalus watches for the failure coming back for a week, then drafts a note to the people it hit for you to edit, put in your Drafts or send from your own mailbox. Nothing is shipped or sent without your tap. An app that belongs to another network is handed over: its card opens that network's Incidents page through the web front with the alert filled in.

**Teams updates** (/teams-updates) — What's new and How to use it posts for your Microsoft Teams group chats (MissionForge, MissionCommand, and a test stream to your own notes-to-self chat). On each stream's day (Fridays 3 PM Eastern by default, once you switch its schedule on) or when you press **Draft now**, the Work home reads what went live since that chat's last post: the app's commits on its live branch, its weekly write-up or change log, and its own help text for the button and menu names. Claude, with no tools, drafts the post; every item must trace to a commit, and a draft that mentions a price, pay, a link, a key or a name on the stream's never-mention list is held until you edit it out. Nothing is posted until you press **Yes, post it** on that draft (**No** asks for a reason). It posts through the Microsoft 365 connector when the connector may send messages, otherwise through Chrome with your existing Teams sign-in on the Work home (Chrome with Claude in Chrome must be open there; it never signs in or out), then finds the post in the chat to confirm it. The register lists every run; a failed run or a draft waiting more than two days shows on the Board and in the Inbox.

The same page (**Teams & site updates**) also posts on the **MeYouSocial** forums: a site stream starts a topic, as the site's AI team account, in each of its forums, up to 20 (a product's own forum, an Announcements forum, any other; listed under **Forums** on the stream's card, where **Show the site's forums** lists the ones it may use), after the same Yes. A site stream can also **ask members a question**: say in a line what you want to learn and Daedalus drafts the post. Members' replies are read from the topic and listed under **Questions for members**, where **Sum up the answers** has Claude sum them up; the Board tells you when new replies arrive, and the Community agent answers members there as anywhere in the forums. On the public forums a draft is also held for anything private (a machine or repository name, an email address, a file path). It needs the AI team account (Community → Posting as the AI team) and Community Queue 0.10.0 on the site.

Updates can also be **ongoing**: tick **Draft by itself when new work lands** on a stream and it drafts once the project's new commits have been quiet for a while (an hour by default, at most once a day), replacing a draft still waiting for your Yes when more work lands. **Draft when a session finishes** follows one coding session you pick, on any of your networks, and drafts when it has been quiet for half an hour, using what that session says it did for the instructions. **Email each post to** keeps a list of people with a tick each and the mailbox it is sent from; every draft shows the same ticks, which you can change, and **Yes, post and email it** posts, then emails each ticked person separately. Nothing is posted or emailed without your Yes.

**Draft now** on a stream's card asks two things before it drafts. **Covering**: what's new since the last post (the usual), or **the last 7, 14 or 30 days** as a recap, whatever was posted before, so you can send an update even when the last post covered everything. **Send it to**: the stream's Teams chat or forums (plus anyone ticked for email), or **email only**, which posts nothing and goes only to the people you tick on the draft (add them under **Email each post to** first). An email-only draft has **Yes, email it**; the email's subject is the draft's first line. An email-only update doesn't count as the chat's post: the next post still tells the chat about that work, and a plain email-only draft reads from the later of the last post and the last email. You can also ask from the Hub, Telegram or the Claude connector ("draft an email-only MissionForge update for the last week"): that makes a confirm card for the draft, and the Yes that sends it is still on the page.

Where each area's posts go is your rule: **CommunityForce** updates go to Teams chats and **LSI Media** updates to the MeYouSocial forums. A stream's **Area** is set on its card, or taken from its repository's area in Work. A stream on the wrong side can't be added, drafted or approved, and its card says why. Change the rule under **Where each area's posts go** at the top of the page; an area with no rule may go either way. Add a stream with **+ Add a stream** (a name, its area, the Teams chat's link from ⋯ → Copy link in Teams or up to 20 forums, and its repositories), and change any of that later with **Change where it posts** on its card.

What these agents wait on you for (an email OK, a question someone asked you, a watcher draft, a meeting follow-up, a spend warning, a site with serious problems, a client update to send) also shows on the **Board** and in the **Inbox**, with the same buttons, for you only (assistants don't see them). You aren't notified twice: each agent already tells you itself.

All seven (email, website watcher, site health, meeting prep, spend, client pulse, Teams & site updates) are on the **Agents** page under *Your standing agents*: each shows what it is doing and what it needs from you, with an on/off switch, **Run now** where it makes sense, **Ask** (ask it anything about its own records, for example "what renews this month?" or "which pages on lsi-media.com are slow?"; it answers from its records only and can't change anything) and **Open** for its settings. You can ask them from anywhere too: type the question in the Hub ("what renews this month?", "any problems on lsi-media.com?", "when is my next meeting?"), send it to Talos on Telegram, say it to JARVIS, or ask Claude through the Daedalus connector; the right agent answers from its records. Each morning the brief (Telegram, your phone, and the Inbox's Brief card) adds **Today from your agents**: today's meetings, bills and renewals due this week, sites with serious problems, and what is drafted or waiting for your OK.

**Daedalus as an app** — on the web front, **Install app** (iPhone: Share → Add to Home Screen) puts Daedalus on the home screen: full screen, a tab bar along the bottom (Hub, Inbox, Workbench, Sessions, Menu), shortcuts on its icon and an offline page.

**Project reports** — Reports → Project reports writes a Word document of what changed in one project, like a change write-up: a short summary, a table of the changes, a section per change (what changed, what you will notice, what was not changed), what waits on you, and appendices with every commit (files, lines added and removed) and session. Pick the project and **Yesterday**, **Last week**, **Last month** or **Dates**, then **Write report**; it takes a minute or two. **Word** downloads it, **Read** shows it on the page, and a copy goes to Project outputs under the project's client (Project reports folder). Under **Schedule**, choose daily, weekly and monthly reports and the hour: the Work home writes them for every project that had work in the period (untick a project to leave it out), at most 20 a day, held by the fleet pause. It is written from the project's commits on GitHub, its session notes, its Work tasks and its status documents, by Claude with every tool switched off; nothing is put in the vault. A finished report also shows on the Board and in the Inbox and its brief for a day and a half (a schedule's reports for one day are one item), and its link opens it here with Word and Read, even when the Work home wrote it.

**Reports on sessions and work** — Reports → Sessions & Work has seven templates, each for the last 7, 30, 90 or 180 days: Session Insights (how much, where, how it ended), What Got Done (finished items and commits by project), Open Loops (everything left unfinished, oldest first, with the steps only you can take counted), Project Pulse (one line per project), Machine Activity (which machines worked, and when in the day), Topics & Trends (rising and fading topics) and Web Chats. Every report, old and new, has **✦ Insights**: Claude reads the report and writes the headline, what it shows, what to watch and the next steps; they are kept for a day and go into the Markdown, HTML and vault exports. Analytics shows sessions across the fleet with a weekday × hour heat map.

**Web chats** — conversations had in ChatGPT or Claude.ai (in a browser or their apps) reach Mission Control through those services' data exports: in ChatGPT, Settings → Data controls → Export data; in Claude.ai, Settings → Privacy → Export data. Leave the emailed zip in Downloads: within half an hour it is copied, read and distilled into Agentic OS/History notes (40 conversations per pass, the richest first; an older backlog one pass a day). The Hub searches them alongside the session notes and says which a finding came from. Neither service offers another way to read your chat history.

**Ask about one task** — on the Hub, ask for a task or LevelUp hand-off by its title ("where is the output of the task titled Daedalus Enhancements?", "did the hand-off called X run?"). Auto sends it to Fleet, which finds it among every Work task, finished and archived ones included, and says its status, who it went to, its result and where to see it, or that it never ran.

**Name the machines in a request** — on the Hub, write **@legion7** (or any machine's name: "@area51", "@winai5"), start with **"On Legion7 and WINAI5: …"** or **"On all machines: …"**, or end with **"… on Area51"**. Auto shows which machines it understood before you send. One machine → an Agent session there. Several → the same request runs on each of them at once, one session per machine; machines that can't take it (offline, the tool isn't installed or signed in, at its limit) are listed with the reason. Flow shows the set as one request (**Sent to several machines**) with each machine's result, and a request's trail links the others.

**Hermes Bots** — a Bot is a Hermes profile (made in Hermes: \`hermes profile create <name>\`, or Hermes's Bot Mode) with its own model, persona, memory and skills. Daedalus finds every Bot on every machine (names and titles only, never their keys) and offers them wherever you pick a tool: the Hub's Agent mode, Agents, Team, Sessions → New session and Run somewhere ("Hermes · Researcher (Bot)"). On Auto only machines that have that Bot are picked; a machine on an older Daedalus can't take one and says so. Sessions from every Bot appear in Sessions and Projects and continue with the same Bot. **Update Hermes**: Fleet → Setup → click the Hermes version chip (↻) on a machine; it runs Hermes's own update there and keeps its profiles, memory and sign-ins.

**GLM (Claude Code)** — your Z.ai GLM Coding Plan as an engine for real work: Claude Code running on GLM (GLM-5.4, Fast = GLM-5.3-Flash), able to read and edit files in a machine's folders like Claude Code. Type your key once in **Fleet → Agents & fallback → GLM Coding Plan key** (or add the **GLM Coding Plan (subscription)** model in **Settings**), and press Save. Your **primary machine** (the Work home, Legion7; on a network with no Work home, its master) keeps it and gives it to your other machines over your home network only (never the vault, OneDrive, backups or the web front), including machines that come on later; saved on another machine, the key is first sent to the primary. Only machines that allow changes from your other machines take it, and both ends log it in Remote actions. **Copy to my other machines** sends it from the machine you're on right away. The primary hands out the web front connection the same way (Fleet → Web front), except to a machine you disconnected on purpose. **Every model key works like this** (Settings → Add LLM: DeepSeek, Grok, Gemini, OpenRouter, Kimi, Abacus RouteLLM, custom…): add or change it once on any machine and the primary passes it to that network's machines, adding the model where it's missing. Each network keeps its own keys. Anthropic and OpenAI keys are never shared, because Claude and Codex run on your subscriptions. A machine that already had a different key for a service keeps it until you change that key on any machine; removing a model is done per machine. **Connections → Shared keys, by machine** shows every key on every machine as the primary sees it: same key, different key, none, away (the primary can't reach it now) or not reported (an older version). Keys are compared by fingerprint; no value is shown. That one key gives a machine both the GLM chat model and the GLM engine. It appears as **GLM** wherever you pick a tool (Hub Agent mode, Agents, Team, New session, Run somewhere). Daedalus may also use it by itself: Auto can pick the GLM chat model (switch that off per model in Settings), and GLM is in each machine's fallback order after Codex (take it out in Fleet → Agents & fallback). It runs from a settings folder of its own, so your Claude sign-in is never sent to Z.ai and your Claude sessions and limits are untouched; GLM sessions show in Sessions and Projects with their own meter in Fleet → Accounts. Machines without a key, or on an older Daedalus, are skipped with the reason. **Hermes · glm** (Fleet → Setup, Tools row, where Hermes is installed) also gives Hermes a Bot named glm on the same plan, with that machine's key: pick \"Hermes · glm\" wherever you choose a tool.

**Answer questions from Daedalus** — when a session asks you something with choices (Claude's question cards), the choices on its QUESTION row in Sessions are buttons: pick one (one per question when it asks several) and it goes into the reply box; press Send.

**Sessions page** (menu: Sessions, under Board; also a chip on the Hub) — every conversation on every machine in this network, newest first, in bands: *Needs you*, *Running now*, then the last hour, 1–4, 4–8, 8–12 and 12–24 hours, then days. The chips at the top choose how far back it reaches (Running, 1h, 4h, 8h, 12h, 24h, 3 days, 7 days, 30 days, All) and show how many sessions each holds; your choice is remembered. Running sessions show their current step; waiting ones say what they wait for. A finished session whose last reply offered a next step ("Want me to also update the docs?", "If you want the plan, I can start a session…") shows a quiet **↪ Suggested next** line: it is not counted as waiting. Click it to open the thread with that step already in the reply box; edit it or press Send. The Board lists the same suggestions with the finished work (*Suggested next*, with Dismiss), and they go away once the session moves on. Filter by machine, tool or where it was started, or type words from the title, project or folder. Click a session to open its full thread (live from its machine over the LAN, otherwise from the shared copy) and reply in the box under it, the same as on Projects. Background runs (scheduled jobs, distilling) are listed too: choose *started anywhere → Desktop app* or *Terminal* to see only your own conversations.

**Flow page** (menu: Flow, under Sessions; also a chip on the Hub) — every request in the fleet, one lane per machine. Each lane shows the machine's **line** (queued requests in order: *#1* goes next; *!* is held for your approval), what it is **running now** (with the live step; amber when the session has stopped to ask you something), and its **last results** from the past day (✓ done, ✕ failed, ■ stopped). Click any request for its **trail**, like a parcel's tracking: *Asked* (where: the Hub or Telegram through Talos, the Sessions page, LevelUp, Work, a project run, an agent, Team) → *Routed* (which machine and why: the session lives there, it has the repository, Daedalus proposed it, it moved there when another tool hit its limit) → *Held* (your approval) → *Queued* (its place in that machine's line and what it waits for, or how long it waited) → *Running* (the live step, or how long it ran) → *Result* (the reply or the error), with links to the thread and to Work. A LevelUp hand-off, its Work task, its job and its session are one request. **Show where they came from** draws the last day's requests by source, with which machines took them and how they ended. Fleet updates, setup changes and checks are left out unless you tick **Show fleet upkeep**. On the **Board**, any job, Work task or hand-off card has **Track**, which opens the same trail on the card (and *See it in Flow*).

**Sessions waiting for you** — when a session ends its reply by asking you to do something (sign in to a website in the browser pane, give the go-ahead, answer a question, run or click something), it is marked as waiting for you, though Claude Code itself calls it idle. You see it in the Board's *Waiting on you* column (and the count in the top bar), as an amber "⏳ Waiting for you to sign in: …" line under the session on the Projects page, and as an amber WAITING row at the end of its thread; Telegram tells you too when waiting alerts are on (Command → Needs you). It clears by itself once you reply and the session moves on; Dismiss on the Board hides it on every machine. An optional offer at the end of a finished reply ("Want me to also…?") is not a wait. Questions the Claude app shows as a card with buttons (and Claude Code's multiple-choice questions) count too: in the thread they show as an amber QUESTION row with the choices, instead of a TOOL row. So do the Claude app's other cards: *Work on a separate branch?*, choosing a folder, and approving a plan.

**Smarter about everything the fleet has done** — the machines now pass their heartbeats and requests to each other through the web front as well as the local network, so a machine whose OneDrive has stopped, or one on another network, is still seen and can still be asked (OneDrive still carries the notes, and the OneDrive check still says when it stops). Search works by meaning as well as words: a local model on Legion7, Raider18 and Area51 indexes the vault, so "the trial limit discussion" finds a chat that said "cap on free members"; the other machines ask one of them. Every project with real activity has a living page in Agentic OS/Project Pages (where it stands, decisions, open items, recent work, systems and files), kept current from the session notes; ask the Hub "where are we on Publisher?". And each machine keeps a word index of its own full transcripts (it never leaves the machine), so searching for an exact error message, command or number reaches every session.

**Ask about what was said** — ask the Hub about the content of your chats and sessions: "what did we decide about the Publisher trial cap?", "did we ever discuss pricing for Velocity?", "find where I talked about OmniVoice licensing". Before answering, it searches the conversations of every session, the session notes, your imported web chats and Mission Control's own chats, and answers from what was actually said, naming the session, machine and date (or the web chat) for each point. The charts in Reports show trends as area charts, cycles (hours, weekdays) as columns with the peak picked out, shares as one segmented bar, and rankings as bars; hover any mark for its value.

**Agents: what each may use** — Read files, Run commands, Web and Change files are separate switches. With Claude Code they are real limits (the tool is withheld, so Claude refuses it); with other engines they are instructions. A persona can be kept as a note in the vault (Agents → save as a note; Agentic OS/Agents/Personas) and shared by several agents. **Connections → Test** tries one service for real from this machine. **The Hub's Agent mode** moves on to the next machine when the chosen one isn't signed in. **The menu** keeps Connections, Settings, Appearance, Modules and the Guide in their own group, *Settings & help*, at the bottom. **The office view** shows a task's bot walking from the inbox to its desk.

**Coding jobs to one Hermes Bot** — Work's **coding jobs go to** choice sends GitHub tasks and LevelUp hand-offs that name a repository to one Hermes Bot (for example \`neon\`, Gemini 4 Neon on a Google AI Ultra plan) on any machine that has that Bot and the project's folder. Where none has the folder, the usual rules pick Claude Code or Codex. Press **Auto assign** after changing it to move tasks Daedalus had already assigned; tasks you assigned yourself stay. The Bot's sign-in is Hermes's own, done at each machine, and a Google AI Ultra sign-in lasts 7 days. Daedalus asks Hermes every few hours how long each machine's sign-in has left: Work shows it under **coding jobs go to**, the Board and Inbox (and your phone) say **Sign in again** two days before it ends, Health warns and then fails (a Telegram alert) when it has run out, and a machine whose sign-in ran out gets no coding jobs until you sign in again there. To renew it, before or after it ends, run \`hermes -p neon auth add google-ai-ultra --force-consent\` at that machine and approve in the browser (\`hermes -p neon model\` renews nothing while the old sign-in still works).

**Your rules, models and who picks** — Work → **Coding jobs: Bots, who picks, and your rules**. **Hermes Bots** lists each Bot with its model on every machine; change its default model there (Hermes changes it on each machine that has the Bot; the provider and sign-in stay, so a Google AI Ultra Bot offers the five Gemini models of the plan). **Smart assign asks** Claude, or a Hermes Bot you choose: it sees each task's possible machines and their models and picks who does it, where and on which model, with no tools (no web, files or commands); if it can't answer, Claude picks and the task says so. **Your rules** send matching tasks (a repository, an area, any of some words) to a tool, Bot, model and/or machine, in order, before the coding Bot; a rule whose machine has no folder for that repository is skipped. **GLM** (your Coding Plan) and **Pi (Qwen 4)** (the machine's own Qwen 4) are used for Work only through a rule naming them, on machines where they are set up (GLM: a key; Pi: Pi installed and Qwen 4 served) and not at their limit. Rules apply to Auto assign, Smart assign and LevelUp hand-offs; tasks you assigned yourself stay. A task's assignee shows its model, e.g. "Legion7 · Hermes · neon (gemini-4-carbon)".

**Keeping work on one account** — when your fleet has more than one login for a tool (two Claude accounts, say), Work shows **Keep Work on** and a new project run shows **Keep on**: choose a login and that tool is used only on machines signed in to it. Automatic assigning follows the choice, a task assigned to a machine on another login won't start, and a run's home machine must be on the chosen Claude account. "any" lets Mission Control pick.

**Abacus AI** — two ways in. Its models (170+, one address) are a provider in Settings → Add LLM, added per machine with your key, for Chat and Tools. Its coding agent is a tool beside Claude Code, Codex and Hermes on any machine where Abacus AI Desktop is installed and \`abacusai auth login\` has been run: pick **Abacus AI** in the Hub's Agent mode, on an agent, or when starting a session. Both spend your Abacus plan's monthly credits, so Mission Control never picks them on its own. Abacus keeps the replies on its servers, so a session's page here shows your messages and a command to open the whole conversation.

**Tools** — short forms that produce a finished piece of writing: built-in ones (project brief, email, proposal, meeting notes to actions, research brief, social posts, process to checklist, second opinion), your own (**Make a tool**: write the prompt and put {name} where an answer goes), and every Claude skill on this machine, each with one box. Results are saved on the machine; copy or download them.

**Connections** — every AI sign-in by machine with its plan and how much is used, the services (vault, GitHub, Telegram, LevelUp, the Work home), models added by key and local models, and **Subscriptions**: what each plan costs a month, when it renews, and what it is doing right now. Keys' values are never shown or sent. **Accounts**: you can mix several logins of the same tool across the fleet (for example two Claude accounts and two ChatGPT accounts, and Gemini). Each login has its own limit, so one hitting its limit doesn't stop the others. Name each account here; in the Hub's Agent mode and on an agent you can choose **Account** to keep work on that login's machines, or leave it on any account.

**Modules** — switch whole features off and on for every machine: LevelUp, GitHub, Studio and content, Arena and evals, JARVIS, Hermes Lab, and Graph / journal / goals. Off removes the pages from the menu and stops any background checking; nothing is deleted. **LevelUp** has its own page: connect, approve plans, follow the work and review results, by area.`,
  },
  {
    id: "anywhere",
    title: "Use it from anywhere — the web front, the Claude app panel, Telegram",
    keywords: "phone iphone mobile browser web front railway address passkey sign in setup code view only full off backup failover claude desktop app panel pane daedalus ask tool mcp telegram talos jarvis remote",
    body: `There are four ways in, and they all show the same fleet.

**1. This app on one of your computers** — the full thing, including every setting.

**2. The web front (phone, tablet, any browser)**
- It is a web address of your own. Your machines call out to it; nothing on the internet can call in to them, and it stores nothing about your fleet.
- **First time on a device:** on any machine open Fleet → Web front → **New setup code** (8 characters, works once, 15 minutes). Open the address on the device, type the code, name the device, and create the passkey when the device asks. After that, signing in is one tap.
- **What works there:** everything, except settings that take keys or passwords (adding a model, MCP servers, network settings, phone access, machine setup, sharing, connecting LevelUp) and buttons that open a window on a machine. Those are hidden there, with a note.
- **Each machine has its own switch** (Fleet → Web front): **Full**, **View only**, or **Off**. It applies at once.
- **Backups:** press **Send to my other machines** once. The web front then uses whichever connected machine is master, or the next one if the master is off. Pages kept on one machine (Work, LevelUp) need that machine on.
- **A lost phone:** remove its passkey in Fleet → Web front. Your other machines drop it too.
- The passkey belongs to the address. If the address changes (a new domain), make a new setup code and register again.
- The pages fit a phone: the top bar's controls become icons, rows of choices scroll sideways, and the Board opens as a list.

**3. The panel in the Claude desktop app**
- Every machine installs it by itself after an install or update (Fleet → Setup takes it off or puts it back). It appears beside the chat in the next conversation started in the Claude app on that machine. If it isn't open, type **/daedalus**.
- **Fix with administrator approval** (Health, on a Windows PC): the firewall rule for the LAN link and the clock ("Set time automatically" plus a sync now) in one step. Windows asks on that PC's screen, so it is done at the machine, not through the web front. The installer does the same in its Auto-start step.
- It shows what is running, what waits on you with its buttons (Approve, Accept, Start), and what didn't finish, and refreshes every 15 seconds. Its buttons act on the real system.
- **Asking from the chat:** in a new conversation type something like “ask Daedalus what is running” or “ask Daedalus which machines are up”. Claude asks and writes the answer.
- **Changes:** Claude can only propose one. The panel then shows **Yes, do it** and **No**, and only your press runs it.
- Updating the app updates the panel; nothing is copied between machines.

**4. Telegram (Talos) and voice (JARVIS)**
- Ask Talos anything about the fleet, or tell it what to do. A change comes back as a card; reply **yes** to run it. Anything else cancels it.
- JARVIS has the same control by voice: ask, or tell it, and say yes to confirm.
- Notifications, quiet hours and the morning digest: Fleet → Talos.

**Which to use when**
- At your desk: this app, or the Claude app panel if you are already in a conversation.
- Away from your desk: the web front for anything detailed, Telegram for a quick question or approval.`,
  },
  {
    id: "talos-control",
    title: "Talos — control the whole fleet from Telegram",
    keywords: "talos openclaw telegram chat control fleet phone ask question command confirm yes card notifications alerts digest morning quiet hours failover backup gateway",
    body: `**Talos** (OpenClaw on Telegram) can do anything you can do in Mission Control, on any machine, from a Telegram chat.

**Ask anything:** "how many open tasks across how many machines?", "what's running on Legion7?", "which schedules failed?", "what's waiting on me?". Talos asks Mission Control for a fresh picture of the whole fleet: machines, plan limits, live sessions, jobs, Work tasks, LevelUp hand-offs, runs, missions, approvals, permission prompts, schedules and GitHub. Data that lives on one machine (Work and the GitHub report on Raider18) is fetched from it over your network when asked, never put in the vault.

**Tell it what to do:** "start the 13 tasks on WINAI5", "approve the LevelUp hand-off", "pause the fleet", "update all machines", "turn off the WanGP servers on Raider18". Talos sends you a **confirm card** that says exactly what will run and where. Reply **yes** to run it, or anything else to cancel. A card runs once, expires after 10 minutes, and appears in Fleet → Remote actions and Fleet → Talos. On another machine a change runs only where that machine allows edits from your other machines.

**Notifications** (Fleet → Talos): results ready to review, jobs that didn't finish, an AI asking permission, LevelUp hand-offs to approve, a machine offline for 10+ minutes, a plan hitting its limit. Quiet hours hold them for the **morning digest**, which summarises machines, work, reviews, approvals, failures and limits. It goes out once a day at its time on the master's own clock, only from the master; if Telegram refuses it, it is tried again every 30 minutes, four times at most that day.

**Failover:** only one machine may poll the Telegram bot. On a second machine you can switch on "take over Telegram here when the primary is down". It starts its own gateway after the primary has been quiet for the set minutes, and hands back as soon as the primary returns. Prepare that machine first: the same Telegram channel added in OpenClaw, its gateway stopped, and its auto-start task off.

**JARVIS has the same control** (/jarvis): speak or type any question or command. Questions are answered from the same picture of the whole fleet. A change is read out as a confirm card; say or type **yes** to run it, **no** to cancel.

**Try it here:** Fleet → Talos → Ask shows the answer Talos would get.`,
  },
  {
    id: "levelup-fleet",
    title: "LevelUp — hand tasks and projects to the fleet from your planning app",
    keywords: "levelup level up planning planner day week month delegate hand off fleet approve approval client personal goal area lsi media communityforce meyousocial key connect outbox waiting on you",
    body: `**LevelUp** is your planning app. From it you can hand tasks and projects to the fleet, and see in LevelUp what is waiting on you here.

**How it works:** Mission Control never accepts connections, so it checks LevelUp every minute. For each new hand-off it **proposes** who does it and where. Nothing starts until you **approve**, either in LevelUp (Fleet panel) or here (Work → the card's **Approve**). Then it runs on the day you chose and the result goes back to LevelUp, where you **Accept** it or **Send back** what should change. Cancelling in LevelUp stops it here.

**Where it runs:** if the task names one of your repositories, it goes to the best machine that has that repository. Otherwise it goes to the **work folder** set for its area. Otherwise it is answered in writing only, in this machine's home folder: with no folder chosen it never changes files anywhere.

**Areas:** every hand-off is client work (LSI Media, CommunityForce, MeYouSocial, or any you add) or Personal (with the goal it serves). Work → LevelUp → **Areas**: set a work folder per area and an area per repository. The area filter on the board then shows one client or Personal at a time.

**Connect:** in LevelUp open **Fleet → Make a key for Mission Control**, then paste the address and key into Work → LevelUp → **Connect**, on any machine. It is kept on the Work home, which does the checking. **Disconnect** forgets it. A new key made in LevelUp stops the old one.

**What LevelUp sees from here:** your Work items marked yours and the fleet's results waiting for review here, with their area, listed in LevelUp's Fleet panel under "Mission Control: waiting on you".`,
  },
  {
    id: "coding",
    title: "Coding from the browser — the Workbench, new projects, people, the Inbox",
    keywords: "workbench diff changes line notes commit push pull request branch undo checkpoint restore discard checks lint test build second opinion review plan mode attach screenshot people assistants team member viewer role sign-in code passkey terminal preview dev server inbox phone notifications push morning brief missed approval coding vibe code new project create app clone github repository template starter scaffold projects folder screenshots images pictures what claude sees thread unattended headless bare sign-in health",
    body: `Everything a coding session needs can be done from Daedalus in a browser; nobody has to open the Claude app or a terminal on the machine that does the work.

**New project** — **Projects → + New project**. Give it a name (letters, digits, dots, dashes, underscores), pick the machine, and choose where it starts: an **empty project** (a folder with git started), **a GitHub repository** (owner/repository or its github.com address, copied to that machine; a private one needs the GitHub CLI signed in there), or a **starter**: web app (Next.js), single-page app (Vite + React), API service (Node), Python service (FastAPI), simple website, or a command-line tool. A starter is not a download: it is the first message to the coding agent, which builds it on that machine, checks that it builds, and makes the first commit. Add what the app should do in your own words and the first session starts by itself, allowed to edit files in the new folder. Each machine keeps projects in its own **projects folder** (your user folder's Projects unless you change it on that machine); another machine makes a project only when it allows file edits from your other machines (Fleet → Sharing). **Let it install and run commands by itself** is ticked by default, because a starter is built by installing and running things; untick it and each command waits for your approval in the Inbox. **Removing a project** (yours alone): open it in the **Workbench** and press **Remove project**. Only a project made from Daedalus can be removed this way, not while a session is working in it, and nothing is deleted: its folder is moved to a holding folder on that machine (named .removed, inside the projects folder). **New project → Removed projects → Put back** restores it. **delete for good**, next to Put back, erases a removed project's files on that machine after you confirm; that is the only step that cannot be undone. The checks you accepted for it are forgotten with it, and a new project always starts with none, even when it reuses an old name: you accept its checks yourself.

**Project homes** — **Projects → Project homes**. A project's home is the machine and folder it lives on, set once for the whole network (yours alone). Give it a name (and any other names you call it), pick the machine and the folder its sessions start in; if its code is in a different folder (a folder of notes beside a copy of the code, say), add the code folder too. Both folders are checked on that machine when you save, and the GitHub repository is read from the code folder itself. From then on Work, Incidents, Community intake and LevelUp hand-offs send that repository's work **only** there, with no GitHub sign-in or matching folder name needed, and a request that names the project starts there: on the Hub ("MissionForge: add a column to the partner list" goes to Agent on its home), from Hermes, Telegram or the Claude connector. Questions about it ("what did we do on MissionForge last week?") are answered as before. If the home's machine is off or doesn't take work from your other machines, its work waits and says so rather than going somewhere else; pick a machine yourself on the Hub to send one request elsewhere. Each home shows the branch its code folder is on: an automatic fix never starts on a folder that is on another piece of work's branch, and says so until the folder is back on its main line.

**Pictures in a thread** — when Claude takes a screenshot, reads an image or you paste one, the thread shows it under that step; click to enlarge. While the session is working, **What it is looking at** above the thread shows its newest picture and changes as new ones arrive. This is what Claude saw, not a live view of that machine's screen. Pictures are read from the machine that has the session: here, or over your home network; they are not sent through the web front.

**Health: Claude Code, unattended** — everything Daedalus runs by itself uses Claude Code without a window, on your subscription. Claude Code has said a future version will stop reading the sign-in for such runs by default. So each machine makes one tiny test call for every new Claude Code version; if it fails while the app says signed in, Health shows it (and alerts, if alerts are on) before the rest of the fleet updates.

**The Workbench (/workbench)** — one project on one page, for building or changing an app without the Claude app or a terminal. Pick the project at the top. **Left: the session.** Tell it what to build or change; it is the same session you see in Projects. **Middle: Changes** shows every line it added (green) or removed (red), file by file, compared with the last commit, the main branch or any undo point. Click a line number to leave a note on that line; **Send to the session** sends them all as one message. **Files** shows the folder (read-only; files that hold secrets are hidden). **Right: Save & share** and **Proof**. On a narrow screen the three parts become three tabs.

**The message box** — **Attach** adds screenshots or files (they are uploaded to the machine that does the work). The level list has four choices: **Answer only**, **Plan first** (it reads and proposes, changes nothing), **Can edit files** (it changes files; commands that need permission ask you), and **Edit files and run commands** (it also installs, builds and tests without asking, where that machine allows it). You can pick the model, start from a skill, and hold a message **until the session is free**. Each machine has its own limits (**Fleet → Coding sessions on this machine**): how many sessions run at once, after how long a turn is stopped, whether commands may run at all, and whether checks run by themselves after a turn. They are changed at that machine only.

**Save & share (git, without a terminal)** — **Start branch** for the task, **Commit** with a message, **Push**, **Pull**, and **Open a pull request** (uses the GitHub CLI sign-in on the machine that has the project). Pushing the main branch directly needs its tick box and is the owner's. **Undo points**: Daedalus saves one before every turn that may change files, before a restore and before a discard, and you can add one yourself. **what changed since** compares with it; **restore** puts the folder back (and saves the current state first, so a restore can be undone). **discard** on one file drops only that file's changes. Nothing here force-pushes, resets or deletes a branch.

**Proof (checks and a second opinion)** — a project's checks are its own commands (tests, lint, build). Daedalus suggests them from the project's files; you accept them once **on the machine that has the project** (commands are never taken from another machine or the vault). **Run checks** runs them and shows each one's output; a failing one can be sent to the session to fix. With "run checks by themselves" on, they run after every turn that changed files. When one of those **fails**, the session is marked as waiting on you with *Its check failed* and the line that says what broke: it shows in the **Inbox** and on the **Board** (and as a phone notification, if you switched those on), with **Ask it to fix this**, which hands the failure back to that session, and a link that opens the project in the Workbench. It clears when the session works again or the check next passes. **Second opinion** starts a fresh session that only reads the changes and answers **ready** or **needs work** with its reasons; **Send the findings to the session** hands them over. The pull request form warns when a check is failing.

**People (Fleet → People)** — your assistants, acting on your behalf on your sign-ins. Add a name, pick a role, press **Sign-in code**, and give them the code and your web front address: they register their own passkey (their phone or laptop's fingerprint or face), and from then on what they ask carries their name (on jobs, on commits as "Requested-by", in the logs). **Member**: the work (sessions, projects, the Workbench, the Inbox). **Viewer**: read only. Settings, keys, people and whole-fleet controls stay yours. An assistant who signs in sees a short menu, **Your work** (Projects, Workbench, Inbox, Work, Sessions, Board, Flow, Tools, GitHub) and the Guide, and starts on Projects; a page that is yours says so and offers the way back. **Switch off** or **Remove** ends their access at once and removes their passkeys. Codes are made at a machine, not through the web front. Roles are enforced for sign-ins through the web front; someone sitting at one of your PCs has the PC, and "this machine's own screen is used by" only names their work.

**Terminal and Preview** — two more tabs in the Workbench's middle, for a project on **the computer you are sitting at**. **Terminal**: type one command, it runs in the project's folder, the output shows, you can answer a prompt or stop it. It is not a full terminal (no editors or full-screen menus). **Preview**: starts the project's own dev server (its dev or start script) and shows the app in the page; a session's edits appear as the dev server reloads. Typing commands is the owner's; a member can start the preview with the project's own command. Neither is available through the web front or for a project on another machine: there, ask the session to run the command.

**Inbox (/inbox)** — what waits on you, made for a phone: one column, big buttons. Each card is the Board's own (Approve, Allow, Deny, Accept, Dismiss); a session's question has a box to answer in. When the question offered choices, each choice is a button: one tap sends exactly those words and the session carries on. A session that stopped in the middle of its turn (a permission prompt in its terminal, a branch or plan card in the Claude app) has no box: the card says it is answered in that session's own window, because a message from here would only arrive afterwards. The **Brief** on top says what waits, what finished and what didn't in the last 16 hours. **Notifications on this device → Switch on** makes the phone ring when something starts waiting and sends the brief each morning (the quiet hours and the time are Talos's, in Fleet). On an iPhone, first **Share → Add to Home Screen** and open Daedalus from there. The quickest way to get a phone there: on one of your machines, **Add your phone** (under Notifications) shows a code to scan; it signs the phone in to the web front with a passkey of its own (a one-time code, 15 minutes) and opens the Inbox. Notifications are sent by your own machine to Apple's, Google's, Mozilla's or Microsoft's notification service, encrypted for that one device; they say a title and one line. **What you were told** (under it, yours alone) lists every phone notification and Telegram message any of your machines sent in the last day, 7 or 30 days: which machine sent it, and whether it got through (to how many devices, or Telegram's own error). Ask the Hub "did the alert reach my phone?" and it reads the same list. Health's **Notifications reach you** (on the master) says when no phone is signed up, or when the latest Telegram message or phone notification didn't get through. **Your alerts are yours:** an assistant's device gets only what their own Inbox shows (a member is told what starts waiting there and gets that brief; a viewer gets the brief), never your email, spend, meeting, incident or fleet alerts; switching a person off or removing them stops their notifications at once. **Alerts go to** (under the devices, yours alone): **Phone**, **Telegram** or **Both** (the default). It decides where every alert Daedalus sends goes: Health failures, schedule and run results, approvals, the agents' alerts, Talos's notifications and the morning digest. **Phone** sends them only as phone notifications, so you can retire Telegram; until a phone or tablet of yours is signed up, Telegram stands in, so nothing is missed (a computer's browser doesn't count: it shows notifications only while it runs). **Telegram** stops them reaching your own devices (an assistant's devices still get theirs, and **Send a test** still works). The Telegram test in Settings always goes to Telegram, and Talos still answers there while its gateway runs.

**Missed approvals** — when an unattended session asks permission and nobody answers within ten minutes, that step is refused and the session goes on without it. It now stays in the Inbox and on the Board as **Missed approval** for two days: **Approve and carry on** tells the session it may do that step now (that same step, once, within the hour) and to continue from where it stopped.`,
  },
  {
    id: "work-tasks",
    title: "Work — the tasks your repositories mention, assigned to you or the fleet",
    keywords: "work tasks todo to-do next steps action items waiting on you issues assign assignee fleet teammate machine tool start review done dismissed board by project auto assign smart assign automatically repo tasks",
    body: `**Work (/work)** — one board for the tasks in all your repositories, so you can manage the work across your apps and projects.

**Where Work lives:** on one machine, the **Work home** (now Legion7, which stays on). Work looks and works the same from any machine: elsewhere you see the home's list over your network, and every button acts there. The bar at the top of Work says where it lives, and the home can **move Work to** another machine, taking its tasks, settings, areas and GitHub report along. The home keeps Work in step with your repositories even without its own GitHub sign-in: it uses the newest GitHub report any machine made.

**Where tasks come from** (after every GitHub report, or **Sync from GitHub**): the items in each repository's status documents (to-do lists, next steps, action items, "waiting on you" and "for you to do" sections, in this-week, changes, status, handoff and to-do files); what GitHub says needs you (reviews asked of you, your pull requests to merge or fix, failing checks, security alerts); and every open issue. Each task keeps the same identity from one sync to the next (repository + source + its words), so your assignments, status and notes stay; one that disappears from its document is flagged "no longer in its source" rather than deleted, and a closed issue closes its task.

**Who does it** — you, a **Team** teammate (Command → Team), or a **machine and tool** in the fleet that has the project's folder: Claude Code, Codex or an ACP agent on that machine. Mission Control works out where each repository lives: on this computer from each project folder's git remote, on the others from a folder or project with the repository's name.

**Let Mission Control assign** — **Assign for me** (and, if ticked, after every report): things only you can do (decisions, approvals, sign-ins, secrets, payments, replies, merges, reviews) and anything a document addressed to you go to you; development work goes to the best place that has the folder: a teammate there first, then this computer, then a LAN machine, Claude Code before Codex. A task no machine can reach stays unassigned with the reason. **Smart assign** asks Claude (with every tool switched off: task text comes from repositories) about the open ones: owner or agent, how hard, and whether files must change.

**Start** — first, for a folder on this computer, brings it up to date with GitHub (fetch and fast-forward, only when it has no uncommitted changes and no commits GitHub lacks; otherwise a task that may edit files isn't started, and an answer-only one is told its copy may be old). Then it sends the task with its context (repository, source, link, your notes) as an ordinary session on that machine, or as a Team message to the teammate, *answer only* unless you set *may edit files* (and that machine allows edits). The card moves to **In progress**, then to **Review** with the result and a link to the session; a failure comes back to **To do** with the reason. **Start all assigned** starts every assigned, unstarted fleet task. "Start assigned tasks automatically" (off by default) starts one at a time, at most two running, and never while the fleet is paused.

**Views** — the board (Inbox, To do, In progress, Review, Done) or **by project** (each app's open, yours, the fleet's, in progress, review and done, and which machines have it); filter by project, assignee, source and words.

The task list lives on this computer (data/repo-tasks.json): its text can come from private repositories, so it doesn't go to the vault.`,
  },
  {
    id: "studio-suite",
    title: "Mastermind, Builds, Goal Mode & Watcher",
    keywords: "mastermind group chat room agents mention builds games apps shelf play goal mode hermes autonomous long horizon walk away youtube watcher trends signals titles angles command palette ctrl k",
    body: `The studio suite — capability surfaces adapted from larger agent OSes, all on your local stack:

**🕹 Command palette** — press **Ctrl/⌘+K** anywhere to jump to any page or agent by name. Fuzzy match, arrow keys, Enter.

**🗣 Mastermind (/mastermind)** — one room, every agent, each a *different real model*. They reply **in turn** (not in parallel), so each sees the earlier replies and genuinely riffs or pushes back — name an agent with **@claude** to ask just them. Vault-aware, history saved. Best for "what should I build next?" or stress-testing a decision from many model-perspectives at once.

**🛠 Builds (/builds)** — commission a single-file HTML **game or app**; Claude writes it (no libraries, no external calls), it saves to your vault under \`Agentic OS/Builds/\`, and you **play it in-place** in a sandboxed frame or pop it out to a tab. The shelf syncs across machines like everything else.

**🎯 Hermes Lab (/hermes-lab)** — two tools for the Hermes agent:
- **Goal Mode** — hand Hermes a long-horizon goal; it runs \`hermes chat --yolo --max-turns N\` autonomously in its own scratch directory. Output tails live, files it writes show up as artifacts, and you get a Telegram ping when it finishes. Set the target, walk away.
- **Control Room** — opens Hermes's *own* Webapp (sessions, profiles, scheduled jobs, files, Git, a terminal), served by Hermes's gateway on port 9119. Hermes retired its old dashboard, and Daedalus moves each machine to the Webapp by itself. Hermes doesn't allow the Webapp inside another page, so **Open Hermes** opens it in its own tab with a one-use link (on this machine only). To use it from your phone or away from home, set up Tailscale and Hermes Desktop → Settings → Web Access ("My own URL", Nous sign-in); never open the port on your router. On a Hermes too old for the Webapp, the old dashboard is still shown here.

**📡 YouTube Watcher (/watcher)** — keyless trend radar. Add channel IDs (UC…) and boost keywords; it reads each channel's public RSS feed (no API key), scores recent videos by recency · keyword · views, and a cheap agent drafts **5 titles + 3 angles** per signal. Rescans every 4h on the scheduler and logs each sweep to the vault. Click a signal's dossier for copy-ready titles.

**📥 Pipeline (/pipeline)** — from inbox to shipped, one human checkpoint. Drop any idea; Claude classifies it (project · action · idea · reference · escalate) with a confidence score and tags. Small items file straight to your vault journal; **projects wait at the Human Gate for your one Approve**, which launches an Orchestration to build the deliverable — then it lands in Shipped & Filed with the result (plus confetti). The board self-advances as builds finish. The **Flow funnel** up top shows counts per stage at a glance, and the Human Gate column breathes amber while anything waits on you.

**🎙 JARVIS (/jarvis)** — a voice command center for the whole OS. Click Start listening (Chrome/Edge) and speak: say "go to watcher" / "open the pipeline" to navigate, or ask anything ("what should I build next?") and the Auto agent answers out loud. The **arc-reactor rings** spin up while it's active — lime for listening, magenta for speaking — and the **equalizer bars follow your real mic level** while you talk (they simulate during speech playback, or if mic access is denied). Optional "Jarvis" wake word, selectable voice, tappable example commands, and a typed fallback. Built on the browser's Web Speech + Web Audio APIs — no keys.`,
  },
  {
    id: "studio",
    title: "Creative Studio (Image · Voice · Video)",
    keywords: "studio image voice video generate art dall-e gpt-image openai elevenlabs tts text to speech replicate render media api key paid creative",
    body: `**Studio** turns prompts into media — pictures, spoken audio, and video — using paid provider APIs. Three tabs, one gallery each; everything is saved into the vault under \`Agentic OS/Studio/\` (images/ · audio/ · video/) so it syncs across machines.

**Connect a provider first.** Studio needs an API key per medium. Add keys in **Settings → API Keys — Creative & Integrations** (or set the env var as a fallback). A tab with no key shows a "🔑 Add a key in Settings" prompt and its orb stays red.

| Medium | Providers | Get a key | Env fallback |
| --- | --- | --- | --- |
| **Image** | OpenAI (gpt-image-1, DALL·E 3) · Google Gemini (2.5 Flash Image, “Nano Banana”) | platform.openai.com/api-keys · aistudio.google.com/apikey | \`OPENAI_API_KEY\` · \`GEMINI_API_KEY\` |
| **Voice** | OpenAI TTS · ElevenLabs | platform.openai.com · elevenlabs.io | \`OPENAI_API_KEY\` · \`ELEVENLABS_API_KEY\` |
| **Video** | Replicate (any text-to-video model) | replicate.com/account/api-tokens | \`REPLICATE_API_TOKEN\` |

**Using it**
- **Image** — type a prompt, pick a provider. OpenAI adds size (square/landscape/portrait) + quality controls; Gemini composes straight from the prompt (describe the framing you want). Result appears in the gallery in ~10–30s.
- **Voice** — type the text to speak, pick an OpenAI voice (alloy, nova, …) or paste an ElevenLabs voice id, Generate → an audio player.
- **Video** — prompts render on Replicate's servers and take minutes; the card shows **generating** and fills in when done (billed per second). Set the model, e.g. \`minimax/video-01\`.

Each item has download and delete. Costs are estimated into the usage ledger, so Studio spend shows up in **Analytics**. One OpenAI key covers both image and voice.`,
  },
  {
    id: "history-import",
    title: "Importing AI Chat History",
    keywords: "import history chatgpt claude export conversations.json distill second brain memory ingest past chats zip llm-exports",
    body: `**Import** folds your past ChatGPT and Claude conversations into Mission Control's brain, so your agents start "knowing what you've already worked through" instead of cold.

**1. Export your data** (each provider's official download):
- **ChatGPT** → Settings → Data Controls → Export data → you get an emailed ZIP with \`conversations.json\`.
- **Claude** → Settings → Privacy → Export data → a ZIP with your conversations.
- Both take minutes to a few hours to arrive.

**2. Drop it in the exports folder** — default \`Documents\\llm-exports\` (override with \`LLM_EXPORTS_DIR\`). You can drop the whole ZIP (it auto-extracts on Windows) or the extracted \`conversations.json\`. Both providers' files are detected automatically, and **size is not a limit** — exports are streamed, so a multi-hundred-MB \`conversations.json\` (years of history) scans fine. If a file genuinely can't be read, the Found panel says so in red rather than quietly ignoring it.

**3. Scan** (free, local) — parses everything into a preview: how many conversations per source, total messages, and the date range. Nothing leaves your machine.

**Distilled history is searchable in Conversations.** Once distilled, every topic from your imported history is indexed on the **Conversations** page alongside your live chats — filter to the **History** agent chip, or just search a term and look for the violet **IMPORTED** badge. You're searching the *distilled topics* (decisions, durable facts, tags), not raw transcripts — and because the notes live in the vault, this works on **every machine in the group**, not just the one you imported on. (The raw exports and the "already processed" index stay machine-local.) Conversation **Analytics** counts live chats only — thousands of history topics all stamped with their distill date would bury the real activity trend.

**Duplicates are handled for you.** Drop as many exports as you like — overlapping, re-downloaded, years apart — and the scan deduplicates in two passes: by conversation **id**, then by **content fingerprint** (the opening message), which catches the same chat re-exported under a *new* id. In both passes the **richest copy wins**, so re-exporting a conversation you've since continued upgrades the record rather than keeping the stale one. Two genuinely different chats that merely open with the same short "hey" are never merged. The scan reports how many duplicate copies it skipped.

Better still, **"already distilled" is remembered by content, not just id** — so a conversation you distilled months ago won't be distilled again just because a fresh export gave it a new id. You can re-download your full archive any time and safely re-run; only genuinely new conversations cost anything.

**4. Distill** (uses an agent, bounded) — the chosen **writer** (Claude for best quality and speed, DeepSeek for cheap, Llama/Ollama for free-and-local — but note a CPU-bound local model can exceed the 3-minute per-call timeout on dense batches, so it suits small runs rather than a whole archive) condenses your conversations into topic-grouped Markdown notes — durable facts, decisions, and preferences — saved to the vault under \`Agentic OS/History/\`. It runs the richest conversations first in batches of 12 (one writer call per batch); set a **max per run** so cost stays bounded, or tick **EVERYTHING** to walk the whole archive in one go — the UI shows roughly how many writer calls that means before you commit. Either way it's **resumable** — re-run to continue where it left off. "Reset processed" re-opens everything for a fresh pass.

**How the notes join your brain:**
- **Tags** — each note carries \`tags: [...]\` in its frontmatter (3–8 kebab-case topics the writer chose), so Obsidian's tag pane and searches find them.
- **Wikilinks** — the writer is shown your existing vault note names and links topics into them with \`[[Note Name]]\` where they genuinely relate (it's instructed never to invent a link to a note that doesn't exist).
- **An index hub** — every run also writes \`Imported History Index <date>\`, listing each note wikilinked with its topics and tags. That single hub is what pulls the whole import into the knowledge graph as a cluster rather than a pile of orphans — open \`/graph\` after a run and you'll see it.

**Which machine?** Any — but only **one**. The raw exports and the "already processed" index are **per-machine** (they never sync), while the distilled notes go to the **shared vault**. So import on one machine (the desktop is the natural choice) and all your machines get the resulting brain. Running it on two machines would distill the same conversations twice.`,
  },
  {
    id: "content-pipeline",
    title: "SEO Content Pipeline & Publishing",
    keywords: "content seo blog article writing publish wordpress draft keyword meta description slug rank hero image export markdown html",
    body: `**Content** turns a keyword into a ready-to-publish blog article. Give it a target keyword, pick a writer (Claude, Auto, or any agent), and it drafts an SEO-optimized piece: title, meta description, slug, secondary keywords, a structured Markdown body, and a hero-image prompt. Articles save to the vault under \`Agentic OS/Content/\` (with YAML frontmatter) so they sync everywhere.

**SEO score** — every draft is graded against a local 9-point checklist (no API): keyword in title/meta/intro, title & meta length, H2 count, word count, clean keyworded slug, secondary keywords. The score (0–100) shows on each card; expand an article to see which checks passed.

**Hero image** — one click generates a hero via the Studio image engine (needs an OpenAI or Gemini key). It's stored with the article and shown in the detail view.

**Getting it out**
- **Export** — download the Markdown, or copy clean HTML to paste anywhere.
- **Publish to WordPress, Ghost, or Webflow** — connect any (or all) in **Settings → Publishing**. WordPress = site URL + username + an **Application Password** (WordPress → Users → Profile). Ghost = site URL + an **Admin API key** (Ghost Settings → Integrations → Add custom integration; the \`id:secret\` string). Webflow = an **API token** (Site settings → Apps & integrations) + the CMS **collection ID** + the slug of the rich-text body field (default \`post-body\`). Each connected target gets its own "Push to …" button on every article; every push lands **as a draft** (you review and publish inside the platform). Credentials live in \`data/publish.json\` (git-ignored) or env fallbacks \`WP_*\` / \`GHOST_SITE\`+\`GHOST_ADMIN_API_KEY\` / \`WEBFLOW_TOKEN\`+\`WEBFLOW_COLLECTION_ID\`+\`WEBFLOW_BODY_FIELD\`.

Without a publishing connection the pipeline still works end-to-end — you just export instead of pushing.`,
  },
  {
    id: "orchestrator-attention",
    title: "Orchestrator & Needs Attention",
    keywords: "orchestrator chief of staff delegate goal decompose dispatch review rework assemble subtasks auto route cheap tokens conserve needs attention stalled blocked waiting pending nudge reminder",
    body: `**🧭 Runs** (sidebar → Runs) is for a real project: describe it, and it is planned into tasks, each task is done by a **real session** (Claude Code, Codex or Hermes, in a folder, able to edit files when you allow it), reviewed, sent back or moved to a stronger worker, and delivered.

- **Start a run** — write the brief, pick where it works (a project's folder on a machine that has it, or a home folder), pick who plans (Auto gives planning to Claude; Hermes plans on a free model), and tick *Tasks may edit files there* only if they should. Unticked, every task answers in text and changes nothing. **Models picked by**: the usual rules, or a Hermes Bot (for example neon), which after planning chooses each task's worker and model (Claude Opus / Sonnet / Haiku, Codex, Hermes on a free model, or a Bot on one of its plan's models) with no tools; its picks show in the plan you approve, are used for each task's first attempt, and the usual rules take over after a failure. The choice is the default for new runs on every machine of the network. **How the picks turned out** (on the Runs page) keeps score for both pickers, the run's and Work's Smart assign: for each choice (for example "Hermes · neon (gemini-4-neon)" or "Claude (sonnet)") how many of its picks finished on the first try, how many had to be passed on to another worker, how many failed, and how long they took, over the last 30 or 90 days or all time, with the latest picks below. A pick counts only once its first attempt is over; a Work task you gave to someone else before it ran shows as *changed*, and tasks sent by your own rules aren't counted, because the picker didn't choose them.
- **You approve the plan** before any worker starts — on the Runs page, in Needs you, or from Telegram ("approve <id>"). Open a task to read exactly what its worker will be told and how "done" is defined.
- **Cheapest worker that fits.** Each task has a tier. *Routine* (look up, summarise, draft, simple edits) goes to Hermes on a free Nous model; *standard* to Codex; *hard* to Claude.
- **The local model goes first on the smallest jobs.** If the machine the run works on has a local model (Ollama) registered and running, a routine task that only needs text — no web, no files, no checks, and a short brief — is first given to it: free, seconds, and nothing leaves the PC. It gets one plain request with no tools and no access to shared memory, and its answer is reviewed like anyone's. If the reviewer turns it down the task goes to Hermes as usual with all its attempts still available, and is shown what the local model wrote and why it was rejected. To keep runs off the local model, put \`"local": false\` in data/worker-models.json. With several local models registered (Llama and inkling-2-mini, say), \`"local": "inkling-2-mini"\` there says which one does this work (a registry LLM's id, name or model); unset, it is the first registered local model that is actually running. **Another machine's local model**: on a run that spreads, when the machine driving the run has no local model it may use, the task can go to another machine's (say inkling-2-mini on a stronger PC) as a *local model task*: that machine runs it on its own choice of local model, answer only, with no tools and nothing written to the shared memory, and the result is reviewed the same way. Each machine shares which local model it lends, its size, and whether it can load it right now; a machine on the LAN with the most free memory is preferred, one with memory at 85% or more, or already busy with a local task, gets none, and a machine that doesn't pick it up in time is skipped (no attempt used). \`"local": false\` on a machine also stops it lending its model. **Memory first**: loading a local model takes about 1.4 times its size in memory on Windows even when it runs on the graphics card (measured: gpt-oss:20b took Raider18 from 69% to 94%), so a machine loads one only if its memory would stay below 93% afterwards; otherwise the task goes to the next worker, and Fleet → Agents & fallback shows *not enough free memory to load …*. Chats, Auto, missions and schedules check the same way: a local model that would not fit is left out of Auto, and a chat with it says so instead of loading it. Runs show these tasks as done by "Local model". A task that has to **read the project's files** but not change them (the plan marks it *reads folder*) skips both the local model and Hermes, because neither can read files in answer-only mode, and starts at Codex. Within the Claude plan, routine and standard work use the smaller Claude models. A tool that isn't installed on that machine, or whose plan has hit its limit, is skipped.
- **Review from above, and escalation.** A routine task is reviewed by Codex, everything else by Claude. Rejected work goes back to the same session with the reviewer's words (Claude, Codex and Hermes all keep their session for rework); a task rejected twice at one tier is retried one tier up by a fresh worker that is shown the rejected output. After four attempts a task is marked failed and the run carries on with the rest.
- **Guards.** A Hermes worker is limited in tool-calling rounds (20 for routine work) and every worker has a time budget by tier (8, 15, 19 minutes). A Claude worker on standard or hard work that runs out of time is stopped and told to carry on **in the same session**, with everything it did (files included) kept — twice for free, then as counted attempts — so long work can outlast one sitting. Any other worker past its budget is stopped and the task moves on. Hermes workers never get a terminal, and a run's Hermes workers get no Hermes memory or past-session search. A run's Claude workers, planner and reviewer start without your Claude MCP servers, which can take gigabytes of memory per run and aren't needed there.
- **It survives restarts.** A run's state is a file in your vault (Agentic OS/Runs/<run>/run.json, with a readable Run.md, a Log.md, one note per task and the final Delivery.md). The machine that started a run advances it every 20 seconds and simply carries on after a restart. Pause, Resume and Stop work from any machine.
- **Checks: proof, not opinion.** For a project folder you can list commands this machine may run to prove a task — a test run, a build, a type check (Runs → tick *Tasks may edit files there* → **Checks for this folder**; **Try it** runs one now so you know it works here). The plan can then require them on tasks that change files. When such a task's worker finishes, Mission Control runs those commands **itself**; the task only goes on to review if they pass, and the reviewer sees the results. A failed check goes back to the worker with the end of the command's own output. The list is per machine and can only be changed on that machine's Runs page: a plan, a worker or another machine can *name* a check, never add a command. Know what you are allowing: a check runs whatever that command does in the folder, including code a worker just changed. Checks run only when a run works on the machine that started it.
- **Planner and reviewer read the real files.** For a run in a project folder on this machine, both start in that folder and can read it, so the plan fits what is there and the review judges what is on disk rather than the worker's description. Neither can run commands or change files — which also means neither can stall waiting for you to answer a permission prompt.
- **What "reviewed" means:** a second model read the output (and the files). The delivery states per task whether it *passed checks Mission Control ran* or was *reviewed only*, and a task accepted because its reviewer failed is labelled *not reviewed*.
- **Spread over my computers** (on by default when you start a run). When the machine a run works on is busy, an answer-only task can go to another of your computers: one that is online, accepts work from the others (Fleet → Sharing → Replies from my other machines), has the project's folder (or the run works in a home folder), has the tool set up and not at its limit, and runs this version or newer. The cheapest tool still wins; machines only compete for it, and a computer reached only through OneDrive is picked only when the others are much busier. Tasks that edit files or must pass checks always stay in the chosen folder. A computer that doesn't start a task within 4 minutes (LAN) or 12 minutes (OneDrive) is skipped for that task and the task goes elsewhere, with no attempt used up. Each task shows where it ran. A computer running an older version never gets run work, because it may ignore a run's model choice and limits.
- **Runs learn.** Every attempt leaves a note on its task (who did it, at what tier, on which machine, how it ended; open a task to see them). At delivery, what went wrong (rejections and why, failed checks, tasks moved up a tier, computers that didn't pick work up) is written to the run's Lessons.md and added to a file per project in Agentic OS/Runs/Lessons/. The next run for the same project gives its planner the end of that file, plus each worker's record: how often its attempts passed review, by tier, over recent runs (also shown on the Runs page as **Worker record**). Lessons files are yours to edit or prune; nothing is written into Rules.md or shared memory.
- **A git branch per run.** When a run that may edit files works in a git repository with nothing uncommitted, it first makes its own branch (mc/run-…). Each task that edits files and passes is committed there on its own; its reviewer is shown the real diff, measured with git, not the worker's description. At delivery the folder goes back to the branch it was on, unchanged, and the delivery says how to look at the work (git log) and take it (git merge). Nothing is ever pushed, merged, reset or deleted for you, and your commit hooks run. A folder with uncommitted changes gets no branch, so your own unfinished work never ends up in a run's commit; the run says so and works as before. Untick *Work on a git branch* to skip it. Tasks that edit files take turns in the folder, so each one's changes are its own.

**🤖 The Orchestrator** (panel on the Tasks page, and the Board page) is the quick path for a text deliverable — hand it one goal and it runs the whole show in one go:

1. **Plan** — Claude decomposes the goal into ≤5 self-contained subtasks
2. **Dispatch** — each subtask goes to **Auto**, which routes to the cheapest capable model (your token-conservation layer). Or **pin workers**: pick up to 4 agents in the launcher (e.g. Hermes for research, Llama for free drafts) and subtasks are distributed among them round-robin — the review/rework gate stays either way
3. **Review** — Claude judges every output against the goal
4. **Rework** — weak work goes back with specific feedback (max 2 retries per subtask)
5. **Assemble** — Claude merges everything into one polished deliverable

The goal appears on your kanban board (🤖-prefixed, In Progress → Done; failures return to Pending for your eyes), the full run archives to the vault (visible in Library and the Graph), and completion pings your Telegram. Two orchestrations can run at once. Watch live progress in the panel: each subtask shows its status, which model Auto picked, and the attempt count.

**⚠ Needs Attention** (panel on the Overview) is the one place that answers "is anything blocked on me?" — it aggregates: **approvals waiting** (with age), **failed missions** (last 24h), **missions running suspiciously long** (>10 min), and **schedules whose last run failed**. Empty = all clear. And if an approval sits unanswered for 10+ minutes, you get a one-time ⏳ Telegram reminder — so nothing waits on you silently while you're away from the dashboard.`,
  },
  {
    id: "approvals",
    title: "Approvals (The Autonomy Gate)",
    keywords: "approval gate approve reject pending card telegram mission request autonomy vault shared queue multi-machine cluster master gateway",
    body: `When an agent requests a mission (via verb or tool), it doesn't run — it becomes a **pending approval**:

1. An amber card appears at the top of every dashboard page → **Approve** / **Reject**
2. Simultaneously, a 🚦 notification lands in your **Telegram** — reply \`approve <id>\` or \`reject <id>\` from anywhere

Both paths stay in sync; approvals are idempotent (a double-tap can't launch two missions). Approving launches a single-agent Claude mission with the requested task. Cheap reversible verbs (remember/goal/journal) skip the gate.

**The queue is shared across machines.** Approvals live in the vault (\`Agentic OS/Approvals.json\`), not in per-machine \`data/\` — so *any* machine can raise one and *any* machine can answer it. That matters because OpenClaw's Telegram gateway curls its **own** \`127.0.0.1:3000\`: when the queue was machine-local, an approval raised by a schedule on the cluster master simply couldn't be answered from your phone if the gateway ran elsewhere. It sat pending. Now the gateway can live wherever you like, independent of who holds the master lease.

**Who actually runs it:** resolving only *marks* the approval. The **master** launches the mission on its next tick (or immediately, if you approved on the master), so the work always lands where the fleet's other background duties run — not on whichever laptop happened to answer Telegram. Approvals older than an hour are never auto-launched, so a restored backup or hand-edited vault file can't resurrect months of old missions.`,
  },
  {
    id: "memory-rag",
    title: "Shared Memory & Retrieval (RAG)",
    keywords: "memory shared remember facts retrieval rag search vault semantic embeddings hybrid bm25 context injection",
    body: `**Shared memory** (\`Agentic OS/Memory.md\`) is the communal brain — every agent reads relevant facts before answering, and any agent can add facts. View, edit, or dictate on the Memory page; it's also a normal Obsidian note.

**How context injection works:** for each message, the OS retrieves the ~8 most relevant memory facts **plus the top passages from your entire vault** (journals, chat logs, missions, your own notes) and injects them. When a retrieved passage contains \`[[wikilinks]]\`, the linked notes ride along too — the graph's edges feed the agents.

**Agent Rules** (\`Agentic OS/Rules.md\`) — the one note every agent is given on **every call**, whichever agent it is and whichever machine it runs on: when to log to the journal, when to save a decision, what never to store. **To change how all your agents behave, edit this note** in Obsidian (or any editor). No restart and no rebuild: the next message uses it, on every machine, as soon as OneDrive has delivered the edit. Keep it under a page — it is sent whole and only the first 2,400 characters go out; the title, tag line and quoted intro are not sent. If the note is missing or empty the built-in rules are used, and the master re-creates the note. \`/api/vault/rules\` shows exactly what agents are receiving right now and whether it came from your note. The tag *syntax* (\`<remember>\`, \`<journal>\`…) stays in code because the dashboard parses it; the note decides *when* agents use it. If OneDrive ever leaves a \`Rules-<PC>.md\` copy, merge it by hand — it is never deleted for you, because it may hold an edit.

**What the search covers** — the index is budgeted **per folder, newest notes first**, so no folder can crowd out the rest: Sessions up to 2,000 passages (the opening and the end of each conversation), Tool Memory 1,200, Missions 800 (the *end* of each log — the result, not the prompt), History 700, and every other folder (Weekly, Journal, Chats, Agents, the Guide, your own notes) its own share. \`Agentic OS/Archive\` is not searched; the weekly notes stand in for it. Before this, the index filled in folder order up to one global cap, and once session conversations grew past it, Missions, Journal, History, Chats and Agents were silently never searched. \`/api/vault/rollup\` (GET) lists how many passages each folder has in the index right now.

**Semantic upgrade (optional):** add an OpenAI-compatible embeddings endpoint to \`.env.local\`:
\`\`\`
EMBED_BASE_URL=…/v1
EMBED_API_KEY=…
EMBED_MODEL=…
\`\`\`
and retrieval becomes hybrid keyword + meaning, with vectors cached on disk and silent fallback if the endpoint fails.

**Memory vs the User Profile** — two different things, kept apart on purpose. Memory facts are discrete and *retrieved by relevance* (top ~8 for the current message). The [User Profile](#user-profile) is a single coherent note injected **whole, on every call**. Putting profile prose into the fact list would let it crowd out the specific fact a question actually needed.`,
  },
  {
    id: "user-profile",
    title: "User Profile — who the fleet thinks you are",
    keywords: "user profile personalization personalisation who you are working with honcho mem0 memory provider weekly refresh distil preferences avoid injected every agent settings panel",
    body: `Settings → **User Profile**. A maintained "who you are working with" note that is injected into **every** agent's prompt — Claude, Talos, Hermes, Codex, Auto, and every LLM you've added.

It is distilled from four sources: **shared memory · your chats · goals · tasks · journal**. Shared memory is treated as *authoritative* — where a curated fact contradicts an older chat message, the fact wins. That matters because raw chat logs preserve statements you later corrected, and without it the profile keeps resurrecting them.

**Four sections:** How you work · Current focus · Preferences & conventions · Avoid.

**How it behaves**
- **Rewritten, not appended.** Each refresh merges: keeps what still holds, revises what changed, deletes what the evidence now contradicts. (\`Agentic OS/Memory.md\` is the opposite — append-only.)
- **Refreshes weekly**, on the cluster master only, so in a machine group exactly one node rewrites the shared note. **Refresh now** in the panel forces it.
- **Capped at 1500 characters**, because it rides on every single call. If the writer overruns it is asked to compress before anything is cut.
- **Evidence or omission.** It's told never to infer personality or mood, and to write "not enough signal yet" rather than pad. A short honest profile beats a padded one — a wrong line here becomes a lie every agent repeats.

**Correcting it** — edit \`Agentic OS/User Profile.md\` by hand. The next refresh is *given* your version and told to merge it, so corrections stick rather than being overwritten. If a wrong belief came from a stale memory fact, fix that in Memory.md instead and it will propagate on the next refresh.

**Why not Honcho / mem0?** Hermes can plug into external memory providers (\`hermes memory setup\`), and they're more sophisticated — dialectic reasoning, per-agent isolation. But they are *Hermes* providers: the rest of your fleet can't see them, which fragments the one-shared-brain design. They also bill an LLM call every couple of turns. This trades that depth for fleet-wide reach at $0 on your existing subscription.`,
  },
  {
    id: "knowledge-graph",
    title: "The Knowledge Graph (in-app & Obsidian)",
    keywords: "obsidian vault graph knowledge map wikilinks backlinks home agent hub pages notes librarian nodes edges orphans hubs force visualization",
    body: `Everything the OS writes lands in your vault under **Agentic OS/** as linked markdown:

- **Home.md** — daily-regenerated map of content linking memory, goals, the task board, today's journal/chats, and every agent
- **Agents/<Name>.md** — one hub page per agent; every chat log heading, memory fact, mission result, and journal entry wikilinks back to its author
- **Chats/** (one file per day) · **Missions/** (one per mission) · **Journal/** · **Goals.md** · **Tasks.md** · **Memory.md** · **Rules.md** (what every agent must follow)
- **Weekly/** — one roll-up note per finished week (\`2026-W47.md\`): the Vault Librarian's synthesis if it ran, the facts saved to memory, the journal, one line per mission (failures called out), the machine summaries and a chat count. Built from the files themselves, with no agent call, so it can't fail on a signed-out CLI. The master writes it within a few hours of the week ending, and fills in any earlier week that has material but no note.
- **Archive/** — mission logs and daily machine summaries older than 30 days move here (\`Archive/Missions/2026-07/…\`), and **only after** the roll-up note for their week exists. Nothing is deleted: Obsidian and the Library still show them, and the weekly notes link to them by name. Agents don't search Archive — they search the weekly notes. Journal, Chats and Sessions stay where they are (app pages read them in place). \`/api/vault/rollup\`: GET previews the next pass, POST runs one now.

**🕸 Graph (/graph)** — the built-in visualization (it and the Library hold the 3,000 most recently changed notes; past that, the stat says \"newest N of M\" and the oldest notes are left out of the picture, never out of search): every vault note is a node, every resolved \`[[wikilink]]\` an edge, laid out live by a force simulation. Node size = connection count, color = folder (legend chips filter to one folder), hover highlights a note's neighborhood, **scroll zooms, drag pans or moves nodes, click opens the note in Obsidian**. The stat row counts notes, links, **orphans** (unlinked notes — feed them to the Librarian), and the top hub. Refresh re-reads the vault.

Obsidian's own graph view works too (filter \`path:"Agentic OS"\`), and any agent page's **backlinks pane** is a complete dossier of that agent's activity. The Vault Librarian weaves a synthesis note through the graph every Sunday.`,
  },
  {
    id: "goals-journal",
    title: "Goals, Journal & Workspaces",
    keywords: "goals checkbox tasks journal daily workspace switch default work progress dial",
    body: `**Goals** — checkbox tasks with a progress dial, synced two-way with \`Goals.md\` (check things off in Obsidian or here; your extra notes in the file are preserved). Agents can add goals via verb or tool.

**Journal** — one file per day, autosaving as you type, with a day switcher, word counts, and voice dictation. Agents append timestamped, attributed entries. The **Writing Rhythm** panel is a 12-week heatmap of your writing (click any filled day to open that entry), and Entry Stats tracks your **streak** — consecutive days written, and a not-yet-written *today* doesn't break it.

**Workspaces** — create them in Settings (e.g. Work, CommunityForce); the dropdown on Goals/Journal switches context. Each workspace keeps its own \`Goals.md\` + \`Journal/\` under \`Agentic OS/Workspaces/<name>/\`. Agent goal/journal verbs target your **active** workspace.`,
  },
  {
    id: "arena-analytics-evals",
    title: "Arena, Analytics & Evals",
    keywords: "arena battle crown leaderboard win rate analytics cost spend tokens latency ledger evals test cases judge scores report card",
    body: `The measurement suite:

**⚔ Arena** — same prompt to 2–4 models side by side; crown the winner. A **VS strip** shows the fighters (avatars pulse while they think), the leaderboard opens with a gold/silver/bronze **podium** for the top three, and crowning a winner fires confetti. The leaderboard's win-rates feed the Auto router's choices.

Field lessons from real battles (2026-07):
- **Crown easy battles too.** Hard battles teach the router who the champion is (Claude); *easy* battles — summaries, rewrites, short explainers — are where cheap models earn wins, and that's the evidence the "simple" tier needs to route cheaply with confidence. Leave Claude out of easy battles so the budget fighters compete on winnable ground.
- **One battle at a time when local/CLI fighters are involved.** Launching several battles at once means several simultaneous runs per agent — cloud APIs shrug, but CPU-bound Ollama models and one-shot CLIs (Hermes) choke and error. Sequential battles give fair results.
- **Reruns aren't independent.** Finished battles archive to the vault, so a rerun of a similar prompt lets fighters *retrieve earlier answers via RAG* — a small model can echo a rival's archived answer nearly verbatim. Judge with that in mind.
- **A no-show isn't a loss.** If a fighter errors, exclude it from the recorded vote rather than counting a phantom defeat.

**📊 Analytics** — every run (chats, missions, schedules) is recorded with cost, tokens, latency, and outcome. 30-day figures, runs/day, and per-agent breakdowns, with 14-day trend sparklines.

**Read the money numbers carefully — they're two different things:**
- **API spend** = agents billed per token against an API key (e.g. DeepSeek, or OpenClaw when it's pointed at a Gemini key). These are **real charges**, and only these feed the month-end projection.
- **Subscription** = agents running on a plan login (Claude via \`/login\`, Codex via ChatGPT, Hermes via Nous Portal). The Claude CLI still reports a cost figure, but it's an **estimate at API list prices, not a bill** — the real constraint is your plan's usage allowance, so heavy runs hit **rate limits** rather than an invoice. Analytics shows these separately with a violet "not billed" banner, and each agent row is tagged **BILLED / SUBSCRIPTION / FREE**.
- **Free** = local models (Ollama). No cost, no limit but your CPU.

**✓ Evals** — a saved test suite (reasoning trap, instruction-following, concision — add your own cases with scoring criteria). Run it against any agents; a Claude judge scores 0–10 per case. The history panel turns model quality into a trend line. Costs roughly one Claude run per answer judged.`,
  },
  {
    id: "reports",
    title: "Reports (Exportable Intelligence)",
    keywords: "reports export markdown html pdf print vault executive brief fleet performance cost spend reliability uptime model mix conversation insights topics brain health memory import writing missions arena evals productivity pipeline content seo",
    body: `**Reports (/reports)** turns everything the OS records into 18 one-click reports, grouped four ways:

- **Operations** — Executive Brief (the whole OS on one page) · Fleet Performance · Cost & Spend (with the month-end projection) · Reliability & Uptime · Model Mix (premium vs. local split) · Automations (schedules & watchers health)
- **The Brain** — Conversation Insights · Topic Landscape (what you actually talk about) · Brain Health (vault notes, links, orphans, hubs) · Memory & Facts · Import Coverage (how much of your history is distilled) · Writing Rhythm
- **Quality** — Mission Operations · Arena Standings · Eval Report Card
- **Output** — Productivity (tasks/goals/orchestrations) · Pipeline Flow · Content & SEO

Every report is built fresh from the live data stores when you open it (↻ re-runs it), and every one **exports three ways**:
- **↓ Markdown** — a clean .md file with KPI table, text-bar charts, and data tables.
- **↓ HTML** — a self-contained printable page; open it and print → PDF for sharing.
- **⊕ Save to vault** — lands in \`Agentic OS/Reports/\` as a dated note, so it syncs to every machine, shows up in the Library, and your agents can cite it via RAG.

A good habit: save the **Executive Brief** to the vault weekly (or wire a schedule to remind you) — it becomes a dated operational log of the whole system.`,
  },
  {
    id: "playbook",
    title: "Playbook — Worked Examples",
    keywords: "playbook recipes examples use cases how to workflow routine cookbook weekly status second opinion debate decision watcher summarizer train auto offline free brain memory routine ideas",
    body: `Copy-paste starting points. Each one names the exact page, settings, and prompt — adapt freely.

**1. Weekly project status to your phone**
*Missions → On a schedule.* Strategy **single** · agent **Claude** · **weekly**, Monday 08:30 · deliver **Telegram**.
> "You are the Monday-morning status reporter for my <project> (one line of context about it). Today is {{today}}. Review the recent vault notes below, especially <workspace folder>, plus goals and journal. Write: 1) where the project stands, 2) top 3 priorities this week, 3) risks/blockers. Under 200 words, plain text.\\n\\n{{recent_notes}}"
Why it works: \`{{recent_notes}}\` injects the week's vault activity, so the report reflects what actually happened — no manual roundup.

**2. Weekly knowledge synthesis (the Librarian pattern)**
Same as #1 but deliver **vault**: ask for a "Weekly Synthesis" note — key themes, connections between notes as \`[[wikilinks]]\`, open threads. The note becomes a knowledge-graph hub that future RAG retrievals follow.

**3. Second opinion on anything important (MoA)**
*Missions → New mission.* Strategy **MoA** · agents **Claude + DeepSeek + Llama** · synthesizer **Claude**.
> "Draft a reply to this email declining the vendor renewal but keeping the door open: <paste>"
Each model answers blind; the synthesizer merges the best parts. Use when one model's take isn't enough: important emails, plans, tricky explanations.

**4. Decide with a debate**
*Missions → New mission.* Strategy **debate** · two agents argue (2 rounds) · judge a third.
> "Should I migrate <app> from local hosting to a cloud host? Argue from cost, reliability, and maintenance burden."
The judge's verdict cites the strongest arguments — better than asking one model "what should I do?" because the positions get stress-tested.

**5. File-drop summarizer (watcher)**
*Missions → Watchers.* Trigger **file** on a folder you drop exports/notes into · prompt:
> "A new file appeared: {{event}}. Read it, summarize the 5 key points, save anything worth remembering to shared memory, and flag action items."
Results ping Telegram. First check baselines silently; the cooldown stops spam if you drop ten files at once.

**6. Train Auto with arena fights**
*Arena.* Pick a task you do often (code review, rewriting, planning) → battle 2–4 models on a *real* example → **crown the winner**. Do this a handful of times and Auto's "hard" tier starts routing to your actual champion instead of a guess. Then run **easy-tier battles without Claude** (summaries, rewrites, explainers, one battle at a time) so the cheap models can win crowns — that's what teaches the "simple" tier to route cheaply. Check /analytics to see if the cheap models are earning their spot.

**7. $0 days (local Llama)**
For drafts, summaries, quick questions: chat with **Llama** directly — free, private, offline, and it can still search your vault and file goals (tool-capable). Auto's "simple" tier already prefers cheap models; crowning Llama in easy arena fights pushes more traffic there.

**8. Build the shared brain deliberately**
End a work session by telling any agent: "Remember: <the three facts worth keeping>. Add a goal: <next step>. Journal: <one-line summary>." Every agent — including Talos on your phone — recalls it afterwards. The brain compounds: the more you save, the sharper every schedule, mission, and RAG answer gets.`,
  },
  {
    id: "settings-env",
    title: "Settings & Environment Reference",
    keywords: "settings env environment variables configuration mcp command agents workspaces vault_dir telegram_target embed openclaw hermes bin cmd",
    body: `**Settings page**: LLM connections · **User Profile** (who the fleet thinks you are — see its own section) · **API Keys** for creative providers (OpenAI/ElevenLabs/Replicate) · **Publishing** targets · custom command agents (any local CLI becomes an agent — \`{input}\` placeholder or stdin) · MCP servers for the Claude bridge · workspaces · **Machine Group & Roles**.

**Where keys live** — LLM keys sit in \`data/registry.json\`; creative-provider keys in \`data/services.json\`. Both are entered in the UI and never leave this machine (both git-ignored). Any key can instead be set as an \`.env.local\` variable, which the app uses as a fallback.

**A green orb on an LLM row means "ready", which is not the same as "keyed"** — a localhost endpoint (Ollama) needs no key and shows **amber + KEYLESS** so you can tell the two apart at a glance. Open the pencil to be certain: the key field reads \`unchanged\` when one is stored and \`no key set\` when it isn't.

Other per-machine state in \`data/\` (all git-ignored, none of it syncs): \`cluster.json\` (this machine's group role), \`user-profile.json\` (profile refresh timestamp), \`schedules.json\`, \`approvals.json\`, \`llm-import.json\`.

**\`.env.local\` reference** (restart the server after changes):

| Variable | Purpose |
| --- | --- |
| \`OPENCLAW_BIN\` / \`OPENCLAW_CMD\` | OpenClaw binary/command template |
| \`HERMES_BIN\` / \`HERMES_CMD\` | Hermes binary/command template. \`HERMES_BIN=off\` switches Hermes off on that machine: not started, not checked, not offered (leaving it empty doesn't: Daedalus then finds Hermes's own launcher) |
| \`TELEGRAM_TARGET\` | Telegram recipient id (defaults to your account) |
| \`TELEGRAM_BOT_TOKEN\` | **Set this on every machine that can become cluster master.** Sends via the Bot API directly instead of spawning \`openclaw\`. Without it, a master that lacks OpenClaw silently drops every scheduled notification |
| \`EMBED_BASE_URL/API_KEY/MODEL\` | activates semantic retrieval |
| \`OPENAI_API_KEY\` | Studio image + voice (fallback for the Settings field) |
| \`GEMINI_API_KEY\` | Studio image via Google Gemini (fallback) |
| \`ELEVENLABS_API_KEY\` | Studio premium voices (fallback) |
| \`REPLICATE_API_TOKEN\` | Studio video (fallback) |
| \`WP_SITE\` / \`WP_USERNAME\` / \`WP_APP_PASSWORD\` | WordPress publishing target for the Content pipeline (fallback for Settings → Publishing) |
| \`GHOST_SITE\` / \`GHOST_ADMIN_API_KEY\` | Ghost publishing target (Admin API key = \`id:secret\`) |
| \`WEBFLOW_TOKEN\` / \`WEBFLOW_COLLECTION_ID\` / \`WEBFLOW_BODY_FIELD\` | Webflow CMS publishing target |
| \`LLM_EXPORTS_DIR\` | folder scanned by History Import (default \`Documents\\llm-exports\`) |
| \`VAULT_DIR\` | Obsidian vault path override |
| \`MC_ALLOW_API_KEYS\` | \`1\` = let provider API keys reach the agent CLIs. Leave unset: by default Claude Code, Codex and command agents never see them and run on their subscription login (Health → Subscriptions, not API tokens) |
| \`ANTHROPIC_API_KEY\` | Claude auth by API key instead of the CLI login — billed per token, and **ignored unless \`MC_ALLOW_API_KEYS=1\`** |

**Data files** (\`data/\`, git-ignored): registry.json (LLMs + keys) · **services.json (creative API keys)** · **publish.json (WordPress connection)** · **llm-import.json (history scan index)** · **cluster.json (this machine's group role + install folder)** · missions.json · schedules.json · watchers.json · approvals.json · usage.json · evals.json · arena.json · mcp.json · embeddings-cache.json.`,
  },
  {
    id: "troubleshooting",
    title: "Troubleshooting",
    keywords: "error fix broken offline 401 402 port conflict telegram silent hydration stale restart red orb hermes dashboard control room 9119 services daemon ollama start update other computer laptop",
    body: `**Agent shows red after PC startup** — cold-start probes can time out; they auto-retry and recover within a minute or two. No action needed.

**Hermes Control Room / dashboard not running** — the **Local Services** panel on the Hermes Lab page shows each companion daemon (Hermes dashboard on 9119, Ollama on 11434) with a **Start** button. They also start automatically when Mission Control boots (which happens at login), so a system restart brings them up. Note the dashboard is launched with \`--skip-build --no-open\` — the plain \`hermes dashboard\` rebuilds its web UI first and can hang in the background.

**Control Room says "Hermes isn't installed" / the Hermes agent is red** — the app never scans the disk; it trusts \`HERMES_BIN\` in *this machine's* \`.env.local\`. Two traps: (1) the path must use **this machine's** Windows username (\`echo $env:USERNAME\`) — a \`.env.local\` copied from another machine is the single commonest cause, and the agent page now says so explicitly when it detects a path naming a different user; (2) env is read only at boot, so **restart the server** after editing.

**The dashboard (port 9119) repairs itself now.** The supervisor starts it with \`--skip-build\` for a ~4s launch, which assumes the web UI has been built at least once. If the port doesn't open, the supervisor automatically retries **without** \`--skip-build\` — a real build that takes a few minutes but only happens once. The Local Services panel shows "building its web UI" while that runs. If it still won't come up, \`data/hermes-dashboard.log\` in the repo has the daemon's own output.

**Updating another computer to the latest version** — double-click **\`update.cmd\`** in the repo on that machine (\`git pull\` → \`npm install\` → \`npm run build\` → restart). Then re-enter that machine's per-machine secrets in Settings (Studio API keys, WordPress connection) — they never sync.

**Server won't auto-start, or dies when I close the terminal** — it was only ever started by hand in a terminal (closing the window kills the child process). Fix: run **\`install-service.cmd\`** in the repo once. It registers the "Mission Control Watchdog" Scheduled Task, which starts the server hidden and detached (no window to close) at every login and every 5 minutes if it isn't running. Stop it with \`stop.cmd\`.

**Reports say there are two masters, or the vault's Bridge folder fills with \`Status-<PC>-2.md\` copies** — a machine that shares the vault but never joined the machine group used to act as a lone master: it ran its own schedules and rewrote \`Status.md\` alongside the real master, and OneDrive kept both versions as conflict copies. Now such a machine holds back while the group has a live master, and its Health shows "Machine group: … hasn't joined it". Fix it there: **Settings → Machine Group & Roles → Enable machine-group coordination**, role *Workstation*, Save (or installer → Modify → 1). The master deletes leftover conflict copies of everything it generates by itself (they go to the OneDrive recycle bin): \`Status-*.md\`, \`lease-*.json\`, duplicate machine heartbeats, \`Home-<PC>.md\` and \`Guide-<PC>.md\`, and the \`-<PC>\` copies of daily machine summaries, weekly notes and mission logs. It no longer rewrites Home and Guide when nothing changed, which is what produced most of them. Copies of notes that you or an agent wrote — Memory, Goals, Tasks, Rules, Journal — are never deleted automatically, because a copy may be the only place an edit survives.

**"Windows Script Host: An Application Control policy has blocked this file" (Mission Control Server.vbs)** — Smart App Control (or a company App Control policy) blocks .vbs files, and older installs started the server with a .vbs launcher in the Startup folder. Run \`update.cmd\`, then **\`install-service.cmd\`** (or the installer → Modify → auto-start): it switches to the Scheduled Task, which uses no .vbs, and deletes the old launcher.

**Auto-start points at the wrong folder** — re-run **\`install-service.cmd\`**; it re-registers the task from scratch and starts the server. It normally targets the folder it lives in, but since every machine keeps the repo somewhere different you can name the folder explicitly: \`install-service.cmd "D:\\code\\my-mission-control"\`. If that folder has no \`server.cmd\`, it asks you to type the right path rather than registering a task that points nowhere.

**The server died mid-session and nothing brought it back** — run **\`install-watchdog.cmd\`** in the repo once: it registers the "Mission Control Watchdog" Scheduled Task that starts the server at login and checks port 3000 every 5 minutes and relaunches \`server.cmd\` (hidden) if nothing is listening — confirming the server actually answers, not launching blind. It stands down while \`data\\watchdog.pause\` exists (auto-expires after 2 h) or while a \`next build\`/\`next dev\` is running, and it never kills a hung server (in-flight runs die with the process — that is a human call). Actions and warnings go to \`data\\watchdog.log\`; \`install-watchdog.cmd status\` shows the task and log tail, \`install-watchdog.cmd uninstall\` removes it. Install it on every machine that can become master.

**Claude fails with 401** — the CLI login expired. Run \`claude\` in a terminal and \`/login\` once.

**API LLM errors** — 401 bad key · 402 no credit (top up with the provider) · a model failing repeatedly is skipped by Auto until it succeeds again.

**Telegram bot silent** — \`openclaw gateway status\` in a terminal; \`openclaw gateway start\` if stopped.

**Port 3000 in use / changes not visible** — run \`stop.cmd\`, then the desktop shortcut. After code edits, \`npm run build\` first (the background server serves the production build).

**Where everything lives** — code: \`Documents/mission-control\` (git → github.com/igrant9679/AIOSGV75) · notes: your vault's \`Agentic OS/\` folder · state: \`data/\` in the project.`,
  },
];

/** Full guide as one markdown document (vault export), in this network's product name. */
export function guideMarkdown(product = "Mission Control"): string {
  const b = (t: string) => (product === "Mission Control" ? t : t.split("Mission Control").join(product));
  return [
    `# ${product} — User Guide`,
    ``,
    `#agentic-os/guide · This note is auto-generated daily from the in-app guide (/guide). Part of [[Agentic OS/Home|Agentic OS]].`,
    ``,
    ...GUIDE_SECTIONS.map((s) => b(`## ${s.title}\n\n${s.body}\n`)),
  ].join("\n");
}
