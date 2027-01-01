"use client";

import NetworkSwitcher from "./NetworkSwitcher";
import { useEffect, useMemo, useState } from "react";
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
import { IconAgent, IconAlert, IconArticle, IconBook, IconBrain, IconBranch, IconChart, IconChat, IconCheck, IconChecklist, IconClock, IconColumns, IconFolder, IconGear, IconGlobe, IconGraph, IconGrid, IconHelp, IconImport, IconInbox, IconMail, IconMic, IconPalette, IconPencil, IconPeople, IconPlug, IconPlus, IconPulse, IconRocket, IconSearch, IconServer, IconSpark, IconStudio, IconSwords, IconTarget, IconTerminal, IconToggles, IconWing, IconWrench } from "./icons";
import { MENU_GROUPS, countSay, menuCount, menuNow } from "@/lib/menuGroups";
import { useWaiting } from "./useWaiting";
import { useInstall } from "./useInstall";

interface NavItem {
  href: string;
  label: string;
  sub: string;
  accent: Accent;
  avatar?: AvatarKind;
  avatarName?: string;
  icon?: typeof IconGrid;
}

/** Every page the menu can list. Which group it stands in, and in which order: lib/menuGroups.ts (rule 260). */
const PAGES: NavItem[] = [
  { href: "/", label: "Hub", sub: "One box for everything", accent: "violet", icon: IconSpark },
  { href: "/inbox", label: "Inbox", sub: "Needs you · made for a phone", accent: "amber", icon: IconInbox },
  { href: "/city", label: "Board", sub: "Live · waiting on you", accent: "violet", icon: IconColumns },
  { href: "/sessions", label: "Sessions", sub: "Every machine · by recency", accent: "violet", icon: IconChat },
  { href: "/projects", label: "Projects", sub: "Brain by project", accent: "magenta", icon: IconFolder },
  { href: "/work", label: "Work", sub: "Repo tasks · assign the fleet", accent: "lime", icon: IconChecklist },
  { href: "/flow", label: "Flow", sub: "Every request · line · result", accent: "violet", icon: IconGraph },
  { href: "/reports", label: "Reports", sub: "Exportable intelligence", accent: "lime", icon: IconChart },
  { href: "/workbench", label: "Workbench", sub: "Code · changes · save", accent: "cyan", icon: IconTerminal },
  { href: "/runs", label: "Runs", sub: "Projects done by workers", accent: "violet", icon: IconRocket },
  { href: "/board", label: "Manager", sub: "Manager · workers · reviewer", accent: "amber", icon: IconWing },
  { href: "/github", label: "GitHub", sub: "Repos · changes · waiting on you", accent: "lime", icon: IconBranch },
  { href: "/levelup", label: "LevelUp", sub: "Hand-offs from your planner", accent: "violet", icon: IconTarget },
  { href: "/tools", label: "Tools", sub: "Skills as short forms", accent: "violet", icon: IconWrench },
  { href: "/command", label: "Command", sub: "Health and live sessions", accent: "cyan", icon: IconGrid },
  { href: "/timeline", label: "Timeline", sub: "Every AI action", accent: "violet", icon: IconClock },
  { href: "/agents", label: "Agents", sub: "Your standing agents", accent: "violet", icon: IconAgent },
  { href: "/mail", label: "Email", sub: "Mailboxes · filed · report emails", accent: "cyan", icon: IconMail },
  { href: "/feedback", label: "Community", sub: "MeYouSocial queue · forums", accent: "violet", icon: IconPeople },
  { href: "/incidents", label: "Incidents", sub: "Alert → fix → ship → tell", accent: "rose", icon: IconAlert },
  { href: "/auto", label: "Auto", sub: "Smart router", accent: "cyan", avatarName: "Auto" },
  { href: "/claude", label: "Claude", sub: "Claude Code CLI", accent: "violet", avatar: "claude" },
  { href: "/openclaw", label: "OpenClaw", sub: "Assistant gateway", accent: "magenta", avatar: "openclaw" },
  { href: "/hermes", label: "Hermes", sub: "Nous agent", accent: "amber", avatar: "hermes" },
  { href: "/hermes-lab", label: "Hermes Lab", sub: "Goal Mode · Control Room", accent: "amber", icon: IconTarget },
  { href: "/fleet", label: "Fleet", sub: "Your machines, and how they are doing", accent: "lime", icon: IconServer },
  { href: "/environments", label: "Networks", sub: "Other networks you manage", accent: "lime", icon: IconGlobe },
  { href: "/overview", label: "Overview", sub: "Fleet & vitals", accent: "cyan", icon: IconPulse },
  { href: "/mastermind", label: "Mastermind", sub: "All agents, one room", accent: "cyan", icon: IconWing },
  { href: "/jarvis", label: "JARVIS", sub: "Voice command center", accent: "cyan", icon: IconMic },
  { href: "/pipeline", label: "Pipeline", sub: "Inbox → Shipped", accent: "violet", icon: IconSpark },
  { href: "/builds", label: "Builds", sub: "Games & apps shelf", accent: "magenta", icon: IconTerminal },
  { href: "/studio", label: "Studio", sub: "Image · Voice · Video", accent: "magenta", icon: IconStudio },
  { href: "/content", label: "Content", sub: "SEO drafts → publish", accent: "violet", icon: IconArticle },
  { href: "/import", label: "Import", sub: "Fold in AI chat history", accent: "cyan", icon: IconImport },
  { href: "/missions", label: "Missions", sub: "Multi-agent tasks", accent: "cyan", icon: IconRocket },
  { href: "/tasks", label: "Tasks", sub: "Operator board", accent: "amber", icon: IconCheck },
  { href: "/schedule", label: "Schedule", sub: "What runs by itself", accent: "lime", icon: IconClock },
  { href: "/library", label: "Library", sub: "Agent output docs", accent: "violet", icon: IconBook },
  { href: "/conversations", label: "Conversations", sub: "Search every chat", accent: "cyan", icon: IconSearch },
  { href: "/graph", label: "Graph", sub: "Knowledge map", accent: "magenta", icon: IconGraph },
  { href: "/arena", label: "Arena", sub: "Model battles", accent: "rose", icon: IconSwords },
  { href: "/analytics", label: "Analytics", sub: "Cost & usage", accent: "amber", icon: IconChart },
  { href: "/evals", label: "Evals", sub: "Model report cards", accent: "violet", icon: IconChecklist },
  { href: "/goals", label: "Goals", sub: "Checkbox targets", accent: "lime", icon: IconTarget },
  { href: "/journal", label: "Journal", sub: "One file per day", accent: "rose", icon: IconPencil },
  { href: "/memory", label: "Memory", sub: "Shared by all agents", accent: "violet", icon: IconBrain },
  // settings and help, kept apart from the pages you work in (the owner's choice, 2026-11-28)
  { href: "/connections", label: "Connections", sub: "Sign-ins · services · plans", accent: "violet", icon: IconPlug },
  { href: "/settings", label: "Settings", sub: "Models · network · phone", accent: "cyan", icon: IconGear },
  { href: "/appearance", label: "Appearance", sub: "Look · type · layout", accent: "magenta", icon: IconPalette },
  { href: "/modules", label: "Modules", sub: "Switch features on or off", accent: "cyan", icon: IconToggles },
  { href: "/guide", label: "Guide", sub: "Searchable manual", accent: "magenta", icon: IconHelp },
];
/** A page's own icon, for its header (rule 329). */
export function PageIcon({ path }: { path: string }) {
  const Icon = PAGES.find((p) => p.href === path)?.icon ?? (path.startsWith("/agent/") ? IconAgent : IconSpark);
  return <Icon />;
}
const pagesOf = (hrefs: string[]) => hrefs.map((h) => PAGES.find((p) => p.href === h)).filter((p): p is NavItem => Boolean(p));

