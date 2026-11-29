export type FleetAction = { label: string; method: string; path: string; body?: unknown; primary?: boolean }
export type FleetItem = { id: string; kind: string; title: string; detail?: string; machine?: string; engine?: string; actions: FleetAction[] }
export type FleetBoard = {
  at: number
  error?: string
  counts: { waiting: number; pending: number; running: number; done: number; failed: number }
  waiting: FleetItem[]
  running: FleetItem[]
  failed: FleetItem[]
  cards: { id: string; summary: string; machine?: string }[]
  machinesUp: number
  machines: number
  note?: string
}

declare module 'claude-code' {
  interface PluginState {
    daedalus: { board: Shaped<FleetBoard> }
  }
}
