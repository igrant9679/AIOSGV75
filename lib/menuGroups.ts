import type { LookMenu } from "./lookCustom";

/**
 * The menu's groups (rule 260), named by what the pages are for. Until then one group, "Second brain", held fourteen
 * pages and "Workspace" one. Pure and client-safe, tested by scripts/test-menu-groups.mjs; the pages themselves (label,
 * icon) are in components/Sidebar.tsx, and which of them the short menu lists is lib/coreMenu.ts (rule 165).
 */
export interface MenuGroup {
  id: string;
  label: string;
  hrefs: string[];
}

export const MENU_GROUPS: MenuGroup[] = [
  { id: "today", label: "Today", hrefs: ["/", "/inbox", "/city"] },
  { id: "work", label: "Work", hrefs: ["/sessions", "/projects", "/work", "/flow", "/reports", "/workbench", "/runs", "/board", "/github", "/levelup", "/tools", "/command", "/timeline"] },
  { id: "agents", label: "Agents", hrefs: ["/agents", "/mail", "/feedback", "/incidents", "/auto", "/claude", "/openclaw", "/hermes", "/hermes-lab"] },
  { id: "fleet", label: "Machines", hrefs: ["/fleet", "/environments"] },
  { id: "workspace", label: "Workspace", hrefs: ["/overview", "/mastermind", "/jarvis", "/pipeline", "/builds", "/studio", "/content", "/import", "/missions", "/tasks", "/schedule", "/library", "/conversations", "/graph", "/arena", "/analytics", "/evals", "/goals", "/journal", "/memory"] },
  { id: "setup", label: "Settings & help", hrefs: ["/connections", "/settings", "/appearance", "/modules", "/guide"] },
];

/** Pages no menu lists, because another page leads to them. */
const INSIDE: Record<string, string[]> = { work: ["/session"], agents: ["/meetings", "/pulse", "/sites", "/spend", "/teams-updates", "/tester", "/watch"], fleet: ["/selftest", "/watcher"] };
/** The group a page stands in; an agent's own page or chat belongs to the agents, an unknown address to none ("today"). */
export const groupOf = (path: string): string => MENU_GROUPS.find((g) => g.hrefs.includes(path))?.id ?? Object.keys(INSIDE).find((g) => INSIDE[g].includes(path)) ?? (path.startsWith("/agent/") ? "agents" : "today");

/** The one group the old menu had where today, work and machines are now. */
const OLD = "brain";

/**
 * A menu the owner arranged before the groups changed, in the new groups: their order, names and hidden pages stay.
 * What they set for "Second brain" goes to the groups its pages went to; its own name goes to the first of them.
 * A menu that never named the old group comes back as it is.
 */
export function menuNow(menu: LookMenu | undefined): LookMenu | undefined {
  if (!menu) return menu;
  const old = menu.order?.[OLD];
  const inOrder = menu.groupOrder?.includes(OLD);
  const label = menu.groupLabels?.[OLD];
  if (!old && !inOrder && !label) return menu;
  const out: LookMenu = { ...menu };
  if (old) {
    const { [OLD]: _gone, ...rest } = menu.order!;
    void _gone;
    const order: Record<string, string[]> = { ...rest };
    for (const g of MENU_GROUPS) {
      const mine = old.filter((h) => g.hrefs.includes(h));
      // pages that came to a group from the old one stand before the ones it had (Agents: the standing agents first)
      if (mine.length) order[g.id] = [...mine, ...(rest[g.id] ?? []).filter((h) => !mine.includes(h))];
    }
    out.order = order;
  }
  if (inOrder) {
    const list = menu.groupOrder!.flatMap((g) => (g === OLD ? ["today", "work"] : [g]));
    const after = list.indexOf("work");
    list.splice(list[after + 1] === "agents" ? after + 2 : after + 1, 0, "fleet");
    out.groupOrder = [...new Set(list)];
  }
  if (label) {
    const { [OLD]: name, ...rest } = menu.groupLabels!;
    out.groupLabels = { today: name, ...rest };
  }
  return out;
}

/** What a page's own waiting list is called, for the number beside it in the menu. 0 or unknown = no number. */
export function menuCount(href: string, waiting: number | null | undefined): number {
  return href === "/inbox" && typeof waiting === "number" && waiting > 0 ? waiting : 0;
}

/** "14", and "99+" past what a small badge can hold. */
export const countSay = (n: number): string => (n > 99 ? "99+" : String(n));
