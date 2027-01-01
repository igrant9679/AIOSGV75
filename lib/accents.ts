export type Accent = "cyan" | "magenta" | "amber" | "lime" | "violet" | "rose";

/** Per-page accent — each route gets its own color identity (matches the sidebar). */
export const ROUTE_ACCENTS: Record<string, Accent> = {
  "/": "cyan",
  "/command": "cyan",
  "/timeline": "violet",
  "/projects": "magenta",
  "/workbench": "cyan",
  "/inbox": "amber",
  "/sessions": "violet",
  "/session": "violet",
  "/flow": "violet",
  "/selftest": "lime",
  "/watch": "violet",
  "/mail": "cyan",
  "/sites": "lime",
  "/meetings": "amber",
  "/spend": "rose",
  "/pulse": "magenta",
  "/teams-updates": "magenta",
  "/feedback": "violet",
  "/incidents": "rose",
  "/tester": "lime",
  "/fleet": "lime",
  "/board": "amber",
  "/runs": "violet",
  "/github": "lime",
  "/work": "lime",
  "/auto": "cyan",
  "/claude": "violet",
  "/openclaw": "magenta",
  "/hermes": "amber",
  "/hermes-lab": "amber",
  "/mastermind": "cyan",
  "/jarvis": "cyan",
  "/pipeline": "violet",
  "/builds": "magenta",
  "/studio": "magenta",
  "/content": "violet",
  "/import": "cyan",
  "/conversations": "cyan",
  "/missions": "cyan",
  "/tasks": "amber",
  "/schedule": "lime",
  "/library": "violet",
  "/graph": "magenta",
  "/arena": "rose",
  "/analytics": "amber",
  "/reports": "lime",
  "/evals": "violet",
  "/goals": "lime",
  "/journal": "rose",
  "/memory": "violet",
  "/settings": "cyan",
  "/appearance": "magenta",
  "/guide": "magenta",
};

export function accentForPath(pathname: string): Accent {
  return ROUTE_ACCENTS[pathname] ?? "cyan";
}

/** Page identity shown in the hero strip above every page's content. */
export const ROUTE_META: Record<string, { title: string; tagline: string }> = {
  "/": { title: "Hub", tagline: "One box for everything" },
  "/overview": { title: "Overview", tagline: "Fleet & vitals" },
  "/city": { title: "Board", tagline: "Everything the fleet is doing or waiting on. Each agent sits in the room of the machine it runs on." },
  "/agents": { title: "Agents", tagline: "What your standing agents see to, what they need from you, and the ones you made yourself." },
  "/connections": { title: "Connections", tagline: "Every sign-in, key and service the fleet uses, in one place." },
  "/tools": { title: "Tools", tagline: "Your skills as short forms: fill it in, pick an engine, keep the result." },
  "/levelup": { title: "LevelUp", tagline: "Hand-offs from your planning app: approve, follow, review." },
  "/modules": { title: "Modules", tagline: "Switch whole pages on or off." },
  "/environments": { title: "Networks", tagline: "Other networks you manage from here, side by side." },
  "/command": { title: "Command", tagline: "Health · live sessions · run somewhere" },
  "/timeline": { title: "Timeline", tagline: "Every AI action, one stream" },
  "/projects": { title: "Projects", tagline: "The brain, by project" },
  "/workbench": { title: "Workbench", tagline: "A project's session, what it changed, and saving the work" },
  "/inbox": { title: "Inbox", tagline: "What waits on you, and the morning brief" },
  "/mail": { title: "Email", tagline: "Your mailboxes filed, junk cleared, and what was paid, is due and was asked of you" },
  "/watch": { title: "Website watcher", tagline: "Pages you name, read every few minutes; told when they change the way you said" },
  "/sites": { title: "Site health", tagline: "Your websites checked every day: down, slow, broken links, certificates and updates" },
  "/meetings": { title: "Meeting prep", tagline: "A brief before each meeting, and a follow-up drafted after it" },
  "/spend": { title: "Subscriptions & spend", tagline: "What you pay, what repeats, and what renews soon, from the receipts in your mail" },
  "/pulse": { title: "Client pulse", tagline: "A weekly status update per client, drafted from the week's work" },
  "/teams-updates": { title: "Teams & site updates", tagline: "What's new, how-to and question posts for your Teams chats and the MeYouSocial forums, posted only on your Yes" },
  "/tester": { title: "Tester", tagline: "What each Autopilot run said to test, checked in a browser of its own, with failures sent back to fix" },
  "/feedback": { title: "Community", tagline: "MeYouSocial's queue and forums: what members raised, what is due, and building what was decided" },
  "/incidents": { title: "Incidents", tagline: "An app's failure followed from the alert to the fix, the pull request and the note to the people it hit" },
  "/selftest": { title: "Daily self-test", tagline: "Orchestration, shared memory, context and reporting, proved on every machine each day" },
  "/flow": { title: "Flow", tagline: "Every request: where it is in line, which machine has it, and how it ended" },
  "/session": { title: "Session", tagline: "One conversation: read it, answer it, tell it what is next" },
  "/sessions": { title: "Sessions", tagline: "Every conversation on every machine: running now, then the last 1, 4, 8, 12, 24 hours" },
  "/fleet": { title: "Fleet", tagline: "Your machines, and how they are doing" },
  "/board": { title: "Manager", tagline: "Manager · workers · reviewer" },
  "/runs": { title: "Runs", tagline: "Projects done by workers" },
  "/work": { title: "Work", tagline: "Every task your repositories mention · assign it to you or the fleet" },
  "/github": { title: "GitHub", tagline: "Every repository · what changed · what's waiting on you" },
  "/auto": { title: "Auto", tagline: "Smart router" },
  "/claude": { title: "Claude", tagline: "Primary operator · CLI bridge" },
  "/openclaw": { title: "OpenClaw", tagline: "Assistant gateway" },
  "/hermes": { title: "Hermes", tagline: "Nous research agent" },
  "/hermes-lab": { title: "Hermes Lab", tagline: "Goal mode · Control room" },
  "/mastermind": { title: "Mastermind", tagline: "All agents, one room" },
  "/jarvis": { title: "JARVIS", tagline: "Voice command center" },
  "/pipeline": { title: "Pipeline", tagline: "Inbox → Shipped" },
  "/builds": { title: "Builds", tagline: "Games & apps shelf" },
  "/studio": { title: "Studio", tagline: "Image · Voice · Video" },
  "/content": { title: "Content", tagline: "SEO drafts → publish" },
  "/import": { title: "Import", tagline: "Fold in AI chat history" },
  "/conversations": { title: "Conversations", tagline: "Search every chat" },
  "/missions": { title: "Missions", tagline: "Multi-agent operations" },
  "/tasks": { title: "Tasks", tagline: "Operator board" },
  "/schedule": { title: "Schedule", tagline: "What runs by itself, and when" },
  "/library": { title: "Library", tagline: "Agent output docs" },
  "/graph": { title: "Graph", tagline: "Knowledge map" },
  "/arena": { title: "Arena", tagline: "Model battles" },
  "/analytics": { title: "Analytics", tagline: "What the fleet did, how full your plans are, what was charged" },
  "/reports": { title: "Reports", tagline: "Exportable intelligence" },
  "/evals": { title: "Evals", tagline: "Model report cards" },
  "/goals": { title: "Goals", tagline: "What you are aiming for, ticked off as it is done." },
  "/journal": { title: "Journal", tagline: "One file per day" },
  "/memory": { title: "Memory", tagline: "Shared by all agents" },
  "/settings": { title: "Settings", tagline: "Models · keys · this network" },
  "/appearance": { title: "Appearance", tagline: "Look · type · layout" },
  "/guide": { title: "Guide", tagline: "Searchable manual" },
  "/watcher": { title: "Watcher", tagline: "Trend radar" },
};

