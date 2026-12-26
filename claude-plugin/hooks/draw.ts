import type { Range, Tokalog } from '../types'

const W = 380
const L = 18
const R = W - 18
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FAMILY: Record<string, string> = { Opus: 'rust', Sonnet: 'ink', Haiku: 'soft', Fable: 'wood' }

const STYLE = `
.bg{fill:#fbf8f3}.hi{fill:#1f1b18}.desc{fill:#6d645c}.line{stroke:#e4dcd1}.track{fill:#ece5da}
.rust{fill:#e0301e}.ink{fill:#3a3a40}.soft{fill:#a39b93}.wood{fill:#d2b48d}.other{fill:#cfc7bc}
.l0{fill:#ece5da}.l1{fill:#f5c8bf}.l2{fill:#ee9486}.l3{fill:#e5523f}.trend{stroke:#3a3a40}
text{font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;font-size:12px}
.h{font-weight:600;font-size:13px}.m{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.k{font-weight:700;font-size:18px;letter-spacing:-.4px}
.b0{stop-color:#b9b9bf}.b1{stop-color:#6e6e75}.b2{stop-color:#2e2e33}.b3{stop-color:#5a5a62}
@media (prefers-color-scheme:dark){
.b0{stop-color:#ffffff}.b1{stop-color:#f3eee8}.b2{stop-color:#d6cec5}.b3{stop-color:#b8afa5}
.bg{fill:#1e1c1a}.hi{fill:#f1ebe4}.desc{fill:#a79e95}.line{stroke:#3a3632}.track{fill:#34302c}
.ink{fill:#e4ddd5}.soft{fill:#8a827a}.other{fill:#57514b}
.l0{fill:#2e2b28}.l1{fill:#54251f}.l2{fill:#8c2c20}.l3{fill:#c43322}.trend{stroke:#e4ddd5}}`

const DEFS = `<defs>
<linearGradient id="rod" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9d8bd"/><stop offset=".35" stop-color="#f4eadb"/><stop offset=".75" stop-color="#d2b48d"/><stop offset="1" stop-color="#b8946a"/></linearGradient>
<linearGradient id="dowel"><stop offset="0" stop-color="#b48a5c"/><stop offset=".24" stop-color="#d8bb94"/><stop offset=".48" stop-color="#f1e3cc"/><stop offset=".7" stop-color="#dcc29e"/><stop offset="1" stop-color="#ad8455"/></linearGradient>
<radialGradient id="red" cx=".34" cy=".3" r=".75"><stop offset="0" stop-color="#ffb3a8"/><stop offset=".12" stop-color="#ff8f80"/><stop offset=".48" stop-color="#e0301e"/><stop offset="1" stop-color="#9e1a0c"/></radialGradient>
<radialGradient id="dark" cx=".34" cy=".3" r=".75"><stop offset="0" class="b0"/><stop offset=".2" class="b1"/><stop offset=".58" class="b2"/><stop offset="1" class="b3"/></radialGradient>
</defs>`

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const month = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1] ?? ''
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const pct = (x: number) => (x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`)

export function tok(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e4) return `${(n / 1e3).toFixed(0)}K`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}

const usd = (n: number) => (n >= 1000 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`)

const text = (x: number, y: number, cls: string, s: string, anchor = 'start') =>
  `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`
const bead = (x: number, y: number, r = 5, fill = 'red') => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${fill})"/>`
const heading = (y: number, title: string, note: string) => text(L, y, 'hi h', title) + text(R, y, 'desc m', note, 'end')
const rule = (y: number) => `<line x1="${L}" x2="${R}" y1="${y}" y2="${y}" class="line"/>`

function totals(v: Tokalog, range: Range, y: number) {
  const k = v.ranges[range]
  const cells = [
    [tok(k.tokens), 'tokens'],
    [tok(k.prompts), 'prompts'],
    [tok(k.requests), 'requests'],
    [tok(k.tools), 'tools'],
    [k.cacheHit == null ? '–' : pct(k.cacheHit), 'cache'],
  ] as const
  const step = (R - L - 16) / cells.length
  let out = ''
  for (const at of [y + 6, y + 66]) out += `<rect x="${L}" y="${at}" width="${R - L}" height="5" rx="2.5" fill="url(#rod)"/>`
  for (const at of [L - 4, R - 4]) out += `<rect x="${at}" y="${y}" width="8" height="77" rx="4" fill="url(#dowel)"/>`
  cells.forEach(([value, label], i) => {
    const x = L + 8 + step * (i + 0.5)
    out += bead(x, y + 8.5, 5, i ? 'dark' : 'red') + text(x, y + 39, 'hi k', value, 'middle') + text(x, y + 56, 'desc', label, 'middle')
  })
  const where = range === 'year' ? `since ${v.since}` : `in ${plural(k.projects, 'project')}`
  const cost = k.requests > 0 && k.unpriced === k.requests ? 'no price yet' : `${usd(k.cost)} at list prices`
  out += text(L, y + 100, 'desc m', `${plural(k.sessions, 'session')} ${where}`) + text(R, y + 100, 'desc m', cost, 'end')
  return { out, y: y + 118 }
}

