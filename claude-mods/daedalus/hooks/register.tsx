import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FleetAction, FleetBoard, FleetItem } from '../types'

// Daedalus (the owner's fleet of AI machines) runs on this computer at 127.0.0.1:3000.
// This mod shows its Board beside the chat and lets Claude ask it things.
// Everything goes through the app's own API on this machine; nothing leaves it.
const BASE = 'http://127.0.0.1:3000'
const PANE = 'daedalus'
const EVERY_MS = 15_000

const EMPTY: FleetBoard = { at: 0, counts: { waiting: 0, pending: 0, running: 0, done: 0, failed: 0 }, waiting: [], running: [], failed: [], cards: [], machinesUp: 0, machines: 0 }
const board = atom({ plugin: 'daedalus', key: 'board' } as const, EMPTY, { shape: 'board-2' })

type RawAction = { label?: string; style?: string; method?: string; path?: string; body?: unknown }
type RawItem = { id?: string; kind?: string; kindLabel?: string; title?: string; detail?: string; state?: string; machine?: string; engine?: string; actions?: RawAction[] }

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
const item = (r: RawItem): FleetItem => ({
  id: String(r.id ?? ''),
  kind: clip(r.kindLabel ?? r.kind, 24),
  title: clip(r.title, 110),
  detail: r.detail ? clip(r.detail, 140) : undefined,
  machine: r.machine,
  engine: r.engine,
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

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'daedalus', description: 'Show what the Daedalus fleet is doing, and what waits on you, in a pane' })
    await $.tool.register({
      name: 'ask',
      description:
        "Ask Daedalus, the owner's own control centre for their fleet of AI machines, in plain words: what is running, what waits on the owner, which machines are up, usage, Work tasks, or to do something (start a task, pause the fleet, send work to a machine). It answers, or proposes ONE change as a card that does nothing until the owner approves it. You cannot approve it: tell the owner what was proposed and that the Yes / No buttons are in the Daedalus pane.",
      inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'The question or request, in plain words' } }, required: ['text'] },
    })
    void $.ui.open({ id: PANE, title: 'Daedalus' })
    void refresh($)
    $.clock.every(EVERY_MS, () => refresh($))

    return next(e)
  })

  on('command.run', { command: 'daedalus' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Daedalus' })
    await refresh($)

    return { text: 'Daedalus pane opened.' }
  })

  on('tool.call', { tool: 'mcp__daedalus__ask' }, async ($, e) => {
    const text = clip((e as unknown as { text?: string }).text, 2000)
    if (!text) return { deny: 'Say what to ask Daedalus.' }
    const { ok, j } = await talos($, { op: 'command', text })
    if (!ok || j.error) return { deny: `Daedalus: ${clip(j.error ?? 'no answer', 300)}` }
    const card = j.card as { id?: string; text?: string } | undefined
    if (card) void refresh($)
    return { result: card ? `${String(j.say ?? '')}\n\nProposed change (nothing has run). The owner approves or cancels it with the Yes / No buttons in the Daedalus pane, within 10 minutes:\n${String(card.text ?? '')}` : String(j.say ?? '') }
  }).catch(() => ({ deny: 'Daedalus: asking it failed. Is it running on this machine?' }))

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
          {it.detail ? ` · ${it.detail}` : ''}
        </Text>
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
