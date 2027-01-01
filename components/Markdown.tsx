"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useObsidianVault } from "./useNetSettings";

/** Convert [[wikilinks]] to obsidian:// deep links so they open the vault (named after its folder). */
function preprocessWikilinks(text: string, vault: string): string {
  return text.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_m, target: string, label?: string) => {
    const t = target.trim();
    const name = (label?.trim() || t.split("/").pop() || t).trim();
    return `[${name}](obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(t)})`;
  });
}

/** An address a browser can open. Anything else a model links to is a file in its project ("src/cart.ts:12"): a link to it led back to this page. */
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
  return (
    <div className="md-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url, key) => (key === "href" || OPENS.test(url) ? url : "")}
        components={{
          a: ({ href, children: kids }) =>
            OPENS.test(href ?? "") ? (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {kids}
              </a>
            ) : PLACE.test(href ?? "") ? (
              <a href={href}>{kids}</a>
            ) : (
              <span title={readable(href ?? "")}>{kids}</span>
            ),
        }}
      >
        {preprocessWikilinks(children, vault)}
      </ReactMarkdown>
    </div>
  );
}
