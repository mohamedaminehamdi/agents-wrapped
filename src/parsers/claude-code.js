// @ts-check
// Claude Code keeps one JSONL transcript per session in ~/.claude/projects/<slug>/<session>.jsonl
// (subagents in <session>/subagents/), deleted after `cleanupPeriodDays` (default 30).
// ~/.claude/history.jsonl keeps every prompt typed in the CLI and is never cleaned up, so it
// fills in prompts for sessions whose transcript is gone.
// Dedupe and prompt rules adapted from codeburn (MIT), src/parser.ts. See NOTICE.
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { readJsonl, walk } from '../util.js'

/** @type {Record<string, import('../../index.js').Action>} */
const ACTIONS = {
  Bash: 'shell', BashOutput: 'shell', KillShell: 'shell',
  Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit',
  Read: 'read', NotebookRead: 'read',
  Grep: 'search', Glob: 'search', LS: 'search',
  WebFetch: 'web', WebSearch: 'web',
  Task: 'subagent', Agent: 'subagent',
}
/** @param {string} name */
const action = name => (name.startsWith('mcp__') ? 'mcp' : ACTIONS[name] ?? 'other')
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** What one assistant line did: actions, files edited, shell commands run. */
function toolUses(content) {
  const uses = Array.isArray(content) ? content.filter(b => b?.type === 'tool_use') : []
  return {
    actions: uses.map(b => action(String(b.name ?? ''))),
    files: uses.filter(b => EDIT_TOOLS.has(b.name)).map(b => b.input?.file_path ?? b.input?.notebook_path).filter(f => typeof f === 'string'),
    commands: uses.filter(b => b.name === 'Bash').map(b => b.input?.command).filter(c => typeof c === 'string'),
  }
}

/** The words the person typed: IDE context blocks dropped, slash commands as `/name args`. */
function promptText(content) {
  const blocks = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter(b => b?.type === 'text').map(b => String(b.text ?? '')) : []
  const text = blocks.filter(t => !t.startsWith('<ide_')).join('\n')
  const slash = /<command-name>([^<]*)<\/command-name>/.exec(text)
  return (slash ? `${slash[1]} ${/<command-args>([^<]*)<\/command-args>/.exec(text)?.[1] ?? ''}`.trim() : text) || undefined
}

// Lines Claude Code writes into the user role without a human typing them (older builds lack `origin`),
// including the marker it leaves when you press Esc.
const NOT_TYPED = /^(<(task-notification|local-command-stdout|local-command-caveat)|\[Request interrupted by user)/

/** A prompt the human typed: not a tool result, not injected, not a subagent's instructions. */
function isTypedPrompt(o) {
  if (o.type !== 'user' || o.isSidechain || o.isMeta || o.isCompactSummary) return false
  if (o.origin && o.origin.kind !== 'human') return false
  const c = o.message?.content
  const text =
    typeof c === 'string' ? c
    : Array.isArray(c) && !c.some(b => b?.type === 'tool_result') ? c.find(b => b?.type === 'text')?.text
    : undefined
  return typeof text === 'string' && text.length > 0 && !NOT_TYPED.test(text)
}

/** A prompt typed while Claude was busy is stored as a queued-command attachment. */
function isQueuedPrompt(o) {
  const a = o.type === 'attachment' && o.attachment
  return !!a && a.type === 'queued_command' && a.commandMode === 'prompt' && (!a.origin || a.origin.kind === 'human')
}

/** @returns {import('../../index.js').Tokens | undefined} */
function tokens(u) {
  if (!u) return undefined
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  }
}

/** @type {import('../../index.js').Parser} */
export default {
  id: 'claude-code',
  name: 'Claude Code',
  retentionNote: 'Claude Code deletes transcripts after 30 days by default. Run the command again with keep-logs at the end so next year is complete.',
  root: () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'),

  async *events(root) {
    const seenMessages = new Set() // message ids across files
    const promptSessions = new Set() // sessions whose prompts we read from a transcript
    let oldestPrompt = Infinity

    const isTranscript = (/** @type {string} */ f) => f.endsWith('.jsonl') && basename(f) !== 'journal.jsonl'
    for await (const file of walk(join(root, 'projects'), isTranscript)) {
      /** @type {Map<string, import('../../index.js').Event>} */
      const replies = new Map()
      /** @type {import('../../index.js').Event[]} */
      const out = []
      let project // where the session started: each line's `cwd` follows the agent's `cd`
      for await (const o of readJsonl(file)) {
        const ts = Date.parse(o.timestamp)
        if (!Number.isFinite(ts)) continue
        project ??= o.cwd
        const base = { tool: 'claude-code', ts, session: o.sessionId, project }

        if (o.type === 'assistant') {
          const m = o.message ?? {}
          if (m.model === '<synthetic>') continue
          const id = m.id ?? o.uuid
          const uses = toolUses(m.content)
          // Claude writes one line per content block, all with the same message id:
          // keep the last line's usage and every line's tool calls.
          const prev = replies.get(id)
          if (prev) {
            prev.actions?.push(...uses.actions)
            prev.files?.push(...uses.files)
            prev.commands?.push(...uses.commands)
            prev.tokens = tokens(m.usage) ?? prev.tokens
            continue
          }
          if (seenMessages.has(id)) continue
          seenMessages.add(id)
          const reply = { ...base, kind: /** @type {const} */ ('reply'), model: m.model, tokens: tokens(m.usage), ...uses }
          replies.set(id, reply)
          out.push(reply)
        } else if (isTypedPrompt(o) || isQueuedPrompt(o)) {
          out.push({ ...base, kind: 'prompt', text: promptText(o.type === 'attachment' ? o.attachment.prompt : o.message.content) })
          if (o.sessionId) promptSessions.add(o.sessionId)
          oldestPrompt = Math.min(oldestPrompt, ts)
        }
      }
      yield* out
    }

    // Fill in prompts from sessions whose transcript was deleted.
    for await (const h of readJsonl(join(root, 'history.jsonl'))) {
      const ts = h.timestamp
      if (typeof ts !== 'number') continue
      if (h.sessionId ? promptSessions.has(h.sessionId) : ts >= oldestPrompt) continue
      const text = typeof h.display === 'string' ? h.display : undefined
      yield { tool: 'claude-code', kind: 'prompt', ts, session: h.sessionId, project: h.project, partial: true, text }
    }
  },
}
