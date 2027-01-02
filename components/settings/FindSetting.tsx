"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { findPlaces } from "@/lib/quickFindItems";
import { aboutNetwork, isQuestion } from "@/lib/quickFindRules";
import { netsNow, openIn, otherNet } from "../netList";
import FewFirst from "../ui/FewFirst";
import { OPEN_PART } from "../ui/folds";

/**
 * Rules 204 and 352: any setting of the whole app by a word, at the top of Settings. It stood as the fourth tab of the second panel, where whoever
 * didn't know where a setting was had to know where the search for it was. Rule 393: a whole question finds it too, also one about another
 * network; what isn't a setting is one press further, in the search of the whole app.
 */
export default function FindSetting() {
  const [q, setQ] = useState("");
  const { found, there } = useMemo(() => {
    const about = aboutNetwork(q, netsNow()?.nets ?? []);
    return { found: q.trim() ? findPlaces(about.q) : [], there: otherNet(about.net) };
  }, [q]);
  return (
    <section className="flex flex-col gap-2" aria-label="Find a setting">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setQ("")}
        placeholder="Find a setting: model, alerts, folder…"
        aria-label="Find a setting"
        className="h-11 w-full rounded-xl border border-line bg-panel px-4 text-[14px] text-ink outline-none placeholder:text-ink-faint focus:border-[var(--page-accent)]"
      />
      {q.trim() && (
        <div className="panel flex flex-col p-2" role="region" aria-live="polite" aria-label="Settings found">
          {there && found.length > 0 && <p className="px-3 pt-1 text-[11px] text-ink-faint">{`In ${there.name}`}</p>}
          <FewFirst
            key={q.trim()}
            of={found}
            few={6}
            draw={(s) => (
              <Link
                key={`${s.label}${s.href}`}
                href={s.href}
                onClick={(e) => {
                  setQ("");
                  if (there) {
                    e.preventDefault();
                    return openIn(there, s.href);
                  }
                  // a part of this same page: Next changes the address without telling anybody, and on a busy computer not at once. So the part is
                  // told by its name first, and the address after it, which also brings it into view
                  const part = s.href.split("/settings#")[1];
                  if (!part) return;
                  window.dispatchEvent(new CustomEvent(OPEN_PART, { detail: part }));
                  for (const ms of [60, 400]) setTimeout(() => window.location.hash === `#${part}` && window.dispatchEvent(new HashChangeEvent("hashchange")), ms);
                }}
                className="flex min-w-0 flex-col gap-0.5 rounded-lg px-3 py-2 transition-colors hover:bg-white/[0.05]"
              >
                <span className="text-[13px] font-medium text-ink">{s.label}</span>
                <span className="text-[12px] leading-[1.45] text-ink-dim">{s.what}</span>
                <span className="text-[11px] text-ink-faint">{s.where}</span>
              </Link>
            )}
          />
          {!found.length && <p className="px-3 py-2 text-[13px] text-ink-dim">{`No setting goes by “${q.trim()}”.`}</p>}
          {(!found.length || isQuestion(q)) && (
            <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("mc-open-palette", { detail: { q: q.trim() } }))} className="self-start rounded-lg px-3 py-2 text-left text-[13px] font-medium text-[var(--page-accent)] hover:bg-white/[0.05]">
              Look in the whole app, with the answers from the manual
            </button>
          )}
          <p className="front-note px-3 pb-1 pt-2 text-[11px] text-ink-faint">Settings that take a key, open a window or loosen what a machine allows are changed on one of your machines, not through the web front.</p>
        </div>
      )}
    </section>
  );
}
