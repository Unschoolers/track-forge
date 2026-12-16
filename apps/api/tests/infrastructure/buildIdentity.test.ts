import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { readBuildCommit } from '../../src/infrastructure/buildIdentity.js'
import { exceptionFingerprint } from '../../src/infrastructure/exceptionFingerprint.js'

it('reads the exact packaged commit and distinguishes absent legacy metadata from invalid metadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trackforge-build-'))
  const path = join(dir, 'build-identity.txt')
  const file = pathToFileURL(path)
  try {
    expect(readBuildCommit(file)).toBeUndefined()
    const commit = 'ab'.repeat(20)
    writeFileSync(path, `${commit}\n`)
    expect(readBuildCommit(file)).toBe(commit)
    writeFileSync(path, 'invalid')
    expect(() => readBuildCommit(file)).toThrow('Invalid packaged API build identity.')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

it('fingerprints the normalized type, message and source line, never request data', () => {
  const error = { errorType: 'TypeError', message: 'page.resources is not iterable', stack: ['apps/api/src/moderation/publicContentSafety.js:44:7'] }
  expect(exceptionFingerprint(error)).toBe(exceptionFingerprint({ ...error, stack: ['apps/api/src/moderation/publicContentSafety.js:44:9'] }))
  expect(exceptionFingerprint(error)).not.toBe(exceptionFingerprint({ ...error, stack: ['apps/api/src/moderation/publicContentSafety.js:45:7'] }))
  expect(exceptionFingerprint({ ...error, stack: [] })).toBeUndefined()
})
