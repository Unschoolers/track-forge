import type { InvocationContext } from '@azure/functions'
import { cupDriftSeconds } from '../../../../../src/domain/race/mixedCup.js'
import type { CupLineReport } from '../../../../../src/domain/race/cupLineReport.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { logBackendException } from '../../infrastructure/backendException.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cupDraftRevision, type CupDraft, readCupDraft } from './adminCupDrafts.js'
import { createLineStore, type LineJobKey, type LineStore } from './cupLineStore.js'
import { retryLineJob, runLineJob, startLineJob } from './cupLineJobs.js'
import { lineEngineVersion, lineWork, runLineWorker } from './cupLineWorker.js'

type Store = LineStore<CupLineReport>
const CONCURRENCY = 2
let active = 0

async function keysFor(draft: CupDraft): Promise<LineJobKey[]> {
  if (cupDraftRevision(draft.definition, draft.tracks) !== draft.id) throw new Error('Cup draft revision mismatch.')
  const engineVersion = await lineEngineVersion()
  return draft.tracks.map((_, round) => ({ draftId: draft.id, round, engineVersion }))
}

function sameCourses(left: CupDraft, right: CupDraft) {
  return left.definition.car === right.definition.car &&
    JSON.stringify(left.definition.roundSettings) === JSON.stringify(right.definition.roundSettings) &&
    left.tracks.length === right.tracks.length &&
    left.tracks.every((track, round) => track.content === right.tracks[round]?.content &&
      cupDriftSeconds(left.definition.calibration, round) === cupDriftSeconds(right.definition.calibration, round))
}

/** Only completed, current-engine search evidence is reusable. No proof or admission data crosses drafts. */
async function reuseSearch(store: Store, key: LineJobKey, source: CupDraft) {
  const existing = await store.read({ ...key, draftId: source.id })
  if (existing?.status !== 'complete' || !existing.checkpoint || !existing.progress) return
  const { checkpoint, progress } = existing
  await runLineJob(store, key, async () => ({ checkpoint, progress, done: true }))
}

export async function enqueueOptimization(config: ApiConfig, draft: CupDraft, sourceId?: unknown) {
  const store = createLineStore<CupLineReport>(config)
  const keys = await keysFor(draft)
  await Promise.all(keys.map(key => startLineJob(store, key)))
  if (sourceId === undefined || sourceId === draft.id) return
  const source = await readCupDraft(config, sourceId)
  if (sameCourses(source, draft)) await Promise.all(keys.map(key => reuseSearch(store, key, source)))
}

export async function removeOptimization(config: ApiConfig, draft: CupDraft) {
  const store = createLineStore<CupLineReport>(config)
  const keys = await keysFor(draft)
  await Promise.all(keys.map(key => store.remove(key)))
}

async function advance(store: Store, key: LineJobKey, draft: CupDraft, context: InvocationContext) {
  if (active >= CONCURRENCY) return
  active++
  try {
    await runLineJob(store, key, async ({ checkpoint }) => {
      const result = await runLineWorker(lineWork(draft, key.round, checkpoint))
      if (result.kind !== 'batch') throw new Error('Unexpected Cup optimization output.')
      return result
    })
  } catch (error) { logBackendException(context, 'Cup optimization batch failed', error) }
  finally { active-- }
}

async function exportBest(store: Store, key: LineJobKey | undefined, draft: CupDraft) {
  if (!key) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid optimization round.')
  if ((await store.summary(key))?.status !== 'complete' || active >= CONCURRENCY)
    throw new HttpError(HTTP_STATUS.conflict, 'Best line unavailable. Retry shortly.')
  active++
  try {
    const checkpoint = await store.checkpoint(key)
    const result = await runLineWorker(lineWork(draft, key.round, checkpoint, true))
    if (result.kind !== 'export') throw new Error('Unexpected Cup line export.')
    return { draftId: key.draftId, round: key.round, best: result.best }
  } finally { active-- }
}

export function isOptimizationAction(action: unknown) {
  return action === 'line-optimize' || action === 'line-retry' || action === 'line-export'
}

async function summaries(store: Store, keys: LineJobKey[]) {
  return Promise.all(keys.map(async key => (await store.summary(key)) ?? startLineJob(store, key)))
}

/** Only an existing owner draft can supply the course, car, clock and search budget.
 * HTTP and timer dispatch use identical leases. Reading progress never transfers a trace. */
export async function adminOptimization(config: ApiConfig, body: Record<string, unknown>, context: InvocationContext) {
  const draft = await readCupDraft(config, body.id)
  const keys = await keysFor(draft)
  const store = createLineStore<CupLineReport>(config)
  if (body.action === 'line-export') return exportBest(store, typeof body.round === 'number' ? keys[body.round] : undefined, draft)
  const rows = await summaries(store, keys)
  const pending = keys.filter(key => (rows[key.round]?.availableAt ?? Infinity) <= store.now()).slice(0, CONCURRENCY)
  const failed = keys.filter(key => rows[key.round]?.status === 'failed')
  if (body.action === 'line-retry') await Promise.all(failed.map(key => retryLineJob(store, key)))
  await Promise.all(pending.map(key => advance(store, key, draft, context)))
  const rounds = pending.length || body.action === 'line-retry' ? await summaries(store, keys) : rows
  return { draftId: draft.id, rounds }
}

async function readTimerDraft(config: ApiConfig, draftId: string) {
  const draft = await readCupDraft(config, draftId)
  if (cupDraftRevision(draft.definition, draft.tracks) !== draftId) throw new Error('Cup draft revision mismatch.')
  return draft
}

function timerDraftReader(config: ApiConfig) {
  // A timer dispatch reuses immutable snapshots while job leases independently fence every batch.
  const drafts = new Map<string, Promise<CupDraft>>()
  return (draftId: string) => {
    const cached = drafts.get(draftId)
    if (cached !== undefined) return cached
    const oldest = drafts.keys().next().value
    if (drafts.size >= CONCURRENCY && oldest !== undefined) drafts.delete(oldest)
    const pending = readTimerDraft(config, draftId).catch(error => {
      drafts.delete(draftId)
      throw error
    })
    drafts.set(draftId, pending)
    return pending
  }
}

async function resume(readDraft: ReturnType<typeof timerDraftReader>, store: Store, key: LineJobKey, context: InvocationContext) {
  try {
    const draft = await readDraft(key.draftId)
    await advance(store, key, draft, context)
  } catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.notFound) return store.remove(key)
    throw error
  }
}

const TIMER_BUDGET_MS = 120_000
const MAX_BATCH_PAIRS = 16

export async function resumeOptimizations(config: ApiConfig, context: InvocationContext) {
  const store = createLineStore<CupLineReport>(config)
  const version = await lineEngineVersion()
  const readDraft = timerDraftReader(config)
  const until = Date.now() + TIMER_BUDGET_MS
  for (let batch = 0; batch < MAX_BATCH_PAIRS && Date.now() < until; batch++) {
    if (active >= CONCURRENCY) return
    const due = await store.due(version)
    if (!due.length) return
    await Promise.all(due.map(key => resume(readDraft, store, key, context)))
  }
}
