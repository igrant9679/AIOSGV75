import { HOW_TO, PAGE_HELP } from "./helpContent";
import { SETTING_PLACES, findSettings, type SettingPlace } from "./settingsIndex";
import { REPORT_DEFS, reportHref } from "./reportList";
import { deeperLink, quickFind, readItems, type FindIndex, type FindItem } from "./quickFindRules";
import type { Accent } from "./accents";

/**
 * What the quick search (rule 296) knows without asking anyone: every page, every setting (rule 204's list), every ready
 * answer of the Help panel, and the steps each page's own help gives. Client-safe. Conversations and projects are asked of
 * /api/find while someone types. scripts/test-quick-find.mjs checks that every page of the menu is listed.
 */
export interface PageItem extends FindItem {
  accent: Accent;
}

const p = (href: string, label: string, accent: Accent, hint: string): PageItem => ({ id: `page:${href}`, kind: "page", label, hint, href, accent });

export const FIND_PAGES: PageItem[] = [
  p("/overview", "Overview", "cyan", "fleet & vitals"),
  p("/command", "Command", "cyan", "health · live sessions · run somewhere"),
  p("/timeline", "Timeline", "violet", "every AI action, one stream"),
  p("/projects", "Projects", "magenta", "brain by project"),
  p("/fleet", "Fleet", "lime", "machines × subscriptions"),
  p("/environments", "Networks", "lime", "other networks you manage · switch network"),
  p("/board", "Manager", "amber", "manager · workers · reviewer"),
  p("/runs", "Runs", "violet", "projects done by workers"),
  p("/work", "Work", "lime", "tasks from your repositories: assign them to you or the fleet"),
  p("/github", "GitHub", "lime", "every repository: changes and what's waiting on you"),
  p("/mastermind", "Mastermind", "cyan", "all agents, one room"),
  p("/jarvis", "JARVIS", "cyan", "voice command center"),
  p("/pipeline", "Pipeline", "violet", "inbox → shipped"),
  p("/builds", "Builds", "magenta", "games & apps shelf"),
  p("/studio", "Studio", "magenta", "image · voice · video"),
  p("/content", "Content", "violet", "seo drafts → publish"),
  p("/import", "Import", "cyan", "bring in old ChatGPT, Claude and Gemini chats"),
  p("/watcher", "YouTube Watcher", "rose", "trend radar"),
  p("/hermes-lab", "Hermes Lab", "amber", "goal mode · control room"),
  p("/missions", "Missions", "cyan", "multi-agent tasks"),
  p("/tasks", "Tasks", "amber", "a board of to-dos · one deliverable from a goal"),
  p("/schedule", "Schedule", "lime", "what runs by itself, and when · calendar"),
  p("/library", "Library", "violet", "vault documents"),
  p("/conversations", "Conversations", "cyan", "search every chat"),
  p("/graph", "Graph", "magenta", "knowledge graph"),
  p("/arena", "Arena", "rose", "model battles"),
  p("/analytics", "Analytics", "amber", "cost & usage"),
  p("/reports", "Reports", "lime", "exportable intelligence"),
  p("/evals", "Evals", "violet", "model report cards"),
  p("/goals", "Goals", "lime", "checkbox targets"),
  p("/journal", "Journal", "rose", "one file per day"),
  p("/memory", "Memory", "violet", "shared brain"),
  p("/settings", "Settings", "cyan", "Models · keys · this network"),
  p("/", "Hub", "violet", "one box for everything"),
  p("/city", "Board", "violet", "live · office · waiting on you"),
  p("/inbox", "Inbox", "amber", "needs you · approve · answer · morning brief · phone notifications"),
  p("/workbench", "Workbench", "cyan", "code · what changed · commit · push · pull request · undo"),
  p("/mail", "Email", "cyan", "mailboxes · paid · due · asked · junk"),
  p("/feedback", "Community", "violet", "MeYouSocial queue · forums · AI team account"),
  p("/incidents", "Incidents", "rose", "app failures · alert → fix → pull request → customer note · project map"),
  p("/watch", "Website watcher", "violet", "pages you watch · auctions · changes"),
  p("/sites", "Site health", "lime", "websites · broken links · certificate · plugins"),
  p("/meetings", "Meeting prep", "amber", "calendar · briefs · follow-up emails"),
  p("/spend", "Subscriptions & spend", "rose", "receipts · renewals · monthly totals"),
  p("/pulse", "Client pulse", "magenta", "weekly client status updates"),
  p("/teams-updates", "Teams & site updates", "magenta", "what's new and question posts to Teams chats and MeYouSocial, held for your Yes"),
  p("/tester", "Tester", "lime", "checks what each Autopilot run said to test, in a browser of its own · test accounts"),
  p("/selftest", "Daily self-test", "lime", "orchestration · shared memory · context · reporting, proved each day"),
  p("/flow", "Flow", "violet", "every request · its place in line · which machine · result"),
  p("/sessions", "Sessions", "violet", "every conversation on every machine · running · last 1-24 h"),
  p("/agents", "Agents", "violet", "your standing agents"),
  p("/tools", "Tools", "violet", "skills as short forms"),
  p("/connections", "Connections", "violet", "sign-ins · services · subscriptions"),
  p("/levelup", "LevelUp", "violet", "hand-offs from your planner"),
  p("/modules", "Modules", "cyan", "switch features on or off"),
  p("/appearance", "Appearance", "magenta", "theme · dark or light · colors · fonts · layout"),
  p("/guide", "Guide", "magenta", "searchable manual"),
];