/** The menu's groups, for Appearance → Menu (labels and links only; agents added in Settings join "agents"). */
export const NAV_GROUPS: { id: string; label: string; items: { href: string; label: string; sub: string }[] }[] = MENU_GROUPS.map((g) => ({
  id: g.id,
  label: g.label,
  items: pagesOf(g.hrefs).map(({ href, label, sub }) => ({ href, label, sub })),
}));
/** Pages that are made of the shared notes: without them they have nothing to show. */
const NEEDS_NOTES = new Set(["/goals", "/journal", "/memory", "/library", "/graph", "/builds", "/studio", "/content", "/import", "/conversations"]);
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
  const install = useInstall();
  const { look } = useLook();
  const menu = useMemo(() => menuNow(look.menu), [look.menu]);
  const counts = useWaiting();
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

  /**
   * A dot says something about its page, or isn't there (rule 260): an AI that can't be used here, one that is busy, notes
   * that can't be read. Every page used to have one, green for "fine", and four working pages stood there in red because
   * nobody had told the menu about them.
   */
  const markFor = (item: NavItem): { accent: Accent; why: string } | null => {
    const { href } = item;
    if (NEEDS_NOTES.has(href)) return vaultOk ? null : { accent: "rose", why: "The shared notes can't be read on this machine" };
    const busyNow = { accent: "amber" as const, why: "Working right now" };
    const out = { accent: "rose" as const, why: "Not available on this machine" };
    if (href === "/claude") return !system ? null : !system.claudeVersion ? out : busy.claude ? busyNow : null;
    if (href === "/auto") return busy.auto ? busyNow : null;
    if (!item.avatar && !item.avatarName) return null;
    const id = href.replace("/agent/", "").replace("/", "");
    if (busy[id]) return busyNow;
    const llm = registry.llms.find((l) => l.id === id);
    if (llm) return llm.hasKey ? null : { accent: "rose", why: "It has no key on this machine yet" };
    const agent = agents.find((a) => a.id === id);
    return !agents.length || agent?.available ? null : out;
  };

  const renderItem = (item: NavItem) => {
    const active = pathname === item.href || (item.href === "/sessions" && pathname === "/session");
    const c = ACCENTS[item.accent];
    const Icon = item.icon;
    const mark = markFor(item);
    const count = menuCount(item.href, counts?.waiting);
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
            className="sb-beam absolute left-0 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-full"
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
            className="sb-label block truncate text-sm font-semibold tracking-wide"
            style={{ color: active ? c.base : "var(--color-ink)" }}
          >
            {item.label}
          </span>
          <span className="sb-sub block truncate text-[10px] text-ink-faint">{item.sub}</span>
        </span>
        {count > 0 ? (
          <span className="sb-count" title={`${count} waiting on you`}>
            {countSay(count)}
          </span>
        ) : (
          mark && (
            <span className="sb-orb flex" title={mark.why}>
              <StatusOrb accent={mark.accent} pulsing={mark.accent === "amber"} size={7} />
            </span>
          )
        )}
      </Link>
    );
  };

  const current = [...PAGES, ...dynamicNav].find((i) => i.href === pathname);
  // the owner's order, names and hidden items (Appearance → Menu); Appearance itself always stays
  const visibleMenu = menu ? { ...menu, hidden: (menu.hidden ?? []).filter((h) => !NAV_ALWAYS.includes(h)) } : undefined;
  const groupIds = MENU_GROUPS.map((g) => g.id);
  const groupItems: Record<string, NavItem[]> = Object.fromEntries(MENU_GROUPS.map((g) => [g.id, g.id === "agents" ? [...pagesOf(g.hrefs), ...dynamicNav] : pagesOf(g.hrefs)]));
  const groupLabel: Record<string, string> = Object.fromEntries(MENU_GROUPS.map((g) => [g.id, g.label]));
  // how many pages the short menu leaves out, of those this menu would otherwise list (modules off and the owner's own hidden items don't count)
  const hiddenCount = leftOut(
    groupIds.flatMap((gid) => arrangeGroup(gid, groupItems[gid], visibleMenu).filter((it) => !moduleHidden.has(it.href)).map((it) => it.href)),
    pathname,
  );
  const items = (
    <>
      <Link href={guest ? WORK_HOME : "/"} className="sb-brand items-center gap-2.5 px-2 pb-2 pt-1">
        <Emblem size={40} />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-bold leading-tight text-ink">{brandName}</span>
          <span className="block truncate text-[11px] font-semibold leading-tight text-ink-dim">{APP_SUBTITLE}</span>
          <span className="block truncate text-[10px] leading-tight text-ink-faint">{system?.hostname ?? ""}</span>
        </span>
      </Link>
      {!guest && <NetworkSwitcher />}
      {arrangeGroups(groupIds, menu).map((gid, gi) => {
        // pages of a module that is switched off leave the menu (rule 53)
        const allowed = arrangeGroup(gid, groupItems[gid], visibleMenu).filter((it) => !moduleHidden.has(it.href) && pageShown(me?.role, it.href));
        const shownItems = allowed.filter((it) => menuLists(it.href, showAll, pathname));
        // an assistant's menu reads in the order of the work: Projects, Workbench, Inbox, …
        const list = guest ? [...shownItems].sort((x, y) => WORK_PAGES.indexOf(x.href) - WORK_PAGES.indexOf(y.href)) : shownItems;
        if (!list.length && (gid !== "agents" || guest || !showAll)) return null;
        return (
          <div key={gid} className="contents" data-hue={gid}>
            <span className={`sb-section panel-title px-2 pb-2 ${gi === 0 ? "pt-1" : "pt-4"}`}>{guest ? (gid === "setup" ? "Help" : groupLabel[gid]) : menu?.groupLabels?.[gid] || groupLabel[gid]}</span>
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
      {install && (
        <button
          type="button"
          onClick={() => void install()}
          title="Add Daedalus to this device as an app of its own: its own window and icon, and notifications"
          className="sb-add flex min-h-9 items-center gap-2 rounded-xl px-3 py-1.5 text-left text-[11px] font-medium text-ink-faint transition-colors hover:bg-white/[0.04] hover:text-ink"
        >
          <IconPlus width={13} height={13} /> <span className="sb-add-label">Install app</span>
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
        className="menu-bar panel flex items-center gap-3 px-4 py-3 text-left md:hidden"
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
