"use client";

import { useEffect, useState } from "react";
import type { Thread } from "@/lib/sessionThread";
import { ofNet } from "@/lib/pageNet";

/**
 * Pictures in a session's thread (rule 77): the screenshots Claude took, the images it read and the ones you
 * pasted, shown where they happened. Each is fetched from the session file when it scrolls into view
 * (/api/hub/session-image), on this machine or over the LAN.
 */

/** Where a session's pictures are read from; null when they can't be (another machine that isn't on the LAN). */
export function imageBase(key: string, host?: string): string {
  return ofNet(`/api/hub/session-image?key=${encodeURIComponent(key)}${host ? `&host=${encodeURIComponent(host)}` : ""}`);
}

function Lightbox({ src, caption, onClose }: { src: string; caption?: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-2 bg-black/80 p-4" onClick={onClose} role="dialog" aria-label="Picture">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={caption ?? "Picture from the session"} className="max-h-[88vh] max-w-full rounded-lg object-contain shadow-2xl" />
      <p className="max-w-full truncate font-mono text-[11px] text-white/80">
        {caption ? `${caption} · ` : ""}click anywhere or press Esc to close ·{" "}
        <a href={src} target="_blank" rel="noreferrer" className="underline" onClick={(e) => e.stopPropagation()}>
          open in a tab
        </a>
      </p>
    </div>
  );
}

/** Thumbnails of one entry's pictures; click one to see it full size. `small`, `more`: those of a closed row of steps (rule 343). */
export function ThreadImages({ refs, base, caption, small, more }: { refs: string[]; base?: string | null; caption?: string; small?: boolean; more?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!refs.length) return null;
  if (!base) {
    return (
      <p className="font-mono text-[10px] text-ink-faint" title="Pictures are read from the machine that owns the session, over your home network.">
        {refs.length} picture{refs.length > 1 ? "s" : ""} (shown when that machine is reachable on your home network)
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {refs.map((r) => {
        const src = `${base}&ref=${r}`;
        return (
          <button key={r} type="button" onClick={() => setOpen(src)} title="Click to enlarge" className="cursor-zoom-in overflow-hidden rounded-lg border border-line bg-black/[0.08]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={caption ?? "Picture from the session"} loading="lazy" className={small ? "block h-20 w-28 object-cover object-top" : "block max-h-44 max-w-[min(320px,100%)] object-contain"} />
          </button>
        );
      })}
      {more && <span className="self-end text-[11px] text-ink-faint">{more}</span>}
      {open && <Lightbox src={open} caption={caption} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The newest picture in a thread and what produced it. */
export function latestImage(thread: Thread | null): { ref: string; ts: number; what: string } | null {
  if (!thread) return null;
  for (let i = thread.entries.length - 1; i >= 0; i--) {
    const e = thread.entries[i];
    if ((e.kind === "tool" || e.kind === "user") && e.images?.length) return { ref: e.images[e.images.length - 1], ts: e.ts, what: e.kind === "tool" ? e.summary : "You attached it" };
  }
  return null;
}

/**
 * "What Claude is looking at": the newest picture of a session that is working, kept at the top of its thread and
 * replaced as new ones arrive (the thread refreshes every few seconds while it is live).
 */
export function LatestImageStrip({ thread, base, when }: { thread: Thread | null; base?: string | null; when: (ts: number) => string }) {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const last = latestImage(thread);
  if (!last || !base) return null;
  const src = `${base}&ref=${last.ref}`;
  if (hidden) {
    return (
      <button type="button" onClick={() => setHidden(false)} className="self-start font-mono text-[10px] text-ink-faint underline">
        Show what it is looking at
      </button>
    );
  }
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-black/[0.04] p-2">
      <button type="button" onClick={() => setOpen(true)} title="Click to enlarge" className="shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="The newest picture in this session" className="block max-h-40 max-w-[300px] object-contain" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="panel-title">What it is looking at</p>
        <p className="truncate font-mono text-[10.5px] text-ink-dim" title={last.what}>
          {last.what}
        </p>
        <p className="font-mono text-[10px] text-ink-faint">
          {when(last.ts)} · the newest picture in this session; it changes as new ones arrive ·{" "}
          <button type="button" onClick={() => setHidden(true)} className="underline">
            hide
          </button>
        </p>
      </div>
      {open && <Lightbox src={src} caption={last.what} onClose={() => setOpen(false)} />}
    </div>
  );
}
