"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { OPEN_PART } from "@/components/ui/FoldPanel";
import { isPart, longEnough, partAt, partsOf, sameParts, type Part } from "@/lib/pageJumpRules";

/**
 * "On this page" (rule 260): a long page's panels, read from the page itself (every Panel with a title has an address), so a
 * new panel is listed without being named here. A list beside the page where there is room for one, a picker above it
 * where there isn't. A page with only a few panels, or of a couple of screens, shows nothing.
 */
const LINE = 140;
const panels = () => {
  const page = document.querySelector<HTMLElement>("main .page-content")?.clientWidth ?? 0;
  return [...document.querySelectorAll<HTMLElement>("main section.panel[id]")].filter((e) => e.offsetParent !== null && isPart(e.offsetWidth, page));
};

export default function PageJump() {
  const pathname = usePathname();
  const [parts, setParts] = useState<Part[]>([]);
  const [at, setAt] = useState(0);
  const list = useRef<Part[]>([]);
  useEffect(() => {
    list.current = [];
    setParts([]);
    setAt(0);
    const main = document.querySelector("main");
    if (!main) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const where = () => {
      if (!list.current.length) return;
      const tops = list.current.map((p) => document.getElementById(p.id)?.getBoundingClientRect().top ?? Infinity);
      const end = window.scrollY > 40 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setAt(partAt(tops, LINE, end));
    };
    const look = () => {
      timer = null;
      if (!longEnough(document.documentElement.scrollHeight, window.innerHeight, list.current.length > 0)) return;
      const now = partsOf(panels().map((e) => ({ id: e.id, title: e.querySelector("h2")?.textContent ?? "" })));
      if (!sameParts(now, list.current)) {
        list.current = now;
        setParts(now);
      }
      where();
    };
    // panels arrive as their data does, and a page redraws itself every few seconds: look once it has settled
    const soon = () => {
      timer ??= setTimeout(look, 400);
    };
    const seen = new MutationObserver(soon);
    seen.observe(main, { childList: true, subtree: true });
    window.addEventListener("scroll", where, { passive: true });
    soon();
    return () => {
      seen.disconnect();
      window.removeEventListener("scroll", where);
      if (timer) clearTimeout(timer);
    };
  }, [pathname]);

  const go = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    window.dispatchEvent(new CustomEvent(OPEN_PART, { detail: id })); // a folded part opens (rule 333)
    const calm = ["none", "reduced"].includes(document.documentElement.dataset.motion ?? "") || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    window.history.replaceState(null, "", `#${id}`);
  };
  if (!parts.length) return null;
  return (
    <aside className="page-jump" aria-label="On this page">
      <nav className="page-jump-list">
        <p className="page-jump-title">On this page</p>
        {parts.map((p, i) => (
          <a
            key={p.id}
            href={`#${p.id}`}
            aria-current={i === at ? "location" : undefined}
            onClick={(e) => {
              e.preventDefault();
              go(p.id);
            }}
          >
            {p.label}
          </a>
        ))}
      </nav>
      <label className="page-jump-pick">
        <span>On this page</span>
        <select value={parts[at]?.id ?? ""} onChange={(e) => go(e.target.value)}>
          {parts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
    </aside>
  );
}
