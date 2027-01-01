"use client";

import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { counted } from "@/lib/countWords";
import { ago } from "../hub/common";
import { SmallButton } from "../hub/SessionPanel";
import type { CopyView } from "@/lib/worktrees";
import FoldPanel from "@/components/ui/FoldPanel";
import HowItWorks from "@/components/ui/HowItWorks";
import { baseName, codeGet, codePost, type Place } from "./api";

/**
 * Task copies (rule 134): one copy of the project per task, each on its own branch, so several sessions can work in
 * one repository at once without touching each other's files. Make one, open it (the session panel then starts a
 * session in it), bring the main line in, merge it back, remove it. Every button is one /api/code call; the
 * machine refuses anything that would lose work. Folded while there are none (rule 347).
 */
interface CopiesInfo {
  main: string;
  mainBranch: string | null;
  copies: CopyView[];
  canCopy: boolean;
  why?: string;
}

const input = "w-full rounded-md border border-line bg-transparent px-2 py-1.5 text-xs text-ink outline-none focus:border-[var(--page-accent)]";

export function CopiesPanel({ place, canChange, whyNot, onOpen, refreshKey }: { place: Place; canChange: boolean; whyNot?: string; onOpen: (folder: string) => void; refreshKey?: string }) {
  const [info, setInfo] = useState<CopiesInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [removeAsk, setRemoveAsk] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInfo(await codeGet<CopiesInfo>("copies", place));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [place]);
  useEffect(() => {
    setInfo(null);
    setMsg(null);
  }, [load]);
  useEffect(() => void load(), [load, refreshKey]);

  const run = async (key: string, op: string, folder: string, body: Record<string, unknown> = {}) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await codePost<{ reply?: string; folder?: string; main?: string }>(op, { ...place, folder }, body);
      setMsg({ ok: true, text: r.reply ?? "Done." });
      if (op === "copy-new" && r.folder) {
        setName("");
        onOpen(r.folder);
      }
      if (op === "copy-remove" && r.main && sameFolder(place.folder, folder)) onOpen(r.main);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(null);
    setRemoveAsk(null);
    void load();
  };

  if (err || !info)
    return (
      <FoldPanel key="none" title="Task copies" says={err ? "couldn't be read" : "…"} always>
        <p className="px-4 py-3 text-xs" style={err ? { color: ACCENTS.rose.base } : undefined}>
          {!err ? "Reading the copies…" : /older version|unknown action/i.test(err) ? `${place.label} runs an older version without task copies. Update it first (Fleet → Versions).` : err}
        </p>
      </FoldPanel>
    );
  const inCopy = info.copies.find((c) => sameFolder(c.path, place.folder));
  const main = info.mainBranch ?? "main";

  return (
    <FoldPanel key={info.copies.length ? "some" : "none"} title="Task copies" says={info.copies.length ? counted(info.copies.length, "copy", "copies") : "none"} always start={info.copies.length > 0}>
    <div className="flex flex-col gap-2 px-4 py-3">
      {inCopy ? (
        <p className="text-xs text-ink-dim">
          You are in the copy <b className="text-ink">{baseName(inCopy.path)}</b> on <span className="font-mono text-[11px]">{inCopy.branch}</span>.{" "}
          <button type="button" className="cursor-pointer underline" onClick={() => onOpen(info.main)}>
            Back to the main folder
          </button>
        </p>
      ) : (
        <HowItWorks fresh={!info.copies.length}>Give a task its own copy of the project, on its own branch: several sessions can then work here at once without touching each other&apos;s files. Merge it back when it&apos;s done.</HowItWorks>
      )}

      {info.copies.map((c) => {
        const here = sameFolder(c.path, place.folder);
        const k = c.path;
        return (
          <div key={k} className="flex flex-col gap-1.5 rounded-lg border px-3 py-2" style={{ borderColor: here ? "color-mix(in srgb, var(--ac-violet) 45%, transparent)" : "var(--tone-line)" }}>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink" title={c.path}>
                {baseName(c.path)}
              </span>
              {c.busy && <span className="font-mono text-[10px]" style={{ color: ACCENTS.lime.base }}>working</span>}
              <span className="font-mono text-[10px] text-ink-faint">{ago(c.createdAt)}</span>
            </div>
            <p className="font-mono text-[10px] text-ink-faint">
              {c.broken
                ? "its folder was removed by hand"
                : [c.ahead ? `${c.ahead} commit${c.ahead === 1 ? "" : "s"} to merge` : "nothing new committed", c.uncommitted ? `${c.uncommitted} uncommitted` : "", c.behind ? `${c.behind} behind ${main}` : ""].filter(Boolean).join(" · ")}
            </p>
            {removeAsk === k ? (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-dim">
                <span>Remove this copy&apos;s folder? Its branch {c.branch} and its commits are kept.</span>
                <SmallButton onClick={() => void run(`rm:${k}`, "copy-remove", c.path)} accent>
                  Remove
                </SmallButton>
                <SmallButton onClick={() => setRemoveAsk(null)}>Keep it</SmallButton>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {!here && !c.broken && <SmallButton onClick={() => onOpen(c.path)}>Open</SmallButton>}
                {canChange && !c.broken && c.ahead > 0 && (
                  <SmallButton onClick={() => void run(`merge:${k}`, "copy-merge", c.path)} accent>
                    {busy === `merge:${k}` ? "Merging…" : `Merge into ${main}`}
                  </SmallButton>
                )}
                {canChange && !c.broken && c.behind > 0 && <SmallButton onClick={() => void run(`sync:${k}`, "copy-sync", c.path)}>{busy === `sync:${k}` ? "Bringing in…" : `Bring in ${main}`}</SmallButton>}
                {canChange && !c.busy && <SmallButton onClick={() => setRemoveAsk(k)}>Remove</SmallButton>}
              </div>
            )}
          </div>
        );
      })}

      {canChange && info.canCopy && (
        <div className="wb-row">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim() && !busy) void run("new", "copy-new", info.main, { name });
            }}
            placeholder="What the task is, e.g. fix login"
            aria-label="Task name for a new copy"
            className={input}
          />
          <SmallButton onClick={() => name.trim() && !busy && void run("new", "copy-new", info.main, { name })} accent>
            {busy === "new" ? "Making…" : "New copy"}
          </SmallButton>
        </div>
      )}
      {!info.canCopy && info.why && <p className="text-[11px] text-ink-faint">{info.why}</p>}
      {!canChange && whyNot && <p className="text-[11px] text-ink-faint">{whyNot}</p>}
      {msg && (
        <p className="text-xs" style={{ color: msg.ok ? "var(--color-ink-dim)" : ACCENTS.rose.base }}>
          {msg.text}
        </p>
      )}
    </div>
    </FoldPanel>
  );
}

const sameFolder = (a: string, b: string) => a.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === b.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
