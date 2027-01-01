"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sessionHref } from "@/lib/sessionAddress";
import { ACCENTS } from "@/lib/accents";
import type { PermissionRequest } from "@/lib/permissions";
import { foldedSaid, inTurn, leftSaid, onThisClock, PROMPTS_WIDE, standing } from "@/lib/promptCardRules";
import { useMe } from "./PeoplePanel";
import { usePromptsOnPage, useSettled } from "./promptsOnPage";

const ASIDE = "mc-prompts-aside";
const readAside = (): string[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(ASIDE) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const keepAside = (ids: string[]) => {
  try {
    sessionStorage.setItem(ASIDE, JSON.stringify(ids.slice(-50)));
  } catch {}
};

/**
 * Permission prompts waiting on any machine (lib/permissions.ts), shown on every page:
 * Allow / Always allow / Deny. Mounted once in the app shell. Rule 312: one at a time on a phone, and "Not now" folds them
 * into a line that stays. One that has a card on the page (the Inbox lists them) doesn't float too.
 */
export default function PermissionPrompts() {
  const [items, setItems] = useState<PermissionRequest[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [aside, setAside] = useState<string[]>([]);
  const [opened, setOpened] = useState(false);
  const [, tick] = useState(0);
  const onPage = usePromptsOnPage();
  const me = useMe();
  const notified = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/hub/permissions", { cache: "no-store" });
      if (!r.ok) return;
      const b = (await r.json()) as { items?: PermissionRequest[] };
      const list = onThisClock(b.items ?? [], Date.now());
      setItems(list);
      // browser notification for new ones (if this computer allows notifications)
      if (typeof Notification !== "undefined" && Notification.permission === "granted" && localStorage.getItem("mc-browser-alerts") === "on") {
        for (const p of list) {
          if (notified.current.has(p.id)) continue;
          notified.current.add(p.id);
          const n = new Notification(`Permission needed · ${p.hostLabel}`, { body: p.summary, tag: `perm-${p.id}`, requireInteraction: true });
          n.onclick = () => window.focus();
        }
      } else list.forEach((p) => notified.current.add(p.id));
    } catch {
      /* next tick */
    }
  }, []);

  useEffect(() => setAside(readAside()), []);
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
      tick((n) => n + 1);
    }, 2_500);
    return () => clearInterval(t);
  }, [load]);

  const decide = async (p: PermissionRequest, behavior: "allow" | "deny", always = false) => {
    setBusy(p.id);
    try {
      const r = await fetch("/api/hub/permissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decide", host: p.host, id: p.id, behavior, always }),
      });
      const b = (await r.json()) as { error?: string };
      if (!r.ok) setErr((e) => ({ ...e, [p.id]: b.error ?? `HTTP ${r.status}` }));
      else setItems((list) => list.filter((x) => x.id !== p.id));
    } catch (e) {
      setErr((x) => ({ ...x, [p.id]: (e as Error).message }));
    } finally {
      setBusy(null);
      void load();
    }
  };

  const now = Date.now();
  const waiting = inTurn(items.filter((p) => !onPage.includes(`perm:${p.host}:${p.id}`)));
  const { cards, folded } = standing(waiting, aside, opened);
  // the cards move up when one is answered or another arrives: a tap meant for the one before must not reach the next
  const settled = useSettled(cards.map((p) => p.id).join(" "));

  const notNow = () => {
    const ids = [...new Set([...aside, ...cards.map((p) => p.id)])];
    setAside(ids);
    keepAside(ids);
    setOpened(false);
  };

  if (!waiting.length) return null;
  return (
    <div className="prompt-cards above-phone-tabs pointer-events-none fixed inset-x-3 bottom-3 z-[60] flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-[26rem]" role="region" aria-label="Permission prompts">
      {folded.length > 0 && (
        <button
          type="button"
          onClick={() => setOpened(true)}
          className="pointer-events-auto flex min-h-[40px] cursor-pointer items-center gap-2 self-end rounded-full border bg-panel px-4 text-[12px] font-semibold text-ink shadow-xl"
          style={{ borderColor: ACCENTS.amber.base }}
        >
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: ACCENTS.amber.base }} />
          {foldedSaid(folded, now)}
        </button>
      )}
      {cards.slice(0, PROMPTS_WIDE).map((p, i) => {
        const off = busy === p.id || !settled;
        const where = p.cwd.split(/[\\/]/).filter(Boolean).pop() ?? p.cwd;
        return (
          <div key={p.id} className={`pointer-events-auto rounded-2xl border bg-panel p-3 shadow-xl ${i ? "prompt-roomy" : ""}`} style={{ borderColor: ACCENTS.amber.base }}>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full" style={{ background: ACCENTS.amber.base }} />
              <p className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink">Claude wants permission · {p.hostLabel}</p>
              <span className="font-mono text-[10px] text-ink-faint" title="After this it goes back to the terminal (or is denied for a run with nobody at a terminal)">
                {leftSaid(p.expiresAt, now)}
              </span>
            </div>
            {p.session && <p className="mt-0.5 truncate text-[11px] text-ink-dim">“{p.session}”</p>}
            <p className="mt-0.5 truncate font-mono text-[10px] text-ink-faint">
              {where}
              {p.headless ? " · a run started from the app" : " · terminal session"}
            </p>
            <p className="mt-2 break-words rounded-lg bg-white/[0.04] px-2 py-1.5 font-mono text-[11px] text-ink">{p.summary}</p>
            <button type="button" onClick={() => setOpen((o) => ({ ...o, [p.id]: !o[p.id] }))} className="mt-1 cursor-pointer font-mono text-[10px] text-ink-faint underline">
              {open[p.id] ? "hide details" : `details (${p.toolName})`}
            </button>
            {open[p.id] && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-black/[0.06] p-2 font-mono text-[10px] text-ink-dim [overflow-wrap:anywhere]">{p.full ?? p.input}</pre>}
            {err[p.id] && <p className="mt-1 text-[11px]" style={{ color: ACCENTS.rose.base }}>{err[p.id]}</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={off}
                onClick={() => decide(p, "allow")}
                className="h-11 flex-1 sm:h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold text-white disabled:opacity-40"
                style={{ background: ACCENTS.lime.base }}
              >
                Allow
              </button>
              {p.suggestions && (!me || me.role === "owner") && (
                <button
                  type="button"
                  disabled={off}
                  onClick={() => decide(p, "allow", true)}
                  title="Allow, and add Claude Code's suggested rule so it doesn't ask again for this"
                  className="h-11 cursor-pointer rounded-lg border border-line px-3 text-xs text-ink-dim sm:h-8 hover:bg-white/[0.06] disabled:opacity-40"
                >
                  Always allow
                </button>
              )}
              <button
                type="button"
                disabled={off}
                onClick={() => decide(p, "deny")}
                className="h-11 cursor-pointer sm:h-8 rounded-lg border px-3 text-xs disabled:opacity-40"
                style={{ borderColor: ACCENTS.rose.base, color: ACCENTS.rose.base }}
              >
                Deny
              </button>
              <a href={sessionHref(p.key)} className="flex h-11 items-center px-1 font-mono text-[10px] text-ink-faint underline sm:h-8">
                session
              </a>
              {i === 0 && (
                <button type="button" onClick={notNow} title="Fold this away; it stays in the Inbox until its time is up" className="h-11 cursor-pointer px-1 font-mono text-[10px] text-ink-faint underline sm:h-8">
                  not now
                </button>
              )}
            </div>
          </div>
        );
      })}
      {cards.length > 1 && (
        <p className={`self-end rounded-full bg-panel px-2 py-0.5 font-mono text-[10px] text-ink-faint ${cards.length > PROMPTS_WIDE ? "" : "prompt-tight"}`}>
          <span className="prompt-tight">+ {cards.length - 1} more after this</span>
          <span className="prompt-roomy">+ {cards.length - PROMPTS_WIDE} more waiting</span>
        </p>
      )}
    </div>
  );
}