/** What a found thing is, in the list. */
export const FIND_KIND: Record<FindItem["kind"], { say: string; accent: Accent }> = {
  page: { say: "Page", accent: "violet" },
  setting: { say: "Setting", accent: "cyan" },
  how: { say: "Answer", accent: "lime" },
  project: { say: "Project", accent: "magenta" },
  session: { say: "Conversation", accent: "amber" },
  agent: { say: "Chat", accent: "violet" },
};

interface Named {
  id: string;
  name: string;
}
/** The agents and models one can chat with on this machine, each once. */
export function chatItems(agents: (Named & { tagline: string })[], registry: { llms: (Named & { model: string })[]; commandAgents: (Named & { tagline: string })[] }): FindItem[] {
  const all: FindItem[] = [
    { id: "chat:claude", kind: "agent", label: "Claude", hint: "chat · operator", href: "/claude" },
    { id: "chat:auto", kind: "agent", label: "Auto", hint: "chat · smart router", href: "/auto" },
    ...agents.map((a) => ({ id: `chat:${a.id}`, kind: "agent" as const, label: a.name, hint: `chat · ${a.tagline.slice(0, 30)}`, href: `/${a.id}` })),
    ...registry.llms.map((l) => ({ id: `chat:${l.id}`, kind: "agent" as const, label: l.name, hint: `chat · ${l.model}`, href: `/agent/${l.id}` })),
    ...registry.commandAgents.map((c) => ({ id: `chat:${c.id}`, kind: "agent" as const, label: c.name, hint: `chat · ${c.tagline.slice(0, 30)}`, href: `/agent/${c.id}` })),
  ];
  return all.filter((c, i) => all.findIndex((x) => x.href === c.href) === i);
}

const plain = (md: string) => md.replace(/\*\*|`|\*/g, "");
const pageName = (href: string) => FIND_PAGES.find((x) => x.href === href.split(/[?#]/)[0])?.label ?? "";

/** An answer's text, for showing it in place (Markdown). */
const answers = new Map<string, string>();
export const answerOf = (id: string): string | undefined => answers.get(id);

function howItems(): FindItem[] {
  const out: FindItem[] = HOW_TO.map((h, i) => {
    const id = `how:${i}`;
    answers.set(id, h.a);
    const href = deeperLink(h.href, h.a, SETTING_PLACES);
    return { id, kind: "how", label: h.q, hint: href ? pageName(href) : "", ...(href ? { href } : {}), ...(h.words ? { words: h.words } : {}), body: plain(h.a) };
  });
  for (const [href, page] of Object.entries(PAGE_HELP)) {
    const name = pageName(href);
    if (!name) continue;
    page.steps?.forEach((s, i) => {
      const id = `step:${href}:${i}`;
      answers.set(id, s.items.map((x) => `- ${x}`).join("\n"));
      out.push({ id, kind: "how", label: `${name} · ${s.title}`, hint: name, href: s.at ? `${href}${s.at.startsWith("#") ? "" : "?"}${s.at}` : href, body: plain(s.items.join(" ")) });
    });
  }
  return out;
}

// a setting that is a whole page under the page's own name is that page
const samePage = (s: { label: string; href: string }) => FIND_PAGES.some((x) => x.href === s.href && x.label === s.label);
const settingItems = (): FindItem[] => SETTING_PLACES.filter((s) => !samePage(s)).map((s, i) => ({ id: `set:${i}`, kind: "setting" as const, label: s.label, hint: s.where, href: s.href, body: s.what, ...(s.words ? { words: s.words } : {}) }));

// each ready-made report opens at an address of its own (rule 357)
const reportItems = (): FindItem[] => REPORT_DEFS.map((d) => ({ id: `report:${d.id}`, kind: "page" as const, label: d.title, hint: `Reports · ${d.tagline}`, href: reportHref(d.id), body: d.tagline, words: "report" }));

let places: FindIndex | null = null;
/**
 * The settings that answer what was typed, best first, for the search at the top of Settings (rule 393): a question in a
 * sentence, "email accounts" for "account", and other words for the same. One that holds every word as typed counts more.
 */
export function findPlaces(q: string): SettingPlace[] {
  places ??= readItems(SETTING_PLACES.map((s, i) => ({ id: String(i), kind: "setting", label: s.label, hint: s.where, body: s.what, words: s.words })));
  const score = new Map(quickFind(places, q, 40).map((f) => [SETTING_PLACES[Number(f.item.id)], f.score]));
  for (const s of findSettings(q)) score.set(s, (score.get(s) ?? 0) + 3);
  return [...score].sort((a, b) => b[1] - a[1]).map(([s]) => s);
}

let all: FindItem[] | null = null;
/** Everything that is known by heart; made once. */
export const knownItems = (): FindItem[] => (all ??= [...FIND_PAGES, ...settingItems(), ...reportItems(), ...howItems()]);
