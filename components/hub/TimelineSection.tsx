"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import Panel from "../ui/Panel";
import EmptyState from "../ui/EmptyState";
import type { ActivitySource, ActivityItem } from "@/lib/activity";
import { useSort } from "./SortControl";
import { ACTIVITY_SORTS } from "./sorts";
import { LAUNCH_SURFACE_META, LAUNCH_SURFACE_ORDER, type LaunchSurface } from "@/lib/launchSurface";
import ShortRuns from "./ShortRuns";
import FewFirst from "../ui/FewFirst";
import PhoneFold from "../ui/PhoneFold";
import { counted } from "@/lib/countWords";
import { sessionHref } from "@/lib/sessionAddress";
import { SESSION_KEY_RE } from "@/lib/sessionTools";
import { useHub, SourcePill, StatusDot, ViaTag, HubError, IndexingNote, Chip, SOURCE_META, ago, clockTime, dayLabel, stamp, timesTitle } from "./common";


/** A day's worth and a bit: the rest comes a page at a time (rule 351). */
const FEW = 40;
const STEP = 60;

/** Where a row leads: its own page, else the session's (rule 343). */
const hrefOf = (i: ActivityItem): string | undefined => i.href ?? (SESSION_KEY_RE.test(i.id) ? sessionHref(i.id) : undefined);

