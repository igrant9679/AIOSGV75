"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ACCENTS, type Accent } from "@/lib/accents";
import { FIND_PAGES, answerOf, knownItems, type PageItem } from "@/lib/quickFindItems";
import { isQuestion, quickFind, readItems, worthAsking, type FindIndex, type FindItem } from "@/lib/quickFindRules";
import { pageShown } from "@/lib/peopleRules";
import Markdown from "./Markdown";
import { openHelp } from "./HelpDrawer";
import { useMission } from "./store";
import { brandText, useProductName } from "./useNetSettings";
import { useMe } from "./hub/PeoplePanel";

/**
 * The quick search (⌘K / Ctrl+K, the box in the top bar, the magnifier on a phone; rule 296): a page, a setting, how
 * something is done, a conversation or a project, from the words someone would use. An answer opens in place, with a button
 * to where it is done. When nothing fits, the same words go to Help or the Hub. Ranking: lib/quickFindRules.ts; what is
 * known by heart: lib/quickFindItems.ts; conversations and projects: GET /api/find. Rendered globally from Shell.
 */
const KIND: Record<FindItem["kind"], { say: string; accent: Accent }> = {
  page: { say: "Page", accent: "violet" },
  setting: { say: "Setting", accent: "cyan" },
  how: { say: "Answer", accent: "lime" },
  project: { say: "Project", accent: "magenta" },
  session: { say: "Conversation", accent: "amber" },
  agent: { say: "Chat", accent: "violet" },
};
const RECENT = "mc-find-recent";
/** before anything is typed: what was opened from here last, then the pages of every day */
const EVERYDAY = ["/inbox", "/sessions", "/work", "/projects", "/mail", "/fleet", "/settings"];

interface Named {
  q: string;
  sessions: FindItem[];
  projects: FindItem[];
}
const NONE: Named = { q: "", sessions: [], projects: [] };

const readRecent = (): FindItem[] => {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT) ?? "[]") as FindItem[];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.id === "string" && typeof x.label === "string" && typeof x.href === "string" && x.href.startsWith("/") && x.kind in KIND).slice(0, 5) : [];
  } catch {
    return [];
  }
};

