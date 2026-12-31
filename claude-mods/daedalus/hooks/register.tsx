import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FleetAction, FleetBoard, FleetItem } from '../types'

// Daedalus (the owner's fleet of AI machines) runs on this computer at 127.0.0.1:3000.
// This mod shows its Board beside the chat. Asking it things is the plugin's MCP server (mcp/server.mjs):
// a tool registered from here ($.tool.register) connected but never listed its tools in this build.
// Everything goes through the app's own API on this machine; nothing leaves it.
const BASE = 'http://127.0.0.1:3000'
const PANE = 'daedalus'
const EVERY_MS = 15_000
const INBOX_MS = 5_000

const EMPTY: FleetBoard = { at: 0, counts: { waiting: 0, pending: 0, running: 0, done: 0, failed: 0 }, waiting: [], running: [], failed: [], recent: [], cards: [], machinesUp: 0, machines: 0 }
const board = atom({ plugin: 'daedalus', key: 'board' } as const, EMPTY, { shape: 'board-3' })

type RawAction = { label?: string; style?: string; method?: string; path?: string; body?: unknown }
type RawItem = { id?: string; kind?: string; kindLabel?: string; title?: string; detail?: string; state?: string; machine?: string; engine?: string; actions?: RawAction[]; asked?: string; answer?: string; href?: string; hrefLabel?: string; at?: number; words?: { text?: string; quiet?: boolean }; steps?: unknown[] }

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
// rule 249: a card whose ten minutes are over is pressed on Daedalus's own page, which shows its whole message
const late = (r: RawItem) => (r.actions ?? []).some(a => (a.body as { late?: unknown } | undefined)?.late === true)
// …and so is one card for several steps: they are read and ticked there (rule 310)
const item = (raw: RawItem): FleetItem => fleetItem(late(raw) || raw.steps?.length ? { ...raw, href: '/inbox', hrefLabel: 'Read and answer', actions: [] } : raw)
const fleetItem = (r: RawItem): FleetItem => ({
  id: String(r.id ?? ''),
  kind: clip(r.kindLabel ?? r.kind, 24),
  title: clip(r.title, 110),
  // a card that sends a message: how it starts, so the person sees what a yes is for (rule 249)
  detail: r.kind === 'card' && r.words?.text && !r.words.quiet ? clip(`“${clip(r.words.text, 220)}” ${r.detail ?? ''}`, 340) : r.detail ? clip(r.detail, 140) : undefined,
  machine: r.machine,
  engine: r.engine,
  asked: r.asked ? clip(r.asked, 220) : undefined,
  answer: r.answer ? clip(r.answer, 420) : undefined,
  // a page of Daedalus itself, never an address an item names
  href: typeof r.href === 'string' && r.href.startsWith('/') && !r.href.startsWith('//') ? r.href : r.hrefLabel ? '/inbox' : undefined, // another network's page opens from the Inbox
  hrefLabel: r.hrefLabel ? clip(r.hrefLabel, 24) : undefined,
  // only calls to Daedalus's own API on this machine, never an address an item names
  actions: (r.actions ?? [])
    .filter(a => typeof a.path === 'string' && a.path.startsWith('/api/') && typeof a.label === 'string')
    .slice(0, 3)
    .map(a => ({ label: clip(a.label, 24), method: a.method === 'POST' ? 'POST' : 'GET', path: a.path as string, body: a.body, primary: a.style === 'primary' })),
})