function heat(v: Tokalog, y: number) {
  const left = L + 18
  const pitch = (R - left) / v.heat.length
  const size = pitch - 3
  let out = rule(y) + text(L, y + 24, 'hi h', `Last ${v.heat.length} weeks`)
  if (v.streak > 0) out += text(R, y + 24, 'desc m', `${v.streak}-day streak`, 'end')
  const top = y + 38
  for (const [row, day] of [[0, 'M'], [2, 'W'], [4, 'F']] as const) out += text(L, top + row * pitch + size - 2, 'desc m', day)
  let last = ''
  let lastAt = -9
  v.heat.forEach((week, i) => {
    const x = left + i * pitch
    week.forEach((d, row) => {
      const cy = top + row * pitch
      const label = `<title>${esc(d.day)}${d.level == null ? '' : ` · ${tok(d.tokens)}`}</title>`
      if (d.level === 4) out += `<circle cx="${(x + size / 2).toFixed(1)}" cy="${(cy + size / 2).toFixed(1)}" r="${(size / 2).toFixed(1)}" fill="url(#red)">${label}</circle>`
      else out += `<rect x="${x.toFixed(1)}" y="${cy.toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" rx="3" class="l${d.level ?? 0}"${d.level == null ? ' opacity=".4"' : ''}>${label}</rect>`
    })
    const name = month(week[0]?.day ?? '')
    if (name !== last && i - lastAt > 2) {
      out += text(x, top + 7 * pitch + 10, 'desc m', name)
      lastAt = i
    }
    last = name
  })
  return { out, y: top + 7 * pitch + 28 }
}

function perPrompt(v: Tokalog, y: number) {
  const p = v.perPrompt
  const known = (p?.points ?? []).flatMap((x, i) => (x.value == null ? [] : [{ i, value: x.value, start: x.start }]))
  const from = known[0]
  const to = known[known.length - 1]
  if (!p || !from || !to || from === to) return { out: '', y }
  const max = Math.max(...known.map(k => k.value))
  const top = y + 40
  const at = known.map(k => [L + ((k.i - from.i) / (to.i - from.i)) * (R - L - 6), top + 56 - (k.value / max) * 52] as const)
  const line = 'M' + at.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join(' L')
  const end = at[at.length - 1]!
  const by = Math.abs(p.change)
  const title = by < 0.05 ? 'Tokens per prompt held steady' : `Tokens per prompt ${p.change < 0 ? 'fell' : 'rose'} ${pct(by)}`
  const out =
    rule(y) + heading(y + 24, title, `${tok(p.first)} → ${tok(p.last)}`) +
    `<path d="${line} L${end[0].toFixed(1)} ${top + 58} L${L} ${top + 58} Z" class="rust" opacity=".1"/>` +
    `<path d="${line}" fill="none" class="trend" stroke-width="1.8" stroke-linejoin="round"/>` + bead(end[0], end[1]) +
    text(L, top + 74, 'desc m', month(from.start)) + text(W / 2, top + 74, 'desc m', 'lower is leaner', 'middle') + text(R, top + 74, 'desc m', month(to.start), 'end')
  return { out, y: top + 92 }
}

function mix(v: Tokalog, y: number) {
  const first = v.mix[0]
  if (!first) return { out: '', y }
  let out = rule(y) + heading(y + 24, `${first.family === 'Other' ? 'Other models' : first.family} used ${pct(first.share)} of tokens`, '30 days')
  let x = L
  let label = L
  for (const m of v.mix) {
    const cls = FAMILY[m.family] ?? 'other'
    const width = Math.max(2, m.share * (R - L))
    out += `<rect x="${x.toFixed(1)}" y="${y + 38}" width="${Math.max(1, Math.min(width, R - x) - 2).toFixed(1)}" height="10" rx="3" class="${cls}"/>`
    x = Math.min(R - 2, x + width)
    const words = `${pct(m.share)} ${m.family}`
    out += `<rect x="${label}" y="${y + 60}" width="8" height="8" rx="2" class="${cls}"/>` + text(label + 13, y + 68, 'desc m', words)
    label += 13 + words.length * 7 + 14
  }
  return { out, y: y + 88 }
}

function projects(v: Tokalog, y: number) {
  if (!v.projects.length) return { out: '', y }
  const left = 150
  const right = R - 88
  const room = Math.floor((right - left) / 11)
  const most = v.projects[0]!.share || 1
  let out = rule(y) + heading(y + 24, 'Top projects', '7 days')
  v.projects.forEach((p, i) => {
    const at = y + 46 + i * 24
    out += `<g><title>${esc(p.name)}</title>${text(L, at + 4, 'hi', cut(p.name, 20))}</g>`
    out += `<rect x="${left}" y="${at - 2}" width="${right - left}" height="4" rx="2" fill="url(#rod)"/>`
    const beads = Math.max(1, Math.round((p.share / most) * room))
    for (let b = 0; b < beads; b++) out += bead(left + 5.5 + b * 11, at, 5, i ? 'dark' : 'red')
    out += text(R, at + 4, 'desc m', `${tok(p.tokens)} ${pct(p.share)}`, 'end')
  })
  return { out, y: y + 46 + v.projects.length * 24 }
}

export function draw(v: Tokalog, range: Range): { source: string; alt: string } {
  let y = 14
  let body = ''
  const sections = [(at: number) => totals(v, range, at), ...[heat, perPrompt, mix, projects].map(f => (at: number) => f(v, at))]
  for (const section of sections) {
    const part = section(y)
    body += part.out
    y = part.y
  }
  const height = Math.ceil(y)
  const k = v.ranges[range]
  const alt =
    `Claude Code usage: ${tok(k.tokens)} tokens, ${plural(k.prompts, 'prompt')}, ${plural(k.requests, 'request')}, ` +
    `${plural(k.tools, 'tool call')}, ${usd(k.cost)} at list prices.` +
    (v.projects.length ? ` Top projects in 7 days: ${v.projects.map(p => `${p.name} ${pct(p.share)}`).join(', ')}.` : '')
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}"><style>${STYLE}</style>${DEFS}` +
    `<rect class="bg" width="${W}" height="${height}" rx="12"/>${body}</svg>`
  return { source, alt }
}
