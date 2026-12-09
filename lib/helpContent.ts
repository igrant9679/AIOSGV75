/**
 * The Help panel (components/HelpDrawer.tsx): plain-language help for someone
 * who has never used the app. The full reference manual stays in
 * lib/guideContent.ts (/guide); this file is the front door to it.
 *
 * Client-safe: plain data, no Node imports. Written as "Mission Control"; the
 * panel swaps in this network's product name.
 *
 * When you add or change a page, give it an entry in PAGE_HELP (and update the
 * guide — AGENTS.md rule 5).
 */

export interface PageHelp {
  /** one sentence: what this page is */
  what: string;
  /** when you would come here */
  useFor: string[];
  /** how to do the main thing(s), in order */
  steps?: { title: string; items: string[] }[];
  tips?: string[];
  /** ids of sections in lib/guideContent.ts that go deeper */
  guide?: string[];
  /** the page explained in plain, everyday words (shown first, open) */
  simple?: string;
}

export const HELP_INTRO = `**Mission Control is one control panel for all your AI tools.** Claude, ChatGPT's Codex, Hermes, local models and any AI you add with a key all work from here, on this computer and on your other computers.

Underneath is a shared **brain**: a folder of notes (your Obsidian vault, synced by OneDrive) that every AI reads before it answers and writes to as it works. That is why an AI you talk to today knows what another one did yesterday, on another machine.

You don't need to learn every page. Most days you use four or five of them: the **Hub** to ask or tell it something, the **Board** to see what needs you, **Work** for your tasks, and **Projects** to pick a conversation back up.

You can reach it from four places: this app on any of your computers, the **web front** in any browser or on your phone, the **panel in the Claude app**, and **Talos** on Telegram. They all show the same fleet.`;

/** The handful of things most people actually do, in the order worth learning them. */
export const START_HERE: { title: string; body: string; href: string; cta: string }[] = [
  {
    title: "1. Ask or tell it something: the Hub",
    body: "The Hub is the home page: one box. Ask what is running, tell it to start something, or just chat. **Auto** decides whether your words are a question about the fleet, a job for an agent on a machine, or a chat, and tells you which before it sends. Anything that would change something comes back as a card with **Yes, run it** and **Cancel**.",
    href: "/",
    cta: "Open the Hub",
  },
  {
    title: "2. See what needs you: the Board",
    body: "Everything the fleet is doing or waiting on, in five columns: waiting on you, pending, running, done, failed. Each card has the buttons to settle it (Approve, Accept, Start, Stop). **Office** shows the same work as bots in one room per computer.",
    href: "/city",
    cta: "Open the Board",
  },
  {
    title: "3. Your tasks across every project: Work",
    body: "Work collects the to-dos your repositories mention and what GitHub says needs you. Each is yours, a teammate's, or a machine's. **Start** hands a task to its AI; the result comes back under Review for you to accept.",
    href: "/work",
    cta: "Open Work",
  },
  {
    title: "4. Plan in LevelUp, hand off to the fleet",
    body: "In LevelUp, open a task and choose **Hand off → Send to the Fleet**. Mission Control proposes who does it and where; nothing runs until you approve. File each by client (LSI Media, CommunityForce, MeYouSocial) or Personal.",
    href: "/levelup",
    cta: "Open LevelUp",
  },
  {
    title: "5. Work you repeat: Agents and Tools",
    body: "An **agent** is a saved job: a name, what to do, which tool and machine, and an optional schedule. A **tool** is a short form that produces a finished piece of writing (a proposal, an email, a brief), or runs one of your Claude skills.",
    href: "/agents",
    cta: "Open Agents",
  },
  {
    title: "6. Hand over a whole project: Runs",
    body: "Describe a bigger job in plain words. It is broken into tasks, you approve the plan, and real AI sessions do the work, check each other and hand you a finished delivery. Cheap or free models do the easy parts; Claude does the hard ones.",
    href: "/runs",
    cta: "Start a run",
  },
  {
    title: "7. Pick up where you left off: Projects",
    body: "Every Claude Code, Codex, Hermes and Abacus session from every computer, grouped by project. Click one to read the whole conversation and reply to it right there.",
    href: "/projects",
    cta: "Open Projects",
  },
  {
    title: "8. Your computers and sign-ins: Fleet and Connections",
    body: "**Fleet** shows each computer, its plan usage, versions and settings. **Connections** shows which AI is signed in on which computer, and lets you name each login so work can be kept on one account.",
    href: "/fleet",
    cta: "Open Fleet",
  },
  {
    title: "9. Use it from anywhere",
    body: "**Phone or any browser:** the web front (Fleet → Web front shows its address; sign in with a passkey). **Inside the Claude app:** the panel beside the chat, and “ask Daedalus …” in any conversation. **Telegram:** ask Talos, and reply yes to its card to make a change.",
    href: "/fleet",
    cta: "Set these up in Fleet",
  },
];

/** "I want to… → use this page". Several pages overlap; this is the honest chooser. */
export const WHICH_PAGE: { want: string; page: string; href: string; why: string }[] = [
  { want: "Ask what is going on, or tell the fleet to do something", page: "Hub", href: "/", why: "One box. It answers from the live state of every machine, and a change needs your yes." },
  { want: "See everything waiting on me and settle it", page: "Board", href: "/city", why: "Approvals, reviews, permission prompts and failed work in one place, with their buttons." },
  { want: "Answer what waits on me from my phone, and be told when something does", page: "Inbox", href: "/inbox", why: "One column with big buttons, a morning brief, and notifications you switch on per device." },
  { want: "Build or change an app without a terminal", page: "Workbench", href: "/workbench", why: "The session, what it changed line by line, checks, commit, push and pull request on one page." },
  { want: "Hand a task from one of my repositories to an AI", page: "Work", href: "/work", why: "Assign it to a machine and tool, Start it, and accept the result." },
  { want: "Delegate something I planned in LevelUp", page: "LevelUp (in LevelUp: Hand off → Send to the Fleet)", href: "/levelup", why: "It arrives here with a proposed plan and waits for your approval." },
  { want: "Run the same job again and again, or on a schedule", page: "Agents", href: "/agents", why: "A saved prompt plus a place; Run it now or give it a time." },
  { want: "Get a proposal, email or brief written in a minute", page: "Tools", href: "/tools", why: "Answer a short form; the result is saved to copy or download." },
  { want: "See which computer is signed in to which AI", page: "Connections", href: "/connections", why: "Every sign-in by machine, each login named, plus what your plans cost." },
  { want: "Use it from my phone or another browser", page: "Fleet → Web front", href: "/fleet", why: "A web address of your own; your machines call out to it, and you sign in with a passkey." },
  { want: "See the fleet while I work in the Claude app", page: "Fleet → Setup → Install the Claude app panel", href: "/fleet", why: "A panel beside the chat with what is running, what waits on you, and the buttons." },
  { want: "Control it by message", page: "Talos on Telegram (Fleet → Talos)", href: "/fleet", why: "Ask anything; a change comes back as a card you answer with yes." },
  { want: "Ask one question, get one answer", page: "Auto (or any agent's page)", href: "/auto", why: "A normal chat. Auto chooses the AI; an agent's own page talks to just that one." },
  { want: "Have several AIs answer the same question", page: "Missions → Mixture of Agents or Debate", href: "/missions", why: "Each AI answers on its own and the best is merged, or two argue and a third judges." },
  { want: "Talk it through with several AIs in one room", page: "Mastermind", href: "/mastermind", why: "A group chat: they reply in turn and react to each other." },
  { want: "Get a project done: plan, work, check, deliver", page: "Runs", href: "/runs", why: "Real sessions in a folder, able to edit files if you allow it; you approve the plan; tasks are checked and retried." },
  { want: "Get one written deliverable from a goal, quickly", page: "Manager (or the Orchestrator on Tasks)", href: "/board", why: "Plans, writes, reviews and assembles text in one go. No folder, no file edits." },
  { want: "Turn a rough idea into something, with one approval", page: "Pipeline", href: "/pipeline", why: "Drop the idea; small things get filed, projects wait for your Approve and are then built." },
  { want: "Run something every day/week", page: "Missions → On a schedule", href: "/missions", why: "Then see and pause it on Schedule." },
  { want: "React when something happens (a file appears, a goal is done)", page: "Missions → Watchers", href: "/missions", why: "A watcher starts a mission when its trigger fires." },
  { want: "Continue a Claude Code / Codex session", page: "Projects", href: "/projects", why: "Every session from every computer; reply in place." },
  { want: "See where a request is: its place in line, which machine has it, and how it ended", page: "Flow", href: "/flow", why: "One lane per machine (line, running now, last results); click a request for its trail from asked to result. Track on a Board card shows the same." },
  { want: "See what is running, or ran in the last few hours, on every machine", page: "Sessions", href: "/sessions", why: "Every conversation in time bands (running, last 1, 4, 8, 12, 24 hours); open one to read and reply." },
  { want: "Find something I discussed before", page: "Conversations", href: "/conversations", why: "Searches every chat with every agent, on every computer." },
  { want: "Keep a to-do list", page: "Tasks (or Goals)", href: "/tasks", why: "Tasks is a kanban board; Goals is a checklist per workspace. Both are notes in your vault." },
  { want: "Tell every AI something to remember", page: "Memory", href: "/memory", why: "Facts here are read by every agent before it answers." },
];

