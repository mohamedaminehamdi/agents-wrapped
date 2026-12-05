// @ts-check
// Codex CLI writes one rollout per session in $CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl
// and compresses old ones in place to .jsonl.zst. Archived sessions move to archived_sessions/.
// Nothing is deleted, so Codex usually has the whole year.
// Token and prompt rules adapted from codeburn (MIT), src/providers/codex.ts. See NOTICE.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { collect, readJsonl, walk } from '../util.js'

/** @type {Record<string, import('../../index.js').Action>} */
const ACTIONS = { CommandExecution: 'shell', FileChange: 'edit', McpToolCall: 'mcp', WebSearch: 'web', ImageView: 'read' }

// Codex's built-in reviewer: real tokens, but not a model the user picked.
const NOT_USER_MODELS = new Set(['codex-auto-review'])

/** @returns {import('../../index.js').Tokens} */
function tokens(u) {
  const cached = u.cached_input_tokens ?? 0
  const cacheWrite = u.cache_write_input_tokens ?? 0
  return {
    input: Math.max(0, (u.input_tokens ?? 0) - cached - cacheWrite), // input_tokens includes both cache counts
    output: u.output_tokens ?? 0, // includes reasoning tokens
    cacheRead: cached,
    cacheWrite,
  }
}

/** @param {any} a @param {any} b */
const minus = (a, b) => Object.fromEntries(Object.keys(a).map(k => [k, (a[k] ?? 0) - (b?.[k] ?? 0)]))

// Shell tools in rollouts from before item_completed; their arguments hold `command` or `cmd`.
const SHELL_TOOLS = new Set(['shell', 'container.exec', 'shell_command', 'exec_command', 'local_shell'])

/** Files an apply_patch adds or updates (deletes aren't edits). @param {unknown} patch */
const patchFiles = patch => [...String(patch ?? '').matchAll(/^\*\*\* (?:Add|Update) File: (.+)$/gm)].map(m => m[1].trim())

/** @param {string} json */
const parseJson = json => {
  try {
    return JSON.parse(json)
  } catch {}
}

/** What the next reply did. @returns {{ actions: import('../../index.js').Action[], files: string[], commands: string[] }} */
const fresh = () => ({ actions: [], files: [], commands: [] })

/**
 * Record one shell call. Codex runs commands as argv, usually ["zsh", "-lc", script].
 * @param {ReturnType<typeof fresh>} into @param {unknown} cmd
 */
function addCommand(into, cmd) {
  if (Array.isArray(cmd) && cmd[0] === 'apply_patch') into.files.push(...patchFiles(cmd[1])) // older builds patch through the shell
  else if (Array.isArray(cmd)) into.commands.push(cmd.length === 3 && /^-l?c$/.test(cmd[1]) ? String(cmd[2]) : cmd.join(' '))
  else if (typeof cmd === 'string') into.commands.push(cmd)
}

