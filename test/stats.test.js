// @ts-check
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildStats, defaultYear, shareable, yearRange } from '../src/stats.js'

process.env.TZ = 'UTC'

/** @returns {import('../index.js').Event} */
const P = (/** @type {string} */ iso, extra = {}) => ({ tool: 'claude-code', kind: 'prompt', ts: Date.parse(iso), session: 's1', project: '/home/me/secret-client-project', ...extra })
/** @returns {import('../index.js').Event} */
const R = (/** @type {string} */ iso, extra = {}) => ({ tool: 'claude-code', kind: 'reply', ts: Date.parse(iso), session: 's1', model: 'model-a', tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, actions: ['shell'], ...extra })

test('rhythm: streak, biggest day, peak hour, longest sitting, archetype', () => {
  const s = buildStats(
    [
      P('2026-03-01T23:00:00Z'),
      P('2026-03-02T23:10:00Z'),
      P('2026-03-03T23:00:00Z'),
      P('2026-03-03T23:20:00Z'),
      P('2026-03-03T23:45:00Z'),
      P('2026-03-04T00:30:00Z'), // 45 min after the last one: a new sitting
      P('2026-03-06T10:00:00Z'),
    ],
    { year: 2026 },
  )
  assert.deepEqual(s.days.longestStreak, { days: 4, from: '2026-03-01', to: '2026-03-04' })
  assert.deepEqual(s.days.biggest, { date: '2026-03-03', prompts: 3 })
  assert.equal(s.rhythm.peakHour, 23)
  assert.equal(s.rhythm.busiestWeekday, 'Tuesday') // 2026-03-03
  assert.deepEqual(s.longestSitting, { minutes: 45, date: '2026-03-03', startHour: 23, prompts: 3 })
  assert.equal(s.totals.activeDays, 5)
  assert.equal(s.archetype?.id, 'night-shift')
})

test('tokens: measured and estimated kept apart; models ranked by replies; actions counted', () => {
  const s = buildStats(
    [R('2026-05-01T10:00:00Z'), R('2026-05-01T10:01:00Z', { model: 'model-b' }), R('2026-05-01T10:02:00Z', { model: 'model-b', estimated: true, actions: ['web', 'nonsense'] })],
    { year: 2026 },
  )
  assert.deepEqual(s.tokens.measured, { input: 2, output: 4, cacheRead: 6, cacheWrite: 8 })
  assert.deepEqual(s.tokens.estimated, { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 })
  assert.deepEqual(s.models.map(m => [m.name, m.replies]), [['model-b', 2], ['model-a', 1]])
  assert.equal(s.actions.shell, 2)
  assert.equal(s.actions.web, 1)
  assert.equal(s.actions.other, 1)
})

test('coverage: prompt-only history before the transcripts gets the tool’s retention note', () => {
  const tools = [{ id: 'claude-code', name: 'Claude Code', retentionNote: 'deleted after 30 days' }]
  const s = buildStats([P('2026-01-05T10:00:00Z', { partial: true }), P('2026-11-04T10:00:00Z'), R('2026-11-04T10:01:00Z')], { year: 2026, tools })
  assert.deepEqual(
    { from: s.tools[0].from, detailFrom: s.tools[0].detailFrom, note: s.tools[0].note, name: s.tools[0].name },
    { from: '2026-01-05', detailFrom: '2026-11-04', note: 'deleted after 30 days', name: 'Claude Code' },
  )
  const full = buildStats([P('2026-11-04T10:00:00Z')], { year: 2026, tools })
  assert.equal(full.tools[0].note, null)
})

test('shareable() never contains project names', () => {
  const s = buildStats([P('2026-02-02T12:00:00Z'), R('2026-02-02T12:00:05Z')], { year: 2026 })
  assert.equal(s.projects[0].name, 'secret-client-project') // the private card can show it…
  const json = JSON.stringify(shareable(s))
  assert.ok(!json.includes('secret-client-project')) // …share cards can't
  assert.ok(!json.includes('/home/me'))
  assert.ok(!json.includes('"s1"')) // no session ids either
})

test('empty year', () => {
  const s = buildStats([], { year: 2026 })
  assert.deepEqual(s.totals, { prompts: 0, replies: 0, sessions: 0, activeDays: 0 })
  assert.equal(s.longestSitting, null)
  assert.equal(s.days.biggest, null)
  assert.equal(s.rhythm.peakHour, null)
  assert.equal(s.archetype?.id, 'steady-hand')
})

test('year helpers use local time; January recaps last year', () => {
  assert.deepEqual(yearRange(2026), [Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)])
  assert.equal(defaultYear(new Date(2027, 0, 15)), 2026)
  assert.equal(defaultYear(new Date(2026, 11, 4)), 2026)
})
