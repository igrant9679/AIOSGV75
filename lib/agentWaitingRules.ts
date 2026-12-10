/**
 * Rule 147: what the owner's agents (email, watcher, meetings, spend, site health, client pulse) are waiting on the
 * owner for, as Board items. Pure (no imports; scripts/test-agent-waiting.mjs). Every button is a plain call to the
 * agent's own API, which the machine it is pressed on passes to the agents' home (rule 143's `agentRoute`). Items carry
 * `told`: the agent already notified the owner itself, so the Inbox's push doesn't say it twice.
 */

export interface AgentAction {
  label: string;
  style?: "primary" | "danger";
  method: "POST";
  path: string;
  body: Record<string, unknown>;
  said?: string;
}
export interface AgentItem {
  id: string;
  kind: "agent";
  kindLabel: string;
  title: string;
  detail?: string;
  state: "waiting";
  at?: number;
  href: string;
  actions: AgentAction[];
  told: true;
}

export interface AgentFacts {
  mail?: {
    pending: { id: string; at: number; from: string; subject: string; why: string }[];
    asked: { id: string; at: number; from: string; text: string; by?: string }[];
  };
  watch?: { id: string; at: number; watchName: string; summary: string; draft: { kind: "email" | "message"; to: string; subject?: string } }[];
  meetings?: { key: string; title: string; end: number; to: string; subject: string; text: string }[];
  spend?: { key: string; kind: string; text: string; at?: number }[];
  sites?: { id: string; name: string; at: number; high: number; medium: number; first: string }[];
  pulse?: { id: string; client: string; at: number; subject: string; to?: string }[];
}

const DAY = 86_400_000;
const PLACEHOLDER = /\[(what we agreed|next steps)\]/i;
const nameOf = (from: string) => (/^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1] ?? from).trim().slice(0, 60);
const board = (id: string): AgentAction => ({ label: "Dismiss", method: "POST", path: "/api/board", body: { action: "dismiss", ids: [id] } });

