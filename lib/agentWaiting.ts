import { agentDay, agentItems, type AgentDay, type AgentFacts, type AgentItem } from "./agentWaitingRules";

/**
 * Rule 147: the agents' waiting items. `gatherAgentFacts` runs on the agents' home (it reads each agent's own data
 * file, only for modules that are on); `agentWaitingItems` is what the Board calls on any machine: here when this is
 * the home, else the home over the LAN (GET /api/agent-waiting?local=1 through the peer read door). A remote answer is
 * kept for a minute (a failure 20 s) so a Board polled every few seconds doesn't ask the home each time; the files on
 * the home stay the truth (rule 1).
 */

export async function gatherAgentFacts(): Promise<AgentFacts> {
  const { moduleOn } = await import("./modules");
  const f: AgentFacts = {};
  if (moduleOn("mail")) {
    try {
      const { mailView } = await import("./mailAgent");
      const m = await mailView();
      f.mail = {
        pending: m.pending.map((p) => ({ id: p.id, at: p.at, from: p.from, subject: p.subject, why: p.action?.why ?? "" })),
        asked: m.followups.filter((x) => x.kind === "asked" && x.status === "open" && !x.stranger).map((x) => ({ id: x.id, at: x.at, from: x.from, text: x.text, by: x.by, levelup: x.levelup })),
        important: m.important.map((x) => ({ id: x.id, at: x.at, from: x.from, subject: x.subject, why: x.why, levelup: x.levelup })),
        invites: m.invites.filter((x) => x.status === "open").map((x) => ({ id: x.id, at: x.at, from: x.from, title: x.title, when: x.when, organizer: x.organizer?.name || x.organizer?.email, location: x.location })),
        // rule 244: failure notices (the other two kinds are listed on the Email page only) and mailboxes that aren't read
        failed: m.looks.filter((x) => x.kind === "failed").map((x) => ({ id: x.id, at: x.at, from: x.from, subject: x.subject, why: x.why })),
        troubles: m.troubles,
        levelup: m.levelup.connected,
        report: m.reports[0] ? { at: m.reports[0].at, line: m.reports[0].text.split("\n")[0] } : undefined,
      };
    } catch {}
  }
  if (moduleOn("webwatch")) {
    try {
      const { watchView } = await import("./webWatch");
      const w = await watchView();
      const names = new Map(w.watches.map((x) => [x.id, x.name]));
      f.watch = w.changes.filter((c) => c.draft?.status === "waiting").map((c) => ({ id: c.id, at: c.at, watchName: names.get(c.watch) ?? "A watch", summary: c.summary, draft: { kind: c.draft!.kind, to: c.draft!.to, subject: c.draft!.subject } }));
    } catch {}
  }
  if (moduleOn("meetings")) {
    try {
      const { meetingsView } = await import("./meetings");
      const m = await meetingsView();
      // only with a calendar connected: none would read as "nothing on the calendar"
      if (m.calendars.some((c) => c.enabled) || m.microsoft.length) f.calendar = m.upcoming.filter((e) => !e.cancelled).map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay, others: e.others.length }));
      f.meetings = m.briefs.filter((b) => b.followUp && !b.followUp.sentAt && !b.followUp.error && b.followUp.text).map((b) => ({ key: b.key, title: b.title, end: b.end, to: b.followUp!.to, subject: b.followUp!.subject, text: b.followUp!.text }));
    } catch {}
  }
  if (moduleOn("spend") && moduleOn("mail")) {
    try {
      const { spendView } = await import("./spend");
      f.spend = (await spendView()).flags.map((x) => ({ key: x.key, kind: x.kind, text: x.text, at: x.at }));
    } catch {}
  }
  if (moduleOn("sitehealth")) {
    try {
      const { siteHealthView } = await import("./siteHealth");
      const v = await siteHealthView();
      f.sites = v.sites.filter((s) => s.enabled).map((s) => {
        const r = v.results[s.id];
        const issues = r?.issues ?? [];
        return { id: s.id, name: s.name, at: r?.at ?? 0, high: issues.filter((i) => i.severity === "high").length, medium: issues.filter((i) => i.severity === "medium").length, first: issues.find((i) => i.severity === "high")?.text ?? "", cert: issues.find((i) => i.kind === "certificate" && i.severity !== "low")?.text };
      });
    } catch {}
  }
  if (moduleOn("clientpulse")) {
    try {
      const { clientPulseView } = await import("./clientPulse");
      const v = await clientPulseView();
      f.pulse = v.drafts.filter((d) => d.text && !d.sentAt).map((d) => ({ id: d.id, client: d.client, at: d.at, subject: d.subject ?? "", to: v.settings.recipients[d.client] }));
    } catch {}
  }
  if (moduleOn("teamsupdates")) {
    try {
      f.teams = (await import("./teamsUpdates")).teamsBoardFacts();
    } catch {}
  }
  if (moduleOn("incidents")) {
    try {
      f.incidents = await (await import("./incidents")).incidentBoard();
    } catch {}
  }
  if (moduleOn("community")) {
    try {
      f.community = await (await import("./community")).communityBoard();
    } catch {}
  }
  return f;
}

