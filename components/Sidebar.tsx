"use client";

import NetworkSwitcher from "./NetworkSwitcher";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { ACCENTS, type Accent } from "@/lib/accents";
import { useMission } from "./store";
import StatusOrb from "./ui/StatusOrb";
import Avatar, { type AvatarKind } from "./Avatar";
import { useLook } from "./useLook";
import { useModules } from "./useModules";
import { useMe } from "./hub/PeoplePanel";
import { useMenuAll } from "./useMenuAll";
import { leftOut, menuLists } from "@/lib/coreMenu";
import { WORK_HOME, WORK_PAGES, pageShown } from "@/lib/peopleRules";
import Emblem from "./Emblem";
import { APP_NAME, APP_SUBTITLE } from "./useNetSettings";
import { arrangeGroup, arrangeGroups } from "@/lib/lookCustom";
import { IconGrid, IconTarget, IconBook, IconBrain, IconGear, IconPlus, IconRocket, IconSwords, IconPulse, IconCheck, IconHelp, IconWrench, IconSpark, IconGraph, IconWing, IconTerminal, IconMic, IconStudio, IconArticle, IconImport, IconSearch, IconSend } from "./icons";

interface NavItem {
  href: string;
  label: string;
  sub: string;
  accent: Accent;
  avatar?: AvatarKind;
  avatarName?: string;
  icon?: typeof IconGrid;
}

const AGENT_NAV: NavItem[] = [
  { href: "/auto", label: "Auto", sub: "Smart router", accent: "cyan", avatarName: "Auto" },
  { href: "/claude", label: "Claude", sub: "Claude Code CLI", accent: "violet", avatar: "claude" },
  { href: "/openclaw", label: "OpenClaw", sub: "Assistant gateway", accent: "magenta", avatar: "openclaw" },
  { href: "/hermes", label: "Hermes", sub: "Nous agent", accent: "amber", avatar: "hermes" },
  { href: "/hermes-lab", label: "Hermes Lab", sub: "Goal Mode · Control Room", accent: "amber", icon: IconTarget },
];

/** The second-brain hub: one place for every AI activity, across tools and machines. */
const BRAIN_NAV: NavItem[] = [
  { href: "/", label: "Hub", sub: "One box for everything", accent: "violet", icon: IconSpark },
  { href: "/city", label: "Board", sub: "Live · waiting on you", accent: "violet", icon: IconGrid },
  { href: "/inbox", label: "Inbox", sub: "Needs you · made for a phone", accent: "amber", icon: IconSend },
  { href: "/sessions", label: "Sessions", sub: "Every machine · by recency", accent: "violet", icon: IconPulse },
  { href: "/flow", label: "Flow", sub: "Every request · line · result", accent: "violet", icon: IconGraph },
  { href: "/agents", label: "Agents", sub: "Your standing agents", accent: "violet", icon: IconWing },
  { href: "/mail", label: "Email", sub: "Mailboxes · filed · report emails", accent: "cyan", icon: IconSend },
  { href: "/feedback", label: "Community", sub: "MeYouSocial queue · forums", accent: "violet", icon: IconBook },
  { href: "/incidents", label: "Incidents", sub: "Alert → fix → ship → tell", accent: "rose", icon: IconPulse },
  { href: "/tools", label: "Tools", sub: "Skills as short forms", accent: "violet", icon: IconWrench },
  { href: "/levelup", label: "LevelUp", sub: "Hand-offs from your planner", accent: "violet", icon: IconTarget },
  { href: "/command", label: "Command", sub: "What needs you", accent: "cyan", icon: IconGrid },
  { href: "/timeline", label: "Timeline", sub: "Every AI action", accent: "violet", icon: IconPulse },
  { href: "/projects", label: "Projects", sub: "Brain by project", accent: "magenta", icon: IconBrain },
  { href: "/workbench", label: "Workbench", sub: "Code · changes · save", accent: "cyan", icon: IconTerminal },
  { href: "/fleet", label: "Fleet", sub: "Machines × subscriptions", accent: "lime", icon: IconTerminal },
  { href: "/environments", label: "Networks", sub: "Other networks you manage", accent: "lime", icon: IconGrid },
  { href: "/board", label: "Manager", sub: "Manager · workers · reviewer", accent: "amber", icon: IconRocket },
  { href: "/runs", label: "Runs", sub: "Projects done by workers", accent: "violet", icon: IconRocket },
  { href: "/github", label: "GitHub", sub: "Repos · changes · waiting on you", accent: "lime", icon: IconBook },
  { href: "/work", label: "Work", sub: "Repo tasks · assign the fleet", accent: "lime", icon: IconCheck },
];

