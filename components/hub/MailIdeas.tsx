"use client";

import { useState, type ReactNode } from "react";
import { hueOf, type Glyph as G } from "@/lib/glyphRules";
import { addressOf } from "@/lib/mailRules";
import { looksSecurity, type MailRule } from "@/lib/mailFilterRules";
import type { HabitMail } from "@/lib/mailHabitRules";
import { nameOf, shown, type Chip, type FolderIdea, type Sender, type WordIdea } from "@/lib/mailIdeaRules";
import { IconCheck, IconFolder, IconInbox, IconPlus, IconTrash } from "../icons";
import Glyph, { GlyphOf } from "../ui/Glyph";

/**
 * Rule 328: the parts of the rule form that suggest: who it is about, rules to start from, chips under each field, folders
 * to choose or to make, and what the rule would take. Everything here only fills the form; saving stays the owner's press.
 */
const emails = (n: number) => `${n.toLocaleString("en-US")} email${n === 1 ? "" : "s"}`;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** the initials on a sender's tile: "Nina Otten" gives NO */
export function initials(who: string): string {
  const w = who.replace(/@.*$/, "").split(/[\s._-]+/).filter((x) => /^[\p{L}\p{N}]/u.test(x));
  return ((w[0]?.[0] ?? "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
}
export function Face({ who, size = "md" }: { who: string; size?: "sm" | "md" | "lg" }) {
  return (
    <span aria-hidden className={`mail-face mail-face-${size}`} data-tint={hueOf(who)}>
      {initials(who)}
    </span>
  );
}

// ─── who it is about ───

const PLACES: { id: string; label: string; fits: (place: string) => boolean }[] = [
  { id: "inbox", label: "in the inbox", fits: (p) => p === "inbox" },
  { id: "folders", label: "in your folders", fits: (p) => !["inbox", "trash", "archive", "elsewhere"].includes(p) },
  { id: "trash", label: "in Trash", fits: (p) => p === "trash" },
  { id: "archive", label: "archived or elsewhere", fits: (p) => p === "archive" || p === "elsewhere" },
];

export function SenderStrip({ s, looking, known, months, about }: { s: Sender; looking: boolean; /** their mail was counted: none found is an answer then */ known: boolean; months: number; about?: string | null }) {
  const n = s.theirs.length;
  const opened = s.theirs.filter((m) => m.read).length;
  const parts = PLACES.map((p) => ({ ...p, n: s.theirs.filter((m) => p.fits(m.place)).length })).filter((p) => p.n);
  const under = [s.person && s.company ? s.company : "", s.addr && s.addr !== s.who ? s.addr : s.domain && !s.addr ? `everyone @${s.domain}` : ""].filter(Boolean).join(" · ");
  return (
    <div className="idea-who">
      <Face who={s.who} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold text-ink">{s.who}</p>
        {under && <p className="truncate text-[12px] text-ink-faint">{under}</p>}
        {about && <p className="truncate text-[12px] text-ink-dim" title={about}>{`Made from “${about}”`}</p>}
      </div>
      <div className="idea-who-facts">
        {looking ? (
          <p className="text-[12px] text-ink-faint">Looking at their emails…</p>
        ) : !n ? (
          known && <p className="text-[12px] text-ink-faint">{`No email from them in the last ${months} months`}</p>
        ) : (
          <>
            <p className="text-[12px] text-ink-dim">
              <b className="text-ink">{emails(n)}</b>{` in ${months} months · you opened ${opened === n ? "all of them" : opened ? opened.toLocaleString("en-US") : "none"}${s.wrote ? " · you write with them" : ""}`}
            </p>
            {parts.length > 0 && (
              <>
                <div className="idea-bar" role="img" aria-label={parts.map((p) => `${p.n} ${p.label}`).join(", ")}>
                  {parts.map((p) => (
                    <span key={p.id} data-place={p.id} style={{ flexGrow: p.n }} title={`${emails(p.n)} ${p.label}`} />
                  ))}
                </div>
                <p className="idea-bar-key">
                  {parts.map((p) => (
                    <span key={p.id}>
                      <i data-place={p.id} />
                      {`${p.n} ${p.label}`}
                    </span>
                  ))}
                </p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── rules to start from ───

export interface Card { id: string; title: string; why: string; rule: Pick<MailRule, "action" | "folder" | "tell">; count?: string; isNew?: boolean; byClaude?: boolean }
const pictureOf = (c: Card): G => (c.rule.action === "trash" ? { icon: "alert", hue: "slate" } : c.rule.action === "leave" ? { icon: "megaphone", hue: "blue" } : c.byClaude ? { icon: "spark", hue: "pink" } : c.id === "join" ? { icon: "list", hue: "indigo" } : c.id === "company" ? { icon: "people", hue: "blue" } : c.id === "kind" || c.id === "subject" ? { icon: "article", hue: "cyan" } : { icon: "folder", hue: "violet" });

export function IdeaCards({ cards, pressed, pick, more }: { cards: Card[]; pressed: (id: string) => boolean; pick: (id: string) => void; more?: ReactNode }) {
  if (!cards.length && !more) return null;
  return (
    <div className="idea-cards">
      {cards.map((c) => (
        <button key={c.id} type="button" className="idea-card" aria-pressed={pressed(c.id)} onClick={() => pick(c.id)}>
          <Glyph of={pictureOf(c)} />
          <span className="min-w-0 flex-1">
            <span className="idea-card-title">{c.title}</span>
            <span className="idea-card-why">
              {c.why}
              {c.isNew && <em className="idea-new">new folder</em>}
            </span>
          </span>
          {pressed(c.id) ? <IconCheck width={16} height={16} className="idea-card-on" /> : c.count ? <span className="idea-count">{c.count}</span> : null}
        </button>
      ))}
      {more}
    </div>
  );
}

// ─── in the owner's own words ───

export function OwnWords({ ask, fill, disabled }: { ask: (words: string) => Promise<{ ideas: WordIdea[]; say: string }>; fill: (i: WordIdea) => void; disabled?: boolean }) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [got, setGot] = useState<{ ideas: WordIdea[]; say: string } | null>(null);
  const [on, setOn] = useState(-1);
  const go = async () => {
    if (!words.trim() || busy) return;
    setBusy(true);
    setGot(null);
    try {
      const g = await ask(words.trim());
      setGot(g);
      setOn(g.ideas.length ? 0 : -1);
      // one answer: it goes into the form at once; there is nothing to choose
      if (g.ideas.length) fill(g.ideas[0]);
    } catch (e) {
      setGot({ ideas: [], say: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="idea-words">
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className="text-[13px] font-medium text-ink">Or say it in your own words</span>
        <span className="idea-words-row">
          <input
            value={words}
            disabled={disabled}
            maxLength={500}
            placeholder="e.g. put invoices from the garden shop in a folder of their own"
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void go())}
          />
          <button type="button" disabled={disabled || busy || !words.trim()} onClick={() => void go()}>
            {busy ? "Writing…" : "Write the rule"}
          </button>
        </span>
      </label>
      {busy && <p className="text-[12px] text-ink-faint">Claude is writing it from your words and your folders…</p>}
      {got?.say && <p className="text-[12px] text-ink-dim">{got.say}</p>}
      {got && got.ideas.length > 0 && (
        <>
          <IdeaCards
            cards={got.ideas.map((i, n) => ({ id: String(n), title: i.title, why: i.rule.action === "file" ? `to ${shown(i.rule.folder ?? "")}` : i.why, rule: i.rule, isNew: i.isNew, byClaude: true }))}
            pressed={(id) => Number(id) === on}
            pick={(id) => (setOn(Number(id)), fill(got.ideas[Number(id)]))}
          />
          <p className="text-[12px] text-ink-faint">{got.ideas.length > 1 ? "The first one stands in the form below. Press another to use that instead; nothing is saved yet." : "It stands in the form below. Look it over; nothing is saved yet."}</p>
        </>
      )}
    </div>
  );
}

// ─── under a field ───

export function Chips({ list, pick, label }: { list: Chip[]; pick: (c: Chip) => void; label: string }) {
  if (!list.length) return null;
  return (
    <div className="idea-chips" role="group" aria-label={label}>
      {list.map((c) => (
        <button key={c.value} type="button" title={`Add ${c.value}`} onClick={() => pick(c)}>
          <IconPlus width={11} height={11} />
          <span className="truncate">{c.label}</span>
          {c.count > 0 && <em>{c.count}</em>}
        </button>
      ))}
    </div>
  );
}

// ─── folders ───

export function FolderTiles({ list, value, pick, looking }: { list: FolderIdea[]; value: string; pick: (path: string) => void; looking: boolean }) {
  if (!list.length) return looking ? <div className="idea-folders" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className="idea-folder idea-wait" />)}</div> : null;
  const on = value.trim().toLowerCase();
  const group = (title: string, l: FolderIdea[]) =>
    l.length > 0 && (
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="text-[12px] text-ink-faint">{title}</p>
        <div className="idea-folders">
          {l.map((f) => {
            const cut = shown(f.path).lastIndexOf(" / ");
            const chosen = f.path.toLowerCase() === on;
            return (
              <button key={f.path} type="button" className="idea-folder" data-new={f.isNew ? "" : undefined} aria-pressed={chosen} onClick={() => pick(f.path)} title={f.path}>
                <span className="idea-folder-pic" aria-hidden>
                  <IconFolder width={20} height={20} />
                  {f.isNew && <IconPlus width={11} height={11} className="idea-folder-plus" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="idea-folder-name">{cut > 0 ? shown(f.path).slice(cut + 3) : shown(f.path)}</span>
                  <span className="idea-folder-why">{`${cut > 0 ? `in ${shown(f.path).slice(0, cut)} · ` : f.path.startsWith("Inbox/") ? (f.isNew ? "in the Inbox · " : "") : "beside the Inbox · "}${f.why}`}</span>
                </span>
                {chosen && <IconCheck width={16} height={16} className="idea-card-on" />}
              </button>
            );
          })}
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-2.5">
      {group("Folders you have", list.filter((f) => !f.isNew))}
      {group("Make a new one", list.filter((f) => f.isNew))}
    </div>
  );
}

// ─── what it would do ───

export interface Fit { took: HabitMail[]; of: number; days: number; before: { mail: HabitMail; rule: string }[]; partial?: boolean }

export function RulePicture({ from, to, action, isNew }: { from: string; to: string; action: MailRule["action"]; isNew?: boolean }) {
  const End = action === "trash" ? IconTrash : action === "leave" ? IconInbox : IconFolder;
  return (
    <div className="idea-pic" aria-hidden>
      <span className="idea-pic-end">
        <Face who={from || "?"} />
        <span className="truncate">{from || "which emails?"}</span>
      </span>
      <svg viewBox="0 0 80 24" className="idea-pic-line" preserveAspectRatio="none">
        <path d="M2 12H78" />
      </svg>
      <span className="idea-pic-end">
        <GlyphOf hue={action === "trash" ? "slate" : action === "leave" ? "blue" : "violet"} calm={<End width={18} height={18} />}>
          <End width={18} height={18} />
        </GlyphOf>
        <span className="line-clamp-2 break-words">{to || "where to?"}</span>
        {isNew && <em className="idea-new">new</em>}
      </span>
    </div>
  );
}

export function FitList({ fit, rule }: { fit: Fit; rule: MailRule }) {
  const n = fit.took.length;
  const stays = rule.action !== "leave" && !rule.security ? fit.took.filter((m) => looksSecurity(m.subject)).length : 0;
  const share = fit.of ? n / fit.of : 0;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <span className="idea-big">{n.toLocaleString("en-US")}</span>
        <span className="pb-1 text-[12px] leading-4 text-ink-dim">{`of the ${emails(fit.of)} in your inbox from the last ${fit.days} days fit${n === 1 ? "s" : ""} this`}</span>
      </div>
      <div className="idea-meter" role="img" aria-label={`${Math.round(share * 100)}% of the inbox`}>
        <span style={{ width: `${n ? Math.max(2, share * 100) : 0}%` }} />
      </div>
      {share > 0.4 && n > 20 && rule.action !== "leave" && <p className="text-[12px]" style={{ color: "var(--ac-amber)" }}>That is a large part of your inbox. Is it what you meant?</p>}
      {fit.before.length > 0 && <p className="text-[12px] text-ink-dim">{`${fit.before.length} more fit${fit.before.length === 1 ? "s" : ""}, but your rule “${fit.before[0].rule}” comes first.`}</p>}
      {stays > 0 && <p className="text-[12px] text-ink-dim">{`${stays === 1 ? "One looks like a sign-in code or security alert and stays" : `${stays} look like sign-in codes or security alerts and stay`} in the inbox.`}</p>}
      {(rule.words?.length || rule.not?.length) && <p className="text-[12px] text-ink-dim">Counted by subject. “Try it first” also reads the emails for your words.</p>}
      <ul className="flex flex-col">
        {fit.took.slice(0, 5).map((m) => {
          const who = nameOf(m.from) || addressOf(m.from);
          return (
            <li key={`${m.account}${m.date}${m.subject}`} className="idea-mail">
              <Face who={who} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-ink">{m.subject || "(no subject)"}</span>
                <span className="block truncate text-[11px] text-ink-faint">{`${who} · ${day(m.date)}`}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {n > 5 && <p className="text-[12px] text-ink-faint">{`and ${(n - 5).toLocaleString("en-US")} more`}</p>}
      {!n && <p className="text-[12px] text-ink-faint">It is used on new mail from the moment you save it.</p>}
    </div>
  );
}
