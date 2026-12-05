// @ts-check
// Stop tools from deleting old session logs, so next year's recap covers the whole year.
// Shows each change, asks, backs the file up, then writes. Never touches a file it can't parse.
import { existsSync } from 'node:fs'
import { copyFile, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { walk } from './util.js'

/**
 * @param {{ days: number, yes: boolean, claudeRoot?: string, geminiRoot?: string, ask?: (q: string) => Promise<string> }} opts
 * @returns {Promise<string[]>} files changed
 */
export async function keepLogs({
  days,
  yes,
  claudeRoot = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),
  geminiRoot = process.env.GEMINI_CLI_HOME ? join(process.env.GEMINI_CLI_HOME, '.gemini') : join(homedir(), '.gemini'),
  ask = askStdin,
}) {
  const changes = []

  if (existsSync(claudeRoot)) {
    const file = join(claudeRoot, 'settings.json')
    const data = await readSettings(file)
    const current = data?.cleanupPeriodDays
    if (data && !(current >= days)) {
      const size = await dirSize(join(claudeRoot, 'projects'))
      changes.push({
        file, data,
        what: `Claude Code: keep transcripts ${days} days (now ${current ?? '30, the default'})`,
        cost: size ? `Transcripts use ${gb(size)} now; ${days} days may use ~${gb((size / (current ?? 30)) * days)}.` : '',
        apply: () => { data.cleanupPeriodDays = days },
      })
    }
  }

  if (existsSync(geminiRoot)) {
    const file = join(geminiRoot, 'settings.json')
    const data = await readSettings(file)
    if (data && data.general?.sessionRetention?.enabled !== false) {
      changes.push({
        file, data,
        what: 'Gemini CLI: turn off automatic session cleanup (default deletes after 30 days)',
        cost: '',
        apply: () => {
          data.general ??= {}
          data.general.sessionRetention = { ...data.general.sessionRetention, enabled: false }
        },
      })
    }
  }

  if (!changes.length) {
    console.log('Nothing to change: your logs are already kept (or no supported tool is installed).')
    return []
  }
  console.log('agents-wrapped keep-logs will change:\n')
  for (const c of changes) console.log(`  • ${c.what}\n    ${c.file}${c.cost ? `\n    ${c.cost}` : ''}\n`)
  if (!yes && !/^y(es)?$/i.test((await ask('Apply these changes? A backup is saved next to each file. [y/N] ')).trim())) {
    console.log('No changes made.')
    return []
  }
  for (const c of changes) {
    if (existsSync(c.file)) await copyFile(c.file, `${c.file}.bak-${Date.now()}`)
    c.apply()
    await writeFile(c.file, JSON.stringify(c.data, null, 2) + '\n')
    console.log(`  ✓ ${c.file}`)
  }
  return changes.map(c => c.file)
}

/** @param {string} file @returns {Promise<any>} parsed settings, {} if missing, null if unreadable */
async function readSettings(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return {}
  }
  try {
    const data = JSON.parse(text)
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  console.log(`  ! Skipping ${file}: it isn't plain JSON (comments?), so it's safer to edit by hand.`)
  return null
}

/** @param {string} dir */
async function dirSize(dir) {
  let total = 0
  for await (const f of walk(dir, rel => rel.endsWith('.jsonl'))) total += (await stat(f).catch(() => ({ size: 0 }))).size
  return total
}

const gb = (/** @type {number} */ bytes) => `${(bytes / 1e9).toFixed(1)} GB`

/** @param {string} q */
async function askStdin(q) {
  // No one to answer (run by an agent or a script): show the plan, change nothing, say how to apply it.
  if (!process.stdin.isTTY) {
    console.log('To apply these changes, run the same command again with --yes at the end.')
    return ''
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await rl.question(q)
  } finally {
    rl.close()
  }
}