async function refresh($: EngineInterface, note?: string) {
  try {
    const r = await $.http.fetch(`${BASE}/api/board`)
    if (!r.ok) throw new Error(`Daedalus answered ${r.status}`)
    const j = JSON.parse(r.text) as { items?: RawItem[]; counts?: FleetBoard['counts']; machines?: { online?: boolean }[] }
    const items = j.items ?? []
      // changes Claude (or Talos, or JARVIS) proposed that still wait for the owner's yes
      let cards: FleetBoard['cards'] = []
      try {
        const cr = await $.http.fetch(`${BASE}/api/talos?what=cards`)
        const cj = JSON.parse(cr.text) as { cards?: { id?: string; summary?: string; status?: string; hostLabel?: string; expiresAt?: number }[] }
        cards = (cj.cards ?? []).filter(k => k.status === 'waiting' && (k.expiresAt ?? 0) > Date.now()).slice(0, 5).map(k => ({ id: String(k.id ?? ''), summary: clip(k.summary, 160), machine: k.hostLabel }))
      } catch {
        /* the board still shows */
      }
    const pick = (state: string, n: number) => items.filter(i => i.state === state).slice(0, n).map(item)
    const next: FleetBoard = {
      at: Date.now(),
      counts: { ...EMPTY.counts, ...(j.counts ?? {}) },
      waiting: pick('waiting', 8),
      running: pick('running', 8),
      failed: pick('failed', 4),
      // what you asked from Daedalus lately and how each answer starts (newest first, last 12 hours)
      recent: items
        .filter(i => i.state === 'done' && i.kind === 'job' && i.asked && i.answer && Date.now() - (i.at ?? 0) < 12 * 3600e3)
        .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
        .slice(0, 4)
        .map(item),
      machinesUp: (j.machines ?? []).filter(m => m.online).length,
      machines: (j.machines ?? []).length,
      cards,
      note,
    }
    await update($, board, () => next)
    const c = next.counts
    $.ui.status(c.waiting || c.running ? `Daedalus: ${c.waiting ? `${c.waiting} waiting on you` : ''}${c.waiting && c.running ? ' · ' : ''}${c.running ? `${c.running} running` : ''}` : undefined)
  } catch (err) {
    await update($, board, b => ({ ...b, error: `Can't reach Daedalus on this machine (${clip((err as Error).message, 80)}).`, note }))
  }
}

