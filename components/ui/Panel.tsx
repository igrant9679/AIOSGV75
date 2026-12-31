"use client";

import { motion } from "framer-motion";
import { useEffect, useRef, type ReactNode } from "react";
import { panelId } from "@/lib/settingsIndex";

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
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const id = title ? panelId(title) || undefined : undefined;
  const ref = useScrollTo(id);
  return (
    <motion.section
      ref={ref}
      id={id}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] }}
      className={`panel glow-panel relative scroll-mt-20 overflow-hidden ${className}`}
    >
      {(title || right) && (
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
      {children}
    </motion.section>
  );
}
