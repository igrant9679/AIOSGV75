"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { rawHref, type Media } from "@/lib/clipRules";
import { foldersOf, type FileSpot } from "@/lib/fileLinkRules";
import { ofNet } from "@/lib/pageNet";
import { codeGet, type Place, type TreeEntry } from "./api";
import { MediaView } from "./MediaView";

/**
 * The project's files, to read (rule 80): a folder tree opened one level at a time and a plain viewer. Reading
 * only: changes are the session's job, so every change has a diff and an undo point. A file named in the session's words or in the page's
 * address is opened at its line (rule 364). Clips, sounds, PDFs and pictures are played and shown, and every file can be downloaded (rule 366).
 */
/** `n` counts up: the same file pressed again is shown again. One picked from the list keeps the count: it is on the page already */
export type WantedFile = FileSpot & { n: number };
interface Dir {
  entries: TreeEntry[];
  more?: boolean;
}
interface FileBody {
  path: string;
  text?: string;
  size: number;
  /** when it was last changed; none from a machine that can't hand files out yet */
  at?: number;
  media?: Media;
  binary?: boolean;
  image?: string;
  bigPicture?: boolean;
  truncated?: boolean;
  hidden?: string;
}

const kb = (n?: number) => (n === undefined ? "" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

export function FilesView({ place, changed, refreshKey, want, onShow }: { place: Place; changed: Set<string>; refreshKey: string; want?: WantedFile | null; /** which file is on the page now, for its address */ onShow?: (f: FileSpot | null) => void }) {
  const [dirs, setDirs] = useState<Record<string, Dir | "loading" | { error: string }>>({});
  const [open, setOpen] = useState<Set<string>>(new Set([""]));
  const [file, setFile] = useState<FileBody | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // the lines that were asked for; `go`: still to be scrolled to
  const [lit, setLit] = useState<{ from: number; to: number } | null>(null);
  const go = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** only the last one asked for counts: a big file may come after a small one picked later */
  const asked = useRef(0);
  /** what was named in words, which may be a folder */
  const named = useRef("");
  /** the project on the page: an answer about the one before it is let go */
  const at = `${place.host}|${place.folder}`;
  const here = useRef(at);
  useEffect(() => {
    here.current = at;
  }, [at]);

  const loadDir = useCallback(
    async (dir: string) => {
      setDirs((d) => (d[dir] && d[dir] !== "loading" && !("error" in (d[dir] as object)) ? d : { ...d, [dir]: "loading" }));
      try {
        const r = await codeGet<{ entries: TreeEntry[]; more?: boolean }>("tree", place, { path: dir || undefined });
        if (here.current === at) setDirs((d) => ({ ...d, [dir]: { entries: r.entries, more: r.more } }));
      } catch (e) {
        if (here.current === at) setDirs((d) => ({ ...d, [dir]: { error: (e as Error).message } }));
      }
    },
    [place, at],
  );
  const loadFile = useCallback(
    async (path: string) => {
      const ask = ++asked.current;
      setPicked(path);
      setErr(null);
      try {
        const f = await codeGet<FileBody>("file", place, { path });
        if (ask === asked.current) setFile(f);
      } catch (e) {
        if (ask !== asked.current) return;
        const dir = named.current === path ? await codeGet<{ entries: TreeEntry[]; more?: boolean }>("tree", place, { path }).catch(() => null) : null;
        if (ask !== asked.current) return;
        setFile(null);
        if (!dir) return setErr((e as Error).message);
        setDirs((d) => ({ ...d, [path]: { entries: dir.entries, more: dir.more } }));
        setOpen((o) => new Set(o).add(path));
        setPicked(null);
      }
    },
    [place],
  );
  const pick = (path: string | null) => {
    setLit(null);
    named.current = "";
    go.current = false;
    onShow?.(path ? { file: path } : null);
    if (path) return void loadFile(path);
    asked.current++;
    setPicked(null);
    setFile(null);
    setErr(null);
  };

  // another project: start over
  useEffect(() => {
    setDirs({});
    setOpen(new Set([""]));
    setFile(null);
    setPicked(null);
    setErr(null);
    setLit(null);
    asked.current++;
    void loadDir("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place.host, place.folder]);
  // the files changed (a turn finished, a restore): re-read what is open
  useEffect(() => {
    for (const d of open) void loadDir(d);
    if (picked) void loadFile(picked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);
  // a file somebody pressed in the conversation, or the address names
  useEffect(() => {
    if (!want) return;
    const path = want.file.replace(/\/+$/, "");
    const dirsTo = foldersOf(path);
    setOpen((o) => new Set([...o, ...dirsTo]));
    for (const d of dirsTo) if (d) void loadDir(d);
    setLit(want.line ? { from: want.line, to: want.to ?? want.line } : null);
    go.current = true;
    setFile((f) => (f?.path === path ? f : null));
    named.current = path;
    void loadFile(path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want?.n ?? 0]);
  // …scrolled to once, when it is there
  useEffect(() => {
    if (!go.current || (!file && !err)) return;
    go.current = false;
    const row = lit && body.current?.querySelector<HTMLElement>(`tr[data-line="${lit.from}"]`);
    if (row && body.current) body.current.scrollTop = Math.max(0, row.offsetTop - body.current.clientHeight / 3);
    box.current?.scrollIntoView({ block: "nearest" });
  }, [file, err, lit]);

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
                onClick={() => (e.dir ? toggle(p) : pick(p))}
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
  const address = (save: boolean) => (file?.at === undefined ? "" : ofNet(rawHref({ host: place.local ? undefined : place.host, folder: place.folder, path: file.path, at: file.at, save })));
  const back = (
    // a phone shows the list or the file, never one under the other
    <button type="button" onClick={() => pick(null)} className="min-h-[2.1rem] shrink-0 cursor-pointer rounded-md border border-line px-2.5 text-[12px] text-ink-dim hover:text-ink md:hidden">
      ← Files
    </button>
  );
  return (
    <div className="grid min-h-[420px] grid-cols-1 gap-3 md:grid-cols-[minmax(180px,260px)_minmax(0,1fr)]">
      <div className={`max-h-[70vh] overflow-auto rounded-xl border border-line py-1 ${picked ? "max-md:hidden" : ""}`}>{renderDir("", 0)}</div>
      <div ref={box} className={`min-w-0 overflow-hidden rounded-xl border border-line ${picked ? "" : "max-md:hidden"}`}>
        {!picked && <p className="px-3 py-6 text-center text-xs text-ink-faint">Pick a file to read it. Files changed since the last commit are marked ●.</p>}
        {picked && !file && (
          <div className="flex items-center gap-2 px-3 py-2">
            {back}
            <p className="min-w-0 text-xs text-ink-dim">
              <span className="break-words font-mono text-[11px] text-ink">{picked}</span>
              {err ? <span className="block pt-0.5" style={{ color: ACCENTS.rose.base }}>{err}</span> : " …"}
            </p>
          </div>
        )}
        {picked && file && (
          <>
            <div className="flex items-center gap-2 border-b border-line bg-black/[0.06] px-3 py-1.5">
              {back}
              <span title={file.path} className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink">{file.path}</span>
              <span className="shrink-0 font-mono text-[10px] text-ink-faint">{kb(file.size)}</span>
              {file.at !== undefined && !file.hidden && (
                <a href={address(true)} download={file.path.split("/").pop()} className="shrink-0 rounded-md border border-line px-2 py-1 text-[11px] text-ink-dim hover:text-ink max-md:px-2.5 max-md:py-2 max-md:text-[12px]">
                  Download
                </a>
              )}
            </div>
            {lit && file.text !== undefined && lit.from > lines.length && (
              <p className="border-b border-line px-3 py-1.5 text-[11px] text-ink-dim">
                Line {lit.from} was named, but {file.truncated ? "only the first part of this file is shown" : `the file has ${lines.length} now`}.
              </p>
            )}
            {file.hidden && <p className="px-3 py-4 text-xs text-ink-dim">{file.hidden}</p>}
            {file.image && (
              <div className="max-h-[70vh] overflow-auto p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={file.image} alt={file.path} className="mx-auto block max-w-full rounded-md" />
              </div>
            )}
            {file.media && file.at !== undefined && <MediaView key={`${file.path}|${file.at}`} media={file.media} src={address(false)} name={file.path} size={file.size} />}
            {file.binary && (
              <p className="px-3 py-4 text-xs leading-5 text-ink-dim">
                {file.at === undefined
                  ? file.bigPicture
                    ? "This picture is over 4 MB, too big to be shown here. "
                    : "This file is neither text nor a picture, so it can't be shown here. "
                  : file.media
                    ? ""
                    : "A browser can't show this kind of file. Download it to open it with its own program. "}
                It lies on {place.label}:{" "}
                <span className="select-all break-all font-mono text-[11px] text-ink">{[place.folder.replace(/[\\/]+$/, ""), ...file.path.split("/")].join(place.folder.includes("\\") ? "\\" : "/")}</span>
              </p>
            )}
            {file.text !== undefined && (
              <div ref={body} className="relative max-h-[70vh] overflow-auto">
                <table className="border-collapse font-mono text-[11px] leading-[18px]">
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i} data-line={i + 1} style={lit && i + 1 >= lit.from && i + 1 <= lit.to ? { background: ACCENTS.amber.soft } : undefined}>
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