/** What the person typed. The VS Code extension puts IDE context first; keep only the request. */
function promptText(p) {
  const text = p.type === 'user_message' ? p.message : (p.item?.content ?? []).filter(b => b?.type === 'text').map(b => b.text).join('\n')
  return typeof text === 'string' ? text.split(/^## My request for Codex:[ \t]*$/m).pop()?.trim() || undefined : undefined
}

/**
 * @param {any[]} lines one rollout file
 * @returns {import('../../index.js').Event[]}
 */
export function parseRollout(lines) {
  // Newer builds write token_usage_record (one per response) next to token_count; prefer it.
  const hasRecords = lines.some(o => o.type === 'token_usage_record')
  // Newer builds log prompts as item_completed/UserMessage, older ones as user_message. Never both.
  const hasItemPrompts = lines.some(o => o.payload?.type === 'item_completed' && o.payload.item?.type === 'UserMessage')
  // Newer builds log what a tool did as item_completed; older ones only have the model's tool calls.
  // Read one or the other, so a call isn't counted twice.
  const hasItems = lines.some(o => o.type === 'event_msg' && o.payload?.type === 'item_completed')

  let session, project, model, subagent = false
  let prevTotal = null
  const seenResponses = new Set()
  let pending = fresh()
  /** @type {import('../../index.js').Event | undefined} */
  let last
  /** @type {import('../../index.js').Event[]} */
  const out = []

  for (const o of lines) {
    const p = o.payload ?? {}
    if (o.type === 'session_meta') {
      session = p.id
      project = p.cwd
      subagent = typeof p.source === 'object' && p.source !== null
      continue
    }
    if (o.type === 'turn_context') {
      model = NOT_USER_MODELS.has(p.model) ? undefined : p.model
      project = p.cwd ?? project
      continue
    }
    const ts = Date.parse(o.timestamp)
    if (!Number.isFinite(ts)) continue
    const base = { tool: 'codex', ts, session, project }

    let usage
    if (hasRecords) {
      if (o.type === 'token_usage_record' && p.usage && !seenResponses.has(p.response_id)) {
        seenResponses.add(p.response_id)
        usage = p.usage
      }
    } else if (o.type === 'event_msg' && p.type === 'token_count' && p.info) {
      // info:null lines are rate-limit pings; a repeated running total is a re-written line.
      const total = p.info.total_token_usage
      if (total && prevTotal && total.total_tokens === prevTotal.total_tokens) continue
      usage = p.info.last_token_usage ?? (total && minus(total, prevTotal))
      prevTotal = total ?? prevTotal
    }
    if (usage) {
      last = { ...base, kind: 'reply', model, tokens: tokens(usage), ...pending }
      pending = fresh()
      out.push(last)
      continue
    }

    if (o.type === 'response_item' && !hasItems) {
      // apply_patch is a freeform tool (input) or a function tool (arguments.input).
      if (p.type === 'local_shell_call') addCommand(pending, p.action?.command)
      else if (p.name === 'apply_patch') pending.files.push(...patchFiles(p.input ?? parseJson(p.arguments)?.input))
      else if (SHELL_TOOLS.has(p.name)) {
        const args = parseJson(p.arguments)
        addCommand(pending, args?.command ?? args?.cmd)
      }
      continue
    }
    if (o.type !== 'event_msg') continue
    const isPrompt = hasItemPrompts
      ? p.type === 'item_completed' && p.item?.type === 'UserMessage'
      : p.type === 'user_message'
    // A subagent's "prompts" come from its parent agent, not the human.
    if (isPrompt && !subagent) out.push({ ...base, kind: 'prompt', text: promptText(p) })
    else if (p.type === 'item_completed') {
      const item = p.item ?? {}
      if (ACTIONS[item.type]) pending.actions.push(ACTIONS[item.type])
      if (item.type === 'CommandExecution') addCommand(pending, item.command)
      if (item.type === 'FileChange') for (const [file, change] of Object.entries(item.changes ?? {})) if (change?.type !== 'delete') pending.files.push(file)
    }
  }
  if (last) {
    last.actions?.push(...pending.actions)
    last.files?.push(...pending.files)
    last.commands?.push(...pending.commands)
  }
  return out
}

/** @type {import('../../index.js').Parser} */
export default {
  id: 'codex',
  name: 'Codex',
  root: () => process.env.CODEX_HOME || join(homedir(), '.codex'),

  async *events(root) {
    // If a rollout exists both plain and compressed (mid-compression), read the plain one.
    const files = new Map()
    for (const dir of ['sessions', 'archived_sessions']) {
      for await (const f of walk(join(root, dir), rel => /rollout-[^/\\]*\.jsonl(\.zst)?$/.test(rel))) {
        const key = f.replace(/\.zst$/, '')
        if (!files.has(key) || !f.endsWith('.zst')) files.set(key, f)
      }
    }
    for (const file of files.values()) yield* parseRollout(await collect(readJsonl(file)))
  },
}
