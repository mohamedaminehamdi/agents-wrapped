#!/usr/bin/env node
// @ts-check
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildStats, defaultYear, parseAll, parsers, shareable, yearRange } from '../index.js'
import { keepLogs } from '../src/keep-logs.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ISSUES = 'https://github.com/mohamedaminehamdi/agents-wrapped/issues'

const HELP = `agents-wrapped: your year with AI coding agents, as a story of shareable cards.

Usage
  agentswrapped [options]
  agentswrapped keep-logs [--days 400] [--yes]

  Run it without installing anything:
  npx -y https://github.com/mohamedaminehamdi/agents-wrapped/releases/latest/download/agents-wrapped.tgz

Options
  --year <YYYY>       Year to recap (default: this year; last year in January)
  --json              Print the stats as JSON instead of making the story page
                      (share-safe: no project names unless --share-projects)
  --out <file>        Where to write the story page (default: ~/agents-wrapped-<year>.html)
  --no-open           Write the page but don't open it
  --share-projects    Allow project names on share cards (off by default)
  --name <text>       Name on the cards (default: user.name from ~/.gitconfig,
                      else your login name; --name "" for none)
  -h, --help          Show this help
  -v, --version       Print the version

keep-logs
  Stops Claude Code (and Gemini CLI, if installed) from deleting old session logs,
  so next year's recap covers the whole year. Shows the change and asks first.

Reads: ${parsers.map(p => p.name).join(', ')}. Nothing leaves your machine.`

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    year: { type: 'string' },
    json: { type: 'boolean' },
    out: { type: 'string' },
    open: { type: 'boolean', default: true },
    'share-projects': { type: 'boolean' },
    name: { type: 'string' },
    days: { type: 'string' },
    yes: { type: 'boolean', short: 'y' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
  },
})

if (opt.help) {
  console.log(HELP)
} else if (opt.version) {
  console.log(JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).version)
} else if (positionals[0] === 'keep-logs') {
  const days = Number(opt.days ?? 400)
  if (!Number.isInteger(days) || days < 1) fail('--days must be a whole number of days, 1 or more')
  await keepLogs({ days, yes: !!opt.yes })
} else if (positionals.length) {
  fail(`unknown command "${positionals[0]}". Try --help`)
} else {
  await recap()
}

async function recap() {
  const year = opt.year ? Number(opt.year) : defaultYear()
  if (!Number.isInteger(year) || year < 2000 || year > 9999) fail('--year must look like 2026')
  const [from, to] = yearRange(year)
  const events = await parseAll({ from, to })
  const name = (opt.name ?? (await defaultName()))?.trim() || null
  const stats = buildStats(events, { year, tools: parsers, name })

  // Share-safe by default: people paste --json output into issues.
  const share = shareable(stats)
  if (opt['share-projects']) share.projects = stats.projects
  if (opt.json) {
    console.log(JSON.stringify({ ...share, name: undefined }, null, 2)) // no name either: --json goes into public issues
    return
  }
  if (!events.length) {
    console.log(`No agent activity found for ${year}.\nLooked for: ${parsers.map(p => `${p.name} (${p.root()})`).join(', ')}.\nUsing another tool? Ask for it: ${ISSUES}`)
    return
  }

  console.log(summary(stats))
  const template = await readFile(join(ROOT, 'src', 'report.html'), 'utf8')
  // Escape "<" so nothing in the data (say, a folder named "</script>") can break out of the script tag.
  const data = JSON.stringify({ stats, share }).replace(/</g, '\\u003c')
  const out = resolve(opt.out ?? join(homedir(), `agents-wrapped-${year}.html`))
  await writeFile(out, template.replace('"__AGENTS_WRAPPED_DATA__"', () => data))
  console.log(`\n  Your story: ${out}\n  Share the cards, not the file: the file includes your project names and first prompt.\n`)
  if (opt.open) open(out)
}

/** @param {ReturnType<typeof buildStats>} s */
function summary(s) {
  const n = (/** @type {number} */ x) => x.toLocaleString('en-US')
  const fmtDay = (/** @type {string} */ d) => new Date(`${d}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const lines = [
    '',
    `  agents-wrapped · ${s.year}`,
    '  ' + '─'.repeat(44),
    `  ${n(s.totals.prompts)} prompts · ${n(s.totals.sessions)} sessions · ${n(s.totals.activeDays)} active days`,
    '',
  ]
  for (const t of s.tools) {
    const share = s.totals.prompts ? t.prompts / s.totals.prompts : 0
    const bar = '█'.repeat(Math.round(share * 16)).padEnd(16, '·')
    lines.push(`  ${t.name.padEnd(12)} ${bar} ${String(Math.round(share * 100)).padStart(3)}%  since ${fmtDay(t.from)}`)
    if (t.note) lines.push(`  ${' '.repeat(12)} full detail only since ${fmtDay(/** @type {string} */ (t.detailFrom))}`)
  }
  lines.push('')
  if (s.models[0]) lines.push(`  Top model       ${s.models[0].name}`)
  if (s.rhythm.peakHour !== null) lines.push(`  Peak hour       ${String(s.rhythm.peakHour).padStart(2, '0')}:00 · busiest on ${s.rhythm.busiestWeekday}s`)
  if (s.days.longestStreak.days) lines.push(`  Longest streak  ${s.days.longestStreak.days} days`)
  if (s.longestSitting) lines.push(`  Longest sitting ${Math.floor(s.longestSitting.minutes / 60)}h ${s.longestSitting.minutes % 60}m`)
  lines.push(`  You are         ${s.archetype?.name}`)
  return lines.join('\n')
}

/** user.name from ~/.gitconfig, else the login name. ponytail: ignores ~/.config/git/config and [include]. */
async function defaultName() {
  try {
    let section = ''
    let name
    for (const line of (await readFile(join(homedir(), '.gitconfig'), 'utf8')).split(/\r?\n/)) {
      const header = /^\s*\[([^\]]*)\]/.exec(line)
      if (header) section = header[1].trim().toLowerCase()
      else if (section === 'user') name = /^\s*name\s*=\s*"?(.*?)"?\s*$/i.exec(line)?.[1] ?? name // last one wins, like git
    }
    if (name) return name
  } catch {}
  try {
    return userInfo().username
  } catch {
    return null
  }
}

/** @param {string} file */
function open(file) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [file]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', file]]
    : ['xdg-open', [file]]
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}

/** @param {string} msg @returns {never} */
function fail(msg) {
  console.error(`agents-wrapped: ${msg}`)
  process.exit(1)
}
