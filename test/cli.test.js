// @ts-check
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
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
  assert.deepEqual(s.totals, { prompts: 9, replies: 8, sessions: 6, activeDays: 6, projects: 2 })
  assert.equal(s.projects, undefined)
  assert.ok(!r.stdout.includes('demo-app'))
  // The earliest prompt is a history-only one from Claude Code; its text stays off share output.
  assert.deepEqual(s.firstPrompt, { ts: Date.parse('2026-01-04T10:00:00Z'), tool: 'claude-code' })
  assert.ok(!r.stdout.includes('an old prompt'))
  assert.deepEqual(s.promptStyle, { medianWords: 4, prompts: 9 })
  assert.deepEqual(s.languages, [{ name: 'Rust', edits: 2 }, { name: 'TypeScript', edits: 2 }, { name: 'Jupyter Notebook', edits: 1 }, { name: 'Markdown', edits: 1 }])
  assert.deepEqual(s.commands, [{ name: 'cargo', count: 2 }, { name: 'git', count: 2 }, { name: 'npm', count: 2 }])

  const withProjects = JSON.parse(run(['--json', '--year', '2026', '--share-projects'], { CLAUDE_CONFIG_DIR: join(FIXTURES, 'claude-code'), CODEX_HOME: join(FIXTURES, 'codex') }).stdout)
  assert.equal(withProjects.projects[0].name, 'demo-app')
})

test('cli: --name, else user.name from ~/.gitconfig, else the login name', async () => {
  const home = await mkdtemp(join(tmpdir(), 'aw-home-'))
  try {
    const env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(FIXTURES, 'claude-code'), CODEX_HOME: join(home, 'none') }
    // The name goes on the cards (the story page), never into --json, which people paste into issues.
    const out = join(home, 'story.html')
    const name = (/** @type {string[]} */ args) => {
      run(['--year', '2026', '--no-open', '--out', out, ...args], env)
      return readFile(out, 'utf8').then(html => JSON.parse(/const DATA = (.*)\r?\n/.exec(html)?.[1] ?? 'null').share.name)
    }
    assert.equal(JSON.parse(run(['--json', '--year', '2026'], env).stdout).name, undefined)
    assert.equal(await name([]), userInfo().username)
    await writeFile(join(home, '.gitconfig'), '[core]\n\tname = not-this\n[user]\n\temail = ada@example.com\n\tname = "Ada Test"\n[alias]\n\tname = nor-this\n')
    assert.equal(await name([]), 'Ada Test')
    assert.equal(await name(['--name', 'Grace']), 'Grace')
    assert.equal(await name(['--name', '']), null)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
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
test('cli: --json output has every field docs/schema.json requires, with the right type', async () => {
  const schema = JSON.parse(await readFile(new URL('../docs/schema.json', import.meta.url), 'utf8'))
  const typeOk = (value, type) => Array.isArray(type)
    ? type.some(t => typeOk(value, t))
    : type === 'integer' ? Number.isInteger(value)
    : type === 'null' ? value === null
    : type === 'array' ? Array.isArray(value)
    : type === 'object' ? typeof value === 'object' && value !== null && !Array.isArray(value)
    : typeof value === type
  const check = (value, s, path) => {
    if (s.anyOf) {
      assert.ok(s.anyOf.some(o => { try { check(value, o, path); return true } catch { return false } }), `${path} matches no anyOf option`)
      return
    }
    if (s.const !== undefined) assert.deepEqual(value, s.const, path)
    if (s.enum) assert.ok(s.enum.includes(value), `${path} must be one of ${JSON.stringify(s.enum)}`)
    if (s.type) assert.ok(typeOk(value, s.type), `${path} must be ${JSON.stringify(s.type)}`)
    if (Array.isArray(value)) {
      if (s.maxItems !== undefined) assert.ok(value.length <= s.maxItems, `${path} has at most ${s.maxItems} items`)
      if (s.minItems !== undefined) assert.ok(value.length >= s.minItems, `${path} has at least ${s.minItems} items`)
      if (s.items) value.forEach((v, i) => check(v, s.items, `${path}[${i}]`))
    } else if (value !== null && typeof value === 'object') {
      for (const key of s.required ?? []) assert.ok(key in value, `${path}.${key} is required`)
      for (const [key, sub] of Object.entries(s.properties ?? {})) if (key in value) check(value[key], sub, `${path}.${key}`)
      if (s.additionalProperties && typeof s.additionalProperties === 'object')
        for (const [key, v] of Object.entries(value)) if (!(s.properties ?? {})[key]) check(v, s.additionalProperties, `${path}.${key}`)
    }
  }
  const env = { CLAUDE_CONFIG_DIR: join(FIXTURES, 'claude-code'), CODEX_HOME: join(FIXTURES, 'codex') }
  check(JSON.parse(run(['--json', '--year', '2026'], env).stdout), schema, 'json') // share-safe output: no name, no projects
  const withProjects = JSON.parse(run(['--json', '--year', '2026', '--share-projects'], env).stdout)
  check(withProjects.projects, schema.properties.projects, 'json.projects') // optional projects, when allowed back in
})
