"use client";

import { motion } from "framer-motion";
import { useContext, useEffect, useRef, type ReactNode } from "react";
import { panelId } from "@/lib/settingsIndex";
import type { Says } from "@/lib/fleetSaysRules";
import { InFolds, useFold } from "./folds";

/** Opened by a link to this panel (/fleet#versions): scroll to it, again while the panels above still load. */
export function useScrollTo(id: string | undefined) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!id) return;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const stop = () => {
      timers.forEach(clearTimeout);
      timers = [];
    };
    const go = () => {
      if (window.location.hash !== `#${id}`) return;
      stop();
      timers = [60, 700, 1800, 3500].map((ms) => setTimeout(() => ref.current?.scrollIntoView({ block: "start" }), ms));
    };
    go();
    const events = ["wheel", "touchstart", "keydown", "mousedown"] as const; // the person takes over
    events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    window.addEventListener("hashchange", go);
    return () => {
      stop();
      events.forEach((e) => window.removeEventListener(e, stop));
      window.removeEventListener("hashchange", go);
    };
  }, [id]);
  return ref;
}

export default function Panel({
  title,
  right,
  children,
  className = "",
  delay = 0,
  says,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  delay?: number;
  /** rule 349: how this part stands, in one line, for where it is folded (InFolds); amber when it needs the owner */
  says?: Says;
}) {
  const id = title ? panelId(title) || undefined : undefined;
  const ref = useScrollTo(id);
  const folds = useContext(InFolds) && Boolean(title);
  const [open, setOpen] = useFold(folds ? id : undefined);
  return (
    <motion.section
      ref={ref}
      id={id}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] }}
      className={`panel glow-panel relative scroll-mt-20 overflow-hidden ${className}`}
      data-fold={folds ? (open ? "open" : "closed") : undefined}
    >
      {folds && (
        <header className={`relative flex items-center gap-3 px-4 py-3 ${open ? "border-b border-line" : "min-h-[60px]"}`}>
          <span className="min-w-0 flex-1">
            <h2 className="panel-title">
              {/* the whole line can be pressed; the name alone is what "On this page" lists */}
              <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="cursor-pointer text-left after:absolute after:inset-0">
                {title!.split(" · ")[0]}
              </button>
            </h2>
            {!open && says?.text && (
              <span className="flex items-baseline gap-1.5 text-[12px] leading-[1.45] text-ink-faint" style={says.bad ? { color: "var(--ac-amber)" } : undefined}>
                {says.bad && <i aria-hidden className="h-1.5 w-1.5 shrink-0 -translate-y-px rounded-full" style={{ background: "var(--ac-amber)" }} />}
                <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{says.text}</span>
              </span>
            )}
          </span>
          <span aria-hidden className={`shrink-0 text-[15px] text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>›</span>
        </header>
      )}
      {folds && open && right && <div className="flex flex-wrap items-center gap-2 px-4 pt-3">{right}</div>}
      {!folds && (title || right) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          {title ? (
            <h2 className="panel-title flex items-center gap-2">
              <span
                aria-hidden
                className="h-3 w-[3px] shrink-0 rounded-full"
                style={{ background: "var(--page-accent, var(--ac-cyan))" }}
              />
              {title}
            </h2>
          ) : (
            <span />
          )}
          {right}
        </header>
      )}
      {folds ? open && <InFolds.Provider value={false}>{children}</InFolds.Provider> : children}
    </motion.section>
  );
}