export const GLOSSARY: { term: string; def: string }[] = [
  { term: "Hub", def: "The home page: one box to ask about the fleet, tell it to do something, start an agent on a machine, or chat." },
  { term: "Board", def: "One list of everything the fleet is doing or waiting on (Work, LevelUp hand-offs, jobs, runs, missions, approvals, permission prompts, proposed changes), in five states, with the buttons to settle each." },
  { term: "Confirm card", def: "How a change is made safely from the Hub, Talos, JARVIS or the Claude app: Mission Control says what it will do and on which machine, and nothing happens until you answer yes. A card works once and lasts 10 minutes." },
  { term: "Work", def: "The tasks your repositories mention, plus what GitHub says needs you, each assigned to you, a teammate or a machine. Kept on one computer, the Work home." },
  { term: "Work home", def: "The one computer that keeps Work and the LevelUp link (Legion7 here), so there is a single copy. Every other computer shows it over your home network." },
  { term: "Area", def: "Who a piece of work is for: a client (LSI Media, CommunityForce, MeYouSocial, or one you add) or Personal. A repository can have an area, and each area can have a work folder." },
  { term: "Hand-off", def: "A task or project you sent to the fleet from LevelUp. It moves through: waiting for a plan, needs your approval, running, ready for review, done." },
  { term: "Fleet agent", def: "A saved job on the Agents page: a name, a persona, a task, a tool, a machine (or Auto), and an optional schedule." },
  { term: "Tool (Tools page)", def: "A short form that becomes a prompt and returns a finished piece of writing; or one of your Claude skills run for you." },
  { term: "Module", def: "A whole feature you can switch off for every machine (LevelUp, GitHub, Studio…). Off hides its pages and stops its background work; nothing is deleted." },
  { term: "Account (login)", def: "One sign-in to Claude, ChatGPT, Gemini or Abacus. Several machines can share one login and so share its limit. You can name each login in Connections and keep work on one of them." },
  { term: "Web front", def: "Mission Control served from a web address of your own, for your phone or any browser. Your machines call out to it; nothing on the internet can call in to them." },
  { term: "Passkey", def: "How you sign in to the web front: your device's fingerprint, face or PIN, with no password to type. It is tied to the web front's address." },
  { term: "Setup code", def: "An 8-character code made on a machine (Fleet → Web front) that lets a new phone or computer create its passkey. It works once, for 15 minutes." },
  { term: "Light mode", def: "A per-machine switch in Fleet → Setup for small or busy PCs: session notes, the transcript index, web-chat import and meaning-search building stop there, and load is checked every 2 minutes. Everything you ask for still runs." },
  { term: "Claude app panel", def: "A panel beside the chat in the Claude desktop app that shows the Board with its buttons. Installed per machine from Fleet → Setup." },
  { term: "As a new branch", def: "A reply option. Ticked, your reply goes into a copy of the session and the original is left as it was. Unticked (the default), it continues the session itself." },
  { term: "When it's free", def: "A reply option, ticked by default: the reply waits its turn on the machine that has the session, then continues that session." },
  { term: "OneDrive not syncing", def: "A machine that is on and reachable, shown in amber, whose shared folder has stopped syncing. Start or resume OneDrive on that machine." },
  { term: "Talos", def: "The assistant on Telegram (OpenClaw). It can read anything in Mission Control and make any change you answer yes to." },
  { term: "JARVIS", def: "The voice page. It has the same control as Talos: ask, or tell it to do something and say yes to confirm." },
  { term: "Agent", def: "An AI you can talk to from the sidebar: Claude, OpenClaw (Talos), Hermes, Codex, a local model, or any AI you added with a key. Each has its own chat page." },
  { term: "Auto", def: "Not an AI itself: a router. You talk to Auto and it picks a real agent for each message, cheapest first, using what it has learned from Arena battles and how reliable each agent has been." },
  { term: "Session", def: "One conversation in Claude Code, Codex or Hermes, wherever you started it (terminal, desktop app, IDE or Mission Control). Sessions live on the computer that ran them; Projects shows all of them." },
  { term: "Mission", def: "A task sent to one or more agents in the background: one agent, several in parallel (Mixture of Agents), a debate, or a pipeline. Results are saved to the vault." },
  { term: "Run", def: "A project handed to Runs: planned into tasks, done by real sessions, checked, retried and delivered. Survives restarts." },
  { term: "Tier", def: "How hard a run task is. Routine work goes to free or cheap models, standard work to Codex, hard work to Claude. A task that keeps failing moves up a tier." },
  { term: "Vault", def: "The folder of Markdown notes (an Obsidian vault, synced by OneDrive) that is Mission Control's brain. The app writes under Agentic OS/ in it. You can open and edit it in Obsidian." },
  { term: "Shared memory", def: "Agentic OS/Memory.md: short facts every agent is given when they matter. Add to it on the Memory page, or tell any agent \"remember …\"." },
  { term: "Rules note", def: "Agentic OS/Rules.md: instructions given to every agent on every call. Edit it to change how all your agents behave." },
  { term: "User profile", def: "A short note about you that every agent receives, refreshed weekly from your memory, chats, goals and journal. Settings → User Profile." },
  { term: "Approval", def: "A pause for your yes/no. When an agent asks to start a mission, or a run's plan is ready, an amber card appears on every page (and on Telegram if set up)." },
  { term: "Machine group", def: "All your computers running Mission Control on the same vault. They share the brain, sessions and approvals. One is the master." },
  { term: "Master", def: "The one computer in the group that runs schedules, watchers and other background duties, so they don't run twice. If it goes offline, a backup takes over." },
  { term: "Workstation / Backup / Primary", def: "Roles in the machine group. Primary is the preferred master; Backup takes over when it's down; a Workstation shares and works but never runs scheduled jobs." },
  { term: "LAN / Off-LAN", def: "Computers on the same home network talk directly (seconds). Others talk through OneDrive (1-2 minutes). Both work; LAN is just faster. Fleet → Network." },
  { term: "Subscription vs API key", def: "Claude, Codex and Hermes run on your paid plans (a flat monthly fee with usage limits). An AI added with an API key is billed per use. Mission Control keeps API keys away from the subscription tools so they can't switch to per-use billing by accident." },
  { term: "Local model", def: "An AI that runs on your own computer through Ollama (gpt-oss:20b here). Free and private, slower and less capable than the big ones. It can read the shared brain but never writes to it." },
  { term: "Check (in Runs)", def: "A command this computer may run to prove a task works, such as running the tests. You list them per project folder; a task only passes if its checks pass." },
  { term: "Watcher", def: "A rule that starts a mission when something happens: a new file in a folder, a goal checked off, or a matching memory." },
  { term: "Schedule", def: "A mission that runs by itself hourly, daily, on weekdays or weekly, optionally sending the result to Telegram." },
  { term: "Workspace", def: "A separate set of goals and journal (Work, a client, …). Switch with the dropdown on Goals or Journal; create them in Settings." },
  { term: "OS verbs", def: "Tags an agent can put in a chat reply to act: save a memory, add a goal, write to the journal, or ask for a mission (which needs your approval)." },
  { term: "Health", def: "The panel at the top of Command. It checks the things that make Mission Control quietly stop working (sign-ins, the vault, scheduled jobs, disk space) and tells you how to fix each one." },
];

