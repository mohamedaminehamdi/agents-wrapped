// @ts-check
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { parseAll, yearRange } from '../index.js'
import claudeCode from '../src/parsers/claude-code.js'
import codex from '../src/parsers/codex.js'
import { collect } from '../src/util.js'

process.env.TZ = 'UTC'
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url))

test('claude-code: typed prompts only, streamed replies merged, deleted sessions filled from history', async () => {
  const events = await collect(claudeCode.events(join(FIXTURES, 'claude-code')))
  const prompts = events.filter(e => e.kind === 'prompt')
  const replies = events.filter(e => e.kind === 'reply')

  // Typed (with origin), typed (older build, no origin), a slash command, queued while busy. Not: tool results,
  // isMeta, task notifications, slash-command output, the interruption marker, a subagent's instructions.
  const typed = prompts.filter(e => !e.partial)
  assert.deepEqual(typed.map(e => e.ts), ['2026-03-10T09:00:00Z', '2026-03-10T09:10:00Z', '2026-03-10T09:11:00Z', '2026-03-10T09:12:00Z'].map(Date.parse))
  // What was typed: IDE context dropped, a slash command as `/name args`.
  assert.deepEqual(typed.map(e => e.text), ['add a login page', 'now add tests (older build: no origin field)', '/review the auth module', 'also update the README'])
  // history.jsonl: skip sessions we have transcripts for, and session-less prompts inside the transcript window.
  assert.deepEqual(prompts.filter(e => e.partial).map(e => e.session), ['s0', undefined, 's-old'])
  assert.equal(prompts.find(e => e.session === 's0')?.text, 'a prompt whose transcript was deleted')

  // msg_A is written as 3 lines (+ a stray copy in the subagent file): one reply, last usage, all tool calls.
  // The <synthetic> message and the workflow journal are not replies.
  assert.deepEqual(replies.map(e => e.model), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
  assert.deepEqual(replies[0].tokens, { input: 5, output: 50, cacheRead: 100, cacheWrite: 20 })
  assert.deepEqual(replies[0].actions, ['shell', 'edit'])
  assert.deepEqual(replies[0].commands, ['npm test && git status'])
  assert.deepEqual(replies[0].files, ['/tmp/demo-app/src/login.tsx'])
  assert.deepEqual(replies[1].actions, ['mcp', 'subagent', 'edit'])
  assert.deepEqual(replies[1].files, ['/tmp/demo-app/analysis.ipynb']) // NotebookEdit names it notebook_path
  assert.deepEqual(replies[2].actions, ['read'])
  assert.ok(events.every(e => e.tool === 'claude-code' && Number.isFinite(e.ts)))
  // The agent cd'd into packages/api before the queued prompt: still the project the session started in.
  assert.ok(typed.every(e => e.project === '/tmp/demo-app'))
})

test('codex: reads .zst, prefers plain over compressed copies, one reply per real response', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aw-codex-'))
  try {
    await cp(join(FIXTURES, 'codex'), root, { recursive: true })
    const c3 = join(root, 'sessions/2026/02/01/rollout-2026-02-01T09-00-00-c3.jsonl')
    await writeFile(`${c3}.zst`, zstdCompressSync(await readFile(c3)))
    await rm(c3) // only the compressed copy is left
    const c1 = join(root, 'sessions/2026/03/12/rollout-2026-03-12T10-00-00-c1.jsonl')
    await writeFile(`${c1}.zst`, zstdCompressSync(await readFile(c1))) // mid-compression: both exist

    const events = await collect(codex.events(root))
    const prompts = events.filter(e => e.kind === 'prompt')
    const replies = events.filter(e => e.kind === 'reply')

    // c2 is a subagent: its prompt came from c1, not the human. c1's injected response_item isn't a prompt.
    assert.deepEqual(prompts.map(e => e.session).sort(), ['c1', 'c3', 'c4'])
    // What was typed; the VS Code extension's IDE context in front of c1's request is dropped.
    assert.deepEqual(Object.fromEntries(prompts.map(e => [e.session, e.text])), { c1: 'rename the config loader', c3: 'fix the build', c4: 'add dark mode' })
    const bySession = Object.groupBy(replies, e => /** @type {string} */ (e.session))
    // c1: null info skipped, repeated running total skipped, auto-review isn't a user model.
    assert.equal(bySession.c1?.length, 2)
    assert.deepEqual(bySession.c1?.[0].tokens, { input: 400, output: 200, cacheRead: 600, cacheWrite: 0 })
    assert.deepEqual(bySession.c1?.[0].actions, ['shell'])
    assert.deepEqual(bySession.c1?.[0].commands, ['npm run lint && git diff --stat']) // unwrapped from ["zsh", "-lc", …]
    assert.equal(bySession.c1?.[1].model, undefined)
    assert.deepEqual(bySession.c1?.[1].actions, ['edit'])
    assert.deepEqual(bySession.c1?.[1].files, ['/tmp/demo-app/src/config.ts']) // a deleted file isn't an edit
    assert.equal(bySession.c2?.length, 1)
    // c3 (from .zst): only a running total, so the usage is the difference from nothing.
    assert.deepEqual(bySession.c3?.[0].tokens, { input: 400, output: 80, cacheRead: 100, cacheWrite: 0 })
    // c3 is an older build (no item_completed): commands and patched files come from the model's tool calls.
    assert.deepEqual(bySession.c3?.[0].commands, ['cargo build', 'cargo test'])
    assert.deepEqual(bySession.c3?.[0].files, ['src/main.rs', 'README.md', 'build.rs'])
    // c4: token_usage_record wins over token_count, deduped by response_id.
    assert.equal(bySession.c4?.length, 1)
    assert.equal(bySession.c4?.[0].model, 'gpt-6-luna')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('parseAll keeps only the requested year and survives a missing tool', async () => {
  const [from, to] = yearRange(2026)
  const events = await parseAll({ from, to, roots: { 'claude-code': join(FIXTURES, 'claude-code'), codex: join(FIXTURES, 'nope') } })
  assert.equal(events.filter(e => e.kind === 'prompt').length, 6)
  assert.ok(!events.some(e => e.session === 's-old'))
  assert.ok(!events.some(e => e.tool === 'codex'))
})