export async function localAgentItems(): Promise<AgentItem[]> {
  return agentItems(await gatherAgentFacts());
}

const g = globalThis as unknown as { __mcAgentWaiting?: { at: number; ok: boolean; items: AgentItem[]; host: string } };

export async function agentWaitingItems(): Promise<{ items: AgentItem[]; note?: string }> {
  const { agentHome, homeGet } = await import("./agentHome");
  const home = await agentHome();
  if (home.isThis) return { items: await localAgentItems() };
  const c = g.__mcAgentWaiting;
  if (c && c.host === home.host && Date.now() - c.at < (c.ok ? 60_000 : 20_000)) return { items: c.items, note: c.ok ? undefined : `Couldn't read the agents on ${home.label}` };
  try {
    const r = await Promise.race([homeGet(home, "/api/agent-waiting?local=1"), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 8000))]);
    const items = Array.isArray(r?.items) ? (r.items as AgentItem[]).filter((i) => i && i.kind === "agent" && typeof i.id === "string").slice(0, 60) : [];
    g.__mcAgentWaiting = { at: Date.now(), ok: true, items, host: home.host };
    return { items };
  } catch {
    // an older home has no such endpoint: show nothing rather than an error on every Board
    g.__mcAgentWaiting = { at: Date.now(), ok: false, items: c?.host === home.host ? c.items : [], host: home.host };
    return { items: g.__mcAgentWaiting.items, note: `Couldn't read the agents on ${home.label}` };
  }
}

/** Rule 150: "Today from your agents" for the morning brief, here on the home, else asked of the home (kept 5 minutes). */
export async function localAgentDay(): Promise<AgentDay> {
  return agentDay(await gatherAgentFacts());
}

const gd = globalThis as unknown as { __mcAgentDay?: { at: number; host: string; day: AgentDay | null } };

/** `quick` (the Inbox, rule 228): the last answer at once, asked again behind it; nothing yet = without it after 1.5 s. */
export async function agentDayView(quick = false): Promise<AgentDay | null> {
  const { agentHome } = await import("./agentHome");
  const home = await agentHome();
  if (home.isThis) return localAgentDay();
  const c = gd.__mcAgentDay;
  if (c && c.host === home.host && Date.now() - c.at < 5 * 60_000) return c.day;
  const asked = (dayAsked ??= askDay(home).finally(() => (dayAsked = null)));
  if (!quick) return asked;
  return c && c.host === home.host ? c.day : Promise.race([asked, new Promise<null>((r) => setTimeout(() => r(null), 1_500))]);
}
let dayAsked: Promise<AgentDay | null> | null = null;
async function askDay(home: import("./agentHome").AgentHome): Promise<AgentDay | null> {
  const { homeGet } = await import("./agentHome");
  let day: AgentDay | null = null;
  try {
    const r = await Promise.race([homeGet(home, "/api/agent-waiting?local=1&day=1"), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 10_000))]);
    const d = r?.day as AgentDay | undefined;
    if (d && Array.isArray(d.lines)) day = { lines: d.lines.filter((l) => typeof l === "string").slice(0, 12).map((l) => l.slice(0, 600)), short: typeof d.short === "string" ? d.short.slice(0, 200) : "" };
  } catch {
    // an older home has no such answer: the brief goes without it
  }
  gd.__mcAgentDay = { at: Date.now(), host: home.host, day };
  return day;
}