/** Searchable "How do I…" answers. Short; each points at the page that does it. */
export const HOW_TO: { q: string; a: string; href?: string; guide?: string }[] = [
  { q: "Ask what is running, or tell the fleet to do something", a: "On the **Hub**, type it in plain words (“what's running?”, “pause the fleet for an hour”, “start the next usip task”). A question is answered at once. A change comes back as a card: **Yes, run it** or **Cancel**.", href: "/", guide: "hub-board-agents" },
  { q: "See and settle everything waiting on me", a: "Open the **Board**. The first column is *Waiting on you*: press the button on each card (Approve, Accept, Allow). The orange chip at the top of every page shows how many there are.", href: "/city", guide: "hub-board-agents" },
  { q: "Answer what waits on me from my phone", a: "Open your web front on the phone, sign in, and open **Inbox**. Each card has its buttons (Approve, Allow, Deny, Accept); a session's question has a box to answer in. If the question offered choices, tap one: it is sent as your answer. The orange *waiting* chip opens it from any page.", href: "/inbox", guide: "coding" },
  { q: "Get a notification on my phone when something waits on me", a: "**Inbox → Notifications on this device → Switch on**, and allow them when the phone asks. On an iPhone first use **Share → Add to Home Screen** and open Daedalus from the home screen. **Send a test** checks it. You also get a brief each morning.", href: "/inbox", guide: "coding" },
  { q: "Approve something an AI asked for while I was away", a: "If nobody answers a permission request within ten minutes it is refused. It stays in the **Inbox** (and on the Board) as **Missed approval** for two days: press **Approve and carry on** and the session is told it may do that step and to continue.", href: "/inbox", guide: "coding" },
  { q: "See exactly what a session changed", a: "**Workbench** → pick the project → **Changes**. Green lines were added, red removed. Compare with the last commit, the main branch, or an undo point.", href: "/workbench", guide: "coding" },
  { q: "Comment on a line and send it back to the AI", a: "In **Workbench → Changes**, click a line number, write the note, add more on other lines, then **Send to the session**. They go as one message.", href: "/workbench", guide: "coding" },
  { q: "Undo what a session just did", a: "**Workbench → Save & share → Undo points**. One is saved before every turn that may change files. **restore** puts the folder back as it was (and saves the current state first). **discard** on a file in Changes drops just that file.", href: "/workbench", guide: "coding" },
  { q: "Commit, push and open a pull request without a terminal", a: "**Workbench → Save & share**: **Start branch**, write a message and **Commit**, **Push**, then fill in the title and **Open pull request**. The pull request uses the GitHub CLI sign-in on the machine that has the project.", href: "/workbench", guide: "coding" },
  { q: "A session's change broke the tests: what happens?", a: "If the project has checks and that machine runs them by itself (the default), they run after every turn that changed files. When one fails, the session shows as waiting on you, *Its check failed*, in the **Inbox** and on the **Board**, with the line that says what broke. **Ask it to fix this** hands the failure back to the session; the link opens the project in the Workbench, where **Proof** has the full output and the undo points.", href: "/inbox", guide: "coding" },
  { q: "Run the tests, or get a second opinion, before sharing work", a: "**Workbench → Proof**. **Run checks** runs the project's tests, lint and build and shows each result; send a failing one to the session to fix. **Second opinion** asks a fresh session to read the changes and say ready or needs work.", href: "/workbench", guide: "coding" },
  { q: "Have the AI plan first, or let it run commands", a: "In the message box, the level list: **Plan first** changes nothing and shows the plan; **Can edit files** changes files; **Edit files and run commands** also installs, builds and tests without asking, where that machine allows it.", href: "/workbench", guide: "coding" },
  { q: "Send a screenshot to a session", a: "In the message box press **Attach** and pick the picture (or several files). It is uploaded to the machine that does the work and the session reads it.", href: "/workbench", guide: "coding" },
  { q: "Give an assistant their own sign-in", a: "On one of your machines: **Fleet → People → Add person**, pick **member** or **viewer**, then **Sign-in code**. Give them the code and your web front address; they create their own passkey within 15 minutes. They see a short menu of the work pages and start on **Projects**. **Switch off** or **Remove** ends it.", href: "/fleet", guide: "coding" },
  { q: "Run a command, or see the app running", a: "**Workbench → Terminal** or **Preview**, on the computer that has the project (in a browser on that computer). Terminal runs one command in the project's folder; Preview starts the project and shows it. For a project on another machine, ask the session to run the command.", href: "/workbench", guide: "coding" },
  { q: "Hand a task to an AI and get the result back", a: "**Work** → find the task → choose who does it with the picker on the card (a machine and tool) → **Start**. It moves to *In progress*, then *Review* with the result. **Accept** it, or change the assignment and start again.", href: "/work", guide: "work-tasks" },
  { q: "Delegate a task from LevelUp", a: "In LevelUp open the task → **Hand off** → **Send to the Fleet** → choose the area (a client, or Personal), whether it may change files, and any instructions. Within a minute a plan appears (in LevelUp's Fleet panel and here on the Board): **Approve** it. When it finishes, **Accept** the result or **Send back** with a note.", href: "/levelup", guide: "levelup-fleet" },
  { q: "Let hand-offs for a client change files", a: "**Work → LevelUp → Areas**: give the area a work folder. Until an area has one, its hand-offs can only answer in writing. You can also give each repository an area in the list underneath.", href: "/work", guide: "levelup-fleet" },
  { q: "Send a request to one machine, or to several at once", a: "On the **Hub**, write **@legion7 …**, start with **On Legion7 and WINAI5: …** or **On all machines: …**, or end with **… on Area51**. Auto shows the machines it understood. Several machines each get their own session; **Flow** shows them as one request with every result.", href: "/", guide: "hub-board-agents" },
  { q: "Use a Hermes Bot", a: "Make the Bot in Hermes (a profile: `hermes profile create <name>`). It then appears as **Hermes · <name> (Bot)** wherever you pick a tool: Hub Agent mode, Agents, Team, New session, Run somewhere. **Fleet → Setup**: click the Hermes chip to update Hermes on a machine.", href: "/", guide: "hub-board-agents" },
  { q: "Windows keeps blocking Claude or a plugin", a: "**Fleet → Setup**: each machine's **Windows** line shows Smart App Control and what Windows blocked this week, by file. **Allow Claude** lets Claude and its tools past Windows Security without switching anything off. If Smart App Control blocks an unsigned tool you want (like claude-mem), **Switch Smart App Control off…** is the only fix: Windows only lets you switch it back on by resetting the PC. Both ask for a Yes on that machine's own screen.", href: "/fleet" },
  { q: "Remove a project I don't need", a: "Open it in the **Workbench** and press **Remove project** (next to + New project). It works for projects made from Daedalus, when no session is working in them. Nothing is deleted: the folder is moved to a holding folder on that machine, and **Projects → + New project → Removed projects → Put back** restores it, and **delete for good** there erases it (that can't be undone). All three are the owner's.", href: "/workbench", guide: "coding" },
  { q: "Start a new app or project", a: "**Projects → + New project**: give it a name, pick the machine, and choose a starting point: empty, a copy of a GitHub repository, or a starter (web app, API, website…) that the coding agent builds for you. Say what it should do in your own words and the first session starts by itself. Nobody has to open a terminal or the Claude app on that machine.", href: "/projects" },
  { q: "See the screenshots a session took", a: "Open the session's thread (Projects or Sessions): pictures appear under the step that produced them, and click to enlarge. While a session is working, **What it is looking at** above the thread shows its newest picture. Pictures are read from the machine that has the session, so for another machine they show when it is reachable on your home network, and not through the web front.", href: "/projects" },
  { q: "Add an API key once for all my machines", a: "**Settings → Add LLM** on any machine (or change a model's key there). Your primary machine (the Work home) passes the key to the network's other machines over your home network, adding the model where it's missing; each network keeps its own keys. Anthropic and OpenAI keys are never shared.", href: "/settings" },
  { q: "See which machine has which key", a: "**Connections → Shared keys, by machine**: one row per service, one column per machine, as the primary machine sees it. Green = the primary's key, amber = a different key (kept until you change it), grey = none yet, away, or not reported.", href: "/connections" },
  { q: "Use my Z.ai GLM Coding Plan", a: "**Fleet → Agents & fallback → GLM Coding Plan key**: paste your key and Save. Your primary machine (the Work home, Legion7) gives it to your other machines over your home network, including ones that come on later; **Copy to my other machines** sends it now. The key gives each machine a GLM chat model and the **GLM** engine (Claude Code on GLM) in every tool picker; Auto may use it and it is in the fallback order after Codex. Your Claude sign-in and limits are not affected.", href: "/fleet", guide: "hub-board-agents" },
  { q: "Answer a session's question from Daedalus", a: "In **Sessions**, open the session: the choices on its amber **QUESTION** row are buttons. Pick one (one per question) and it goes into the reply box; press Send.", href: "/sessions" },
  { q: "Make an agent that does a job on a schedule", a: "**Agents → + New agent** (or **+ Add** on a starter): name it, write what it should do, pick the tool and the machine (**Auto** picks the best one at the time), and set a schedule if you want one. **Run** starts it now.", href: "/agents", guide: "hub-board-agents" },
  { q: "Write a proposal, email or brief quickly", a: "**Tools** → pick a tool → answer its questions → **Run it**. The result is saved on the right to copy or download. **+ Make a tool** saves your own prompt as a form.", href: "/tools", guide: "hub-board-agents" },
  { q: "Use Mission Control from my phone", a: "Open the **web front** address in your phone's browser (it is shown on **Fleet → Web front**). The first time: on any machine press **New setup code**, type the code on the phone, and create the passkey. After that, signing in is one tap.", href: "/fleet", guide: "anywhere" },
  { q: "Limit or switch off the web front", a: "**Fleet → Web front** on each machine: **Full**, **View only** or **Off**. It applies at once. Remove a lost phone's passkey in the same panel.", href: "/fleet", guide: "anywhere" },
  { q: "Make Daedalus use less processor on a small machine", a: "**Fleet → Setup**, on that machine's card, press **Light mode: off** to switch it on. Session notes, the transcript index, web-chat import and building the meaning-search index stop on that machine, it checks its load every 2 minutes instead of every minute, and shares its sessions every 10 minutes instead of 5. Updates, replies, jobs, Health and backups carry on. Close idle Claude sessions too (the Board's **Close the idle sessions**): each one keeps its own processes running.", href: "/fleet", guide: "anywhere" },
  { q: "See the fleet inside the Claude desktop app", a: "**Fleet → Setup → Install the Claude app panel** for that machine. The panel appears beside the chat the next time the Claude app starts a session (a new conversation); type **/daedalus** to open it. Its buttons act on the real system.", href: "/fleet", guide: "anywhere" },
  { q: "Ask Mission Control something from a Claude conversation", a: "With the Claude app panel installed, type “ask Daedalus what is running” (or any question) in a new conversation. If you ask for a change, Claude can only propose it: the **Yes, do it** and **No** buttons appear in the panel for you to press.", href: "/fleet", guide: "anywhere" },
  { q: "Control the fleet from Telegram", a: "Message **Talos**: ask anything (“how many tasks are open?”), or tell it what to do. For a change it sends a card; reply **yes** to run it. Notifications, quiet hours and the morning digest are on **Fleet → Talos**.", href: "/fleet", guide: "talos-control" },
  { q: "Keep work on one Claude or ChatGPT account", a: "Name your logins on **Connections → Accounts**. Then: **Work → Keep Work on** for tasks, **Keep on** when creating a run, the account picker in the Hub's Agent mode, or on an agent. Only machines signed in to that login are used.", href: "/connections", guide: "hub-board-agents" },
  { q: "Reply to a session without making a copy of it", a: "That is the default: under the reply box, **as a new branch** is unticked, so your reply continues the session itself. If the session is open in the Claude app on a machine with the Claude app panel installed, the reply is typed into that open window and answered there. Tick it when you want a side question that leaves the original untouched. **when it's free** (ticked by default) makes the reply wait its turn.", href: "/projects", guide: "fleet-control" },
  { q: "Use Abacus AI", a: "Its models: **Settings → Add LLM → Abacus.AI** with your key, per machine. Its coding agent: install Abacus AI Desktop on a machine, run *abacusai auth login* there, then pick **Abacus AI** in the Hub's Agent mode, on an agent, or for a session. Both spend your Abacus plan's credits, so nothing picks them automatically.", href: "/connections", guide: "hub-board-agents" },
  { q: "A machine shows “OneDrive not syncing”", a: "That machine is on, but its shared folder has stopped syncing, so memory, approvals and runs aren't reaching it. On that machine, start or resume OneDrive (the cloud icon near the clock; sign in if it asks). It turns green again within a minute or two.", href: "/fleet", guide: "multi-machine" },
  { q: "Follow LevelUp hand-offs and see the fleet from LevelUp", a: "In **LevelUp → Fleet**, each hand-off shows its latest update from Daedalus (started, still working, held, where its files were saved). **Overview → Tell me about hand-offs** chooses when LevelUp tells you: when it needs you (approve, review, didn't finish), every update, or off; turn on notifications in LevelUp's Settings → Notifications for notices on your phone. The **Overview** tab shows the whole fleet; Daedalus refreshes it every four hours, and **Refresh** there asks for one now.", href: "/levelup", guide: "hub-board-agents" },
  { q: "Clear old items off the Board", a: "Each Work task waiting to start or waiting for your review has a **Dismiss** button on the Board (and in the Claude app panel), and so does each failed item. To clear many at once, use **Dismiss all** at the top of the Pending or Failed column; type in the search box first (for example DEFERRED or a repository name) to dismiss only the ones shown. Dismissed Work tasks stay dismissed through GitHub re-syncs; **Work → show dismissed** brings one back.", href: "/city", guide: "hub-board-agents" },
  { q: "Bring back a note from the vault backup", a: "**Fleet → Vault backup** shows the private GitHub repository the vault is copied to every night and when the last copy was made. To bring back an older version of a note, open the repository on GitHub, find the note, open **History** and copy the version you want back into Obsidian. The machines' keys and tokens are never in it.", href: "/fleet", guide: "hub-board-agents" },
  { q: "Collect everything the fleet makes in one folder", a: "**Work → Project outputs** (or Fleet): type a folder in your synced SharePoint library, as it is on this machine, then **Use this folder**. From then on every finished Work task, LevelUp hand-off, agent, Hub agent job, project run and Tools result is copied there, in a folder per client or project, with the answer and the files it made. **Limits for one job** (how many files, MB per file, MB per job) are set in the same panel; anything over them is listed in that job's README as not copied.", href: "/work", guide: "hub-board-agents" },
  { q: "Change the app's name or tagline", a: "You can't: the app is always called **Daedalus - AI Control Center**, on every machine and in every network. **Settings → Network** names the network itself and you (the person the agents work for).", href: "/settings", guide: "settings-env" },
  { q: "Send my look to every machine", a: "**Appearance → Fleet look → Push to the whole Fleet**. Each machine applies it within a few minutes; a browser can opt out.", href: "/appearance", guide: "appearance" },
  { q: "Switch off a feature I don't use", a: "**Modules**: switch it off and its pages leave the menu on every machine and its background work stops. Nothing is deleted.", href: "/modules", guide: "hub-board-agents" },
  { q: "Ask an AI a question", a: "Open **Auto** in the sidebar and type. Enter sends, Shift+Enter makes a new line. The line under each answer says which AI answered and why.", href: "/auto", guide: "auto" },
  { q: "Talk to one specific AI", a: "Click its name in the sidebar (Claude, Hermes, OpenClaw, or any agent you added). On Claude's page the buttons above the box set how much it may do on its own: **Safe** (default) asks nothing risky, **Full Access** can run commands on your PC.", href: "/claude", guide: "claude" },
  { q: "Give a bigger project to the AIs", a: "Go to **Runs** → write what you want in plain words → choose where it works (*Works in*: a project folder, or the home folder) → tick *Tasks may edit files there* only if they should change files → **Plan it**. Read the plan when it appears and **Approve** it. You can Pause or Stop at any time; the result lands in *Delivery*.", href: "/runs", guide: "orchestrator-attention" },
  { q: "Approve or reject something", a: "Amber cards at the top of every page are waiting for you: click **Approve** or **Reject**. The same list is under *Needs you* on Command. With Telegram set up you can reply `approve <id>` from your phone.", href: "/command", guide: "approvals" },
  { q: "See what's running and what finished", a: "**Command** shows running now, waiting on you, done today, and live sessions on every computer with their current step. **Timeline** is the full history of every AI action.", href: "/command", guide: "second-brain" },
  { q: "Continue a Claude Code or Codex session from here", a: "Open **Projects**, pick the project, click the session. The whole conversation opens; type in the box under it to reply. *Answer only* is safe; *Can edit files* lets it change files. Sessions on other computers need that computer's *Replies from my other machines* switched on (Fleet → Sharing).", href: "/projects", guide: "second-brain" },
  { q: "Start a new session in a project", a: "**Projects** → open the project → **+ New session**, choose Claude Code, Codex or Hermes, type the first message.", href: "/projects" },
  { q: "Run something every morning (or week)", a: "**Missions** → switch the launcher to **On a schedule** → pick the agent, how often and the time, and where the result goes (Telegram or just the vault) → save. Pause, rename or run it now from **Schedule**. Schedules run on the master computer, so create them there.", href: "/missions", guide: "schedules" },
  { q: "Get several AIs' opinions on one question", a: "**Missions** → New mission → strategy **Mixture of Agents** (all answer, the best is merged) or **Debate** (two argue, a third judges) → tick the agents → Launch. You can close the tab; it keeps going.", href: "/missions", guide: "missions" },
  { q: "Make every AI remember something", a: "Open **Memory** and add the fact, or just tell any agent in chat: \"Remember that …\". Every agent reads relevant facts before answering, on every computer.", href: "/memory", guide: "memory-rag" },
  { q: "Change how all my AIs behave", a: "Edit the note **Agentic OS/Rules.md** in your vault (in Obsidian or any editor). Every agent gets it on every call, starting with the next message. Keep it under a page.", guide: "memory-rag" },
  { q: "Find something I discussed before", a: "**Conversations** searches every chat with every agent on every computer. Type a word; filter by agent or computer; expand a result to read it, or open it in Obsidian.", href: "/conversations", guide: "conversations" },
  { q: "Add an AI with an API key (Grok, Gemini, DeepSeek…)", a: "**Settings → LLM Connections** → pick the provider → paste the key → save. It appears in the sidebar. It's billed by that provider per use, so Auto won't use it unless you opt it in on the Auto page.", href: "/settings", guide: "api-llms" },
  { q: "Use the free local model", a: "If the installer pulled it, it's already in the sidebar as *Local (gpt-oss 20b)*. Chat with it like any agent. It's free and private but less capable; Runs also gives it the smallest text-only tasks first.", guide: "local-and-coding-agents" },
  { q: "Stop a session or run that's stuck", a: "**Command → Live sessions** flags *Stuck?* and *Looping?* sessions; click **Stop**. A run on **Runs** has its own Stop button.", href: "/command", guide: "fleet-control" },
  { q: "Why does Update all update one machine first?", a: "So one bad version can't break every machine at once. On 9 December a version whose build failed went to all of them together, and three were left unable to rebuild. Now **Update all** updates the biggest machine that is behind first (it builds in about a minute). Only when it is running the new version are the others sent it, and the small ones can take its finished build instead of building their own. If that first update fails, the others keep the version they have, and **Fleet → Versions** says why, with **Send to the rest anyway** and **Cancel**. **Update** on a single row still updates just that machine, straight away.", href: "/fleet" },
  { q: "A machine says its build was left incomplete. What happened?", a: "An update on that machine stopped partway through building (usually a small machine running out of memory), so Daedalus there is still running the previous version on top of a half-replaced set of files. It still reports in, but pages and requests that need a part it hadn't loaded fail. It repairs itself: after 10 minutes it updates itself to the newest version on GitHub, twice at most per version and six hours apart, then waits for a newer one. You can also press **Update** next to it in **Fleet → Versions**. If that machine has updates from other machines switched off, it waits for your press.", href: "/fleet" },
  { q: "Why do Sabine-1 and Idris-2 update so much faster now?", a: "A machine with less than 24 GB of memory no longer builds Daedalus itself during an update: it takes the finished build from a bigger machine on your home network that already runs the new version (about 116 MB), checks it, and restarts. Building took Sabine-1 30 to 45 minutes and kept Idris-2 at full processor use; taking it takes a minute or two. If no machine can give it (none is on, or they are still updating after 12 minutes), it builds for itself as before. **Fleet → Versions** shows which machine it took the build from, and **Fleet → Remote actions** records each hand-over on both machines.", href: "/fleet" },
  { q: "Why does a machine show as offline?", a: "A machine is offline when it hasn't reported in for a few minutes. **Fleet** shows its last report under its name when that report was strained (for example \"last report: processor at 100% for 2 h\"): then it is probably still on but too busy to report, so close what it doesn't need at the machine or restart it. When the last report looked normal it was probably switched off, asleep or off the network: wake it from **Fleet → Wake & power cuts**. Health → Machine group says the same.", href: "/command" },
  { q: "What is slowing a computer down?", a: "**Health → Processor** on that computer says how busy its processor is and which programs used it in the last minute (for example \"claude ×9 61%, Daedalus build 30%\"). After 10 minutes at 90% or more it turns into a warning with what to do. **Health → Memory** names the biggest programs by memory, and **Claude sessions** says when too many sessions are open.", href: "/command" },
  { q: "A computer is slow or looks offline while it updates", a: "Each update builds the app on that computer. The build now runs at below-normal priority, so your sessions and Daedalus come first and it uses what is left; on a small or busy computer it can simply take longer. **Fleet → Versions** says how long it has been building. Daedalus is restarted at normal priority once the build is done.", href: "/fleet" },
  { q: "Get notifications on my phone", a: "On one of your machines, open the **Inbox**. Under **Notifications on this device**, choose **Show a code for my phone** and point the phone's camera at the code. The link signs the phone in to the web front with a passkey of its own (the code works once, for 15 minutes) and opens the Inbox there: choose **Switch on**, then **Send a test**. On an iPhone, first tap **Share → Add to Home Screen**, open Daedalus from the home screen, sign in with the passkey and switch on there: an iPhone only delivers notifications to an installed app. The panel goes away once a phone is signed up.", href: "/inbox" },
  { q: "A computer is slow because too many Claude sessions are open", a: "Every open Claude session keeps a process (and its MCP servers) running, even when nobody uses it. When a computer is over what it carries comfortably **and** struggling (CPU at 90% or more, or memory nearly full), your **Inbox** and the **Board** on every machine (and your phone) show **Too many sessions**, naming the sessions idle for over 2 hours, with **Close the idle sessions**. That computer checks each one again first and leaves it open if it is in use again or a request is running in it. Closing only stops the session's process: the conversation is kept, so you can open it again and carry on. Daedalus never closes a session unless you press the button. **Health → Claude sessions** on that computer shows the same numbers.", href: "/inbox" },
  { q: "My Hub request is stuck on one machine", a: "On **Auto**, a machine that hasn't started your request within 4 minutes has it taken back and the next machine is tried (up to three), and the Hub says which and why (busy, updating, at its limit of sessions, or not picking it up). This happens even if you close the page. A request you sent to a machine you picked stays there, and the Hub says why it waits. If no machine is going to start it (one you picked, or Auto ran out of machines), it shows as **Not started** in your **Inbox** and on the **Board** of every machine (and on your phone), saying which machine sent it, with **Send to another machine** and **Stop**. A request that has already started is never moved. A moved request is not listed as failed. **Flow** shows where any request is." },
  { q: "Did an alert actually reach my phone or Telegram?", a: "**Inbox → What you were told** lists every phone notification and Telegram message your machines sent (last day, 7 or 30 days), which machine sent it and whether it got through: *to 2 of 2 devices*, *nobody has phone notifications switched on*, or Telegram's own error. Another machine's sends show within about two minutes. You can also ask the Hub: *did the alert about Idris-2 reach my phone?* Health → **Notifications reach you** warns when no phone is signed up or the latest message failed." },
  { q: "Stop permission prompts popping up for runs I started", a: "**Fleet → Session alerts → Bypass permissions**: pick the computer and choose *Daedalus's own runs answer themselves* (or *Every session answers itself*). It is per computer and off by default; a few destructive commands (deleting a drive or home folder, formatting, force-pushing, hard resets, shutting down) still ask. Another computer can be switched from here only when it allows changes from your other machines; on the web front it is shown, not changed." },
  { q: "Answer an AI's permission prompt without going to that computer", a: "Fleet → Session alerts → *Permission prompts from the app*. Then when Claude Code asks permission, a card pops up on every page with Allow / Always allow / Deny.", href: "/fleet", guide: "remote-control" },
  { q: "Use Mission Control on my home Wi-Fi without the web front", a: "**Settings → Phone access**: set a PIN, switch it on, and open the address it shows on a phone or tablet on the same Wi-Fi. For anywhere else, use the web front (Fleet → Web front).", href: "/settings", guide: "remote-control" },
  { q: "Get results and alerts on my phone (Telegram)", a: "Telegram is how Mission Control messages your phone (scheduled reports, watcher alerts, approvals). Make a bot with Telegram's @BotFather, then put its token and your chat in **Settings → This network → Telegram**. After that, choose *Telegram* as the delivery for a schedule, or switch on Telegram alerts on Fleet → Session alerts.", href: "/settings", guide: "new-network" },
  { q: "Get alerts when a session needs me", a: "**Fleet → Session alerts**: install the hook on every machine, then turn on browser notifications and/or Telegram alerts.", href: "/fleet", guide: "fleet-control" },
  { q: "Check that my computers can talk to each other", a: "**Fleet → Network**. Green *LAN ✓* is direct. Violet *other network → via OneDrive* still works, just slower. *Test OneDrive* proves both directions. Amber is worth a look.", href: "/fleet", guide: "fleet-control" },
  { q: "Stop an MCP server loading into every Claude session (e.g. WanGP)", a: "**Fleet → Setup**: click the server on that computer's card and confirm. Your own servers are turned off with their settings kept, so turning them back on restores them; one that comes with a plugin is turned off with its plugin. New Claude sessions get the change.", href: "/fleet", guide: "fleet-control" },
  { q: "See how much of a Claude or ChatGPT login is used across all my computers", a: "**Fleet → Accounts**: one row per login, adding up every computer that uses it, with the limit, when it resets, and when it would fill at the current pace. If one computer hits a limit, work stops being sent to the others on that login too.", href: "/fleet", guide: "fleet-control" },
  { q: "Copy a skill to another computer", a: "**Fleet → Setup**: on the computer that lacks it, click the amber **+ skill** chip and confirm. The receiving computer must allow *Answers + file edits*. Copy only skills you trust: a skill can include scripts.", href: "/fleet", guide: "fleet-control" },
  { q: "See what my computers asked each other to do", a: "**Fleet → Remote actions**: every reply, Stop, move, permission answer, update, setup change and skill copy between computers, and whether it was done or refused. A request that names a computer with no record of sending it is flagged in rose.", href: "/fleet", guide: "fleet-control" },
  { q: "Keep a conversation going when my Claude or ChatGPT plan hits its limit", a: "Nothing to do: a reply or new session that hits its plan's limit carries on with the next ready tool (Claude Code → Codex → local model by default), with the conversation so far. Change the order on **Fleet → Agents & fallback**.", href: "/fleet", guide: "fleet-control" },
  { q: "Send a message that waits until the session is free", a: "Tick **when it's free** under the reply box. It waits until the session is closed, nothing else is running in it and its plan isn't at its limit, then continues the session itself. Cancel it from its bubble.", href: "/projects", guide: "fleet-control" },
  { q: "Use Gemini CLI (or another ACP agent) from Mission Control", a: "**Fleet → Agents & fallback** → **+ Gemini CLI**, then **Test**. Sign in yourself first (run `gemini` in a terminal). It then appears in New session, Run somewhere and Team.", href: "/fleet", guide: "fleet-control" },
  { q: "Set up a team of agents that hand work to each other", a: "**Command → Team** → **+ teammate** (name, role, tool, machine, folder). Write **@Name task** in the channel; a teammate hands on with a final line **@Other: task**.", href: "/command", guide: "fleet-control" },
  { q: "Stop all automatic work on every computer for a while", a: "**Command → Fleet pause**: 1 hour, 4 hours or until you resume. Schedules, watchers and project runs wait; what you start yourself still runs. **Resume** is on the banner at the top of every page.", href: "/command", guide: "fleet-control" },
  { q: "See which computer is short of memory", a: "**Fleet**: under each computer's name, CPU, memory and GPU. Amber or rose memory means close to running out; hover to see what is using it. Health warns too.", href: "/fleet", guide: "fleet-control" },
  { q: "Something isn't working", a: "Look at **Health** at the top of Command first: it names the problem and the fix (most often \"run claude in a terminal and type /login\"). Then see Troubleshooting in the Guide.", href: "/command", guide: "troubleshooting" },
  { q: "A page won't open while a computer is updating", a: "That is expected for a few minutes: the update replaces the files pages are made of. A page you already have open says so at the bottom and reloads by itself when the new version is up (if you are typing, it shows **Reload** and waits). Pages on the web front reload the same way when the web front itself gets a new version. A page that broke because of an update fixes itself the same way." },
  { q: "Health says the network connection is weak or unsteady", a: "That machine is on Wi-Fi with a weak signal, or its Wi-Fi dropped several times in the last day. While it drops, the other machines can't reach it: updates and remote requests wait, and it can look switched off. If Health says it has a free cable port, a network cable fixes it for good; otherwise move the machine or the router closer. Fleet shows the signal next to the machine when it's a problem." },
  { q: "I got \"… went quiet\" on my phone or Telegram", a: "That machine stopped checking in 15 minutes ago, and it mattered: it was the master, the backup, or it was struggling when last heard from. If the message says it still answers on the network, Windows is up but Daedalus there froze: restart the machine. If it doesn't answer, it is off or asleep: **Fleet → Wake & power cuts** can try to wake it. You're told again when it is back." },
  { q: "I got \"Nothing is master\" on my phone or Telegram", a: "The master (Legion7) is off or not answering and no machine took over, so schedules, notifications and Talos on Telegram are stopped. Switch it back on (**Fleet → Wake & power cuts**), or give a machine that stays on the role **Backup** in Settings → Machine Group & Roles: it then runs the master's schedules while the master is off." },
  { q: "One of my computers is slow and Daedalus there answers late", a: "Look at **Health → Claude sessions** on that machine. Every open Claude session keeps a process running, used or not; it lists the ones idle for over 2 hours. Close those in the Claude app (or Command → Sessions → Stop)." },
  { q: "A local model is slow to start every time", a: "It is being loaded from disk each time (a big one like Qwen 4 takes over a minute). **Fleet → Setup → Local AI** → click the model → **Keep it loaded**. It then stays in memory, unless memory gets nearly full while nobody is using it." },
  { q: "Is a local model working, and how fast is it?", a: "**Fleet → Setup → Local AI** → click the model next to that machine → **Test**. It asks one short question there; **Recent changes** shows the answer, how long it took and how many tokens a second." },
  { q: "A computer is off (power cut, shut down) and nobody is there", a: "**Fleet → Wake & power cuts** → **Wake** next to it. It works when that PC is plugged into the router with a cable and Wake-on-LAN is allowed in its BIOS, and one machine on its network is on. **what to change** lists what that PC needs to come back by itself after a power cut." },
  { q: "Windows keep popping up on a computer", a: "**Fleet → Windows popping up?**: pick the computer (or **Every machine that is on**), press **Record**, and carry on using it. A few minutes later Daedalus says which program opened each terminal window or message box and what started it. It only looks; nothing on that computer is changed." },
  { q: "Fleet shows an old version for a computer that has updated", a: "That computer's shared copy in the vault was old: it had stopped sharing (it was too busy to finish reading its files), and Fleet used that copy whenever the computer didn't answer on your network. Sharing now carries on after 15 minutes even if some session files can't be read, a stuck sharing step is replaced after 10 minutes, and Fleet keeps the newest copy it has. **Health → Session sharing** on that computer says when it last shared and whether any session files were left out." },
  { q: "One computer answers everything very slowly", a: "Usually a machine that is overloaded (many Claude sessions open, little memory) while OneDrive is busy. Daedalus now reads the list of machines once and shares it, instead of once per question, and gives itself more threads for reading files, so a busy machine still answers. **Health** on that machine says which checks were slow (hover over *checked ... ago*) and **Claude sessions** names idle sessions you could close." },
  { q: "On my phone the Hub said a machine took too long to answer", a: "That was the web front giving up after two and a half minutes on a question that needed longer (searching past sessions and reading them). Since 7 Dec the machine starts its reply at once and keeps it open while it works, so long questions come through on the phone as they do at the machine. If you still see it, the machine answering the web front is very busy or switched off: Fleet shows which one it is (first row, “answering the web front”)." },
  { q: "An update to a busy computer keeps expiring", a: "Nothing to do: when an update can only go through the vault (the computer didn't answer in time on your network or the web front), Daedalus also notes that it is owed one. The computer starts the update itself once it sees the note, and the update is sent again until it lands. **Fleet → Versions** shows the wait on its row, with **Cancel**. If the computer is overloaded, closing the Claude sessions you're done with there makes it quicker.", href: "/fleet", guide: "fleet-control" },
  { q: "Update a computer that is switched off", a: "**Fleet → Versions**: on its row press **Update when it's back on** (or **Update all**, which includes it). Nothing happens now; the next time that computer is on it is updated by itself, and the row shows it is waiting, with **Cancel**. It waits up to 30 days.", href: "/fleet", guide: "fleet-control" },
  { q: "Update another computer to the latest version", a: "**Fleet → Versions → Update** on that computer's row. It waits until nothing is running there, then downloads the latest version, rebuilds and restarts; a version that doesn't build is undone. A computer on an older version says *run update.cmd there once*: double-click **update.cmd** in its Mission Control folder, and from then on it can be updated from here.", href: "/fleet", guide: "fleet-control" },
  { q: "Set up Mission Control on a new computer", a: "Run **MissionControlSetup.exe** (Windows) or the Mac installer command from the Guide. It installs everything, finds your vault, joins the machine group and signs in.", guide: "install" },
  { q: "Keep a to-do list", a: "**Tasks** is a board (Pending → In progress → Done; drag cards). **Goals** is a checklist per workspace. Both are notes in your vault, so they sync and you can edit them in Obsidian.", href: "/tasks", guide: "ops-pages" },
  { q: "Write in my journal", a: "**Journal** has one page per day that saves as you type; switch days at the top, or dictate with the mic.", href: "/journal", guide: "goals-journal" },
  { q: "Bring in my old ChatGPT / Claude history", a: "Export your data from ChatGPT or Claude, drop the ZIP in Documents\\llm-exports, then **Import → Scan** (free) and **Distill** (uses an AI, with a limit you set).", href: "/import", guide: "history-import" },
  { q: "Make images, voice or video", a: "**Studio** (needs an OpenAI, Gemini, ElevenLabs or Replicate key in Settings → API Keys). Results save to the vault.", href: "/studio", guide: "studio" },
  { q: "Write a blog article and publish it", a: "**Content** → type the keyword → pick a writer → it drafts an SEO article with a score. Export it, or push it as a draft to WordPress, Ghost or Webflow (connect them in Settings → Publishing).", href: "/content", guide: "content-pipeline" },
  { q: "See what my AI use costs", a: "**Analytics** splits real per-use charges (API keys) from subscription use (a flat plan; the figure shown is an estimate, not a bill) and free local use.", href: "/analytics", guide: "arena-analytics-evals" },
  { q: "Teach Auto which AI is best", a: "On **Arena**, give the same prompt to 2-4 AIs and crown the winner. Do it for easy tasks too, without Claude, so cheap models can earn the easy work.", href: "/arena", guide: "arena-analytics-evals" },
  { q: "Change how the app looks", a: "**Appearance**: theme, colours, fonts, density, sidebar. Changes apply instantly and are remembered in this browser. The sun/moon button at the top switches light and dark.", href: "/appearance", guide: "appearance" },
  { q: "Jump to a page quickly", a: "Press **Ctrl+K** and type the page or agent name. **?** shows the keyboard shortcuts, **F1** opens this Help.", guide: "the-deck" },
];

