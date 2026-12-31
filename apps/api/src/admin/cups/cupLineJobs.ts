import type { LineJobKey, LineJobSummary, LineStore, StoredLineJob } from './cupLineStore.js'

const LEASE_MS = 90_000
const RETRY_MS = 15_000
const MAX_ATTEMPTS = 2
const MAX_CHECKPOINT_BYTES = 1_500_000
const MAX_PROGRESS_BYTES = 32_768

export interface LineWorkResult<Progress> {
  readonly checkpoint: string
  readonly progress: Progress
  readonly done: boolean
}

type LineWork<Progress> = (input: { key: LineJobKey; checkpoint?: string }) => Promise<LineWorkResult<Progress>>

export async function startLineJob<Progress>(store: LineStore<Progress>, key: LineJobKey): Promise<LineJobSummary<Progress>> {
  const summary = (await store.create(key)) ?? (await store.summary(key))
  if (!summary) throw new Error('Cup line job disappeared during enqueue.')
  return summary
}

export async function retryLineJob<Progress>(store: LineStore<Progress>, key: LineJobKey): Promise<LineJobSummary<Progress> | undefined> {
  const current = await store.read(key)
  if (current?.status === 'failed') await store.update(key, current, { status: 'queued', attempts: 0, availableAt: store.now() })
  return store.summary(key)
}

async function leaseLineJob<Progress>(store: LineStore<Progress>, key: LineJobKey): Promise<StoredLineJob<Progress> | undefined> {
  const current = await store.read(key)
  const now = store.now()
  if (!current || current.availableAt === null || current.availableAt > now) return undefined
  if (current.attempts >= MAX_ATTEMPTS) {
    await store.update(key, current, { status: 'failed', attempts: current.attempts, availableAt: null }, 'due')
    return undefined
  }
  const change = { status: 'running' as const, availableAt: now + LEASE_MS, attempts: current.attempts + 1 }
  const etag = await store.update(key, current, change, 'due')
  if (!etag || store.now() >= Math.min(change.availableAt, current.expiresAt)) return undefined
  return { ...current, ...change, etag }
}

function validateLineResult<Progress>(result: LineWorkResult<Progress>): void {
  if (typeof result.checkpoint !== 'string' || typeof result.done !== 'boolean')
    throw new Error('Invalid Cup line work result.')
  if (Buffer.byteLength(JSON.stringify(result.checkpoint)) > MAX_CHECKPOINT_BYTES)
    throw new Error('Cup line checkpoint exceeds storage budget.')
  const progress = JSON.stringify(result.progress)
  if (progress === undefined || Buffer.byteLength(progress) > MAX_PROGRESS_BYTES)
    throw new Error('Cup line progress exceeds storage budget.')
}

function deferLineJob<Progress>(store: LineStore<Progress>, key: LineJobKey, lease: StoredLineJob<Progress>) {
  const failed = lease.attempts >= MAX_ATTEMPTS
  return store.update(key, lease, { status: failed ? 'failed' : 'queued', attempts: lease.attempts,
    availableAt: failed ? null : store.now() + RETRY_MS }, 'lease')
}

/** Run at most one bounded worker batch. Only its current lease can commit the checkpoint. */
export async function runLineJob<Progress>(store: LineStore<Progress>, key: LineJobKey, work: LineWork<Progress>): Promise<void> {
  const lease = await leaseLineJob(store, key)
  if (!lease) return
  let result: LineWorkResult<Progress>
  try {
    result = await work({ key, checkpoint: lease.checkpoint })
    validateLineResult(result)
  } catch (error) {
    await deferLineJob(store, key, lease)
    throw error
  }
  await store.update(key, lease, { status: result.done ? 'complete' : 'queued', attempts: 0,
    availableAt: result.done ? null : store.now(), checkpoint: result.checkpoint, progress: result.progress }, 'lease')
}
