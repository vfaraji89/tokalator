import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Loaded, Range, Tokalog } from '../types'
import { draw } from './draw'

const PANE = { id: 'tokalator', title: 'Tokalator' }
const RANGES = [['today', 'Today'], ['week', 'Week'], ['year', 'Year']] as const

const loaded = atom({ plugin: 'tokalator', key: 'loaded' } as const, { data: null, error: null }, { shape: 'loaded-1' })
const range = atom({ plugin: 'tokalator', key: 'range' } as const, 'week', { shape: 'range-1' })

async function load($: EngineInterface) {
  let next: Loaded
  try {
    const env = await $.process.hookEnv()
    const ran = await $.process.run(['node', `${env.CLAUDE_PLUGIN_ROOT}/mcp/tokalog.mjs`, '--json'], { env })
    if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n')[0] || `tokalog stopped with code ${ran.exitCode}`)
    next = { data: JSON.parse(ran.stdout) as Tokalog, error: null }
  } catch (err) {
    next = { data: null, error: err instanceof Error ? err.message : String(err) }
  }
  await update($, loaded, old => ({ data: next.data ?? old.data, error: next.error }))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'tokalator-panel', description: 'Show your Claude Code usage in the Tokalator panel' })
    return next(e)
  })

  on('command.run', { command: 'tokalator-panel' }, async $ => {
    await $.ui.open(PANE)
    await load($)
    return { text: 'Tokalator panel opened.' }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (!e.agentId && (await read($, loaded)).data) void load($)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE.id }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { data, error } = await read($, loaded)
    const shown: Range = await read($, range)

    if (!data && error) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text>Could not read your usage: {error}</Text>
          <Button key="retry" onPress={() => load($)}>Try again</Button>
        </Box>
      )
    }
    if (!data) return <Text dimColor>Reading your Claude Code history.</Text>
    if (!data.since) return <Text dimColor>No Claude Code usage recorded yet.</Text>

    const picture = draw(data, shown)
    const Svg = e.surface === 'terminal' ? null : $.ui.resolve(e).Svg

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          {RANGES.map(([key, label]) => (
            <Button key={key} variant={shown === key ? 'primary' : 'secondary'} onPress={() => update($, range, () => key)}>
              {label}
            </Button>
          ))}
          <Button key="refresh" plain dimColor onPress={() => load($)}>Refresh</Button>
        </Box>
        {Svg ? <Svg source={picture.source} alt={picture.alt} isInteractive /> : <Text>{picture.alt}</Text>}
        {data.insight && (
          <Text>
            {data.insight.text}
            {data.insight.command ? ` Try ${data.insight.command}` : ''}
          </Text>
        )}
        {error && <Text dimColor>Could not refresh: {error}</Text>}
      </Box>
    )
  })
}
