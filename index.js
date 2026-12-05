// @ts-check
// Library entry point. Install with `npm install github:mohamedaminehamdi/agents-wrapped`, then `import { parseAll, buildStats, shareable } from 'agentswrapped'`.
import { parsers } from './src/parsers/index.js'

export { parsers }
export { buildStats, shareable, yearRange, defaultYear, SCHEMA_VERSION } from './src/stats.js'

/**
 * @typedef {'shell'|'edit'|'read'|'search'|'web'|'mcp'|'subagent'|'other'} Action
 * @typedef {{ input: number, output: number, cacheRead: number, cacheWrite: number }} Tokens
 *   `input` excludes cached tokens; `output` includes reasoning tokens.
 * @typedef {object} Event  The one shape every parser yields.
 * @property {string} tool        parser id, e.g. 'claude-code'
 * @property {'prompt'|'reply'} kind  prompt = the human sent a message; reply = one model response
 * @property {number} ts          epoch milliseconds
 * @property {string} [session]
 * @property {string} [project]   working directory (private: never on share cards)
 * @property {string} [model]     replies only
 * @property {Tokens} [tokens]    replies only, when the tool records them
 * @property {true} [estimated]   tokens were estimated, not read from the log
 * @property {Action[]} [actions] what the agent did in this reply
 * @property {true} [partial]     prompt-only record; the full transcript is gone
 * @property {string} [text]      prompts only: what the person typed (private: never on share cards)
 * @property {string[]} [files]   replies only: paths the agent edited or wrote (private)
 * @property {string[]} [commands] replies only: shell commands the agent ran (private)
 * @typedef {object} Parser
 * @property {string} id
 * @property {string} name
 * @property {string} [retentionNote]  shown when older detail was deleted by the tool
 * @property {() => string} root       default data directory (respecting the tool's env override)
 * @property {(root: string) => AsyncIterable<Event>} events
 */

/**
 * Read every installed tool's logs and keep events inside [from, to).
 * A parser that fails is reported and skipped; the others still run.
 * @param {{ from?: number, to?: number, only?: string[], roots?: Record<string, string> }} [opts]
 * @returns {Promise<Event[]>}
 */
export async function parseAll({ from = -Infinity, to = Infinity, only, roots = {} } = {}) {
  const events = []
  for (const p of parsers) {
    if (only && !only.includes(p.id)) continue
    try {
      for await (const e of p.events(roots[p.id] ?? p.root())) if (e.ts >= from && e.ts < to) events.push(e)
    } catch (err) {
      console.error(`agents-wrapped: ${p.name} parser failed, skipping it: ${/** @type {Error} */ (err).message}`)
    }
  }
  return events
}
