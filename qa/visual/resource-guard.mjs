import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { open, statfs } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const MEBIBYTE = 1_048_576
const GIBIBYTE = 1_073_741_824
const MEMORY_FLOOR_GIB = 3
const STORAGE_FLOOR_MIB = 512
const PRIVATE_LOCK_MODE = 0o600
const LOCK_TIMEOUT_SECONDS = 120
const LOCK_BUSY_EXIT = 75
const LOCK_FD = 3
export const VISUAL_RESOURCE_MINIMUMS = {
  memoryBytes: MEMORY_FLOOR_GIB * GIBIBYTE,
  temporaryBytes: STORAGE_FLOOR_MIB * MEBIBYTE,
  outputBytes: STORAGE_FLOOR_MIB * MEBIBYTE,
}

/** Each worktree owns its mutable Vite cache, even with shared dependencies. */
export const visualCacheDirectory = repo => resolve(repo, 'qa/results/.vite-cache')

async function freeBytes(path) {
  let directory = resolve(path)
  for (;;) {
    try {
      const stats = await statfs(directory)
      return stats.bavail * stats.bsize
    } catch (error) {
      const parent = dirname(directory)
      if (error.code !== 'ENOENT' || parent === directory) throw error
      directory = parent
    }
  }
}

export async function visualResources(output) {
  const [temporaryBytes, outputBytes] = await Promise.all([freeBytes(tmpdir()), freeBytes(output)])
  return { memoryBytes: process.availableMemory(), temporaryBytes, outputBytes }
}

const formatMiB = bytes => Number.isFinite(bytes) ? `${Math.floor(bytes / MEBIBYTE)} MiB` : 'unknown capacity'

export function assertVisualResources(resources) {
  const labels = { memoryBytes: 'available RAM', temporaryBytes: 'temporary filesystem space', outputBytes: 'output filesystem space' }
  const shortages = Object.entries(VISUAL_RESOURCE_MINIMUMS).filter(([key, minimum]) => !Number.isFinite(resources[key]) || resources[key] < minimum)
  if (shortages.length === 0) return
  const details = shortages.map(([key, minimum]) => `${labels[key]}: ${formatMiB(resources[key])} available, ${formatMiB(minimum)} required`)
  throw new Error(`Visual QA resource preflight failed: ${details.join('; ')}. Release completed worktrees or browser/build jobs and use a disk-backed output directory before retrying.`)
}

/** The Linux file lock belongs to the open file description, not the PID.
 * The child takes the lock on inherited descriptor 3; the parent retains
 * that descriptor for the entire capture. Kernel teardown releases it on
 * crash, including across worktrees and process namespaces. Never unlink it. */
export async function acquireVisualLease({ path = join('/tmp', `wheeligans-visual-qa-${process.getuid?.() ?? 'local'}.lock`), timeoutSeconds = LOCK_TIMEOUT_SECONDS } = {}) {
  const handle = await open(path, 'a', PRIVATE_LOCK_MODE)
  try {
    const child = spawn('flock', ['--exclusive', '--timeout', String(timeoutSeconds), '--conflict-exit-code', String(LOCK_BUSY_EXIT), String(LOCK_FD)], {
      stdio: ['ignore', 'ignore', 'ignore', handle.fd],
    })
    const [code] = await once(child, 'close')
    if (code === LOCK_BUSY_EXIT) throw new Error(`Visual QA is busy: another capture held the shared Linux lease for ${timeoutSeconds}s. Wait for it to finish before retrying.`)
    if (code !== 0) throw new Error(`Could not obtain the visual QA lease (flock exit ${code}).`)
    return handle
  } catch (error) {
    await handle.close()
    if (error.code === 'ENOENT') throw new Error('Visual QA on Linux requires util-linux flock to serialize captures.', { cause: error })
    throw error
  }
}

/** Reserve before booting Vite or Chromium, then sample available resources
 * after waiting, not while another guarded job still owns its browser. */
export async function withVisualResources(output, work) {
  const lease = process.platform === 'linux' ? await acquireVisualLease() : undefined
  try {
    assertVisualResources(await visualResources(output))
    return await work()
  } finally {
    await lease?.close()
  }
}
