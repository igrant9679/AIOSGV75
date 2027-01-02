/**
 * Where every setting is (rule 204): the field at the top of Settings finds them by a word. Pure and
 * client-safe; scripts/test-controls.mjs checks that each address is a page of the app. A new setting gets a line here.
 * `#…` is a panel's id (`panelId` of its title, components/ui/Panel.tsx), which the page scrolls to.
 */
export const panelId = (title: string): string =>
  title.split(" · ")[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export interface SettingPlace {
  label: string;
  what: string;
  /** "Fleet → Versions", as the owner reads it */
  where: string;
  href: string;
  /** other words someone may search for */
  words?: string;
  /** takes a key or opens a window: changed on one of the machines, not through the web front */
  atMachine?: true;
}

const p = (label: string, what: string, where: string, href: string, words = "", atMachine?: true): SettingPlace => ({ label, what, where, href, ...(words ? { words } : {}), ...(atMachine ? { atMachine } : {}) });

export const SETTING_PLACES: SettingPlace[] = [
  p("Left to set up", "What Daedalus still needs from you, why, and where to do it.", "Settings → Left to set up", "/settings#left-to-set-up", "remaining todo missing setup checklist start"),
  p("Project homes", "The machine and folders each project or app lives on. Work, Incidents, the Hub and Hermes send its work there.", "Projects → Project homes", "/projects?homes=1", "folder path repository machine pin app where runs"),
  p("New project", "Make a project folder, empty or a copy of a GitHub repository, on the machine you pick.", "Projects → New project", "/projects", "create folder clone"),
  p("Who does Work's coding jobs", "The coding Bot, who picks for Smart assign, and your rules by repository, area or word.", "Work → Assigning and starting", "/work#assigning-and-starting", "assign rules route coder picker repository"),
  p("Which login Work uses", "Keep Work's jobs on one Claude or ChatGPT account.", "Work → Assigning and starting", "/work#assigning-and-starting", "account subscription"),
  p("Where Work lives", "The one machine that keeps the task list and hands out shared keys.", "Work → Assigning and starting → move Work to…", "/work#assigning-and-starting", "primary home legion7", true),
  p("Alerts go to", "Important alerts on your phone, Telegram, the Hermes app or email, and quiet hours.", "Inbox → Notifications on this device", "/inbox#notifications", "notification push telegram phone hermes email quiet"),
  p("While you are at a session, its question rings", "At once, or after 5 or 10 minutes, so your phone stays quiet when you answer at the PC.", "Inbox → Notifications on this device", "/inbox#notifications", "alert notification wait minutes ring phone question session quiet"),
  p("Add your phone", "Scan a code to get notifications on a phone.", "Inbox → Notifications on this device", "/inbox#notifications", "qr push iphone android"),
  p("Email agent", "Mailboxes, your rules by sender, recipient, subject or word, rules it suggests, what counts as important, folders.", "Agents → Email", "/mail", "gmail outlook mailbox sort rules filter keyword recipient alias inbox suggest"),
  p("Your mailboxes", "Connect Gmail, Apple or Microsoft, sign one in again, pause it, and what the email agent may do by itself.", "Agents → Email → Mailboxes & settings", "/mail?tab=settings", "add account gmail hotmail outlook office 365 icloud app password mailbox connect"),
  p("Who your emails come from", "Your usual sender, where several mailboxes are connected; each network has its own.", "Agents → Email → Mailboxes & settings", "/mail?tab=settings", "sender from address send usual mailbox network client update"),
  p("Your own rules for mail", "By sender, recipient, subject or words: which folder, Trash, or tell me. And the rules it suggests.", "Agents → Email → Rules", "/mail?tab=rules", "filter sort move folder sender keyword recipient alias"),
  p("Teams and site updates", "Which chat or forum gets which app's updates, when they are drafted.", "Agents → Teams & site updates", "/teams-updates", "microsoft teams chat stream schedule post"),
  p("Incidents", "The apps whose failures are fixed, and who is told.", "Incidents", "/incidents", "errors alert autopilot"),
  p("Tester", "The apps it tries in a browser, its model, minutes and runs a day.", "Agents → Tester", "/tester", "browser test qa model"),
  p("Meetings", "Which calendars, briefs before and follow-ups after.", "Agents → Meetings", "/meetings", "calendar brief"),
  p("Website watcher", "The pages it watches and what matters on them.", "Agents → Watcher", "/watch", "monitor page change"),
  p("Site health", "Your sites, checked for being up, certificates and speed.", "Agents → Site health", "/sites", "uptime certificate ssl"),
  p("Spend", "Subscriptions, renewals and what they cost.", "Agents → Spend", "/spend", "cost bill renewal"),
  p("Standing agents", "Your own agents: what each does, its tool, machine and schedule.", "Agents", "/agents", "persona schedule prompt"),
  p("Schedules", "What runs by itself, and when.", "Schedule", "/schedule", "cron daily weekly"),
  p("Update Daedalus", "Update one machine or all of them, or put a machine on a wait list.", "Fleet → Versions", "/fleet#versions", "upgrade version release update all machines"),
  p("Install releases by themselves", "Whether this network installs a new Daedalus release without Update all.", "Fleet → Versions", "/fleet#versions", "automatic auto update release switch"),
  p("Machine setup", "MCP servers, plugins, skills, Ollama models, Hermes updates and background work, per machine.", "Fleet → Setup", "/fleet#setup", "mcp plugin skill ollama light gentle voice llama", true),
  p("Local models", "Add a model, keep one loaded, test it.", "Fleet → Setup → Local AI", "/fleet#setup", "ollama qwen llama.cpp memory", true),
  p("Fallback order", "Which tool takes over when a plan hits its limit.", "Fleet → Agents & fallback", "/fleet#agents-fallback", "limit codex glm next tool", true),
  p("What machines let each other do", "Answers only, or file edits and setup changes too; updates from other machines.", "Fleet → Sharing", "/fleet#sharing-across-machines", "remote replies permission access", true),
  p("Coding sessions on a machine", "How many run at once, how long a turn may take, whether commands may run.", "Fleet → Coding sessions", "/fleet#coding-sessions-on-this-machine", "limits commands minutes parallel", true),
  p("Permission prompts", "Whether sessions Daedalus starts stop to ask, on each machine.", "Fleet → Session alerts", "/fleet#session-alerts", "bypass allow approve ask read reading look outside folder", true),
  p("Session notes", "Notes on finished sessions: how many a day, and whether a new session is told about earlier ones.", "Fleet → Session notes", "/fleet#session-notes", "memory summary shared brain codex gemini zcode glm hooks"),
  p("Project outputs", "The folder finished work is copied to.", "Fleet → Project outputs", "/fleet#project-outputs", "deliverables sharepoint folder"),
  p("Backups", "The vault to GitHub, and each machine's own sessions and setup.", "Fleet → Vault backup, Machine backup", "/fleet#vault-backup", "restore github copy"),
  p("Wake and power cuts", "Which machines can be woken, and what stops one.", "Fleet → Wake & power cuts", "/fleet#wake-power-cuts", "wake on lan sleep stopped crashed by itself why off quiet"),
  p("People", "Your assistants, their role and sign-in.", "Fleet → People", "/fleet#people", "assistant member viewer passkey user"),
  p("Talos and routine work", "What Hermes and Talos may do without a yes, and the morning digest.", "Fleet → Talos", "/fleet#talos", "telegram digest confirm hermes routine", true),
  p("Web front", "The address you open from any browser, and what it may do on each machine.", "Fleet → Web front", "/fleet#web-front", "remote browser railway passkey", true),
  p("Renew the Google sign-in of a Hermes Bot", "Google's sign-in for the AI Ultra plan lasts 7 days: Sign in again renews it and says until when.", "Settings → Models & settings → Hermes", "/settings#hermes", "neon gemini google ai ultra sign in login renew expired hydrogen"),
  p("Which Hermes answers you", "The machine and the Bot that answer on the Hub and Telegram.", "Settings → Models & settings → Hermes", "/settings#hermes", "front door orchestrator hub"),
  p("Which model answers Hub questions", "A quicker model for questions on the Hub and Telegram, while that Hermes keeps its own for coding.", "Settings → Models & settings → Hermes", "/settings#hermes", "model hub speed fast quick hydrogen neon gemini"),
  p("How hard Hermes thinks about Hub questions", "Quicker or more thorough answers on the Hub and Telegram; its other work keeps its own setting.", "Settings → Models & settings → Hermes", "/settings#hermes", "thinking effort reasoning speed slow fast hub medium high low"),
  p("Health", "What is wrong on each machine and how to fix it, and a message when a check starts failing.", "Command → Health", "/command#health", "check problem warning broken failing status alerts machines"),
  p("Pause everything", "Hold all background work on every machine.", "Command → Fleet pause", "/command#fleet-pause", "stop hold autonomous"),
  p("LAN and web front links", "Which machines reach each other directly, and the firewall rule.", "Fleet → Network", "/fleet#network", "lan firewall connection"),
  p("Models added with a key", "GLM, DeepSeek, Kimi and others; their keys stay on your machines.", "Settings → LLM Connections", "/settings#llm-connections", "api key provider glm deepseek", true),
  p("Network name, Telegram bot, vault", "This network's name, owner, Telegram bot and vault folder.", "Settings → This network", "/settings#this-network", "vault folder token name", true),
  p("Claude's sign-in on each machine", "When each one ends, and Sign in again: approve in your own browser, a phone too.", "Settings → Models & settings → Claude & Codex", "/settings#claude-codex", "sign in signin login logged out expired claude code account subscription machine auth"),
  p("Versions of Claude Code, Codex and Hermes", "Update them on every machine with one press, or by themselves every night.", "Settings → Models & settings → Claude & Codex", "/settings#claude-codex", "update upgrade cli version newest same every machine night"),
  p("Codex's sign-in on each machine", "Whether it works, and Sign in again with a code on OpenAI's page.", "Settings → Models & settings → Claude & Codex", "/settings#claude-codex", "sign in signin login openai chatgpt expired"),
  p("What Claude and Codex sessions run on", "The model and thinking effort of a session Daedalus starts, when you pick none there.", "Settings → Models & settings → Claude & Codex", "/settings#claude-codex", "model default effort opus sonnet haiku session"),
  p("Which model Daedalus's own jobs use", "The Hub's helper, email, briefs, notes, reports and the rest, each with its own Claude model.", "Settings → Models & settings → Daedalus's own work", "/settings#daedalus-s-own-work", "model claude haiku sonnet opus email reports brief notes jobs"),
  p("Keys for pictures, voices, video and web search", "OpenAI, Gemini, ElevenLabs, Brave, Replicate: paid services you connect with a key.", "Settings → API Keys", "/settings#api-keys-creative-integrations", "api key studio image voice video search brave elevenlabs replicate gemini openai", true),
  p("Publishing to a website", "WordPress, Ghost or Webflow: where drafts from Content go.", "Settings → Publishing", "/settings#publishing-wordpress", "wordpress ghost webflow site blog connection application password", true),
  p("Command agents", "Any program on this machine as an agent you can chat with.", "Settings → Command Agents", "/settings#command-agents", "cli command program add agent"),
  p("MCP servers for the chats here", "Extra tools for the Claude you chat with in Daedalus.", "Settings → MCP Servers", "/settings#mcp-servers-claude-bridge", "mcp server tools bridge", true),
  p("What agents know about you", "The note every agent reads first: when it was written, and writing it anew.", "Settings → User Profile", "/settings#user-profile", "user profile about me memory who"),
  p("Phone access without the web front", "This machine's own address for a phone at home, with a PIN.", "Settings → Phone access", "/settings#phone-access", "phone pin lan address devices sign out", true),
  p("This machine's name and role", "Its name in the fleet, and whether it is the primary, a backup or a workstation.", "Settings → Machine Group & Roles", "/settings#machine-group-roles", "master primary backup workstation role name retire machine group"),
  p("Workspaces", "Goals and journals kept apart, for example for one client.", "Settings → Workspaces", "/settings#workspaces", "workspace client goals journal separate"),
  p("Subscriptions and sign-ins", "What is signed in on which machine, and whose login it is.", "Connections", "/connections", "account login plan claude codex"),
  p("Look and menu", "A ready look, dark or light, and everything below one thing at a time.", "Appearance", "/appearance", "theme dark light preset look"),
  p("The menu's order and names", "Order, rename or hide what stands in the menu.", "Appearance → Menu", "/appearance#menu", "sidebar navigation rename reorder hide pages"),
  p("Your own colors", "Any color for accents, backgrounds, panels and text, for dark and light.", "Appearance → Colors", "/appearance#colors", "colour palette accent background text"),
  p("Fonts, text size and zoom", "Any font on this computer, 70 to 160% in size, corners and the menu's width.", "Appearance → Fonts and sizes", "/appearance#fonts-and-sizes", "bigger smaller letters readable scale typeface"),
  p("Your own background picture", "A color, a gradient or a picture behind everything.", "Appearance → Background", "/appearance#background", "wallpaper image photo gradient"),
  p("Saved looks", "Keep several looks, switch between them, carry one to another machine as a file.", "Appearance → Saved looks", "/appearance#saved-looks", "export import theme"),
  p("One look for every machine", "Send this browser's look to the whole fleet, or keep this browser out of it.", "Appearance → The whole Fleet", "/appearance#the-whole-fleet", "push fleet same theme share"),
  p("Features on or off", "Switch whole parts of the app off.", "Modules", "/modules", "module hide disable"),
  p("Networks", "CommunityForce and any other network you manage from here.", "Networks", "/environments", "communityforce environment", true),
];

/** The places whose words hold every word typed; everything when nothing is typed. */
export function findSettings(q: string, list: SettingPlace[] = SETTING_PLACES): SettingPlace[] {
  const words = q.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);
  if (!words.length) return list;
  return list
    .map((s) => ({ s, t: `${s.label} ${s.where} ${s.what} ${s.words ?? ""}`.toLowerCase(), l: s.label.toLowerCase() }))
    .filter((x) => words.every((w) => x.t.includes(w)))
    // the one whose own name has most of the words comes first
    .sort((a, b) => words.filter((w) => b.l.includes(w)).length - words.filter((w) => a.l.includes(w)).length)
    .map((x) => x.s);
}
