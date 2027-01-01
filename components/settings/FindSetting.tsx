"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { findSettings } from "@/lib/settingsIndex";
import FewFirst from "../ui/FewFirst";
import { OPEN_PART } from "../ui/folds";

/**
 * Rules 204 and 352: any setting of the whole app by a word, at the top of Settings. It stood as the fourth tab of the second panel, where whoever
 * didn't know where a setting was had to know where the search for it was.
 */
export default function FindSetting() {
  const [q, setQ] = useState("");
  const found = useMemo(() => (q.trim() ? findSettings(q) : []), [q]);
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
          <FewFirst
            key={q.trim()}
            of={found}
            few={6}
            draw={(s) => (
              <Link
                key={`${s.label}${s.href}`}
                href={s.href}
                onClick={() => {
                  setQ("");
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
          {!found.length && <p className="px-3 py-2 text-[13px] text-ink-dim">{`Nothing is called “${q.trim()}”. Try another word, or ask on the Hub.`}</p>}
          <p className="front-note px-3 pb-1 pt-2 text-[11px] text-ink-faint">Settings that take a key, open a window or loosen what a machine allows are changed on one of your machines, not through the web front.</p>
        </div>
      )}
    </section>
  );
}