async function talos($: EngineInterface, body: Record<string, unknown>) {
  const r = await $.http.fetch(`${BASE}/api/talos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  let j: Record<string, unknown> = {}
  try {
    j = JSON.parse(r.text) as Record<string, unknown>
  } catch {
    /* not JSON */
  }
  return { ok: r.ok, j }
}

type Message = { id?: string; text?: string; now?: boolean }
/** which Claude Code this session runs on: Daedalus gives words for a session at work only where they can be read (rule 293) */
let version = ''
/** what the session has read, until Daedalus knows it */
let heard: string[] = []

/**
 * Messages sent from Daedalus to THIS session while it is open: asked for every few seconds, and submitted
 * here as if typed, so the open window answers them itself (one conversation, not a second copy).
 * Asking is also what tells Daedalus this session is open and listening.
 */
async function deliver($: EngineInterface) {
  try {
    const id = await $.session.id()
    if (!/^[\w-]{8,80}$/.test(id)) return
    if (!version) version = await $.session.version().then(v => v.version, () => '0')
    const said = heard.slice(0, 20)
    const r = await $.http.fetch(`${BASE}/api/hub/inbox?session=${id}&v=${encodeURIComponent(version)}${said.length ? `&entered=${said.join(',')}` : ''}`)
    if (!r.ok) return
    heard = heard.filter(x => !said.includes(x))
    const list = (JSON.parse(r.text) as { messages?: Message[] }).messages ?? []
    const submit = async (m: Message) => {
      const text = String(m.text ?? '').trim()
      if (!text) return
      // wait: false puts it into the turn that is running, after the tool at work; otherwise it waits until the session is idle
      await $.prompt.submit(m.now ? { text, asUser: true, wait: false } : { text, asUser: true })
      if (m.id) heard.push(String(m.id))
    }
    for (const m of list) if (m.now) void submit(m).catch(() => {})
    for (const m of list) if (!m.now) await submit(m)
  } catch {
    /* Daedalus isn't running: nothing to deliver */
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'daedalus', description: 'Show what the Daedalus fleet is doing, and what waits on you, in a pane' })
    void $.ui.open({ id: PANE, title: 'Daedalus' })
    void refresh($)
    $.clock.every(EVERY_MS, () => refresh($))
    $.clock.every(INBOX_MS, () => deliver($))

    return next(e)
  })

  on('command.run', { command: 'daedalus' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Daedalus' })
    await refresh($)

    return { text: 'Daedalus pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    const b = await read($, board)
    const c = b.counts
    const act = (it: FleetItem, a: FleetAction) => async () => {
      try {
        const r = await $.http.fetch(`${BASE}${a.path}`, { method: a.method, headers: { 'content-type': 'application/json' }, body: a.method === 'POST' ? JSON.stringify(a.body ?? {}) : undefined })
        let err = ''
        try {
          err = String((JSON.parse(r.text) as { error?: string }).error ?? '')
        } catch {
          /* not JSON */
        }
        await refresh($, r.ok && !err ? `${a.label}: done (${clip(it.title, 50)})` : `${a.label} didn't work: ${clip(err || `status ${r.status}`, 120)}`)
      } catch (err) {
        await refresh($, `${a.label} didn't work: ${clip((err as Error).message, 120)}`)
      }
    }
    // pressed by the person, never called by the model: the only way a proposed change runs from here
    const decide = (id: string, reply: 'yes' | 'no') => async () => {
      const { ok, j } = await talos($, { op: 'confirm', id, reply })
      await refresh($, !ok || j.error ? `That didn't work: ${clip(j.error ?? 'no answer', 140)}` : reply === 'yes' ? `Done: ${clip(j.status ?? 'done', 40)}` : 'Cancelled.')
    }
    const row = (it: FleetItem, withActions: boolean) => (
      <Box key={it.id} flexDirection="column" marginTop="xs">
        <Text bold>{it.title}</Text>
        <Text dimColor>
          {[it.kind, it.machine, it.engine].filter(Boolean).join(' · ')}
          {it.detail && !it.answer ? ` · ${it.detail}` : ''}
        </Text>
        {it.asked && <Text>You asked: {it.asked}</Text>}
        {it.answer && <Text dimColor>Answer: {it.answer}</Text>}
        {it.answer && it.href && <Link href={`http://localhost:3000${it.href}`}>Read the whole answer</Link>}
        {/* rule 247: words to other people are read on the page it opens, never sent from here */}
        {withActions && !it.answer && it.hrefLabel && it.href && <Link href={`http://localhost:3000${it.href}`}>{it.hrefLabel}</Link>}
        {withActions && it.actions.length > 0 && (
          <Box flexDirection="row" gap="sm">
            {it.actions.map(a => (
              <Button key={`${it.id}-${a.label}`} variant={a.primary ? 'primary' : 'secondary'} onPress={act(it, a)}>
                {a.label}
              </Button>
            ))}
          </Box>
        )}
      </Box>
    )

    return (
      <Box flexDirection="column" gap="sm">
        <Text>
          <Text bold>{c.running}</Text> running · <Text bold>{c.waiting}</Text> waiting on you · {c.pending} pending · {c.failed} failed
        </Text>
        <Text dimColor>
          {b.machines ? `${b.machinesUp} of ${b.machines} machines up` : 'Loading…'}
          {b.at ? ` · checked ${Math.max(0, Math.round((Date.now() - b.at) / 1000))}s ago` : ''}
        </Text>
        {b.error && <Text color="error">{b.error}</Text>}
        {b.note && <Text>{b.note}</Text>}

        {b.cards.length > 0 && <Text bold>Proposed changes: your yes or no</Text>}
        {b.cards.map(k => (
          <Box key={`card-${k.id}`} flexDirection="column" marginTop="xs">
            <Text>{k.summary}</Text>
            {k.machine && <Text dimColor>on {k.machine}</Text>}
            <Box flexDirection="row" gap="sm">
              <Button key={`yes-${k.id}`} variant="primary" onPress={decide(k.id, 'yes')}>
                Yes, do it
              </Button>
              <Button key={`no-${k.id}`} onPress={decide(k.id, 'no')}>
                No
              </Button>
            </Box>
          </Box>
        ))}

        <Text bold>Waiting on you</Text>
        {b.waiting.length === 0 ? <Text dimColor>Nothing right now.</Text> : b.waiting.map(it => row(it, true))}

        <Text bold>Running now</Text>
        {b.running.length === 0 ? <Text dimColor>Nothing is running.</Text> : b.running.map(it => row(it, false))}

        {b.recent.length > 0 && <Text bold>Answered lately</Text>}
        {b.recent.map(it => row(it, false))}

        {b.failed.length > 0 && <Text bold>Didn’t finish</Text>}
        {b.failed.map(it => row(it, true))}

        <Box flexDirection="row" gap="sm" marginTop="sm">
          <Button key="refresh" onPress={() => refresh($)}>
            Refresh
          </Button>
          <Link href="http://localhost:3000/city">Open the Board</Link>
          <Link href="http://localhost:3000/work">Work</Link>
        </Box>
      </Box>
    )
  })
}