export function metaForPath(pathname: string): { title: string; tagline: string } {
  const known = ROUTE_META[pathname];
  if (known) return known;
  // every page has its line above (scripts/test-lost-page.mjs); a chat with an added agent is /agent/<id>
  if (!pathname.startsWith("/agent/")) return { title: "Page not found", tagline: "" };
  const seg = pathname.split("/").filter(Boolean).pop() ?? "deck";
  return { title: seg.charAt(0).toUpperCase() + seg.slice(1), tagline: "Agent channel" };
}

/**
 * Accent palette. `base` resolves through CSS variables so both themes get
 * legible values (bright neon on dark, deeper tones on light) — use it in
 * `style={}` / CSS contexts, never string-concatenated with alpha suffixes
 * (use `border`, `soft`, or `glow` for translucent variants).
 */
export const ACCENTS: Record<
  Accent,
  { base: string; soft: string; glow: string; border: string; gradFrom: string; gradTo: string }
> = {
  cyan: {
    base: "var(--ac-cyan)",
    soft: "color-mix(in srgb, var(--nb-cyan) 15%, transparent)",
    glow: "color-mix(in srgb, var(--nb-cyan) 55%, transparent)",
    border: "color-mix(in srgb, var(--nb-cyan) 55%, transparent)",
    gradFrom: "#0891b2",
    gradTo: "#67e8f9",
  },
  magenta: {
    base: "var(--ac-magenta)",
    soft: "color-mix(in srgb, var(--nb-magenta) 15%, transparent)",
    glow: "color-mix(in srgb, var(--nb-magenta) 55%, transparent)",
    border: "color-mix(in srgb, var(--nb-magenta) 55%, transparent)",
    gradFrom: "#a21caf",
    gradTo: "#f0abfc",
  },
  amber: {
    base: "var(--ac-amber)",
    soft: "color-mix(in srgb, var(--nb-amber) 15%, transparent)",
    glow: "color-mix(in srgb, var(--nb-amber) 55%, transparent)",
    border: "color-mix(in srgb, var(--nb-amber) 55%, transparent)",
    gradFrom: "#d97706",
    gradTo: "#fde68a",
  },
  lime: {
    base: "var(--ac-lime)",
    soft: "color-mix(in srgb, var(--nb-lime) 15%, transparent)",
    glow: "color-mix(in srgb, var(--nb-lime) 55%, transparent)",
    border: "color-mix(in srgb, var(--nb-lime) 55%, transparent)",
    gradFrom: "#65a30d",
    gradTo: "#d9f99d",
  },
  violet: {
    base: "var(--ac-violet)",
    soft: "color-mix(in srgb, var(--nb-violet) 15%, transparent)",
    glow: "color-mix(in srgb, var(--nb-violet) 55%, transparent)",
    border: "color-mix(in srgb, var(--nb-violet) 55%, transparent)",
    gradFrom: "#7c3aed",
    gradTo: "#ddd6fe",
  },
  rose: {
    base: "var(--ac-rose)",
    soft: "color-mix(in srgb, var(--nb-rose) 15%, transparent)",
    glow: "color-mix(in srgb, var(--nb-rose) 55%, transparent)",
    border: "color-mix(in srgb, var(--nb-rose) 55%, transparent)",
    gradFrom: "#e11d48",
    gradTo: "#fecdd3",
  },
};
