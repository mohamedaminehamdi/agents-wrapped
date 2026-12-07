// Browser smoke tests for the actual report template. All inputs are fictional;
// the only fetch the page would make (the public install count) is stubbed.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildStats, shareable } from '../src/stats.js'

const year = 2026
const ts = new Date(year, 2, 14, 10).getTime()
const claude = { id: 'claude-code', name: 'Claude Code' }
const codex = { id: 'codex', name: 'Codex' }
const prompt = { ts, tool: claude.id, kind: 'prompt', session: 'fictional-session', text: 'Sort demo entries.' }
const reply = {
  ts: ts + 60000, tool: claude.id, kind: 'reply', session: prompt.session, model: 'fictional-model',
  tokens: { input: 20, output: 4 },
}
const make = (events, name = null) => buildStats(events, { year, name, tools: [claude, codex] })
const longName = make([prompt, reply], 'A'.repeat(400))
const large = make([prompt, reply])
// Use a plausible aggregated count rather than allocating ten million events.
large.totals.prompts = large.tools[0].prompts = large.promptStyle.prompts = 9_999_999
const cases = [
  ['populated demo', null],
  ['empty year', make([])],
  ['single prompt', make([prompt])],
  ['one tool', make([prompt, reply, { ...prompt, ts: ts + 120000 }])],
  ['no measured or estimated tokens', make([prompt, { ...reply, tokens: undefined }])],
  ['no Codex', make([{ ...prompt, tool: 'synthetic-tool' }, { ...reply, tool: 'synthetic-tool' }])],
  ['9,999,999 prompts', large],
  ['400-character name', longName],
]
const browser = process.env.CHROME_PATH || 'google-chrome'
const template = readFileSync(new URL('../src/report.html', import.meta.url), 'utf8')
const setup = `<script>
  const smokeErrors = []
  addEventListener('error', e => smokeErrors.push(String(e.message)))
  addEventListener('unhandledrejection', e => smokeErrors.push(String(e.reason)))
  window.fetch = async () => ({ ok: true, json: async () => [{ assets: [
    { name: 'agents-wrapped.tgz', download_count: 42 },
  ] }] })
  // The smoke test explicitly draws at FINAL; do not let autoplay obscure it.
  window.requestAnimationFrame = () => 0
</script>`
const check = `<script>
  document.fonts.ready.then(async () => {
    const cards = []
    const errors = smokeErrors
    try {
      await Promise.all(Object.values(F).map(f => document.fonts.load('80px "' + f + '"')))
      for (const card of CARDS) {
        cards.push(card.id)
        try {
          card.enter?.()
          render(card, FINAL)
          const alt = card.alt(dataFor(card))
          if (typeof alt !== 'string' || !alt.trim() || /\\b(?:NaN|undefined)\\b/.test(alt)) {
            errors.push(card.id + ': invalid alt text: ' + alt)
          }
        } catch (error) {
          errors.push(card.id + ': ' + error)
        }
      }
    } catch (error) {
      errors.push(String(error))
    }
    const result = document.createElement('pre')
    result.id = 'card-smoke-result'
    result.textContent = encodeURIComponent(JSON.stringify({ cards, errors }))
    document.body.append(result)
  })
</script>`
// Use Chrome's CDP pipe rather than a network-accessible debugging port.
const work = mkdtempSync(join(tmpdir(), 'agents-wrapped-cards-'))
const chrome = spawn(browser, [
  '--headless', '--disable-background-networking', '--no-first-run',
  '--remote-debugging-pipe', `--user-data-dir=${join(work, 'profile')}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] })
const pending = new Map()
let id = 0, buffer = '', failure
function rejectPending(error) {
  failure = error
  for (const { reject } of pending.values()) reject(error)
  pending.clear()
}
chrome.on('error', rejectPending)
chrome.on('exit', (code, signal) => rejectPending(new Error(`Chrome exited (${signal ?? code})`)))
chrome.stdio[3].on('error', rejectPending)
chrome.stdio[4].setEncoding('utf8').on('data', chunk => {
  buffer += chunk
  let end
  while ((end = buffer.indexOf('\0')) !== -1) {
    const message = JSON.parse(buffer.slice(0, end))
    buffer = buffer.slice(end + 1)
    const request = pending.get(message.id)
    if (!request) continue
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error.message))
    else request.resolve(message.result)
  }
})
function cdp(method, params, sessionId) {
  if (failure) return Promise.reject(failure)
  const request = ++id
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(request)
      reject(new Error(`Chrome did not respond to ${method}`))
    }, 10000)
    pending.set(request, {
      resolve: result => { clearTimeout(timer); resolve(result) },
      reject: error => { clearTimeout(timer); reject(error) },
    })
    chrome.stdio[3].write(JSON.stringify({ id: request, method, params, sessionId }) + '\0')
  })
}
try {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  for (const [index, [label, stats]] of cases.entries()) {
    const path = join(work, `report-${index}.html`)
    const html = stats
      ? template.replace('"__AGENTS_WRAPPED_DATA__"', () => JSON.stringify({ stats, share: shareable(stats) }).replace(/</g, '\\u003c'))
      : template
    writeFileSync(path, html.replace('<script>', setup + '<script>').replace('</body>', check + '</body>'))
    const url = pathToFileURL(path).href
    const navigation = await cdp('Page.navigate', { url }, sessionId)
    if (navigation.errorText) throw new Error(`${label}: ${navigation.errorText}`)
    let result
    const deadline = Date.now() + 10000
    while (!result && Date.now() < deadline) {
      const response = await cdp('Runtime.evaluate', {
        expression: `location.href === ${JSON.stringify(url)} && document.getElementById('card-smoke-result')?.textContent`,
        returnByValue: true,
      }, sessionId).catch(error => {
        // Navigation can replace the previous page's JavaScript context.
        if (!/context/i.test(error.message)) throw error
      })
      result = response?.result.value
      if (!result) await new Promise(resolve => setTimeout(resolve, 50))
    }
    if (!result) throw new Error(`${label}: missing browser result`)
    const { cards, errors } = JSON.parse(decodeURIComponent(result))
    if (!cards.length || errors.length) throw new Error(`${label}: ${errors.join('; ') || 'no cards rendered'}`)
    console.log(`${label}: ${cards.length} cards rendered at FINAL`)
  }
} finally {
  try {
    await cdp('Browser.close')
  } catch { /* Chrome may close before responding. */ }
  chrome.kill()
  rmSync(work, { recursive: true, force: true })
}
