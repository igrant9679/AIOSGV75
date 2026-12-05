"use client";

import { useCallback, useEffect, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { codeGet, type Place, type TreeEntry } from "./api";

/**
 * The project's files, to read (rule 80): a folder tree opened one level at a time and a plain viewer. Reading
 * only: changes are the session's job, so every change has a diff and an undo point.
 */
interface Dir {
  entries: TreeEntry[];
  more?: boolean;
}
interface FileBody {
  path: string;
  text?: string;
  size: number;
  binary?: boolean;
  truncated?: boolean;
  hidden?: string;
}

const kb = (n?: number) => (n === undefined ? "" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

export function FilesView({ place, changed, refreshKey }: { place: Place; changed: Set<string>; refreshKey: string }) {
  const [dirs, setDirs] = useState<Record<string, Dir | "loading" | { error: string }>>({});
  const [open, setOpen] = useState<Set<string>>(new Set([""]));
  const [file, setFile] = useState<FileBody | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadDir = useCallback(
    async (dir: string) => {
      setDirs((d) => (d[dir] && d[dir] !== "loading" && !("error" in (d[dir] as object)) ? d : { ...d, [dir]: "loading" }));
      try {
        const r = await codeGet<{ entries: TreeEntry[]; more?: boolean }>("tree", place, { path: dir || undefined });
        setDirs((d) => ({ ...d, [dir]: { entries: r.entries, more: r.more } }));
      } catch (e) {
        setDirs((d) => ({ ...d, [dir]: { error: (e as Error).message } }));
      }
    },
    [place],
  );
  const loadFile = useCallback(
    async (path: string) => {
      setPicked(path);
      setErr(null);
      try {
        setFile(await codeGet<FileBody>("file", place, { path }));
      } catch (e) {
        setFile(null);
        setErr((e as Error).message);
      }
    },
    [place],
  );

  // another project: start over
  useEffect(() => {
    setDirs({});
    setOpen(new Set([""]));
    setFile(null);
    setPicked(null);
    void loadDir("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.host, place.folder]);
  // the files changed (a turn finished, a restore): re-read what is open
  useEffect(() => {
    for (const d of open) void loadDir(d);
    if (picked) void loadFile(picked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const toggle = (dir: string) => {
    setOpen((cur) => {
      const n = new Set(cur);
      if (n.has(dir)) n.delete(dir);
      else {
        n.add(dir);
        void loadDir(dir);
      }
      return n;
    });
  };

  const renderDir = (dir: string, depth: number) => {
    const d = dirs[dir];
    if (!d || d === "loading") return <p className="px-2 py-1 text-[10.5px] text-ink-faint" style={{ paddingLeft: 8 + depth * 12 }}>…</p>;
    if ("error" in d) return <p className="px-2 py-1 text-[10.5px]" style={{ paddingLeft: 8 + depth * 12, color: ACCENTS.rose.base }}>{d.error}</p>;
    return (
      <>
        {d.entries.map((e) => {
          const p = dir ? `${dir}/${e.name}` : e.name;
          const isChanged = !e.dir && changed.has(p);
          return (
            <div key={p}>
              <button
                type="button"
                onClick={() => (e.dir ? toggle(p) : void loadFile(p))}
                className={`flex w-full cursor-pointer items-center gap-1.5 truncate py-[3px] pr-2 text-left font-mono text-[11px] hover:bg-white/[0.06] ${picked === p ? "bg-white/[0.08] text-ink" : "text-ink-dim"}`}
                style={{ paddingLeft: 8 + depth * 12 }}
                title={p}
              >
                <span className="w-3 shrink-0 text-[9px] text-ink-faint">{e.dir ? (open.has(p) ? "▾" : "▸") : ""}</span>
                <span className="truncate" style={isChanged ? { color: ACCENTS.amber.base } : undefined}>
                  {e.name}
                  {e.dir ? "/" : ""}
                </span>
                {isChanged && <span className="shrink-0 text-[9px]" style={{ color: ACCENTS.amber.base }}>●</span>}
              </button>
              {e.dir && open.has(p) && renderDir(p, depth + 1)}
            </div>
          );
        })}
        {d.entries.length === 0 && <p className="py-1 text-[10.5px] text-ink-faint" style={{ paddingLeft: 20 + depth * 12 }}>empty</p>}
        {d.more && <p className="py-1 text-[10.5px] text-ink-faint" style={{ paddingLeft: 20 + depth * 12 }}>…more files than Daedalus lists here</p>}
      </>
    );
  };

  const lines = file?.text?.split(/\r?\n/) ?? [];
  return (
    <div className="grid min-h-[420px] grid-cols-1 gap-3 md:grid-cols-[minmax(180px,260px)_minmax(0,1fr)]">
      <div className="max-h-[70vh] overflow-auto rounded-xl border border-line py-1">{renderDir("", 0)}</div>
      <div className="min-w-0 overflow-hidden rounded-xl border border-line">
        {!picked && <p className="px-3 py-6 text-center text-xs text-ink-faint">Pick a file to read it. Files changed since the last commit are marked ●.</p>}
        {err && <p className="px-3 py-3 text-xs" style={{ color: ACCENTS.rose.base }}>{err}</p>}
        {picked && file && (
          <>
            <div className="flex items-center gap-2 border-b border-line bg-black/[0.06] px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">{file.path}</span>
              <span className="shrink-0 font-mono text-[10px] text-ink-faint">{kb(file.size)}</span>
            </div>
            {file.hidden && <p className="px-3 py-4 text-xs text-ink-dim">{file.hidden}</p>}
            {file.binary && <p className="px-3 py-4 text-xs text-ink-dim">This file isn&apos;t text, so it can&apos;t be shown here.</p>}
            {file.text !== undefined && (
              <div className="max-h-[70vh] overflow-auto">
                <table className="border-collapse font-mono text-[11px] leading-[18px]">
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i}>
                        <td className="select-none border-r border-line px-2 text-right text-ink-faint">{i + 1}</td>
                        <td className="whitespace-pre px-2 text-ink">{l || " "}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {file.truncated && <p className="border-t border-line px-3 py-1.5 text-[10.5px] text-ink-faint">Only the first part is shown (Daedalus&apos;s own limit of 400 KB a file).</p>}
          </>
        )}
      </div>
    </div>
  );
}