/** Timeline — one stream of every AI action, filterable by tool, machine and project. */
export default function TimelineSection() {
  const { hub, error } = useHub();
  const [q, setQ] = useState("");
  const [source, setSource] = useState<ActivitySource | "all">("all");
  const [host, setHost] = useState("all");
  const [project, setProject] = useState("all");
  const [via, setVia] = useState<LaunchSurface | "all">("all");

  const [showOwn, setShowOwn] = useState(false);
  const ownCount = useMemo(() => (hub?.items ?? []).filter((i) => i.own).length, [hub]);
  // rule 336: the machines' small runs stand behind one line; who searches finds them too
  const items = useMemo(() => (hub?.items ?? []).filter((i) => showOwn || !!q.trim() || !i.own), [hub, showOwn, q]);

  const facets = useMemo(() => {
    const sources = new Set<ActivitySource>();
    const hosts = new Set<string>();
    const projects = new Map<string, number>();
    const vias = new Map<LaunchSurface, number>();
    for (const i of items) {
      sources.add(i.source);
      if (!i.retired) hosts.add(i.host); // decommissioned machines aren't a filter choice
      if (i.via) vias.set(i.via, (vias.get(i.via) ?? 0) + 1);
      if (i.project) projects.set(i.project, (projects.get(i.project) ?? 0) + 1);
    }
    return {
      sources: [...sources],
      hosts: [...hosts].sort(),
      vias: LAUNCH_SURFACE_ORDER.filter((v) => vias.has(v)).map((v) => [v, vias.get(v)!] as const),
      projects: [...projects.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p]) => p),
    };
  }, [items]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter(
      (i) =>
        (source === "all" || i.source === source) &&
        (host === "all" || (host === "__retired" ? i.retired : i.host === host)) &&
        (project === "all" || i.project === project) &&
        (via === "all" || i.via === via) &&
        (!needle || `${i.title} ${i.detail ?? ""} ${i.project ?? ""} ${i.agent}`.toLowerCase().includes(needle)),
    );
  }, [items, q, source, host, project, via]);

  const sort = useSort<ActivityItem>("timeline", ACTIVITY_SORTS);
  const timeOf = (i: ActivityItem) => (sort.option.time ? Number(sort.option.get(i)) || 0 : 0);

  const sorted = useMemo(
    () => sort.apply(filtered),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, sort.option.id, sort.dir],
  );
  // Time sorts keep the day headings (by that time); other sorts are one flat list.
  const headingOf = (i: ActivityItem) => (sort.option.time ? (timeOf(i) ? dayLabel(timeOf(i)) : "No date") : `Sorted by ${sort.option.label.toLowerCase()}`);

  const labels = useMemo(() => new Map([...(hub?.machines ?? []).map((m) => [m.host, m.label || m.host] as const), ...(hub?.label ? [[hub.host, hub.label] as const] : [])]), [hub]);
  const machineName = (h: string) => labels.get(h) ?? h;
  const chosen = [
    source === "all" ? "" : SOURCE_META[source].label,
    host === "all" ? "" : host === "__retired" ? "Retired" : machineName(host),
    via === "all" ? "" : LAUNCH_SURFACE_META[via].label,
    project === "all" ? "" : project,
  ].filter(Boolean);

  const waiting = (hub?.items ?? []).filter((i) => i.status === "waiting" || i.status === "running");
  const today = items.filter((i) => dayLabel(i.ts) === "Today");
  const todaysProjects = new Set(today.map((i) => i.project).filter(Boolean)).size;

  return (
    <div className="flex flex-col gap-4">
      <HubError error={error} />
      <IndexingNote hub={hub} />
      <div className="panel flex flex-col gap-2 p-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search titles, projects and agents"
          aria-label="Search all activity"
          className="w-full rounded-lg border border-line bg-transparent px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-line-bright"
        />
        <PhoneFold title="Filters" says={chosen.length ? chosen.join(" · ") : "every tool, machine and project"}>
        <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="panel-title pr-1">Tool</span>
          <Chip active={source === "all"} onClick={() => setSource("all")}>All</Chip>
          {facets.sources.map((s) => (
            <Chip key={s} active={source === s} onClick={() => setSource(s)}>{SOURCE_META[s].label}</Chip>
          ))}
          <span className="panel-title pl-3 pr-1">Machine</span>
          <Chip active={host === "all"} onClick={() => setHost("all")}>All</Chip>
          {facets.hosts.map((h) => (
            <Chip key={h} active={host === h} onClick={() => setHost(h)}>{machineName(h)}</Chip>
          ))}
          {(hub?.items ?? []).some((i) => i.retired) && (
            <Chip active={host === "__retired"} onClick={() => setHost("__retired")} title="History from decommissioned machines">
              Retired
            </Chip>
          )}
        </div>
        {facets.vias.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="panel-title pr-1" title="Where each Claude Code / Codex session was started">Started in</span>
            <Chip active={via === "all"} onClick={() => setVia("all")}>All</Chip>
            {facets.vias.map(([v, n]) => (
              <Chip key={v} active={via === v} onClick={() => setVia(v)} title={LAUNCH_SURFACE_META[v].hint}>
                {LAUNCH_SURFACE_META[v].label} · {n}
              </Chip>
            ))}
          </div>
        )}
        {facets.projects.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="panel-title pr-1">Project</span>
            <Chip active={project === "all"} onClick={() => setProject("all")}>All</Chip>
            {facets.projects.map((p) => (
              <Chip key={p} active={project === p} onClick={() => setProject(p)}>{p}</Chip>
            ))}
          </div>
        )}
        </div>
        </PhoneFold>
        {!q.trim() && <ShortRuns n={ownCount} open={showOwn} onToggle={() => setShowOwn((v) => !v)} className="-mx-1" />}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title={`Activity · ${filtered.length}`} right={sort.control}>
          <div className="flex flex-col p-4 pt-3">
            {!hub && !error && <p className="text-[12px] text-ink-faint">Looking…</p>}
            {today.length > 0 && (
              <p className="text-[12px] text-ink-faint">
                Today: {counted(today.length, "action")} with {counted(new Set(today.map((i) => i.source)).size, "tool")}
                {todaysProjects ? `, on ${counted(todaysProjects, "project")}` : ""}
              </p>
            )}
            {hub && filtered.length === 0 && <EmptyState accent="cyan" title="No matches" hint="Try clearing a filter or the search box." />}
            <FewFirst
              key={`${source}|${host}|${project}|${via}|${q.trim()}|${sort.option.id}|${sort.dir}`}
              of={sorted}
              few={FEW}
              step={STEP}
              className="self-start pt-2"
              draw={(i, n) => {
                const heading = headingOf(i);
                const first = n === 0 || headingOf(sorted[n - 1]) !== heading;
                const href = hrefOf(i);
                const row = (
                  <span className="flex items-center gap-3 border-b border-line py-2" title={i.startedAt ? timesTitle({ startedAt: i.startedAt, updatedAt: i.ts, lastOpenedAt: i.lastOpenedAt }) : undefined}>
                    <span className="w-14 shrink-0 text-[11px] tabular-nums text-ink-faint">
                      {sort.option.time ? (timeOf(i) ? clockTime(timeOf(i)) : "—") : new Date(i.ts).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                    </span>
                    <SourcePill source={i.source} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-semibold text-ink">{i.title}</span>
                      <span className="block truncate text-[11px] text-ink-faint">
                        {[
                          i.project,
                          machineName(i.host),
                          i.detail,
                          i.startedAt && i.startedAt < i.ts - 60_000 ? `started ${stamp(i.startedAt)}` : undefined,
                          i.lastOpenedAt ? `opened ${ago(i.lastOpenedAt)} ago` : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <ViaTag via={i.via} />
                    <StatusDot status={i.status} />
                  </span>
                );
                return (
                  <div key={i.id}>
                    {first && <p className={`panel-title pb-1 ${n ? "pt-4" : "pt-2"}`}>{heading}</p>}
                    {href ? (
                      <Link href={href} className="block transition-colors hover:bg-white/[0.03]">
                        {row}
                      </Link>
                    ) : (
                      row
                    )}
                  </div>
                );
              }}
            />
          </div>
        </Panel>

        {/* what runs or waits comes first on a phone: under the list nobody saw it */}
        <div className="flex flex-col gap-4 max-xl:order-first">
          <Panel title="Open right now" right={waiting.length ? <span className="text-[11px] text-ink-faint">{waiting.length}</span> : undefined}>
            <div className="flex flex-col px-4 py-3">
              {!hub && !error && <p className="text-[12px] text-ink-faint">Looking…</p>}
              {hub && waiting.length === 0 && <EmptyState accent="lime" title="Nothing open" compact />}
              <FewFirst
                of={waiting}
                few={5}
                draw={(i) => {
                  const href = hrefOf(i);
                  const row = (
                    <span className="flex min-h-[36px] items-center gap-2 py-1">
                      <StatusDot status={i.status} />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{i.title}</span>
                      <ViaTag via={i.via} />
                      <span className="text-[11px] tabular-nums text-ink-faint">{ago(i.ts)}</span>
                    </span>
                  );
                  return (
                    <div key={i.id} className="border-b border-line last:border-b-0">
                      {href ? (
                        <Link href={href} className="block transition-colors hover:bg-white/[0.03]">
                          {row}
                        </Link>
                      ) : (
                        row
                      )}
                    </div>
                  );
                }}
              />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
