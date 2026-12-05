// @ts-check
// Events in, year stats out. Pure functions; all dates are in the machine's local time zone.

export const SCHEMA_VERSION = 1

/** @param {number} year @returns {[number, number]} local [start, end) of the year in ms */
export const yearRange = year => [new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()]

/** The year worth recapping: this one, or last year if it's January. */
export const defaultYear = (now = new Date()) => (now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear())

/** @param {number} ts */
const dayKey = ts => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** @param {string} key */
const nextDay = key => {
  const [y, m, d] = key.split('-').map(Number)
  return dayKey(new Date(y, m - 1, d + 1).getTime())
}

const IDLE_MS = 30 * 60 * 1000 // ponytail: gaps over 30 min don't count as session time; tune if sessions look short
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Personas, first match wins. Our own names; keep them playful and kind. */
const ARCHETYPES = [
  // ponytail: thresholds are guesses until we see real distributions; tune from community reports
  ['conductor', 'The Conductor', 'You don’t code with one agent. You run an orchestra of them.', s => s.actions.subagent > 0 && s.actions.subagent >= s.totals.prompts / 10],
  ['polyglot', 'The Polyglot', 'Fluent in more than one agent, loyal to none.', s => s.tools.filter(t => t.prompts >= s.totals.prompts * 0.2).length >= 2],
  ['night-shift', 'The Night Shift', 'Your best ideas arrive after dark.', s => s.rhythm.peakHour !== null && (s.rhythm.peakHour >= 22 || s.rhythm.peakHour < 4)],
  ['early-commit', 'The Early Commit', 'Shipping before the coffee goes cold.', s => s.rhythm.peakHour !== null && s.rhythm.peakHour >= 5 && s.rhythm.peakHour < 9],
  ['marathoner', 'The Marathoner', 'Once you start, you don’t stop.', s => s.days.longestStreak.days >= 14 || (s.longestSitting?.minutes ?? 0) >= 240],
  ['steady-hand', 'The Steady Hand', 'Calm, consistent, daylight hours. The agents trust you.', () => true],
]

// File extension (or whole file name) → language. Anything not listed is dropped.
const EXTENSIONS = new Map(
  Object.entries({
    TypeScript: 'ts tsx mts cts', JavaScript: 'js jsx mjs cjs', Python: 'py pyi pyw', Go: 'go', Rust: 'rs',
    Java: 'java', Kotlin: 'kt kts', Swift: 'swift', Ruby: 'rb erb gemfile rakefile', PHP: 'php', 'C#': 'cs csx',
    C: 'c h', 'C++': 'cc cpp cxx hh hpp hxx', HTML: 'html htm', CSS: 'css', SCSS: 'scss sass', Less: 'less',
    Markdown: 'md mdx markdown', JSON: 'json jsonc json5', YAML: 'yml yaml', TOML: 'toml', XML: 'xml',
    Shell: 'sh bash zsh fish', PowerShell: 'ps1 psm1', SQL: 'sql', Dockerfile: 'dockerfile', Makefile: 'makefile mk',
    Terraform: 'tf tfvars hcl', Vue: 'vue', Svelte: 'svelte', Astro: 'astro', Dart: 'dart', Scala: 'scala',
    Elixir: 'ex exs', Erlang: 'erl', Haskell: 'hs', Clojure: 'clj cljs cljc', OCaml: 'ml mli', 'F#': 'fs fsx',
    Lua: 'lua', Perl: 'pl pm', R: 'r', Julia: 'jl', Zig: 'zig', Solidity: 'sol', GraphQL: 'graphql gql',
    Prisma: 'prisma', 'Protocol Buffers': 'proto', 'Jupyter Notebook': 'ipynb', LaTeX: 'tex', Groovy: 'groovy gradle',
  }).flatMap(([name, exts]) => exts.split(' ').map(ext => [ext, name])),
)
/** @param {string} path */
const language = path => {
  const file = path.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (/^(docker|container)file\b/.test(file)) return 'Dockerfile' // Dockerfile.prod, Containerfile
  return EXTENSIONS.get(file.slice(file.lastIndexOf('.') + 1))
}

// Words in front of the program that aren't the program, and words that start no program at all.
const PREFIXES = new Set(['sudo', 'env', 'time', 'nohup', 'command', 'exec', 'if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{'])
// Shell keywords, and builtins agents use as glue (echo as a separator, cd before every command): not worth ranking.
const NOT_PROGRAMS = new Set(['for', 'case', 'select', 'function', 'in', 'done', 'fi', 'esac', 'echo', 'printf', 'cd', 'pwd', 'true', 'false', 'export', 'unset', 'set', 'source', 'exit', 'return', 'test', 'sleep', 'read', 'local', 'wait'])
const SYSTEM_BIN = /^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?s?bin\/(?=[^/]+$)/ // /usr/bin/git → git
const OWN_SCRIPT = /[/\\]|^\.|\.(?:sh|py|js|ts|rb|mjs)$/i
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,29}$/

