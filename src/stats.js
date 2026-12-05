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
 * @param {{ year: number, tools?: { id: string, name: string, retentionNote?: string }[] }} opts
 */
export function buildStats(events, { year, tools = [] }) {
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
    }
  }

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
    totals: { prompts, replies, sessions: sessions.size, activeDays: days.length },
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
    archetype: null,
    projects: [...projects]
      .map(([path, n]) => ({ name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, prompts: n }))
      .sort((a, b) => b.prompts - a.prompts)
      .slice(0, 5),
  }
  const [id, name, blurb] = ARCHETYPES.find(([, , , test]) => test(stats)) ?? ARCHETYPES[ARCHETYPES.length - 1]
  stats.archetype = { id, name, blurb }
  return stats
}

/**
 * The stats that are safe to put on a share card or post publicly: no project names.
 * Share cards must only ever draw from this.
 * @param {ReturnType<typeof buildStats>} stats
 */
export function shareable(stats) {
  const { projects, ...rest } = stats
  return structuredClone(rest)
}
