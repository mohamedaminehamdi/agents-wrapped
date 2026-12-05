// @ts-check
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createZstdDecompress } from 'node:zlib'

/**
 * Yield every file under `dir` (recursively) whose relative path passes `keep`.
 * A missing directory yields nothing: the tool just isn't installed.
 * @param {string} dir
 * @param {(rel: string) => boolean} keep
 */
export async function* walk(dir, keep) {
  let entries
  try {
    entries = await readdir(dir, { recursive: true })
  } catch {
    return
  }
  for (const rel of entries.sort()) if (keep(rel)) yield join(dir, rel)
}

/**
 * Yield one parsed object per JSON line. Handles `.zst` (Codex compresses old logs).
 * Corrupt or half-written lines are skipped; an unreadable file is reported and skipped.
 * @param {string} file
 * @returns {AsyncGenerator<any>}
 */
export async function* readJsonl(file) {
  const raw = createReadStream(file)
  const input = file.endsWith('.zst') ? raw.pipe(createZstdDecompress()) : raw
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line) continue
      try {
        yield JSON.parse(line)
      } catch {}
    }
  } catch (err) {
    if (/** @type {any} */ (err).code !== 'ENOENT') console.error(`agents-wrapped: skipped ${file}: ${/** @type {Error} */ (err).message}`)
  } finally {
    raw.destroy()
  }
}

/** @param {AsyncIterable<any>} it */
export async function collect(it) {
  const out = []
  for await (const x of it) out.push(x)
  return out
}