/**
 * The programs a shell command runs, as names safe to share: `FOO=1 npm test && git push | tee x`
 * → npm, git, tee. The user's own scripts become "your own scripts" so no script or folder name leaks.
 * ponytail: a regex split, not a shell parser; odd quoting or `$((…))` can miscount a word.
 * @param {string} command
 */
function programs(command) {
  const script = command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?^\s*\2\s*$/gm, '') // heredoc bodies
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''") // quoted strings
    .replace(/\\\n/g, ' ') // line continuations
  const out = []
  for (const part of script.split(/&&|\|\|?|;|\n|[()`]/)) {
    let afterPrefix = false
    for (let word of part.trim().split(/\s+/)) {
      if (/^[A-Za-z_]\w*=/.test(word) || (afterPrefix && word.startsWith('-'))) continue
      if (PREFIXES.has(word)) {
        afterPrefix = true
        continue
      }
      word = word.replace(SYSTEM_BIN, '')
      if (OWN_SCRIPT.test(word)) out.push('your own scripts')
      else if (SAFE_NAME.test(word) && !NOT_PROGRAMS.has(word)) out.push(word)
      break
    }
  }
  return out
}

/** @param {Map<string, number>} map @param {string | undefined} key */
const bump = (map, key) => {
  if (key) map.set(key, (map.get(key) ?? 0) + 1)
}
/** @param {Map<string, number>} map @param {string} count */
const ranked = (map, count) =>
  [...map].map(([name, n]) => ({ name, [count]: n })).sort((a, b) => b[count] - a[count] || (a.name < b.name ? -1 : 1))

/** @param {string} text */
const clip = text => {
  const chars = [...text.replace(/\s+/g, ' ').trim()] // by code point, so an emoji isn't cut in half
  return chars.length > 280 ? `${chars.slice(0, 280).join('').trimEnd()}…` : chars.join('')
}

/** @param {import('../index.js').Tokens} [t] */
const sum = t => (t ? t.input + t.output + t.cacheRead + t.cacheWrite : 0)
const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

/** @template V @param {Map<string, V>} map @param {string} key @param {() => V} make @returns {V} */
const upsert = (map, key, make) => {
  let v = map.get(key)
  if (v === undefined) map.set(key, (v = make()))
  return v
}

/**
 * @param {import('../index.js').Event[]} events  already limited to the year
 * @param {{ year: number, tools?: { id: string, name: string, retentionNote?: string }[], name?: string | null }} opts
 */
export function buildStats(events, { year, tools = [], name = null }) {
  const tokens = { measured: zero(), estimated: zero() }
  const byTool = new Map()
  const models = new Map()
  const sessions = new Set()
  const projects = new Map()
  /** @type {number[]} */
  const promptTimes = []
  /** @type {Record<string, number>} */
  const perDay = {}
  const hours = Array(24).fill(0)
  const weekdays = Array(7).fill(0)
  const actions = { shell: 0, edit: 0, read: 0, search: 0, web: 0, mcp: 0, subagent: 0, other: 0 }
  /** @type {number[]} */
  const promptWords = []
  /** @type {import('../index.js').Event | undefined} */
  let firstPrompt
  const languages = new Map()
  const commands = new Map()
  let prompts = 0
  let replies = 0

  for (const e of events) {
    const t = upsert(byTool, e.tool, () => ({ prompts: 0, replies: 0, sessions: new Set(), from: Infinity, to: -Infinity, detailFrom: Infinity }))
    t.from = Math.min(t.from, e.ts)
    t.to = Math.max(t.to, e.ts)
    if (e.session) {
      t.sessions.add(e.session)
      sessions.add(`${e.tool}\0${e.session}`)
    }
    if (e.kind === 'prompt') {
      prompts++
      t.prompts++
      promptTimes.push(e.ts)
      if (!e.partial) t.detailFrom = Math.min(t.detailFrom, e.ts)
      const d = new Date(e.ts)
      hours[d.getHours()]++
      weekdays[d.getDay()]++
      const k = dayKey(e.ts)
      perDay[k] = (perDay[k] ?? 0) + 1
      if (e.project) projects.set(e.project, (projects.get(e.project) ?? 0) + 1)
      const words = typeof e.text === 'string' ? e.text.match(/\S+/g)?.length : 0
      if (words) {
        promptWords.push(words)
        if (!firstPrompt || e.ts < firstPrompt.ts) firstPrompt = e
      }
    } else {
      replies++
      t.replies++
      if (e.model) {
        const m = upsert(models, e.model, () => ({ replies: 0, tokens: 0 }))
        m.replies++
        m.tokens += sum(e.tokens)
      }
      if (e.tokens) for (const [k, v] of Object.entries(e.tokens)) tokens[e.estimated ? 'estimated' : 'measured'][k] += v
      for (const a of e.actions ?? []) actions[a in actions ? a : 'other']++
      for (const f of e.files ?? []) bump(languages, language(f))
      for (const c of e.commands ?? []) for (const p of programs(c)) bump(commands, p)
    }
  }

  promptWords.sort((a, b) => a - b)
  const mid = promptWords.length >> 1
  const medianWords = promptWords.length ? Math.round(promptWords.length % 2 ? promptWords[mid] : (promptWords[mid - 1] + promptWords[mid]) / 2) : null

  // Longest sitting: prompts with no break longer than IDLE_MS. (Sessions are no good here:
  // IDE sessions get resumed for months.)
  promptTimes.sort((a, b) => a - b)
  let longestSitting = null
  for (let i = 0, start = 0; i < promptTimes.length; i++) {
    if (i > 0 && promptTimes[i] - promptTimes[i - 1] > IDLE_MS) start = i
    const ms = promptTimes[i] - promptTimes[start]
    if (!longestSitting || ms > longestSitting.ms) longestSitting = { ms, start: promptTimes[start], prompts: i - start + 1 }
  }

  // Longest run of consecutive days with at least one prompt.
  const days = Object.keys(perDay).sort()
  let longestStreak = { days: 0, from: null, to: null }
  for (let i = 0, run = 1; i < days.length; i++, run++) {
    if (i > 0 && days[i] !== nextDay(days[i - 1])) run = 1
    if (run > longestStreak.days) longestStreak = { days: run, from: days[i - run + 1], to: days[i] }
  }
  const biggestDay = days.reduce((best, d) => (!best || perDay[d] > best.prompts ? { date: d, prompts: perDay[d] } : best), null)

  const argmax = (/** @type {number[]} */ xs) => (xs.some(Boolean) ? xs.indexOf(Math.max(...xs)) : null)
  const busiest = argmax(weekdays)

  const meta = new Map(tools.map(t => [t.id, t]))
  const stats = {
    schemaVersion: SCHEMA_VERSION,
    year,
    generatedAt: new Date().toISOString(),
    name,
    totals: { prompts, replies, sessions: sessions.size, activeDays: days.length, projects: projects.size },
    tokens,
    tools: [...byTool]
      .map(([id, t]) => {
        const detailFrom = t.detailFrom === Infinity ? null : dayKey(t.detailFrom)
        const from = dayKey(t.from)
        return {
          id,
          name: meta.get(id)?.name ?? id,
          prompts: t.prompts,
          replies: t.replies,
          sessions: t.sessions.size,
          from,
          to: dayKey(t.to),
          detailFrom,
          note: detailFrom && detailFrom > from ? meta.get(id)?.retentionNote ?? null : null,
        }
      })
      .sort((a, b) => b.prompts - a.prompts || b.replies - a.replies),
    models: [...models]
      .map(([name, m]) => ({ name, ...m }))
      .sort((a, b) => b.replies - a.replies)
      .slice(0, 8),
    rhythm: { hours, weekdays, peakHour: argmax(hours), busiestWeekday: busiest === null ? null : WEEKDAYS[busiest] },
    days: { perDay, biggest: biggestDay, longestStreak },
    longestSitting: longestSitting && {
      minutes: Math.round(longestSitting.ms / 60000),
      date: dayKey(longestSitting.start),
      startHour: new Date(longestSitting.start).getHours(),
      prompts: longestSitting.prompts,
    },
    actions,
    firstPrompt: firstPrompt ? { ts: firstPrompt.ts, tool: firstPrompt.tool, text: clip(/** @type {string} */ (firstPrompt.text)) } : null,
    promptStyle: { medianWords, prompts: promptWords.length },
    languages: ranked(languages, 'edits'),
    commands: ranked(commands, 'count').slice(0, 10),
    archetype: null,
    projects: [...projects]
      .map(([path, n]) => ({ name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, prompts: n }))
      .sort((a, b) => b.prompts - a.prompts)
      .slice(0, 9), // the shuffling grid shows up to nine
  }
  const [id, title, blurb] = ARCHETYPES.find(([, , , test]) => test(stats)) ?? ARCHETYPES[ARCHETYPES.length - 1]
  stats.archetype = { id, name: title, blurb }
  return stats
}

/**
 * The stats that are safe to put on a share card or post publicly: no project names, no prompt text.
 * Share cards must only ever draw from this.
 * @param {ReturnType<typeof buildStats>} stats
 */
export function shareable(stats) {
  const { projects, firstPrompt, ...rest } = stats
  return structuredClone({ ...rest, firstPrompt: firstPrompt && { ts: firstPrompt.ts, tool: firstPrompt.tool } })
}
