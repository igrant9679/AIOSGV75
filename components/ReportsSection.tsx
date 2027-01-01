"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ACCENTS } from "@/lib/accents";
import { REPORT_DEFS, REPORT_GROUPS, reportGlyph, reportHref, reportIn, type ReportDef } from "@/lib/reportList";
import Panel from "./ui/Panel";
import PhoneFold from "./ui/PhoneFold";
import Glyph, { GlyphPicture } from "./ui/Glyph";
import FleetWork from "./FleetWork";
import ProjectReportsPanel from "./ProjectReportsPanel";
import ReportView from "./ReportView";
import { useNamePage } from "./usePageName";

/**
 * /reports: what the fleet did, the projects' own reports, and the ready-made ones. A ready-made report opens as a page of its own with an address
 * (rule 357): it used to appear below all twenty-five of them, so on a phone a tap seemed to do nothing.
 */
export default function ReportsSection() {
  const asked = useSearchParams();
  const [defs, setDefs] = useState<ReportDef[]>(REPORT_DEFS);
  useEffect(() => {
    // the machines of another network may know fewer, or more
    fetch("/api/reports")
      .then((r) => r.json())
      .then((j: { reports?: ReportDef[] }) => j.reports?.length && setDefs(j.reports))
      .catch(() => {});
  }, []);

  const def = reportIn(asked.toString(), defs);
  useNamePage(def?.title ?? null);

  // the list stays as it is behind an open report, and Back comes back to the place in it
  const place = useRef(0);
  const pressed = useRef(false);
  const pick = (id: string) => {
    place.current = window.scrollY;
    pressed.current = true;
    window.history.pushState(null, "", reportHref(id));
  };
  const back = () => {
    if (pressed.current) window.history.back();
    else window.history.replaceState(null, "", "/reports");
  };
  const open = def?.id;
  const was = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (open === was.current) return;
    window.scrollTo(0, open ? 0 : place.current);
    if (!open) pressed.current = false;
    // the keyboard goes on from there: at the way back, then at the report that was open
    const at = open ? pressed.current && "report-back" : was.current && `report-${was.current}`;
    if (at) document.getElementById(at)?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);

  return (
    <>
      {def && <ReportView key={def.id} def={def} back={back} />}
      <div className={def ? "hidden" : "flex flex-col gap-4"}>
        <FleetWork />
        <ProjectReportsPanel />
        <Panel title="Ready-made reports">
          <div className="flex flex-col p-4 sm:gap-5">
            <p className="pb-2 text-[12px] leading-5 text-ink-faint sm:pb-0">
              {defs.length} looks at what Daedalus keeps: numbers, charts and tables, to read here, download or keep in the vault.
            </p>
            {REPORT_GROUPS.map((g) => {
              const list = defs.filter((d) => d.category === g.id);
              if (!list.length) return null;
              return (
                <PhoneFold key={g.id} title={g.label} says={list.map((d) => d.title).join(", ")} className="max-sm:border-t max-sm:border-line">
                  <h3 className="pb-2 text-[13px] font-semibold text-ink-dim max-sm:hidden">{g.label}</h3>
                  <div className="grid gap-2 max-sm:pb-3 sm:grid-cols-2 lg:grid-cols-3">
                    {list.map((d) => (
                      <button key={d.id} id={`report-${d.id}`} type="button" onClick={() => pick(d.id)} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line px-3 py-2.5 text-left transition-colors hover:border-[color:var(--ac-violet)] hover:bg-white/[0.04]">
                        <Glyph
                          of={reportGlyph(d)}
                          calm={
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full [&_svg]:h-3.5 [&_svg]:w-3.5" style={{ background: ACCENTS[d.accent].soft, color: ACCENTS[d.accent].base }}>
                              <GlyphPicture of={reportGlyph(d)} />
                            </span>
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13.5px] font-semibold text-ink">{d.title}</span>
                          <span className="block text-[11.5px] leading-4 text-ink-faint">{d.tagline}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </PhoneFold>
              );
            })}
          </div>
        </Panel>
      </div>
    </>
  );
}
