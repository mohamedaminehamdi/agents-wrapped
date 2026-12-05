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
  const s = buildStats([P('2026-02-02T12:00:00Z'), P('2026-02-03T12:00:00Z', { project: '/home/me/other' }), R('2026-02-02T12:00:05Z')], { year: 2026 })
  assert.equal(s.projects[0].name, 'secret-client-project') // the private card can show it…
  assert.equal(s.totals.projects, 2) // …share cards get only how many
  const json = JSON.stringify(shareable(s))
  assert.ok(!json.includes('secret-client-project')) // …share cards can't
  assert.ok(!json.includes('/home/me'))
  assert.ok(!json.includes('"s1"')) // no session ids either
})

test('first prompt: earliest typed text across tools, collapsed and cut; shareable() keeps only when and where', () => {
  const codex = (/** @type {string} */ iso, /** @type {string} */ text) => ({ tool: 'codex', kind: /** @type {const} */ ('prompt'), ts: Date.parse(iso), text })
  const long = `  fix\n\n the   build ${'🙂'.repeat(300)}`
  const events = [P('2026-04-01T10:00:00Z', { text: 'a later claude prompt' }), P('2026-01-02T10:00:00Z'), codex('2026-03-01T10:00:00Z', long)]
  const s = buildStats(events, { year: 2026 })
  // The text-less prompt on Jan 2 can't be shown, so the earliest one with text wins.
  assert.equal(s.firstPrompt?.tool, 'codex')
  assert.equal(s.firstPrompt?.ts, Date.parse('2026-03-01T10:00:00Z'))
  assert.equal(s.firstPrompt?.text, `fix the build ${'🙂'.repeat(266)}…`) // 280 characters, not split mid-emoji
  assert.deepEqual(shareable(s).firstPrompt, { ts: Date.parse('2026-03-01T10:00:00Z'), tool: 'codex' })
  assert.ok(!JSON.stringify(shareable(s)).includes('fix the build'))

  // A prompt-only record from history counts when it is the earliest.
  const withHistory = buildStats([...events, P('2026-02-01T08:00:00Z', { partial: true, text: 'from history' })], { year: 2026 })
  assert.deepEqual(withHistory.firstPrompt, { ts: Date.parse('2026-02-01T08:00:00Z'), tool: 'claude-code', text: 'from history' })
})

test('prompt style: median words over prompts with text', () => {
  const words = ['one', 'one two', 'one two three', 'a b c d e f g h i j']
  const s = buildStats([...words.map((text, i) => P(`2026-05-0${i + 1}T10:00:00Z`, { text })), P('2026-05-09T10:00:00Z')], { year: 2026 })
  assert.deepEqual(s.promptStyle, { medianWords: 3, prompts: 4 }) // (2 + 3) / 2, rounded; the text-less prompt is left out
  assert.deepEqual(buildStats([P('2026-05-01T10:00:00Z', { text: 'x y z' })], { year: 2026 }).promptStyle, { medianWords: 3, prompts: 1 })
})

test('languages: by extension, grouped, unknown dropped, no paths in shareable()', () => {
  const files = ['/home/me/secret-client-project/a.ts', 'C:\\work\\b.TSX', 'lib/x.mjs', 'z.js', 'Dockerfile', 'deploy/Dockerfile.prod', 'main.py', 'notes.weird', 'README', '.env']
  const s = buildStats([R('2026-05-01T10:00:00Z', { files: files.slice(0, 5) }), R('2026-05-01T10:01:00Z', { files: files.slice(5) })], { year: 2026 })
  assert.deepEqual(s.languages, [{ name: 'Dockerfile', edits: 2 }, { name: 'JavaScript', edits: 2 }, { name: 'TypeScript', edits: 2 }, { name: 'Python', edits: 1 }])
  const json = JSON.stringify(shareable(s))
  assert.ok(!json.includes('secret-client-project') && !json.includes('deploy') && !json.includes('a.ts'))
})

test('commands: program names only, top 10, own scripts bucketed, unsafe names dropped', () => {
  const commands = [
    'FOO=1 BAR=2 npm test', // leading assignments skipped
    'sudo -E apt-get install jq', // sudo and its flags skipped
    'git add . && git commit -m "fix; rm -rf / | cat"', // both sides of &&; nothing inside quotes
    'cat log.txt | grep error | wc -l', // every side of a pipe
    './scripts/deploy-acme.sh --prod',
    'bin/acme-sync',
    'build.sh',
    'python3 tools/secret_thing.py', // the program, not its script
    '/usr/bin/git status', // system path → basename
    'env NODE_ENV=prod time node server.js',
    "cat <<'EOF' > notes.md\nhello world\nEOF", // heredoc body isn't commands
    'for f in *.ts; do npx prettier $f; done', // shell keywords aren't programs
    'ls',
    '$EDITOR notes.md', // not a safe name
    'a-really-long-program-name-that-goes-on-and-on', // over 30 characters
  ]
  const s = buildStats([R('2026-05-01T10:00:00Z', { commands })], { year: 2026 })
  assert.deepEqual(s.commands, [
    { name: 'git', count: 3 },
    { name: 'your own scripts', count: 3 },
    { name: 'cat', count: 2 },
    { name: 'apt-get', count: 1 },
    { name: 'grep', count: 1 },
    { name: 'ls', count: 1 },
    { name: 'node', count: 1 },
    { name: 'npm', count: 1 },
    { name: 'npx', count: 1 },
    { name: 'python3', count: 1 }, // wc is 11th: cut
  ])
  const json = JSON.stringify(shareable(s))
  for (const secret of ['acme', 'secret_thing', 'scripts/', 'server.js', 'EDITOR', 'hello']) assert.ok(!json.includes(secret), secret)
})

test('name: passed through to shareable()', () => {
  assert.equal(shareable(buildStats([], { year: 2026, name: 'Ada' })).name, 'Ada')
  assert.equal(buildStats([], { year: 2026 }).name, null)
})

test('empty year', () => {
  const s = buildStats([], { year: 2026 })
  assert.deepEqual(s.totals, { prompts: 0, replies: 0, sessions: 0, activeDays: 0, projects: 0 })
  assert.equal(s.longestSitting, null)
  assert.equal(s.firstPrompt, null)
  assert.equal(shareable(s).firstPrompt, null)
  assert.deepEqual(s.promptStyle, { medianWords: null, prompts: 0 })
  assert.deepEqual([s.languages, s.commands], [[], []])
  assert.equal(s.days.biggest, null)
  assert.equal(s.rhythm.peakHour, null)
  assert.equal(s.archetype?.id, 'steady-hand')
})

test('year helpers use local time; January recaps last year', () => {
  assert.deepEqual(yearRange(2026), [Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1)])
  assert.equal(defaultYear(new Date(2027, 0, 15)), 2026)
  assert.equal(defaultYear(new Date(2026, 11, 4)), 2026)
})
