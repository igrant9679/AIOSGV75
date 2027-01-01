"use client";

import { useEffect, useState } from "react";
import type { Media } from "@/lib/clipRules";

/** up to here a PDF is fetched as soon as its page is opened; a bigger one waits for a press */
const PDF_AT_ONCE = 12 * 1024 * 1024;

/** Rule 366: a clip, a sound, a PDF or a big picture, played or shown where it was found. Nothing of a clip is loaded but its first picture until it is played. */
export function MediaView({ media, src, name, size }: { media: Media; src: string; name: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const no = () => setFailed(true);
  const said = failed && (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-3 text-xs leading-5 text-ink-dim">
      <span>{media.kind === "picture" ? "The picture couldn’t be loaded." : "This browser can’t play it, or the machine stopped answering."} Download it to open it with its own program.</span>
      <Again onPress={() => setFailed(false)} />
    </p>
  );
  if (media.kind === "pdf") return <PdfView src={src} name={name} size={size} />;
  if (media.kind === "picture")
    return (
      <>
        {said}
        {!failed && (
          <div className="max-h-[70vh] overflow-auto p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={name} onError={no} className="mx-auto block max-w-full rounded-md" />
          </div>
        )}
      </>
    );
  return (
    <>
      {said}
      {!failed && (
        <div className="p-3">
          {media.kind === "video" ? (
            <video src={src} controls playsInline preload="metadata" onError={no} aria-label={name} className="mx-auto block max-h-[62vh] w-full max-w-full rounded-md bg-black" />
          ) : (
            <audio src={src} controls preload="metadata" onError={no} aria-label={name} className="block w-full" />
          )}
        </div>
      )}
    </>
  );
}

const Again = ({ onPress }: { onPress: () => void }) => (
  <button type="button" onClick={onPress} className="cursor-pointer rounded-md border border-line px-3 py-2 text-[12px] text-ink-dim hover:text-ink">
    Try again
  </button>
);

/** A wide page shows a PDF in place; a phone opens it by itself, for its browser shows a page inside a page only in part. */
function PdfView({ src, name, size }: { src: string; name: string; size: number }) {
  const [inside, setInside] = useState(false);
  const [asked, setAsked] = useState(size <= PDF_AT_ONCE);
  const [page, setPage] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setInside(window.matchMedia("(min-width: 768px)").matches && navigator.pdfViewerEnabled !== false);
  }, []);
  useEffect(() => {
    if (!inside || !asked) return;
    const stop = new AbortController();
    let made = "";
    void fetch(src, { signal: stop.signal })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => {
        if (stop.signal.aborted) return;
        // by its address the web front would refuse to show it inside another page
        made = URL.createObjectURL(new Blob([b], { type: "application/pdf" }));
        setPage(made);
      })
      .catch(() => stop.signal.aborted || setErr(true));
    return () => {
      stop.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [inside, asked, src, tries]);
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 px-3 pt-3 text-xs text-ink-dim">
        <a href={src} target="_blank" rel="noopener" className="rounded-md border border-line px-3 py-2 text-[12px] text-ink hover:bg-white/[0.06]">
          Open the PDF ↗
        </a>
        {inside && !asked && (
          <button type="button" onClick={() => setAsked(true)} className="cursor-pointer rounded-md border border-line px-3 py-2 text-[12px] text-ink-dim hover:text-ink">
            Show it here
          </button>
        )}
        {inside && asked && !page && (err ? <><span>It couldn’t be shown here.</span><Again onPress={() => (setErr(false), setTries(tries + 1))} /></> : "Loading…")}
      </p>
      {page && <iframe src={page} title={name} className="mt-3 block h-[70vh] w-full border-0 border-t border-line" />}
    </>
  );
}
