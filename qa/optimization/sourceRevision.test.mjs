import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sourceRevision } from './sourceRevision.mjs'

test('retains the original src-only identity and includes dirty optimizer inputs when requested', async () => {
  const previous = process.cwd()
  const temp = await mkdtemp(join(tmpdir(), 'drift-revision-'))
  const git = (...args) => execFileSync('git', args, { stdio: 'ignore' })
  try {
    process.chdir(temp)
    git('init', '-q')
    await mkdir('src')
    await mkdir('qa')
    await writeFile('src/run.ts', 'export const physics = 1\n')
    await writeFile('qa/search.ts', 'export const budget = 1\n')
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'fixture')
    const clean = await sourceRevision()
    const scope = { paths: ['src', 'qa'], label: 'drift' }
    assert.equal(await sourceRevision(scope), clean)
    await writeFile('qa/search.ts', 'export const budget = 2\n')
    assert.equal(await sourceRevision(), clean)
    const dirty = await sourceRevision(scope)
    assert.match(dirty, /\+drift-diff:[a-f0-9]{64}$/)
    assert.equal(await sourceRevision(scope), dirty)
    await writeFile('qa/new.ts', 'export const optimizer = 3\n')
    assert.notEqual(await sourceRevision(scope), dirty)
    await writeFile('src/run.ts', 'export const physics = 2\n')
    assert.match(await sourceRevision(), /\+src-diff:[a-f0-9]{64}$/)
  } finally {
    process.chdir(previous)
    await rm(temp, { recursive: true, force: true })
  }
})