export default function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const { registry, agents } = useMission();
  const me = useMe();
  const product = useProductName();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [shownAnswer, setShownAnswer] = useState<string | null>(null);
  const [named, setNamed] = useState<Named>(NONE);
  const [recent, setRecent] = useState<FindItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const owner = !me || me.role === "owner";

  // read the first time it is opened: 350 items, a few milliseconds
  const known = useMemo<FindIndex | null>(() => {
    if (!open) return null;
    const all: FindItem[] = [
      { id: "chat:claude", kind: "agent", label: "Claude", hint: "chat · operator", href: "/claude" },
      { id: "chat:auto", kind: "agent", label: "Auto", hint: "chat · smart router", href: "/auto" },
      ...agents.map((a) => ({ id: `chat:${a.id}`, kind: "agent" as const, label: a.name, hint: `chat · ${a.tagline.slice(0, 30)}`, href: `/${a.id}` })),
      ...registry.llms.map((l) => ({ id: `chat:${l.id}`, kind: "agent" as const, label: l.name, hint: `chat · ${l.model}`, href: `/agent/${l.id}` })),
      ...registry.commandAgents.map((c) => ({ id: `chat:${c.id}`, kind: "agent" as const, label: c.name, hint: `chat · ${c.tagline.slice(0, 30)}`, href: `/agent/${c.id}` })),
    ];
    const chats = all.filter((c, i) => all.findIndex((x) => x.href === c.href) === i);
    // a member or viewer is offered their own pages only (rule 84)
    return readItems([...knownItems(), ...chats].filter((c) => !c.href || pageShown(me?.role, c.href)));
  }, [open, agents, registry, me?.role]);

  // conversations and projects, by name: asked once the typing pauses
  useEffect(() => {
    const q = query.trim();
    if (!open || !worthAsking(q)) return setNamed(NONE);
    const stop = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/find?q=${encodeURIComponent(q)}`, { signal: stop.signal })
        .then((r) => r.json())
        .then((r: Named) => setNamed({ q, sessions: r.sessions ?? [], projects: r.projects ?? [] }))
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(t);
      stop.abort();
    };
  }, [open, query]);

  const rows = useMemo(() => {
    const q = query.trim();
    if (!known) return { list: [] as FindItem[], head: new Map<string, string>() };
    const head = new Map<string, string>();
    if (!q) {
      const seen = new Set(recent.map((r) => r.href));
      const pages = EVERYDAY.map((h) => FIND_PAGES.find((p) => p.href === h)).filter((p): p is PageItem => !!p && !seen.has(p.href) && pageShown(me?.role, p.href!));
      if (recent.length) head.set(recent[0].id, "Opened last");
      if (pages.length && recent.length) head.set(pages[0].id, "Pages");
      return { list: [...recent, ...pages], head };
    }
    const found = quickFind(known, q, 8);
    const mine = [...named.projects, ...named.sessions];
    const first = found.map((f) => f.item);
    // the name of something of the owner's, and nothing here goes by it: theirs first
    const theirs = mine.length > 0 && !isQuestion(q) && (found[0]?.score ?? 0) < 6.5;
    if (mine.length) head.set(mine[0].id, "Yours");
    if (mine.length && first.length && theirs) head.set(first[0].id, "In the app");
    return { list: theirs ? [...mine, ...first] : [...first, ...mine], head };
  }, [known, query, named, recent, me?.role]);

  const q = query.trim();
  // the same words, handed on: for a question, or when little fits
  const asks = q.length > 2 && (isQuestion(q) || q.split(/\s+/).length > 2 || rows.list.length < 3);
  const total = rows.list.length + (asks ? (owner ? 2 : 1) : 0);
  const at = Math.min(index, Math.max(0, total - 1));

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setShownAnswer(null);
    setIndex(0);
  }, []);

  const goTo = useCallback(
    (href: string, item?: FindItem) => {
      if (item) {
        const kept = [{ id: item.id, kind: item.kind, label: item.label, hint: item.hint, href }, ...readRecent().filter((r) => r.href !== href)].slice(0, 5);
        try {
          localStorage.setItem(RECENT, JSON.stringify(kept));
        } catch {
          /* private window: nothing is remembered */
        }
      }
      close();
      const [path, hash] = href.split("#");
      // a page reads "?session=…" when it is opened: the one we are on has to be opened again
      if (path.includes("?") && path.split("?")[0] === pathname) return window.location.assign(href);
      router.push(href);
      if (hash && path === pathname) setTimeout(() => window.dispatchEvent(new HashChangeEvent("hashchange")), 60);
    },
    [close, pathname, router]
  );

  const press = useCallback(
    (i: number) => {
      const item = rows.list[i];
      if (!item) {
        if (!asks) return;
        const said = q;
        if (i === rows.list.length) {
          close();
          return openHelp("ask", said);
        }
        return goTo(`/?ask=${encodeURIComponent(said)}`);
      }
      if (item.kind === "how" && shownAnswer !== item.id) return setShownAnswer(item.id);
      if (item.href) goTo(item.href, item);
      else setShownAnswer(null);
    },
    [rows.list, asks, q, shownAnswer, close, goTo]
  );

  useEffect(() => {
    const show = () => {
      setQuery("");
      setIndex(0);
      setShownAnswer(null);
      setRecent(readRecent());
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
        setOpen((o) => !o);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    // the Studio top bar's search box opens it too
    const onOpen = () => {
      show();
      setOpen(true);
    };
    window.addEventListener("mc-open-palette", onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mc-open-palette", onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  useEffect(() => {
    setIndex(0);
    setShownAnswer(null);
  }, [query]);

  // the arrows can go past what is in view
  useEffect(() => {
    listRef.current?.querySelector(`[data-row="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at, shownAnswer]);

  if (!open) return null;

  const row = (i: number, accent: Accent, label: string, hint: string, kind: string, extra?: { expanded?: boolean }) => (
    <button
      type="button"
      data-row={i}
      onClick={() => press(i)}
      onMouseMove={() => index !== i && setIndex(i)}
      aria-expanded={extra?.expanded}
      className="find-row"
      style={i === at ? { background: ACCENTS[accent].soft } : undefined}
    >
      <span className="find-dot" style={{ background: ACCENTS[accent].base }} aria-hidden />
      <span className="find-text">
        <span className="find-name">{label}</span>
        {hint && <span className="find-hint">{hint}</span>}
      </span>
      <span className="find-kind">{kind}</span>
    </button>
  );

  return (
    <div className="find-back" onClick={close} role="dialog" aria-modal="true" aria-label="Find anything, or ask how">
      <div className="panel find-box" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex(Math.min(total - 1, at + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex(Math.max(0, at - 1));
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                press(at);
              }
            }}
            placeholder="Find anything, or ask how…"
            aria-label="Find a page, a setting, a conversation, or ask how something is done"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            className="w-full bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-faint"
          />
          <button type="button" onClick={close} className="shrink-0 cursor-pointer rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-faint hover:text-ink" aria-label="Close the search">
            Esc
          </button>
        </div>
        <div className="find-list" ref={listRef}>
          {q !== "" && rows.list.length === 0 && <p className="px-3 py-3 text-[13px] text-ink-dim">Nothing here goes by those words. Ask with them instead:</p>}
          {rows.list.map((item, i) => {
            const isOpen = shownAnswer === item.id;
            const answer = isOpen ? answerOf(item.id) : undefined;
            return (
              <div key={item.id}>
                {rows.head.has(item.id) && <p className="find-head">{rows.head.get(item.id)}</p>}
                {row(i, KIND[item.kind].accent, brandText(item.label, product), item.hint, KIND[item.kind].say, item.kind === "how" ? { expanded: isOpen } : undefined)}
                {answer && (
                  <div className="find-answer">
                    <Markdown>{brandText(answer, product)}</Markdown>
                    {item.href && (
                      <button type="button" onClick={() => goTo(item.href!, item)} className="find-go">
                        {item.hint ? `Open ${item.hint}` : "Open it"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {asks && (
            <>
              <p className="find-head">Ask with these words</p>
              {row(rows.list.length, "lime", "Ask Help how it works", "answers from the manual, in a few seconds", "Help")}
              {owner && row(rows.list.length + 1, "violet", "Ask the Hub", "about your machines, work and past conversations", "Hub")}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