const RUN_STEPS = [
  "Write the brief in plain words: what you want, for whom, and what \"done\" looks like.",
  "Choose *Works in*: a project folder on a computer that has it, or the home folder for pure writing/research.",
  "Tick *Tasks may edit files there* only if the AIs should change files. Unticked, they only answer in text.",
  "Click **Plan it**. In a minute the plan appears: read the tasks (open one to see exactly what its worker will be told) and **Approve** it.",
  "Watch tasks move: running → checking → review → done. You can Pause, Resume or Stop.",
  "Read the result under *Delivery*. It says, per task, whether it was proven by a check or only reviewed.",
];

export const PAGE_HELP: Record<string, PageHelp> = {
  "/overview": {
    what: "The overview: your agents, this computer's vitals, what's queued, and anything blocked on you.",
    useFor: ["A quick glance at whether everything is up", "Seeing if anything needs your attention", "This computer's CPU, memory and disk"],
    tips: ["Lime means healthy, amber degraded, rose needs attention.", "Command is the more useful home screen day to day; you can make it your start page in Appearance."],
    guide: ["ops-pages", "the-deck"],
  },
  "/command": {
    what: "The home screen: what needs you, what is running, what finished, and whether anything has quietly broken.",
    useFor: ["Answering anything that waits for you", "Seeing live sessions on every computer", "Fixing problems the Health panel finds", "Running a task on whichever computer suits it best"],
    steps: [
      { title: "Read it top to bottom", items: ["**Health**: one green line means all is well. Otherwise each problem says what stops working and the fix.", "**Fleet pause**: hold every computer's autonomous work (schedules, watchers, project runs) for 1 hour, 4 hours or until you resume. A banner on every page shows it and has **Resume**.", "**Needs you**: approvals, sessions waiting for an answer, long runs that finished. Click one to open it, ✕ to dismiss.", "**Live now**: every open session, its current step and how long it has run. *Stuck?* and *Looping?* flags; **Stop** ends it.", "**Subscription meters**: how much of each plan you have used."] },
      { title: "Run somewhere", items: ["Describe a task, optionally pick a project and tool.", "Mission Control ranks the computers (online, has the folder, plan not at its limit, least busy).", "Pick one; the result appears below and as a session in the project."] },
    ],
    guide: ["second-brain", "fleet-control"],
  },
  "/timeline": {
    what: "Every AI action from every tool and computer, newest first.",
    useFor: ["\"What did my AIs do today?\"", "Finding a session by when it happened", "Seeing background runs (schedules, Mission Control's own agents)"],
    tips: ["Filter by tool, computer, project and where it was started; search box at the top.", "The Sort menu changes the order; your choice is remembered."],
    guide: ["second-brain"],
  },
  "/projects": {
    what: "All your sessions (Claude Code, Codex, Hermes, on every computer) grouped by project, which you can read and continue here.",
    useFor: ["Reopening an old conversation and replying to it", "Starting a new session in a project folder", "Searching across every session on every computer", "Moving a session to another computer"],
    steps: [
      { title: "Reply to a session", items: ["Pick a project on the left, then click a session.", "The full conversation opens, tool calls included.", "Type under it. **Can edit files** is chosen where that machine allows it; switch to *Answer only* to have it read and answer without changing anything.", "**when it's free** is ticked: the reply waits its turn, then continues the session. **as a new branch** is unticked: tick it to ask a side question in a copy and leave the original as it was.", "Ctrl+Enter sends. The reply is saved in the real session, so the Claude app or terminal shows it too."] },
      { title: "Start one", items: ["Open the project → **+ New session** → choose the tool → type the first message."] },
    ],
    tips: ["✎ renames a project or session. **Group with AI** sorts the Unsorted pile into projects.", "For sessions on another computer, that computer must allow it: Fleet → Sharing → *Replies from my other machines*."],
    guide: ["second-brain", "fleet-control"],
  },
  "/fleet": {
    simple: "Fleet is the control room for your computers.\n\n**The grid**: a row per computer and a column per AI subscription (Claude, ChatGPT and so on), showing how much of each plan is used. Under each computer's name: how busy it is and how full its memory is.\n\nThe panels below are the switches and gauges: which version each computer runs (and **Update** to bring it up to date), whether the computers can reach each other, what each one shares, alerts, Talos on Telegram, **Project outputs** (the shared folder for results), the **web front** (using it from your phone) and **Setup** (each computer's AI tools, and the Claude app panel).",
    what: "Your computers × your AI subscriptions, plus how the computers connect and share.",
    useFor: ["Seeing each computer's sessions and plan usage", "Updating every computer to the latest version from here (Versions)", "Checking computers can reach each other (Network)", "Choosing what each computer shares", "Setting up alerts and permission prompts", "Controlling everything from Telegram through Talos (Talos panel)"],
    steps: [
      { title: "Talos (Telegram)", items: ["Ask Talos anything about the fleet; tell it what to do and reply **yes** to its confirm card.", "**Talos** panel: try a question, notifications, quiet hours, the morning digest, Telegram failover, and the changes made through Talos."] },
      { title: "Use it from anywhere", items: ["**Web front**: this machine's connection to your web address, what the web front may do here (**Full**, **View only**, **Off**), **New setup code** to add a phone or computer, and the list of sign-in passkeys. **Send to my other machines** lets a backup stand in when the master is off.", "**Setup → Install the Claude app panel**: puts the Board beside the chat in the Claude desktop app on that machine. It appears in the next conversation started there; type **/daedalus** to open it."] },
      { title: "The panels, top to bottom", items: ["**The grid**: one row per computer, one column per subscription (sessions, tokens, % used). A green dot is online, rose is off, and amber means the computer is on but its OneDrive has stopped syncing (start or resume OneDrive there). Under each name: CPU, memory and GPU; memory turns amber, then rose, as it nears the point where Windows runs out (hover for the biggest programs).", "**Setup**: each computer's AI tools side by side: versions, MCP servers, plugins, skills (and which it is missing). Click an MCP server or plugin to turn it off or on there.", "**Versions**: which version each computer runs and how far behind GitHub it is. **Update** pulls, builds and restarts it there once nothing is running; **Update all** does every computer that is behind.", "**Network**: green *LAN ✓* is direct; violet *other network → via OneDrive* still works, slower; *Test OneDrive* proves both directions.", "**Sharing across machines**: what this computer shares, and whether other computers may reply to its sessions.", "**Session alerts**: the hook, notifications, Telegram, permission prompts from the app, daily summary."] },
    ],
    guide: ["fleet-control", "anywhere", "remote-control", "multi-machine"],
  },
  "/board": {
    what: "Give the fleet one goal; a manager (Claude) splits it up, workers write the parts, a reviewer checks them, and it is assembled into one deliverable.",
    useFor: ["A written deliverable (a plan, a report, a document) from one sentence", "When you don't need files changed"],
    tips: ["For work in a project folder, with file edits, tests and approval of the plan first, use **Runs** instead."],
    guide: ["orchestrator-attention"],
  },
  "/work": {
    simple: "Think of Work as a giant to-do board for all your projects. Some to-dos are yours; some you hand to your robot helpers (the AI on your computers).\n\n**The top line** counts them: *yours* (only you can do them: sign in, pay, decide), *fleet* (a robot has them), *unassigned* (nobody picked yet), *in progress* (a robot is working now) and *to review* (a robot finished; you check it).\n\n**The buttons:** *Sync from GitHub* looks for new to-dos. *Assign for me* sorts each into yours or a robot's by simple rules; *Smart assign* asks Claude about the unclear ones. *Start all assigned* tells every robot to begin.\n\n**The tick boxes:** *assign new tasks automatically* sorts new to-dos by itself. *start assigned tasks automatically* lets robots begin without asking; leaving it off means they wait for you.\n\n**Keep Work on** only matters if you have two logins for one tool: pick one and only machines on it are used. *any* means it doesn't matter.\n\n**\"This machine is the Work home\"**: the list lives on one computer (Legion7) so there is only ever one copy. The others show the same list.\n\n**The LevelUp box** is the bridge to your planner. **Areas** are your clients plus Personal. A **work folder** is like a desk for a client: hand-offs for that client work there and may change files once you approve. No desk means the robot can only write you an answer. **Repositories by area** says which client each project belongs to, so one client's work never lands in another client's project.\n\n**Project outputs**: the shared folder where every finished job's answer and files are copied, a folder per client or project.\n\n**The columns** are sticky notes moving left to right: Inbox (new) → To do (given to someone) → In progress → Review (you check) → Done.",
    what: "Every task your repositories mention (to-do lists, next steps, “waiting on you” sections, open issues, and what GitHub says needs you) on one board, each assigned to you, a Team teammate, or a machine and tool in the fleet.",
    useFor: ["Managing the work across all your apps and projects in one place", "Handing development tasks to the fleet and checking the results", "Keeping your own to-dos from every project together"],
    steps: [
      { title: "Fill it", items: ["Make a GitHub report (GitHub → Refresh); its tasks come in here by themselves, or press **Sync from GitHub**.", "**Assign for me**: Mission Control gives things only you can do (decisions, sign-ins, approvals, secrets, merges) to you, and development work to the machine or teammate that has the project's folder.", "**Smart assign**: Claude (with no tools) looks at the unclear ones."] },
      { title: "Work it", items: ["Change anyone's assignment with the picker on the card; choose *answer only* or *may edit files* for an AI.", "**Start** sends the task with its context; the card moves to *In progress*, then *Review* with the result and a link to the session.", "Mark **Done**, send it **Again**, or **✕** dismiss what isn't real work."] },
      { title: "From LevelUp", items: ["In LevelUp: **Fleet → Make a key**; here: **LevelUp → Connect** with the address and key.", "Tasks handed off in LevelUp appear here with **Waiting for your approval** and the proposed machine; change who does it if you like, then **Approve** (or approve in LevelUp).", "**Areas**: a work folder per client / Personal, and an area per repository; filter the board by area."] },
    ],
    tips: ["**Keep Work on** (shown when a tool has more than one login in your fleet) keeps automatic assigning on machines signed in to the login you choose; a task on another login won't start.", "Work is kept on one computer, the Work home. From any other computer you see and change the same list over your home network.", "*by project* shows each app's open, yours, the fleet's, in progress and done.", "A task that disappears from its document is flagged “no longer in its source”, not deleted.", "“start assigned tasks automatically” is off until you switch it on; it never runs while the fleet is paused.", "A LevelUp hand-off with no repository and no area work folder is answered in writing only."],
    guide: ["work-tasks", "levelup-fleet"],
  },
  "/github": {
    what: "Every repository on your GitHub accounts in one place: what changed, what is waiting on you, and a written report for each, plus an overview with priorities.",
    useFor: ["Seeing what happened across all your projects this week", "Finding reviews, failing checks, issues and to-dos that need you", "Reading each project's own status documents' “waiting on you” items in one list"],
    steps: [
      { title: "First time", items: ["In a normal PowerShell window (not one inside the Claude app) run `gh auth login --hostname github.com --git-protocol https --web` and approve in the browser.", "Run it again signed in to the browser as your other account.", "Come back here and press **Refresh**: a few minutes later the report appears."] },
      { title: "Read it", items: ["**This period in your repositories**: the overview and your priorities.", "**Waiting on you**: everything that needs you, most urgent first; filter by kind.", "**Repositories**: one card each with its report; **details** shows commits, pull requests, issues and its status documents.", "**Your activity**: what your accounts did on GitHub."] },
    ],
    tips: ["Choose 7, 14 or 30 days and press Refresh.", "It refreshes by itself once a day on a computer where the GitHub CLI is signed in.", "The reports are written by Claude with every tool switched off; private repository details stay on this computer."],
    guide: ["github-dashboard"],
  },
  "/runs": {
    what: "Hand over a project: it is planned into tasks, done by real AI sessions, checked, retried and delivered.",
    useFor: ["Anything bigger than one chat answer", "Work in a project folder, optionally with file edits", "Getting cheap/free models to do the easy parts and Claude the hard ones"],
    steps: [{ title: "Start a run", items: RUN_STEPS }, { title: "Optional: checks (proof the work runs)", items: ["Tick *Tasks may edit files there* → **Checks for this folder**.", "Add commands this computer may run as proof, e.g. `npm test`. **Try it** runs one now.", "Tasks that change files can then be required to pass them before review."] }],
    tips: [
      "Tasks show who did them (Local model, Hermes, Codex or Claude) and, if it was another computer, where.",
      "*Spread over my computers* lets answer-only tasks run on your other computers when this one is busy. Those computers need this version and *Replies from my other machines* turned on.",
      "*Work on a git branch*: in a git project with nothing uncommitted, the run's file changes land on their own branch, one commit per task. You merge it when you want it.",
      "Open a task to see each attempt and how it ended. **Worker record** shows how often each AI's work passed review; the next plan for the same project is told what went wrong last time.",
      "A run keeps going after a restart; the computer that started it drives it.",
    ],
    guide: ["orchestrator-attention"],
  },
  "/auto": {
    what: "Chat with the smart router: it sends each message to the cheapest AI that can handle it, and says who answered.",
    useFor: ["Everyday questions when you don't care which AI answers", "Saving your Claude allowance for hard work"],
    steps: [{ title: "Use it", items: ["Type and press Enter.", "Read the routing line under the answer: which AI and why.", "**Who Auto Can Use** (on this page) lists the pool; AIs billed per use are left out until you tick them."] }],
    tips: ["**Test failover** (How Routing Works) makes Auto's first choice fail on purpose and shows who answered instead. Nothing is changed."],
    guide: ["auto", "chat-features"],
  },
  "/claude": {
    what: "A chat with Claude Code on this computer, with live progress and tools.",
    useFor: ["Work that needs Claude's full abilities: files, commands, code", "Long conversations (the session continues across messages)"],
    steps: [{ title: "Before you send", items: ["Pick the model (Sonnet, Opus, Haiku).", "Pick how much it may do alone: **Safe** (default), **Plan** (read-only), **Auto-Edit** (file edits allowed), **Full Access** (anything, including commands — trusted prompts only).", "The trash icon starts a fresh session."] }],
    guide: ["claude", "chat-features"],
  },
  "/openclaw": {
    what: "Chat with OpenClaw (Talos), the assistant that also lives in your Telegram.",
    useFor: ["The same conversation you have on your phone, at your desk", "Approving things from Telegram"],
    guide: ["telegram"],
  },
  "/hermes": {
    what: "Chat with Hermes, the Nous Research agent, on your Nous Portal plan.",
    useFor: ["Research and quick tasks on a free or cheap model", "Web look-ups"],
    tips: ["Each message is independent: Hermes doesn't remember the previous message on this page.", "If it fails with \"No access token\", Health on Command tells you how to sign it back in."],
    guide: ["agents", "companions"],
  },
  "/hermes-lab": {
    what: "Two power tools for Hermes: Goal Mode (give it a long goal and walk away) and the Control Room (Hermes's own dashboard).",
    useFor: ["A long autonomous Hermes job with a Telegram ping when done", "Hermes's settings, models, skills and logs"],
    tips: ["Goal Mode lets Hermes act without asking. Give it goals you'd trust it with.", "Local Services on this page starts the Hermes dashboard or Ollama if they're down."],
    guide: ["studio-suite", "troubleshooting"],
  },
  "/mastermind": {
    what: "A group chat with every agent at once. They answer in turn, each seeing the others' replies.",
    useFor: ["Brainstorming", "Stress-testing a decision from several models' points of view"],
    tips: ["Type **@claude** (or another agent's name) to ask just that one."],
    guide: ["studio-suite"],
  },
  "/jarvis": {
    what: "Voice control: talk to navigate the app or ask questions and hear the answer.",
    useFor: ["Hands-free questions", "\"Go to the pipeline\"-style navigation"],
    steps: [{ title: "Use it", items: ["Click **Start listening** (Chrome or Edge) and allow the microphone.", "Say a page to open it, or ask anything; Auto answers out loud.", "There's a typed box if you'd rather not talk."] }],
    guide: ["studio-suite"],
  },
  "/pipeline": {
    what: "From rough idea to finished work with one approval: drop an idea, it is sorted, and projects are built after you approve.",
    useFor: ["Capturing ideas without deciding what to do with them yet", "Turning an approved idea into a deliverable automatically"],
    steps: [{ title: "Use it", items: ["Type the idea into the Inbox.", "Claude classifies it. Small things are filed to your journal.", "Projects wait in **Human Gate** (it glows amber): click **Approve** to build it.", "It lands in *Shipped & Filed* with the result."] }],
    guide: ["studio-suite"],
  },
  "/builds": {
    what: "Ask Claude for a small game or web app in one file, and play it right here.",
    useFor: ["Quick prototypes, toys, calculators, mini-games"],
    tips: ["Builds save to the vault, so the shelf is the same on every computer."],
    guide: ["studio-suite"],
  },
  "/studio": {
    what: "Make images, spoken audio and video from a prompt, using provider APIs (billed per use).",
    useFor: ["Pictures (OpenAI or Gemini)", "Voice-overs (OpenAI or ElevenLabs)", "Short videos (Replicate)"],
    steps: [{ title: "First time", items: ["Add a key in **Settings → API Keys** for the medium you want.", "Come back, pick the tab, type the prompt, Generate."] }],
    guide: ["studio"],
  },
  "/content": {
    what: "Turn a keyword into an SEO blog article, score it, and publish it as a draft.",
    useFor: ["Blog posts", "Pushing drafts to WordPress, Ghost or Webflow"],
    steps: [{ title: "Use it", items: ["Type the target keyword and pick a writer.", "Read the draft and its SEO score (expand it to see which checks passed).", "Optional: generate a hero image (needs an image key).", "Export, or **Push to …** (connect sites in Settings → Publishing). It arrives as a draft."] }],
    guide: ["content-pipeline"],
  },
  "/import": {
    what: "Fold your old ChatGPT and Claude history into the shared brain.",
    useFor: ["Giving your agents the background of everything you've already worked through"],
    steps: [{ title: "Use it (on one computer only)", items: ["Export your data from ChatGPT and/or Claude (Settings → Data / Privacy → Export).", "Drop the ZIP in Documents\\llm-exports.", "**Scan** (free, local) to preview.", "**Distill** with a writer and a per-run limit; re-run to continue."] }],
    guide: ["history-import"],
  },
  "/conversations": {
    what: "Search every chat you've had with every agent, on every computer.",
    useFor: ["\"What did Claude say about X last month?\"", "Seeing what you talk about most (Analytics tab)"],
    tips: ["Filter with the agent and machine chips; *AI summary* writes a one-line summary of a result.", "Imported history shows with a violet IMPORTED badge."],
    guide: ["conversations"],
  },
  "/missions": {
    what: "Send a task to one or more agents in the background, now, on a schedule, or when something happens.",
    useFor: ["Several AIs on one question (Mixture of Agents, Debate, Pipeline)", "Scheduled jobs (daily brief, weekly report)", "Watchers that react to files, goals or memories"],
    steps: [
      { title: "Launch a mission", items: ["Write the task.", "Pick a strategy: **Single**, **Mixture of Agents** (all answer, best merged), **Debate** (two argue, a judge decides) or **Pipeline** (each improves the last).", "Tick the agents and Launch. You can close the tab."] },
      { title: "Schedule it", items: ["Switch the launcher to **On a schedule**.", "Choose how often, the time, and Telegram or vault-only.", "Use `{{today}}` or `{{recent_notes}}` in the prompt for fresh context."] },
    ],
    tips: ["Every finished mission is saved to the vault (Agentic OS/Missions).", "Create schedules on the master computer: that is where they run."],
    guide: ["missions", "schedules", "watchers", "playbook"],
  },
  "/tasks": {
    what: "Your to-do board (Pending → In progress → Done), plus the Orchestrator for quick multi-agent deliverables.",
    useFor: ["Tracking your own work", "Seeing tasks the AIs created (they start with 🤖 or 🧭)"],
    tips: ["Drag cards between lanes. It's the note Agentic OS/Tasks.md, so it syncs and you can edit it in Obsidian."],
    guide: ["ops-pages", "orchestrator-attention"],
  },
  "/schedule": {
    what: "A calendar of everything that runs by itself, and when it runs next.",
    useFor: ["Checking what will happen today and this week", "Pausing, renaming or running a schedule now"],
    tips: ["New schedules are created on the Missions page (On a schedule).", "Schedules run on one computer, the master. On any other computer this page shows the master's list, and what you change is changed there."],
    guide: ["ops-pages", "schedules"],
  },
  "/library": {
    what: "Every document the AIs have written into the vault, with a reader.",
    useFor: ["Reading mission results, weekly summaries, reports and run deliveries", "Downloading or opening them in Obsidian"],
    guide: ["ops-pages"],
  },
  "/graph": {
    what: "A map of your vault: notes are dots, links between notes are lines.",
    useFor: ["Seeing how your knowledge connects", "Finding unlinked (orphan) notes"],
    tips: ["Scroll to zoom, drag to move, click a dot to open the note in Obsidian; the folder chips filter."],
    guide: ["knowledge-graph"],
  },
  "/arena": {
    what: "Give the same prompt to 2-4 AIs side by side and crown the best answer.",
    useFor: ["Comparing models on your real work", "Teaching Auto which AI to use for which kind of task"],
    tips: ["Run battles one at a time when a local model or Hermes is fighting.", "Crown easy battles too, without Claude, so cheap models can win the easy work."],
    guide: ["arena-analytics-evals"],
  },
  "/analytics": {
    what: "What your AI use costs and how it performs.",
    useFor: ["Real per-use spend and the month-end projection", "Subscription use (estimated, not billed)", "Which agents are slow or failing"],
    guide: ["arena-analytics-evals"],
  },
  "/reports": {
    what: "18 ready-made reports built from everything the app records, exportable as Markdown, HTML or a vault note.",
    useFor: ["A one-page Executive Brief", "Cost, reliability, topics, productivity"],
    guide: ["reports"],
  },
  "/evals": {
    what: "A test suite for AIs: run saved test questions against agents and get scored report cards.",
    useFor: ["Checking whether a model is good enough for a job", "Tracking quality over time"],
    tips: ["Each answer is judged by Claude, so a run uses Claude allowance."],
    guide: ["arena-analytics-evals"],
  },
  "/goals": {
    what: "A checklist of goals for the active workspace, synced with a note in your vault.",
    useFor: ["Tracking what you're aiming for", "Letting agents add goals (\"add a goal to …\")"],
    guide: ["goals-journal"],
  },
  "/journal": {
    what: "One page per day that saves as you type; agents add timestamped notes too.",
    useFor: ["Daily notes", "Seeing what agents logged today"],
    tips: ["The heatmap shows your writing over 12 weeks; click a day to open it."],
    guide: ["goals-journal"],
  },
  "/memory": {
    what: "The facts every agent reads before answering, on every computer.",
    useFor: ["Telling all your AIs something once", "Correcting a wrong fact they keep repeating"],
    tips: ["You can also say \"remember …\" to any agent in chat. Local models can read memory but never add to it."],
    guide: ["memory-rag", "user-profile"],
  },
  "/settings": {
    what: "Set-up for this computer and your network: AIs, keys, profile, publishing, workspaces, machine group, phone access.",
    useFor: ["Adding an AI with an API key", "Editing what every agent knows about you (User Profile)", "Joining or changing this computer's role in the machine group", "Turning on phone access"],
    tips: ["Keys stay on this computer; they never sync.", "Settings → This network holds the Telegram bot and the network's name for all computers."],
    guide: ["settings-env", "api-llms", "multi-machine", "new-network"],
  },
  "/": {
    simple: "The Hub is the front desk. You type what you want in one box, like texting an assistant.\n\n**Auto** decides what kind of request it is and tells you before it sends: a question about your computers and work (*Fleet*), a job for a robot on one of your computers (*Agent*), or just a chat (*Chat*). You can also pick one yourself.\n\nIf what you ask would **change** something (pause the fleet, start a task), you get a card with **Yes, run it** and **Cancel**. Nothing happens until you press Yes.\n\n**The diagram** is a live map: the AI engines on the left, your computers on the right, Daedalus in the middle. Green is on, rose is off, amber means on but its OneDrive has stopped syncing.",
    what: "One box for everything: ask about or control the fleet, start an agent on a machine, or just chat.",
    useFor: ["Asking what is running, waiting or failing anywhere", "Starting a job on the best machine without picking one", "A quick answer from the best available model"],
    steps: [{ title: "Use it", items: ["Type and press Enter. **Auto** shows where it will go (Fleet, Agent or Chat); click one to choose yourself.", "**Fleet** changes arrive as a card: **Yes, run it** or **Cancel**.", "**Agent**: pick the tool, the machine (or Auto), and whether it may change files."] }],
    tips: ["In **Agent** mode on Auto, a machine that turns out not to be signed in to that tool is skipped and the next one tried (up to three); it says which.", "The diagram below is live: engines on the left, your machines on the right. Amber means on, but OneDrive not syncing.", "In Agent mode you can pick the tool, the machine (or Auto), what it may do, and which account to keep it on.", "On a phone the diagram stacks and the rows of choices scroll sideways.", "The old home page is **Overview** in the menu."],
    guide: ["hub-board-agents"],
  },
  "/city": {
    simple: "The Board is the scoreboard for everything your robots are doing.\n\nThere are five piles: **Waiting on you** (you need to answer something), **Pending** (in line), **Running** (being worked on now), **Done** (finished today) and **Failed** (didn't finish).\n\nEvery card has the buttons to deal with it right there: Approve, Accept, Start, Stop, or Dismiss for a failed one you've seen. A failed update or check leaves the pile by itself once a later one works.\n\n**Office** shows the same thing as a little building: one room per computer, a bot at a desk for each job running there. Click a bot to see what it's doing.",
    what: "Everything the fleet is doing or waiting on, as an office (one room per machine) or a board with five columns.",
    useFor: ["Seeing what is running and on which machine", "Settling what waits on you: approvals, reviews, permission prompts", "Stopping or starting work from one place"],
    steps: [{ title: "Use it", items: ["**Office**: click a bot to see what it is and settle it.", "**Board**: the buttons on each card do the same as on that item's own page.", "Search, or pick a machine, to narrow the board."] }],
    tips: ["**Dismiss** on a failed item takes it off the board on every machine once you've seen it; nothing else changes.", "Your own to-dos stay in Work: this is the fleet's work.", "On a phone the Board opens as the list; Office is still there and scrolls sideways.", "The same list, with its buttons, is the panel in the Claude app (Fleet → Setup)."],
    guide: ["hub-board-agents"],
  },
  "/inbox": {
    simple: "The Inbox is the short list of things only you can settle, sized for a phone.\n\nEach card says what is asked and on which computer, with its buttons right there: **Approve**, **Allow**, **Deny**, **Accept**. When a session asked you a question, type the answer in the card and press **Send answer**.\n\nThe **Brief** on top says in one line what waits, what finished and what didn't since last evening.\n\nAt the bottom, **Notifications on this device**: switch them on and your phone is told the moment something starts waiting, and gets the brief each morning.",
    what: "What waits on you across every machine, the morning brief, and phone notifications. The Board's own items and buttons, in one column.",
    useFor: ["Approving plans, hand-offs and permission requests away from your desk", "Answering a session's question so it carries on", "Reading what happened overnight in ten seconds"],
    steps: [
      { title: "Use it on a phone", items: ["Open your web front address on the phone and sign in with your passkey.", "Open **Inbox** from the menu (or tap the orange *waiting* chip).", "iPhone: Share → **Add to Home Screen**, then open Daedalus from the home screen. Android: the browser's menu → **Install app**."] },
      { title: "Get notifications", items: ["Scroll to **Notifications on this device** and press **Switch on**; allow them when the phone asks.", "**Send a test** shows one within a few seconds.", "Quiet hours and the brief's time are the ones set for Talos (Fleet)."] },
    ],
    tips: ["**Missed approval**: a step an unattended session asked for and nobody answered within ten minutes was refused. **Approve and carry on** tells that session to go on, and allows that same step once.", "A reply from here waits until the session is free, then continues it.", "A viewer can read the Inbox; the owner or a member answers.", "Everything else (pending, running, done) is on the Board."],
    guide: ["coding"],
  },
  "/workbench": {
    simple: "The Workbench is where an app gets built without a terminal.\n\nPick a **project**. On the left is the **session**: tell it what to build or change. In the middle, **Changes** shows every line it added (green) or removed (red); click a line number to leave a note, then send your notes back to the session. **Files** shows the folder.\n\nOn the right, **Save & share**: start a branch for the task, **Commit**, **Push**, open a **pull request**, or go back to an **undo point** (one is saved before every turn that may change files). **Proof** runs the project's checks (tests, lint, build) and can ask a second, fresh session for an opinion before you share the work.\n\nOn the computer that has the project, **Terminal** runs a command in its folder and **Preview** starts the app and shows it.",
    what: "One project: its session, what changed (a diff you can comment on), its files, checks and review, and git from branch to pull request, with undo points.",
    useFor: ["Building or changing an app by talking to a session and reading its changes", "Commenting on lines and sending the notes back", "Committing, pushing and opening a pull request without a terminal", "Undoing a turn that went wrong"],
    steps: [
      { title: "A task, start to finish", items: ["Pick the project (or **Projects → + New project** first).", "**Save & share → Start branch** named for the task.", "Tell the session what you want. Choose **Plan first** to see its plan before anything changes.", "Read **Changes**; click line numbers to add notes; **Send to the session**.", "**Proof**: run the checks; ask for a **Second opinion**.", "**Commit**, **Push**, then **Open a pull request**."] },
      { title: "When it goes wrong", items: ["**Undo points → Restore** puts the folder back as it was before that turn (it saves the current state first).", "**discard** on one file drops just that file's changes."] },
    ],
    tips: ["Checks are each machine's own list: set them once on the machine that has the project (Proof → Use these).", "Pushing straight to the main branch is the owner's, and needs its tick box.", "Terminal and Preview work only on the machine that has the project, in a browser on that machine; never through the web front. Typing commands is the owner's.", "A project on another machine can be changed from here only if that machine allows file edits from the fleet (Fleet → Sharing there)."],
    guide: ["coding"],
  },
  "/agents": {
    simple: "An agent is a helper with a standing job, like \"every morning, read new issues and list the urgent ones\".\n\nYou give it a **name**, a **persona** (who it is and how it works), its **task**, which **AI tool** and **computer** it uses (*Auto* picks the best one at the time), and an optional **schedule**.\n\n**What it may use** are its permissions: read files, run commands, use the web, change files. Untick one and, with Claude Code, that tool is really taken away, not just discouraged.\n\n**Run** starts it now. A scheduled agent runs by itself at its time, unless the fleet is paused. A persona can be saved as a note so several agents share it.",
    what: "Your own standing agents: a name, a persona, a task, the tool and machine it runs on, what it may use, and an optional schedule.",
    useFor: ["Work you want done the same way again and again", "A daily or weekly check that reports back"],
    steps: [{ title: "Make one", items: ["**+ New agent**, or **+ Add** on a starter and change anything.", "Machine **Auto** uses the best machine at the time.", "**Run** starts it now; add a note for that run if you like."] }],
    tips: ["**What it may use**: Read files, Run commands, Web and Change files. With Claude Code a switch that is off is a real limit: Claude refuses that tool. Read files off makes a research-only agent; Run commands off means it never stops to ask permission.", "**Persona as a note**: **save as a note** keeps the persona in your vault (Agentic OS/Agents/Personas). Pick it on other agents; editing the note in Obsidian changes every agent that uses it from its next run.", "Scheduled runs are started by the master machine and wait while the fleet is paused.", "If the chosen machine isn't signed in, an Auto run moves to the next one and tells you."],
    guide: ["hub-board-agents"],
  },
  "/tools": {
    what: "Short forms that produce a finished piece of writing, plus every Claude skill on this machine.",
    useFor: ["A proposal, an email, a brief or a checklist in a minute", "Running one of your skills without opening a session"],
    steps: [{ title: "Use it", items: ["Pick a tool, answer its questions, **Run it**.", "**+ Make a tool**: write the prompt with {name} where an answer goes.", "Results are saved on the right: copy or download."] }],
    tips: ["A skill runs as a Claude Code session, answer only, and can take a few minutes."],
    guide: ["hub-board-agents"],
  },
  "/connections": {
    simple: "Connections answers: is everything plugged in?\n\n**AI sign-ins, by machine**: which computer is signed in to Claude, ChatGPT, Gemini or Abacus. *Not signed in* means that computer can't do that kind of work.\n\n**Accounts**: each login listed once with the computers using it. Give each a name (like \"Personal Max\") so you can keep work on one of them.\n\n**Services**: your notes folder (the vault), GitHub, Telegram, LevelUp and the Work home. **Test** tries each one for real, right now, without changing anything.\n\n**Subscriptions**: what you pay for each plan and when it renews, for your own records.",
    what: "Every AI sign-in by machine, the services the fleet uses, extra models, and what your subscriptions cost.",
    useFor: ["Seeing which machine isn't signed in to which tool", "Checking a service is connected", "Tracking what you pay and when it renews"],
    steps: [{ title: "Accounts", items: ["Each login of Claude, ChatGPT, Gemini or Abacus is listed once with the machines signed in to it.", "Type over a login's name to rename it (for example “Personal Max”, “LSI Team”); it saves when you click away.", "Use that name to keep work on one login: Work → Keep Work on, a run's Keep on, the Hub's Agent mode, or an agent."] }],
    tips: ["**Test** next to a service tries it for real, now, from this machine (writes and reads a note in the vault, asks GitHub, Telegram and LevelUp, reaches the Work home). Nothing is changed and no message is sent.", "**Check all** asks every machine again.", "Keys' values are never shown here.", "On the web front this page is view only for anything that takes a key."],
    guide: ["hub-board-agents"],
  },
  "/levelup": {
    simple: "This page is the bridge between your planner (LevelUp) and your robots.\n\nIn LevelUp you pick a task and choose **Hand off → Send to the Fleet**. It shows up here with a **plan**: which computer will do it, in which folder, and whether it may change files.\n\nNothing starts until you press **Approve** (here or in LevelUp). When it's done the result comes back for you to **Accept**, or to send back with a note saying what to change.\n\nEach hand-off carries an **area** (a client or Personal). The client's **work folder** decides where it may change files; without one, the robot only writes you an answer.",
    what: "The hand-offs from LevelUp, your planning app: connect, approve plans, follow the work, review results.",
    useFor: ["Approving what you delegated from LevelUp", "Seeing what the fleet did for each client or personal goal"],
    steps: [{ title: "Use it", items: ["Connect once with a key made in LevelUp (Fleet → Make a key).", "**Approve** a plan to let it start; **Accept** a result when it is right.", "Send something back with a note from LevelUp."] }],
    tips: ["Areas and their work folders are set in Work → LevelUp → Areas. Without a work folder an area's hand-offs can only answer in writing.", "LevelUp's own Fleet panel shows the same hand-offs, plus everything waiting on you, grouped by repository.", "Connecting takes LevelUp's key, so it is done on a machine, not on the web front.", "Switch this page off in Modules if you don't use it."],
    guide: ["levelup-fleet", "hub-board-agents"],
  },
  "/environments": {
    simple: "A **network** is another fleet of computers you look after, such as CommunityForce's. It runs its own copy of this app with its own files and settings, and nothing of theirs is copied into yours.\n\nYou give its computers a **key** made here. They connect to your web front, so from any browser you can press **Open ↗** and use their app as if you were there; their computers still decide what they allow.\n\nThe table puts every network side by side, yours included: computers on, work running, what failed, open tasks, logins at their limit, the backup. **Write a report** turns it into a short written report saved in your vault.",
    what: "Other fleets you manage from here, each with its own data, compared side by side, with a written report.",
    useFor: ["Looking after CommunityForce's machines without mixing their data with yours", "One report across every fleet you run"],
    steps: [{ title: "Add one", items: ["**Add a network** with its name; copy the key (shown once).", "On one of its machines: **Fleet → Web front**, paste your web front's address and the key, **Connect**; **Share with my other machines** gives the rest the same.", "Press **Collect reports now**; **Open ↗** opens its own interface on the web front."] }],
    tips: ["The **Network** button at the top left, under the logo, says which network you are looking at. On the web front, picking another switches the whole app to it (the button turns amber while you are away from yours); on one of your machines it opens that network on the web front in a new tab.", "Summaries are collected every few hours by your master machine; pick how often at the top.", "Its machines can set their web front to view only, or off, at any time: that is their brake.", "**Remove** stops managing it; its key stops working and nothing changes on its machines.", "Adding a network or a new key is done on one of your machines, not through the web front."],
    guide: ["anywhere"],
  },
  "/modules": { what: "Switch whole features on or off, for every machine.", useFor: ["Removing pages you don't use from the menu", "Stopping LevelUp or the GitHub report for a while"], tips: ["Nothing is deleted; switch a module back on and it is as you left it."], guide: ["hub-board-agents"] },
  "/appearance": {
    what: "Change the look of the app: theme, colours, fonts, sizes, background, the menu's order and where it sits.",
    useFor: ["Making it easier to read", "Making it yours: your colours, fonts and background picture", "Putting the pages you use first, hiding the rest", "Choosing your start page"],
    steps: [
      { title: "Quick", items: ["Pick a **preset**, then adjust Look, Type, Layout and Behavior.", "**Menu position**: left, right or across the top."] },
      { title: "Fully custom", items: ["**Colors**: any colour for each accent, background, panel and text tone (dark and light separately).", "**Fonts and sizes**: any installed font, zoom 70–160%, corner roundness, panel opacity, menu width.", "**Background**: a colour, a gradient or your own picture (dim and blur it).", "**Menu**: rename, reorder or hide items and groups.", "**Saved looks**: save, switch, and Export / Import to copy a look to another machine.", "**The whole Fleet**: push this look to every machine (each applies it once; a browser can opt out)."] },
    ],
    tips: ["Changes are instant and remembered per browser. **Reset to default** undoes the presets; **Clear custom look** undoes the custom settings.", "Appearance always stays in the menu, so you can't lock yourself out."],
    guide: ["appearance"],
  },
  "/guide": {
    what: "The full reference manual, searchable.",
    useFor: ["Details beyond this Help panel", "Exact settings, files and troubleshooting"],
    tips: ["Agents can read the guide too, so you can also ask any agent how the app works."],
  },
  "/watcher": {
    what: "A trend radar for YouTube channels: it scores their new videos and drafts titles and angles.",
    useFor: ["Spotting trending topics in your niche", "Copy-ready title ideas"],
    steps: [{ title: "Use it", items: ["Add channel IDs (they start with UC…) and keywords to boost.", "It rescans every 4 hours; open a signal for 5 titles and 3 angles."] }],
    guide: ["studio-suite"],
  },
};

export const AGENT_PAGE_HELP: PageHelp = {
  what: "A chat with one agent you added (an API model or a local model).",
  useFor: ["Talking to that model directly, outside Auto"],
  tips: ["API models are billed per use by their provider. Local models are free and can read, but not write, the shared memory.", "Edit it in Settings → LLM Connections (the pencil icon)."],
  guide: ["api-llms", "local-and-coding-agents", "llm-tools"],
};

export function helpForPath(pathname: string): PageHelp | null {
  if (PAGE_HELP[pathname]) return PAGE_HELP[pathname];
  if (pathname.startsWith("/agent/")) return AGENT_PAGE_HELP;
  return null;
}
