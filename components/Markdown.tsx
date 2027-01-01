"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useFileLinks, type FileLink } from "./ui/FileLinks";
import { useObsidianVault } from "./useNetSettings";

/** Convert [[wikilinks]] to obsidian:// deep links so they open the vault (named after its folder). */
function preprocessWikilinks(text: string, vault: string): string {
  return text.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_m, target: string, label?: string) => {
    const t = target.trim();
    const name = (label?.trim() || t.split("/").pop() || t).trim();
    return `[${name}](obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(t)})`;
  });
}

/**
 * An address a browser can open. Anything else a model links to is a file in its project ("src/cart.ts:12"): it opens in the Workbench where the
 * page knows which folder on which machine is meant (rule 364), and is plain text elsewhere. A link to it as it stands led back to this page.
 */
const OPENS = /^(https?:|obsidian:|mailto:)/i;
const readable = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** A place further down on the same page, as the guide has them. ("#L12" is a line of a file.) */
const PLACE = /^#[a-z]/;

/** A file in the words of a session: opens in the Workbench, beside the conversation where that is the page. */
function FileAnchor({ file, children }: { file: FileLink; children: ReactNode }) {
  return (
    <Link
      href={file.href}
      prefetch={false} // a long answer names a hundred files
      title={file.title}
      onClick={(e) => {
        e.stopPropagation(); // a row that opens when it is pressed
        // a press with Ctrl, Shift or the middle button opens it beside, as with any link
        if (!file.open || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        file.open();
      }}
    >
      {children}
    </Link>
  );
}

const InLink = createContext(false);
/**
 * A picture in the words (rule 366). One that lies in the session's project is shown, and opens in the Workbench. One from the web is a link: these
 * words are often written from other people's emails, issues and pages, and a picture that loads by itself tells its server whatever stands in its
 * address. Only what the owner publishes shows those (`web`).
 */
function Picture({ src, alt, web }: { src: string; alt: string; web: boolean }) {
  const files = useFileLinks();
  const linked = useContext(InLink);
  const [failed, setFailed] = useState(false);
  const words = alt.trim() || "Picture";
  // eslint-disable-next-line @next/next/no-img-element
  const shown = (from: string) => <img src={from} alt={words} loading="lazy" onError={() => setFailed(true)} className="my-1 block h-auto max-h-80 w-auto max-w-full rounded-lg border border-line" />;
  if (/^https?:/i.test(src)) {
    if (web && !failed) return shown(src);
    if (linked) return <>{words}</>;
    return (
      <a href={src} target="_blank" rel="noopener noreferrer" title={`A picture on ${src.slice(0, 200)}`}>
        {words} ↗
      </a>
    );
  }
  const file = files?.(src);
  if (!file) return <span title={readable(src).slice(0, 200)}>{words}</span>;
  const inside = file.picture && !failed ? shown(file.picture) : words;
  return linked ? <>{inside}</> : <FileAnchor file={file}>{inside}</FileAnchor>;
}

/** Safe, themed markdown renderer for agent output. Raw HTML is never rendered. `webPictures`: the owner's own article, with its pictures. */
export default function Markdown({ children, webPictures = false }: { children: string; webPictures?: boolean }) {
  const vault = useObsidianVault();
  const files = useFileLinks();
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url} // what is done with an address is decided below
        components={{
          img: ({ src, alt }) => <Picture key={String(src)} src={typeof src === "string" ? src : ""} alt={alt ?? ""} web={webPictures} />,
          a: ({ href = "", children: inner }) => {
            const kids = <InLink.Provider value>{inner}</InLink.Provider>;
            if (OPENS.test(href))
              return (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {kids}
                </a>
              );
            if (PLACE.test(href)) return <a href={href}>{kids}</a>;
            const file = files?.(href);
            if (!file) return <span title={readable(href)}>{kids}</span>;
            return <FileAnchor file={file}>{kids}</FileAnchor>;
          },
        }}
      >
        {preprocessWikilinks(children, vault)}
      </ReactMarkdown>
    </div>
  );
}
