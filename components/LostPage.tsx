"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ACCENTS } from "@/lib/accents";
import { lostPage } from "@/lib/lostPageRules";
import { FIND_KIND, chatItems, knownItems } from "@/lib/quickFindItems";
import { readItems } from "@/lib/quickFindRules";
import { pageShown } from "@/lib/peopleRules";
import { useMission } from "./store";
import { brandText, useProductName } from "./useNetSettings";
import { useMe } from "./hub/PeoplePanel";

/**
 * What stands at an address that isn't a page (rule 300; app/not-found.tsx, and a chat with an agent that isn't there).
 * A page's own name typed as its address opens that page; otherwise the nearest pages, settings and answers, and the quick
 * search with the same words. The address is read once the page is there: the server renders one page for them all.
 */
export default function LostPage({ chat }: { chat?: string }) {
  const { agents, registry } = useMission();
  const me = useMe();
  const router = useRouter();
  const product = useProductName();
  const [at, setAt] = useState<{ path: string; rest: string; back: boolean } | null>(null);
  useEffect(() => setAt({ path: window.location.pathname, rest: `${window.location.search}${window.location.hash}`, back: window.history.length > 1 }), []);

  const lost = useMemo(() => (at ? lostPage(readItems([...knownItems(), ...chatItems(agents, registry)].filter((x) => !x.href || pageShown(me?.role, x.href))), at.path) : null), [at, agents, registry, me?.role]);
  const go = lost?.go;
  useEffect(() => {
    if (go) router.replace(`${go.href}${at?.rest ?? ""}`);
  }, [go?.href]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = go ? `Opening ${go.label}…` : chat ? "This agent isn't here" : `Nothing is at ${at ? at.path.slice(0, 120) : "this address"}`;
  return (
    <section className="panel lost" aria-label={title}>
      <p className="lost-title" role="status">
        {title}
      </p>
      {!go && (
        <p className="lost-say">
          {chat ? "It was removed, renamed, or is set up on another machine only." : "The link is old, or the address has a slip in it."}
        </p>
      )}
      {lost && !go && lost.near.length > 0 && (
        <>
          <p className="find-head">{chat && lost.near[0].kind !== "agent" ? "Where agents and models are set up" : "Did you mean"}</p>
          {lost.near.map((x) => (
            <Link key={x.id} href={x.href!} className="find-row lost-row">
              <span className="find-dot" style={{ background: ACCENTS[FIND_KIND[x.kind].accent].base }} aria-hidden />
              <span className="find-text">
                <span className="find-name">{brandText(x.label, product)}</span>
                {x.hint && <span className="find-hint">{x.hint}</span>}
              </span>
              <span className="find-kind">{FIND_KIND[x.kind].say}</span>
            </Link>
          ))}
        </>
      )}
      {!go && (
        <div className="lost-do">
          <button type="button" className="lost-main" onClick={() => window.dispatchEvent(new CustomEvent("mc-open-palette", { detail: { q: lost?.words ?? "" } }))}>
            Search
          </button>
          {at?.back && (
            <button type="button" className="lost-other" onClick={() => window.history.back()}>
              Back
            </button>
          )}
          <Link href={me && me.role !== "owner" ? "/projects" : "/"} className="lost-other">
            {me && me.role !== "owner" ? "Projects" : "Hub"}
          </Link>
        </div>
      )}
    </section>
  );
}
