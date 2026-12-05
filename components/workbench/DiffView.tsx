"use client";

import { useState } from "react";
import { ACCENTS } from "@/lib/accents";
import type { CodeDiff, DiffFile, LineNote } from "./api";

/**
 * What changed, file by file (rule 80). Own renderer, no library: the server already split the diff into hunks
 * and lines (lib/codeOps.ts). Click a line's number to leave a note on it; notes are collected by the Workbench
 * and sent to the session as one message.
 */
const STATUS: Record<DiffFile["status"], { label: string; tone: keyof typeof ACCENTS }> = {
  added: { label: "new", tone: "lime" },
  deleted: { label: "deleted", tone: "rose" },
  renamed: { label: "renamed", tone: "amber" },
  modified: { label: "changed", tone: "cyan" },
};

function FileDiff({ f, notes, onNote, onDropNote, onDiscard, startOpen }: { f: DiffFile; notes: LineNote[]; onNote?: (n: LineNote) => void; onDropNote?: (n: LineNote) => void; onDiscard?: (path: string) => void; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [draft, setDraft] = useState<{ line: number; side: LineNote["side"]; code: string } | null>(null);
  const [text, setText] = useState("");
  const st = STATUS[f.status];
  const tone = ACCENTS[st.tone];
  const save = () => {
    if (draft && text.trim() && onNote) onNote({ path: f.path, ...draft, text: text.trim() });
    setDraft(null);
    setText("");
  };
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex cursor-pointer items-center gap-2 bg-black/[0.06] px-3 py-1.5" onClick={() => setOpen((v) => !v)}>
        <span className="font-mono text-[10px] text-ink-faint">{open ? "▾" : "▸"}</span>
        <span className="shrink-0 rounded px-1 py-px font-mono text-[9px] font-bold uppercase" style={{ background: tone.soft, color: tone.base }}>
          {st.label}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink" title={f.from ? `${f.from} → ${f.path}` : f.path}>
          {f.from ? `${f.from} → ` : ""}
          {f.path}
        </span>
        {notes.length > 0 && <span className="shrink-0 rounded px-1 font-mono text-[9px]" style={{ background: ACCENTS.amber.soft, color: ACCENTS.amber.base }}>{notes.length} note{notes.length > 1 ? "s" : ""}</span>}
        {f.binary ? (
          <span className="shrink-0 font-mono text-[10px] text-ink-faint">not text</span>
        ) : (
          <span className="shrink-0 font-mono text-[10px]">
            <span style={{ color: ACCENTS.lime.base }}>+{f.added ?? 0}</span> <span style={{ color: ACCENTS.rose.base }}>−{f.removed ?? 0}</span>
          </span>
        )}
        {onDiscard && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDiscard(f.path);
            }}
            title="Put this one file back as it was in the last commit (a checkpoint is saved first, so it can be undone)"
            className="shrink-0 cursor-pointer font-mono text-[10px] text-ink-faint underline hover:text-ink"
          >
            discard
          </button>
        )}
      </div>
      {open && (
        <div className="overflow-x-auto">
          {f.binary && <p className="px-3 py-2 text-[11px] text-ink-faint">This file isn&apos;t text (a picture, a build output…), so there are no lines to show.</p>}
          {!f.binary && f.hunks.length === 0 && <p className="px-3 py-2 text-[11px] text-ink-faint">{f.truncated ? "The changes were too large to show past this point (Daedalus's own limit). Open the file in Files to read it." : f.status === "renamed" ? "Only its name changed." : "No line changes (an empty file, or only its permissions changed)."}</p>}
          {f.hunks.map((h, hi) => (
            <table key={hi} className="w-full border-collapse font-mono text-[11px] leading-[18px]">
              <tbody>
                <tr>
                  <td colSpan={3} className="border-y border-line bg-black/[0.04] px-3 py-0.5 text-[10px] text-ink-faint">
                    {h.header || "…"}
                  </td>
                </tr>
                {h.lines.map((l, li) => {
                  const n = l.t === "-" ? l.a! : l.b!;
                  const mine = notes.filter((x) => x.line === n && x.side === l.t);
                  const bg = l.t === "+" ? "color-mix(in srgb, var(--ac-lime) 13%, transparent)" : l.t === "-" ? "color-mix(in srgb, var(--ac-rose) 13%, transparent)" : undefined;
                  return [
                    <tr key={li} style={{ background: bg }} className="group">
                      <td
                        className={`w-[1%] select-none whitespace-nowrap border-r border-line px-2 text-right text-ink-faint ${onNote ? "cursor-pointer hover:text-ink" : ""}`}
                        title={onNote ? "Leave a note on this line" : undefined}
                        onClick={() => onNote && setDraft({ line: n, side: l.t, code: l.text })}
                      >
                        {l.a ?? ""}
                      </td>
                      <td
                        className={`w-[1%] select-none whitespace-nowrap border-r border-line px-2 text-right text-ink-faint ${onNote ? "cursor-pointer hover:text-ink" : ""}`}
                        onClick={() => onNote && setDraft({ line: n, side: l.t, code: l.text })}
                      >
                        {l.b ?? ""}
                      </td>
                      <td className="whitespace-pre px-2 text-ink">
                        <span className="select-none pr-1 text-ink-faint">{l.t === " " ? " " : l.t}</span>
                        {l.text || " "}
                      </td>
                    </tr>,
                    ...mine.map((m, mi) => (
                      <tr key={`${li}-n${mi}`}>
                        <td colSpan={3} className="border-y px-3 py-1.5 font-sans text-[11px]" style={{ borderColor: ACCENTS.amber.border, background: ACCENTS.amber.soft }}>
                          <span className="font-semibold" style={{ color: ACCENTS.amber.base }}>Your note: </span>
                          <span className="text-ink">{m.text}</span>{" "}
                          {onDropNote && (
                            <button type="button" onClick={() => onDropNote(m)} className="cursor-pointer font-mono text-[10px] text-ink-faint underline">
                              remove
                            </button>
                          )}
                        </td>
                      </tr>
                    )),
                    draft && draft.line === n && draft.side === l.t ? (
                      <tr key={`${li}-d`}>
                        <td colSpan={3} className="border-y border-line px-3 py-2">
                          <div className="flex gap-2 font-sans">
                            <input
                              autoFocus
                              value={text}
                              onChange={(e) => setText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") save();
                                if (e.key === "Escape") setDraft(null);
                              }}
                              placeholder="What should change here? (Enter to keep, Esc to cancel)"
                              className="min-w-0 flex-1 rounded-md border border-line bg-transparent px-2 py-1 text-xs text-ink outline-none focus:border-[var(--page-accent)]"
                            />
                            <button type="button" onClick={save} className="cursor-pointer rounded-md border px-2 py-1 font-mono text-[10px]" style={{ borderColor: "var(--page-accent)", color: "var(--page-accent)" }}>
                              Keep note
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          ))}
          {f.truncated && f.hunks.length > 0 && <p className="border-t border-line px-3 py-1.5 text-[10.5px] text-ink-faint">The rest of this file&apos;s changes aren&apos;t shown (Daedalus&apos;s own limit of 2,500 lines a file).</p>}
        </div>
      )}
    </div>
  );
}

export function DiffView({ diff, notes, onNote, onDropNote, onDiscard }: { diff: CodeDiff; notes: LineNote[]; onNote?: (n: LineNote) => void; onDropNote?: (n: LineNote) => void; onDiscard?: (path: string) => void }) {
  if (!diff.files.length) return <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-ink-faint">Nothing has changed compared with {diff.against}.</p>;
  const big = diff.files.length > 12;
  return (
    <div className="flex flex-col gap-2">
      {diff.truncated && <p className="text-[10.5px] text-ink-faint">These changes are larger than Daedalus shows at once: the last files below have no lines. Pick one file on the left to see it alone.</p>}
      {diff.files.map((f) => (
        <FileDiff key={f.path} f={f} notes={notes.filter((n) => n.path === f.path)} onNote={onNote} onDropNote={onDropNote} onDiscard={onDiscard} startOpen={!big && (f.added ?? 0) + (f.removed ?? 0) < 400} />
      ))}
    </div>
  );
}