export function agentItems(f: AgentFacts, now = Date.now()): AgentItem[] {
  const out: AgentItem[] = [];
  const push = (i: Omit<AgentItem, "kind" | "state" | "told">) => out.push({ ...i, kind: "agent", state: "waiting", told: true });

  // email: messages it wouldn't move without the owner's OK (one item, they are decided together on /mail)
  const pend = f.mail?.pending ?? [];
  if (pend.length) {
    const newest = [...pend].sort((a, b) => b.at - a.at)[0];
    push({
      id: `agent:mail:pending:${newest.id}`,
      kindLabel: "Email agent",
      title: pend.length === 1 ? `An email waits for your OK: ${newest.subject.slice(0, 80)}` : `${pend.length} emails wait for your OK`,
      detail: pend.slice(0, 3).map((p) => `${nameOf(p.from)}: ${p.subject.slice(0, 60)} (${p.why.slice(0, 60)})`).join(" · "),
      at: newest.at,
      href: "/mail",
      actions: pend.length === 1 ? [{ label: "Yes", style: "primary", method: "POST", path: "/api/mail", body: { action: "decide", id: newest.id, yes: true } }, { label: "No", method: "POST", path: "/api/mail", body: { action: "decide", id: newest.id, yes: false } }] : [],
    });
  }
  // email: someone asked the owner for something (the newest five)
  for (const a of [...(f.mail?.asked ?? [])].sort((x, y) => y.at - x.at).slice(0, 5))
    push({
      id: `agent:mail:asked:${a.id}`,
      kindLabel: "Asked of you (email)",
      title: a.text.slice(0, 140),
      detail: `From ${nameOf(a.from)}${a.by ? `, by ${a.by}` : ""}`,
      at: a.at,
      href: "/mail",
      actions: [{ label: "Done", style: "primary", method: "POST", path: "/api/mail", body: { action: "followup", id: a.id, status: "done" } }, { label: "Dismiss", method: "POST", path: "/api/mail", body: { action: "followup", id: a.id, status: "dismissed" } }],
    });
  // watcher: drafts waiting for Send
  for (const c of f.watch ?? []) {
    if (now - c.at > 7 * DAY) continue;
    push({
      id: `agent:watch:${c.id}`,
      kindLabel: "Website watcher",
      title: `${c.watchName}: ${c.summary.slice(0, 120)}`,
      detail: c.draft.kind === "email" ? `A drafted email to ${c.draft.to}${c.draft.subject ? `: ${c.draft.subject}` : ""}` : `A drafted message for ${c.draft.to || "the site"}: copy it on the Watcher page and send it there yourself.`,
      at: c.at,
      href: "/watch",
      actions: [...(c.draft.kind === "email" ? [{ label: "Send the email", style: "primary" as const, method: "POST" as const, path: "/api/web-watch", body: { action: "draft", change: c.id, decision: "send" }, said: "Sent from your mailbox." }] : []), { label: "Dismiss", method: "POST", path: "/api/web-watch", body: { action: "draft", change: c.id, decision: "dismiss" } }],
    });
  }
  // meetings: follow-ups drafted and not sent (three days)
  for (const m of f.meetings ?? []) {
    if (now - m.end > 3 * DAY) continue;
    const gaps = PLACEHOLDER.test(m.text);
    push({
      id: `agent:meeting:${m.key}`,
      kindLabel: "Meeting follow-up",
      title: `Follow-up for ${m.title.slice(0, 100)}`,
      detail: gaps ? "Drafted with gaps for what was agreed: fill them in on the Meetings page, then send." : `To ${m.to}: ${m.subject}`,
      at: m.end,
      href: "/meetings",
      actions: [...(gaps || !m.to ? [] : [{ label: "Send", style: "primary" as const, method: "POST" as const, path: "/api/meetings", body: { action: "send", key: m.key, to: m.to, subject: m.subject, text: m.text }, said: "Sent from your mailbox." }]), { label: "Dismiss", method: "POST", path: "/api/meetings", body: { action: "dismiss", key: m.key } }],
    });
  }
  // spend: what it is warning about now (renewals, price rises, bills due, unused)
  for (const s of f.spend ?? []) {
    const id = `agent:spend:${s.key}`;
    push({ id, kindLabel: s.kind === "due" ? "Bill due" : s.kind === "renews-soon" ? "Renewal soon" : s.kind === "price-up" ? "Price went up" : "Still using it?", title: s.text.slice(0, 160), at: s.at, href: "/spend", actions: [board(id)] });
  }
  // site health: a site with serious problems now
  for (const s of f.sites ?? []) {
    if (!s.high) continue;
    const id = `agent:site:${s.id}:${s.high}:${s.first.slice(0, 40)}`;
    push({ id, kindLabel: "Site health", title: `${s.name}: ${s.high} serious problem${s.high === 1 ? "" : "s"}`, detail: `${s.first.slice(0, 160)}${s.medium ? ` (and ${s.medium} more to fix)` : ""}`, at: s.at, href: "/sites", actions: [{ label: "Check again", style: "primary", method: "POST", path: "/api/site-health", body: { action: "check", id: s.id }, said: "Queued: results in a minute or two." }, board(id)] });
  }
  // client pulse: this week's drafts not sent
  for (const p of f.pulse ?? []) {
    if (now - p.at > 6 * DAY) continue;
    const id = `agent:pulse:${p.id}`;
    push({ id, kindLabel: "Client update", title: `${p.client}: this week's update is drafted`, detail: p.to ? `${p.subject} · to ${p.to}` : `${p.subject} · no recipient saved yet: edit and email it from the Client pulse page.`, at: p.at, href: "/pulse", actions: [...(p.to ? [{ label: "Email it", style: "primary" as const, method: "POST" as const, path: "/api/client-pulse", body: { action: "send", id: p.id }, said: `Sent to ${p.to}.` }] : []), board(id)] });
  }
  return out;
}
