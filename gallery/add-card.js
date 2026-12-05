// @ts-check
// Run by .github/workflows/gallery.yml. Reads an approved "Post your card" issue from the
// environment and appends it to cards.json. The issue body is untrusted: take only an image
// uploaded to GitHub and a plain display name out of it.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Stable GitHub upload URLs only (signed private-user-images links expire within minutes).
const IMAGE = /https:\/\/(?:github\.com\/user-attachments\/assets\/[0-9a-f-]{36}|user-images\.githubusercontent\.com\/\d+\/[\w.-]+\.png)/i

/**
 * @param {string} body issue body rendered from the issue form
 * @param {string} author GitHub login of whoever opened the issue
 */
export function parseSubmission(body, author) {
  const image = body.match(IMAGE)?.[0]
  if (!image) throw new Error('No image uploaded to GitHub found in the issue.')
  // Issue forms render each field as "### Label\n\nvalue"; an empty field becomes "_No response_".
  const given = body.match(/^### Name to show\s*\n+([^\n]*)/m)?.[1]?.trim()
  const clean = (given && given !== '_No response_' ? given : author).replace(/[^\p{L}\p{N} ._@-]/gu, '').trim().slice(0, 40)
  return { image, name: clean || author }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { ISSUE_BODY = '', ISSUE_NUMBER, ISSUE_URL = '', ISSUE_AUTHOR = '' } = process.env
  const issue = Number(ISSUE_NUMBER)
  if (!Number.isInteger(issue) || !ISSUE_URL.startsWith('https://github.com/')) throw new Error('Not run from an issue event.')
  const file = fileURLToPath(new URL('./cards.json', import.meta.url))
  const cards = JSON.parse(readFileSync(file, 'utf8'))
  if (cards.some(c => c.issue === issue)) {
    console.log(`Issue #${issue} is already in the gallery.`)
  } else {
    cards.unshift({ ...parseSubmission(ISSUE_BODY, ISSUE_AUTHOR), issue, url: ISSUE_URL, added: new Date().toISOString().slice(0, 10) })
    writeFileSync(file, JSON.stringify(cards, null, 2) + '\n')
    console.log(`Added the card from issue #${issue}.`)
  }
}