const WORKSPACE_NAV: NavItem[] = [
  { href: "/overview", label: "Overview", sub: "Fleet & vitals", accent: "cyan", icon: IconGrid },
  { href: "/mastermind", label: "Mastermind", sub: "All agents, one room", accent: "cyan", icon: IconWing },
  { href: "/jarvis", label: "JARVIS", sub: "Voice command center", accent: "cyan", icon: IconMic },
  { href: "/pipeline", label: "Pipeline", sub: "Inbox → Shipped", accent: "violet", icon: IconSpark },
  { href: "/builds", label: "Builds", sub: "Games & apps shelf", accent: "magenta", icon: IconTerminal },
  { href: "/studio", label: "Studio", sub: "Image · Voice · Video", accent: "magenta", icon: IconStudio },
  { href: "/content", label: "Content", sub: "SEO drafts → publish", accent: "violet", icon: IconArticle },
  { href: "/import", label: "Import", sub: "Fold in AI chat history", accent: "cyan", icon: IconImport },
  { href: "/missions", label: "Missions", sub: "Multi-agent tasks", accent: "cyan", icon: IconRocket },
  { href: "/tasks", label: "Tasks", sub: "Operator board", accent: "amber", icon: IconWrench },
  { href: "/schedule", label: "Schedule", sub: "Cron calendar", accent: "lime", icon: IconSpark },
  { href: "/library", label: "Library", sub: "Agent output docs", accent: "violet", icon: IconBook },
  { href: "/conversations", label: "Conversations", sub: "Search every chat", accent: "cyan", icon: IconSearch },
  { href: "/graph", label: "Graph", sub: "Knowledge map", accent: "magenta", icon: IconGraph },
  { href: "/arena", label: "Arena", sub: "Model battles", accent: "rose", icon: IconSwords },
  { href: "/analytics", label: "Analytics", sub: "Cost & usage", accent: "amber", icon: IconPulse },
  { href: "/reports", label: "Reports", sub: "Exportable intelligence", accent: "lime", icon: IconArticle },
  { href: "/evals", label: "Evals", sub: "Model report cards", accent: "violet", icon: IconCheck },
  { href: "/goals", label: "Goals", sub: "Checkbox targets", accent: "lime", icon: IconTarget },
  { href: "/journal", label: "Journal", sub: "One file per day", accent: "rose", icon: IconBook },
  { href: "/memory", label: "Memory", sub: "Shared by all agents", accent: "violet", icon: IconBrain },
];

/** Settings and help, kept apart from the pages you work in (the owner's choice, 2026-11-28). */
const SETUP_NAV: NavItem[] = [
  { href: "/connections", label: "Connections", sub: "Sign-ins · services · plans", accent: "violet", icon: IconTerminal },
  { href: "/settings", label: "Settings", sub: "Models · network · phone", accent: "cyan", icon: IconGear },
  { href: "/appearance", label: "Appearance", sub: "Look · type · layout", accent: "magenta", icon: IconStudio },
  { href: "/modules", label: "Modules", sub: "Switch features on or off", accent: "cyan", icon: IconGrid },
  { href: "/guide", label: "Guide", sub: "Searchable manual", accent: "magenta", icon: IconHelp },
];

/** The menu's groups, for Appearance → Menu (labels and links only; agents added in Settings join "agents"). */
export const NAV_GROUPS: { id: string; label: string; items: { href: string; label: string; sub: string }[] }[] = [
  { id: "brain", label: "Second brain", items: BRAIN_NAV.map(({ href, label, sub }) => ({ href, label, sub })) },
  { id: "agents", label: "Agents", items: AGENT_NAV.map(({ href, label, sub }) => ({ href, label, sub })) },
  { id: "workspace", label: "Workspace", items: WORKSPACE_NAV.map(({ href, label, sub }) => ({ href, label, sub })) },
  { id: "setup", label: "Settings & help", items: SETUP_NAV.map(({ href, label, sub }) => ({ href, label, sub })) },
];
/** Never hidden from the menu: it's where the menu is changed back. */
export const NAV_ALWAYS = ["/appearance"];

