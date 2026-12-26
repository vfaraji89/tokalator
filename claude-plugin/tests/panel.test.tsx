import { expect, mock, test } from 'claude-code/testing'

import { draw } from '../hooks/draw'
import type { Tokalog, Totals } from '../types'

const totals = (tokens: number): Totals => ({ tokens, prompts: 1, requests: 2, tools: 3, sessions: 1, projects: 1, cacheHit: 0.95, cost: 1.5, unpriced: 0 })
const DATA: Tokalog = {
  since: '2026-10-03',
  ranges: { today: totals(1000), week: totals(2_500_000), year: totals(3_000_000_000) },
  yearLabel: '2026',
  streak: 1,
  heat: [[{ day: '2026-12-26', tokens: 5, level: 4 }]],
  perPrompt: null,
  mix: [{ family: 'Opus', share: 1 }],
  projects: [{ name: 'a<b>&"c"', tokens: 5, share: 1 }],
  insight: { text: 'Turns looped on errors.', command: '/rewind' },
}
const COMMAND = { command: 'tokalator-panel', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } } as const
const PANE = {
  plugin: 'tokalator',
  component: 'Pane',
  requestId: 'tokalator',
  props: { title: 'Tokalator', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('the panel shows usage and switches range, on every surface', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tokalator-panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/plugin' } }))
  on('process.run', (_, e) => {
    expect(e.argv).toEqual(['node', '/plugin/mcp/tokalog.mjs', '--json'])
    return { value: { exitCode: 0, stdout: JSON.stringify(DATA), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', () => ({ text: '' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(COMMAND)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Turns looped on errors/ })).toBeDefined()
    if (surface === 'desktop') {
      await ui.press({ key: 'year' })
      expect((await ui.find({ type: 'Svg' }))?.props.alt).toContain('3.0B tokens')
    }
    await ui.unmount()
  }
})

test('names from the ledger are escaped in the drawing', () => {
  const { source } = draw(DATA, 'week')
  expect(source).toContain('a&lt;b&gt;&amp;&quot;c&quot;')
  expect(source.includes('a<b>')).toBe(false)
})

test('a failed read says why', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tokalator-panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/plugin' } }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'ledger is damaged', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /ledger is damaged/ })).toBeDefined()
  await ui.unmount()
})

test('nothing opens or runs until the panel is asked for', async ($, on) => {
  const clock = mock.clock(on)
  let opened = 0
  let runs = 0
  on('command.register', () => ({ value: { command: 'tokalator-panel' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.open', () => {
    opened++
    return { value: { isPlaced: true } }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/plugin' } }))
  on('process.run', () => {
    runs++
    return { value: { exitCode: 0, stdout: JSON.stringify(DATA), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const done = { answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as const

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.complete(done)
  await clock.settle()
  expect([opened, runs]).toEqual([0, 0])

  await $.command.run(COMMAND)
  expect([opened, runs]).toEqual([1, 1])
  await $.turn.complete(done)
  await clock.settle()
  expect(runs).toBe(2)
})
