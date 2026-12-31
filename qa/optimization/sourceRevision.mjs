import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const MAX_DIFF_BYTES = 33_554_432 // 32 MiB

/** Identify the engine used for this experiment, including local tuning edits. */
export async function sourceRevision({ paths = ['src'], label = 'src' } = {}) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const delta = execFileSync('git', ['diff', '--binary', 'HEAD', '--', ...paths], { maxBuffer: MAX_DIFF_BYTES })
  const untracked = execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard', '--', ...paths], { encoding: 'utf8' })
    .split('\0').filter(Boolean)
  if (!delta.length && !untracked.length) return head
  const hash = createHash('sha256').update(delta)
  for (const path of untracked.sort()) {
    hash.update(JSON.stringify([path, createHash('sha256').update(await readFile(path)).digest('hex')]))
  }
  return `${head}+${label}-diff:${hash.digest('hex')}`
}
