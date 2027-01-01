"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useFileLinks } from "./ui/FileLinks";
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

/** Safe, themed markdown renderer for agent output. Raw HTML is never rendered. */
export default function Markdown({ children }: { children: string }) {
  const vault = useObsidianVault();
  const files = useFileLinks();
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url, key) => (key === "href" || OPENS.test(url) ? url : "")}
        components={{
          a: ({ href = "", children: kids }) => {
            if (OPENS.test(href))
              return (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {kids}
                </a>
              );
            if (PLACE.test(href)) return <a href={href}>{kids}</a>;
            const file = files?.(href);
            if (!file) return <span title={readable(href)}>{kids}</span>;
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
                {kids}
              </Link>
            );
          },
        }}
      >
        {preprocessWikilinks(children, vault)}
      </ReactMarkdown>
    </div>
  );
}
