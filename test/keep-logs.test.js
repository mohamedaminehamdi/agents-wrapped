// @ts-check
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { keepLogs } from '../src/keep-logs.js'

async function homes(/** @type {Record<string, string>} */ files) {
  const dir = await mkdtemp(join(tmpdir(), 'aw-keep-'))
  const claudeRoot = join(dir, '.claude')
  const geminiRoot = join(dir, '.gemini')
  await mkdir(claudeRoot)
  await mkdir(geminiRoot)
  for (const [rel, text] of Object.entries(files)) await writeFile(join(dir, rel), text)
  return { dir, claudeRoot, geminiRoot }
}
const json = async (/** @type {string} */ f) => JSON.parse(await readFile(f, 'utf8'))

test('keep-logs: raises Claude retention, turns off Gemini cleanup, keeps other settings, backs up, runs once', async t => {
  t.mock.method(console, 'log', () => {})
  const { dir, claudeRoot, geminiRoot } = await homes({
    '.claude/settings.json': JSON.stringify({ model: 'opus' }),
    '.gemini/settings.json': JSON.stringify({ general: { sessionRetention: { maxAge: '30d' } } }),
  })
  try {
    assert.equal((await keepLogs({ days: 400, yes: true, claudeRoot, geminiRoot })).length, 2)
    assert.deepEqual(await json(join(claudeRoot, 'settings.json')), { model: 'opus', cleanupPeriodDays: 400 })
    assert.deepEqual(await json(join(geminiRoot, 'settings.json')), { general: { sessionRetention: { maxAge: '30d', enabled: false } } })
    assert.ok((await readdir(claudeRoot)).some(f => f.startsWith('settings.json.bak-')))
    assert.deepEqual(await keepLogs({ days: 400, yes: true, claudeRoot, geminiRoot }), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('keep-logs: no change without a yes, never touches a file it cannot parse, never lowers retention', async t => {
  t.mock.method(console, 'log', () => {})
  const gemini = '{\n  // comments make this JSONC\n  "general": {}\n}'
  const { dir, claudeRoot, geminiRoot } = await homes({ '.claude/settings.json': JSON.stringify({ cleanupPeriodDays: 20 }), '.gemini/settings.json': gemini })
  try {
    assert.deepEqual(await keepLogs({ days: 400, yes: false, claudeRoot, geminiRoot, ask: async () => 'n' }), [])
    assert.deepEqual(await json(join(claudeRoot, 'settings.json')), { cleanupPeriodDays: 20 })
    assert.equal(await readFile(join(geminiRoot, 'settings.json'), 'utf8'), gemini)

    await writeFile(join(claudeRoot, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 9999 }))
    assert.deepEqual(await keepLogs({ days: 400, yes: true, claudeRoot, geminiRoot }), [])
    assert.deepEqual(await json(join(claudeRoot, 'settings.json')), { cleanupPeriodDays: 9999 })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
