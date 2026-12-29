import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { acquireVisualLease, assertVisualResources, visualCacheDirectory, visualResources, VISUAL_RESOURCE_MINIMUMS } from './resource-guard.mjs'

test('resource preflight accepts adequate capacity and identifies every shortage', () => {
  assert.doesNotThrow(() => assertVisualResources(VISUAL_RESOURCE_MINIMUMS))
  assert.throws(() => assertVisualResources({ memoryBytes: 0, temporaryBytes: 0, outputBytes: 0 }), error => {
    assert.match(error.message, /available RAM/)
    assert.match(error.message, /temporary filesystem space/)
    assert.match(error.message, /output filesystem space/)
    return true
  })
  assert.throws(() => assertVisualResources({ ...VISUAL_RESOURCE_MINIMUMS, memoryBytes: VISUAL_RESOURCE_MINIMUMS.memoryBytes - 1 }), /available RAM/)
  assert.throws(() => assertVisualResources({ ...VISUAL_RESOURCE_MINIMUMS, memoryBytes: Number.NaN }), /unknown capacity/)
})

test('Vite caches are isolated per checkout, not stored in shared dependencies', () => {
  const first = join(tmpdir(), 'worktree-first')
  const second = join(tmpdir(), 'worktree-second')
  assert.equal(visualCacheDirectory(first), join(first, 'qa/results/.vite-cache'))
  assert.notEqual(visualCacheDirectory(first), visualCacheDirectory(second))
})

test('resource snapshot checks the existing ancestor of a new output directory', async () => {
  const snapshot = await visualResources(join(tmpdir(), 'not-created-visual-resource-guard', 'screens'))
  for (const value of Object.values(snapshot)) assert.ok(Number.isFinite(value) && value >= 0)
})

test('Linux lease excludes concurrent captures and is reusable immediately on release', { skip: process.platform !== 'linux' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'visual-lease-test-'))
  const path = join(directory, 'capture.lock')
  try {
    const first = await acquireVisualLease({ path, timeoutSeconds: 0 })
    try {
      await assert.rejects(acquireVisualLease({ path, timeoutSeconds: 0 }), /Visual QA is busy/)
    } finally {
      await first.close()
    }
    const second = await acquireVisualLease({ path, timeoutSeconds: 0 })
    await second.close()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
