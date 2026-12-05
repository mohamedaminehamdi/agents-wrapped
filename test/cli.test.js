// @ts-check
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseSubmission } from '../gallery/add-card.js'

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url))
const BIN = fileURLToPath(new URL('../bin/agents-wrapped.js', import.meta.url))
const run = (/** @type {string[]} */ args, /** @type {Record<string, string>} */ env) =>
  spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', ...env } })

test('cli: --json is share-safe by default', () => {
  const r = run(['--json', '--year', '2026'], { CLAUDE_CONFIG_DIR: join(FIXTURES, 'claude-code'), CODEX_HOME: join(FIXTURES, 'codex') })
  assert.equal(r.status, 0, r.stderr)
  const s = JSON.parse(r.stdout)
  assert.equal(s.schemaVersion, 1)
  assert.deepEqual(s.totals, { prompts: 8, replies: 8, sessions: 6, activeDays: 6 })
  assert.equal(s.projects, undefined)
  assert.ok(!r.stdout.includes('demo-app'))

  const withProjects = JSON.parse(run(['--json', '--year', '2026', '--share-projects'], { CLAUDE_CONFIG_DIR: join(FIXTURES, 'claude-code'), CODEX_HOME: join(FIXTURES, 'codex') }).stdout)
  assert.equal(withProjects.projects[0].name, 'demo-app')
})

test('cli: story page embeds the data so a crafted log cannot break out of the script', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-cli-'))
  try {
    const claude = join(dir, '.claude')
    await mkdir(join(claude, 'projects', 'x'), { recursive: true })
    const hostile = '</script><img src=x onerror=alert(1)>'
    const lines = [
      { type: 'user', sessionId: 's', cwd: `/tmp/a${hostile}`, timestamp: '2026-06-01T10:00:00Z', message: { content: 'hi' } },
      { type: 'assistant', sessionId: 's', timestamp: '2026-06-01T10:00:01Z', message: { id: 'm', model: hostile, content: [], usage: { input_tokens: 1, output_tokens: 1 } } },
    ]
    await writeFile(join(claude, 'projects', 'x', 's.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
    const out = join(dir, 'story.html')
    const r = run(['--year', '2026', '--no-open', '--out', out], { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: join(dir, 'none') })
    assert.equal(r.status, 0, r.stderr)
    const html = await readFile(out, 'utf8')
    assert.ok(!html.includes('"__AGENTS_WRAPPED_DATA__"'))
    assert.equal(html.split('</script>').length, 2) // only the page's own closing tag
    assert.ok(html.includes('\\u003c/script>\\u003cimg'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('cli: no logs at all is a friendly message, not an error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aw-empty-'))
  try {
    const r = run(['--year', '2026', '--no-open'], { CLAUDE_CONFIG_DIR: join(dir, 'a'), CODEX_HOME: join(dir, 'b') })
    assert.equal(r.status, 0)
    assert.match(r.stdout, /No agent activity found for 2026/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('gallery: takes only a GitHub-hosted image and a plain name from an issue', () => {
  const body = '### Your card\n\n![card](https://github.com/user-attachments/assets/0a1b2c3d-1111-2222-3333-444455556666)\n\n### Name to show\n\n<b>Ada</b> "Lovelace"\n'
  assert.deepEqual(parseSubmission(body, 'ada'), { image: 'https://github.com/user-attachments/assets/0a1b2c3d-1111-2222-3333-444455556666', name: 'bAdab Lovelace' })
  assert.equal(parseSubmission(body.replace(/<b>.*\n/, '_No response_\n'), 'ada').name, 'ada')
  assert.throws(() => parseSubmission('### Your card\n\n![x](https://evil.example/card.png)', 'ada'), /No image/)
})