export default function Sidebar() {
  // fixed on every machine and network (rule 71)
  const brandName = APP_NAME;
  const { hidden: moduleHidden } = useModules();
  // a member or viewer sees the work pages only (rule 84)
  const me = useMe();
  const guest = Boolean(me && me.role !== "owner");
  // the short menu: the fleet layer only, until "Show everything" (rule 165). An assistant's menu is already short (rule 84).
  const [menuAll, setMenuAll] = useMenuAll();
  const showAll = menuAll || guest;
  const { look } = useLook();
  const menu = look.menu;
  const pathname = usePathname();
  const { system, agents, busy, vaultOk, registry } = useMission();
  // phones: the menu is a drawer behind a button, closed again after picking a page
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  // the phone tab bar's Menu button (rule 137)
  useEffect(() => {
    const o = () => setOpen(true);
    window.addEventListener("mc-open-menu", o);
    return () => window.removeEventListener("mc-open-menu", o);
  }, []);

  const dynamicNav: NavItem[] = [
    ...registry.llms.map((l) => ({
      href: `/agent/${l.id}`,
      label: l.name,
      sub: `${l.provider} · ${l.model}`.slice(0, 28),
      accent: l.accent,
      avatarName: l.name,
    })),
    ...registry.commandAgents.map((a) => ({
      href: `/agent/${a.id}`,
      label: a.name,
      sub: a.tagline.slice(0, 28),
      accent: a.accent,
      avatarName: a.name,
    })),
  ];

  const statusFor = (href: string): Accent => {
    if (href === "/claude") return system?.claudeVersion ? (busy.claude ? "amber" : "lime") : "rose";
    if (href === "/auto") return busy.auto ? "amber" : "lime";
    if (href === "/hermes-lab") { const h = agents.find((a) => a.id === "hermes"); return h?.available ? "lime" : "rose"; }
    if (href === "/watcher") return "lime";
    if (href === "/overview" || href === "/city" || href === "/inbox" || href === "/agents" || href === "/connections" || href === "/tools" || href === "/levelup" || href === "/modules") return "lime";
    if (href === "/command" || href === "/timeline" || href === "/projects" || href === "/workbench" || href === "/sessions" || href === "/flow" || href === "/fleet" || href === "/board" || href === "/runs" || href === "/github" || href === "/work" || href === "/appearance") return "lime";
    if (href === "/" || href === "/settings" || href === "/missions" || href === "/arena" || href === "/analytics" || href === "/reports" || href === "/evals" || href === "/guide" || href === "/tasks" || href === "/schedule" || href === "/mastermind" || href === "/jarvis" || href === "/pipeline") return "lime";
    if (href === "/goals" || href === "/journal" || href === "/memory" || href === "/library" || href === "/graph" || href === "/builds" || href === "/studio" || href === "/content" || href === "/import" || href === "/conversations") return vaultOk ? "lime" : "rose";
    const id = href.replace("/agent/", "").replace("/", "");
    if (busy[id]) return "amber";
    const llm = registry.llms.find((l) => l.id === id);
    if (llm) return llm.hasKey ? "lime" : "rose";
    const agent = agents.find((a) => a.id === id);
    if (!agent) return "rose";
    return agent.available ? "lime" : "rose";
  };

  const renderItem = (item: NavItem) => {
    const active = pathname === item.href;
    const c = ACCENTS[item.accent];
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? "page" : undefined}
        title={item.label}
        className="sb-item relative flex min-h-12 items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-white/[0.04]"
        style={active ? { background: c.soft } : undefined}
      >
        {active && (
          <motion.span
            layoutId="nav-beam"
            className="absolute left-0 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-full"
            style={{ background: c.base, boxShadow: `0 0 12px ${c.glow}` }}
          />
        )}
        {item.avatar || item.avatarName ? (
          <span className="sb-av flex shrink-0">
            <Avatar kind={item.avatar} name={item.avatarName} accent={item.accent} size={30} />
          </span>
        ) : (
          <span
            className="sb-ico flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full"
            style={{ background: c.soft, color: c.base }}
          >
            {Icon && <Icon width={15} height={15} />}
          </span>
        )}
        <span className="sb-text min-w-0 flex-1">
          <span
            className="block truncate text-sm font-semibold tracking-wide"
            style={{ color: active ? c.base : "var(--color-ink)" }}
          >
            {item.label}
          </span>
          <span className="sb-sub block truncate text-[10px] text-ink-faint">{item.sub}</span>
        </span>
        <span className="sb-orb flex">
          <StatusOrb accent={statusFor(item.href)} pulsing={statusFor(item.href) === "amber"} size={7} />
        </span>
      </Link>
    );
  };

  const current = [...BRAIN_NAV, ...AGENT_NAV, ...dynamicNav, ...WORKSPACE_NAV, ...SETUP_NAV].find((i) => i.href === pathname);
  // the owner's order, names and hidden items (Appearance → Menu); Appearance itself always stays
  const visibleMenu = menu ? { ...menu, hidden: (menu.hidden ?? []).filter((h) => !NAV_ALWAYS.includes(h)) } : undefined;
  const groupItems: Record<string, NavItem[]> = { brain: BRAIN_NAV, agents: [...AGENT_NAV, ...dynamicNav], workspace: WORKSPACE_NAV, setup: SETUP_NAV };
  const groupLabel: Record<string, string> = { brain: "Second brain", agents: "Agents", workspace: "Workspace", setup: "Settings & help" };
  // how many pages the short menu leaves out, of those this menu would otherwise list (modules off and the owner's own hidden items don't count)
  const hiddenCount = leftOut(
    ["brain", "agents", "workspace", "setup"].flatMap((gid) => arrangeGroup(gid, groupItems[gid], visibleMenu).filter((it) => !moduleHidden.has(it.href)).map((it) => it.href)),
    pathname,
  );
  const items = (
    <>
      <Link href={guest ? WORK_HOME : "/"} className="sb-brand items-center gap-2.5 px-2 pb-2 pt-1">
        <Emblem size={46} />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-bold leading-tight text-ink">{brandName}</span>
          <span className="block truncate text-[11px] font-semibold leading-tight text-ink-dim">{APP_SUBTITLE}</span>
          <span className="block truncate text-[10px] leading-tight text-ink-faint">{system?.hostname ?? ""}</span>
        </span>
      </Link>
      {!guest && <NetworkSwitcher />}
      {arrangeGroups(["brain", "agents", "workspace", "setup"], menu).map((gid, gi) => {
        // pages of a module that is switched off leave the menu (rule 53)
        const allowed = arrangeGroup(gid, groupItems[gid], visibleMenu).filter((it) => !moduleHidden.has(it.href) && pageShown(me?.role, it.href));
        const shownItems = allowed.filter((it) => menuLists(it.href, showAll, pathname));
        // an assistant's menu reads in the order of the work: Projects, Workbench, Inbox, …
        const list = guest ? [...shownItems].sort((x, y) => WORK_PAGES.indexOf(x.href) - WORK_PAGES.indexOf(y.href)) : shownItems;
        if (!list.length && (gid !== "agents" || guest || !showAll)) return null;
        return (
          <div key={gid} className="contents">
            <span className={`sb-section panel-title px-2 pb-2 ${gi === 0 ? "pt-1" : "pt-4"}`}>{guest ? (gid === "brain" ? "Your work" : gid === "setup" ? "Help" : groupLabel[gid]) : menu?.groupLabels?.[gid] || groupLabel[gid]}</span>
            {list.map((item) => renderItem(item))}
            {gid === "agents" && showAll && (
              <Link
                href="/settings"
                title="Add agent"
                className="sb-add flex min-h-9 items-center gap-2 rounded-xl px-3 py-1.5 text-[11px] font-medium text-ink-faint transition-colors hover:bg-white/[0.04] hover:text-ink"
              >
                <IconPlus width={13} height={13} /> <span className="sb-add-label">Add agent</span>
              </Link>
            )}
          </div>
        );
      })}

      {!guest && (
        <button
          type="button"
          onClick={() => setMenuAll(!menuAll)}
          aria-pressed={menuAll}
          title={menuAll ? "Back to the short menu: your fleet, its work and what waits on you" : "Every page is still here. Nothing was removed and everything keeps running."}
          className="sb-add mt-3 flex min-h-9 items-center gap-2 rounded-xl px-3 py-1.5 text-left text-[11px] font-medium text-ink-faint transition-colors hover:bg-white/[0.04] hover:text-ink"
        >
          <IconGrid width={13} height={13} />{" "}
          <span className="sb-add-label">{menuAll ? "Show less" : hiddenCount ? `Show everything (${hiddenCount} more)` : "Show everything"}</span>
        </button>
      )}
      <div className="sb-host mt-auto rounded-xl border border-line bg-white/[0.02] p-3">
        <p className="panel-title pb-1.5">Host</p>
        <p className="font-mono text-[11px] leading-5 text-ink-dim">
          {system?.hostname ?? "—"}
          <br />
          {system?.platform ?? "detecting…"}
        </p>
      </div>
    </>
  );
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-controls="mc-nav-drawer"
        className="panel flex items-center gap-3 px-4 py-3 text-left md:hidden"
      >
        <span aria-hidden className="font-mono text-lg leading-none text-ink">☰</span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{current?.label ?? "Menu"}</span>
        <span className="font-mono text-[10px] tracking-[0.14em] text-ink-faint">MENU</span>
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="md:hidden">
            <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-[60] bg-black/40" />
            <nav id="mc-nav-drawer" aria-label="Menu" className="mc-sidebar panel !fixed inset-y-0 left-0 z-[61] flex w-[82vw] max-w-xs flex-col gap-1 overflow-y-auto rounded-none p-3">
              <button type="button" onClick={() => setOpen(false)} className="self-end px-2 py-1 font-mono text-[11px] text-ink-faint" aria-label="Close menu">
                close ✕
              </button>
              {items}
            </nav>
          </div>,
          document.body,
        )}
      <motion.nav
        initial={{ opacity: 0, x: -18 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="mc-sidebar panel hidden w-60 shrink-0 flex-col gap-1 overflow-hidden p-3 md:flex"
        aria-label="Agents"
      >
        {items}
      </motion.nav>
    </>
  );
}
