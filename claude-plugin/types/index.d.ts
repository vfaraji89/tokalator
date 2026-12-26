export type Range = 'today' | 'week' | 'year'

export type Totals = {
  tokens: number
  prompts: number
  requests: number
  tools: number
  sessions: number
  projects: number
  cacheHit: number | null
  cost: number
  unpriced: number
}

export type Tokalog = {
  since: string | null
  ranges: Record<Range, Totals>
  yearLabel: string
  streak: number
  heat: { day: string; tokens: number; level: number | null }[][]
  perPrompt: {
    points: { start: string; value: number | null }[]
    first: number
    last: number
    change: number
  } | null
  mix: { family: string; share: number }[]
  projects: { name: string; tokens: number; share: number }[]
  insight: { text: string; command?: string | null } | null
}

export type Loaded = { data: Tokalog | null; error: string | null }

declare module 'claude-code' {
  interface PluginState {
    tokalator: { loaded: Shaped<Loaded>; range: Shaped<Range> }
  }
}
