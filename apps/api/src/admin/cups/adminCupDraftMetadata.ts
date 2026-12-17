import type { ApiConfig } from '../../infrastructure/config.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { validCupDisplayTitle } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { compileWeeklyEvents, WEEKLY_EVENTS } from '../../../../../src/domain/race/weeklyEvents.js'
import { activeCupWeek } from '../../cups/cupEffectiveSchedule.js'
import { naturalPartitionedWindow } from '../../cups/cupPartitionCalendar.js'
import { usesCupPartition } from '../../cups/cupStorageLocation.js'
import { createCupRepository } from '../../cups/cupPartitionRepository.js'
import { readPartitionedCupGate } from '../../cups/cupPartitionSchedule.js'
import { cupDraftRevision, draftSummary, readCupDraft, saveCupDraft, MAX_CUP_DRAFT_BYTES, type CupDraft } from './adminCupDrafts.js'
import { draftCertificationSources, MAX_DRAFT_CERTIFICATION_SOURCES, snapshotFromDraft } from './adminCupPublicationPreview.js'

const DAY_MS = 86_400_000
const MAX_FUTURE_DAYS = 366

/** Metadata-only edit: preserve the old immutable evidence, never overwrite it. */
export function copyCupDraftMetadata(source: CupDraft, title: string, date: string, now: number): CupDraft {
  draftCertificationSources(source)
  if (!validCupDisplayTitle(title)) throw new HttpError(HTTP_STATUS.badRequest, 'Enter a title (1–80 characters).')
  const definition = { ...source.definition, title, date }
  try { compileWeeklyEvents([...WEEKLY_EVENTS, definition]) }
  catch (error) { throw new HttpError(HTTP_STATUS.badRequest, error instanceof Error ? error.message : 'Invalid Cup schedule.') }
  const startsAt = Date.parse(`${date}T00:00:00Z`)
  if (startsAt <= now || startsAt > now + MAX_FUTURE_DAYS * DAY_MS)
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a future Monday within one year.')
  const id = cupDraftRevision(definition, source.tracks)
  if (id === source.id) return source
  const original = { draftId: source.id, title: source.definition.title, date: source.definition.date }
  const certificationSources = [original, ...(source.certificationSources ?? [])].filter(entry => entry.draftId !== id)
  const distinctSources = [...new Map(certificationSources.map(entry => [entry.draftId, entry])).values()]
  if (distinctSources.length > MAX_DRAFT_CERTIFICATION_SOURCES)
    throw new HttpError(HTTP_STATUS.conflict, 'Too many metadata revisions. Create and certify a new draft before further copies.')
  const next: CupDraft = { id, userId: source.userId, kind: source.kind, state: source.state, definition,
    tracks: source.tracks, createdAt: now, ttl: source.ttl, certificationSources: distinctSources }
  if (Buffer.byteLength(JSON.stringify(next), 'utf8') > MAX_CUP_DRAFT_BYTES)
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Cup draft exceeds the storage limit.')
  draftCertificationSources(next)
  return next
}

async function assertEditableWeek(config: ApiConfig, week: number, now: number, target: boolean) {
  if (!usesCupPartition(week)) {
    const current = await activeCupWeek(config, now)
    if (week === current || target && week <= current)
      throw new HttpError(HTTP_STATUS.conflict, 'The active Cup cannot be edited or rescheduled.')
    return
  }
  const gate = await readPartitionedCupGate(createCupRepository(config, week), week)
  const window = gate?.document.effectiveWindow ?? naturalPartitionedWindow(week)
  if (target ? now >= window.startsAt : now >= window.startsAt && now < window.endsAt)
    throw new HttpError(HTTP_STATUS.conflict, 'The active Cup cannot be edited or rescheduled.')
}

export async function editCupDraftMetadata(config: ApiConfig, body: Record<string, unknown>, clock = Date.now) {
  const { id, confirmed, title, date } = body
  if (confirmed !== id || typeof title !== 'string' || typeof date !== 'string')
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the exact draft and new title/date.')
  const source = await readCupDraft(config, id)
  const now = clock()
  const next = copyCupDraftMetadata(source, title.trim(), date, now)
  await assertEditableWeek(config, snapshotFromDraft(source).week, clock(), false)
  await assertEditableWeek(config, snapshotFromDraft(next).week, clock(), true)
  if (next === source) return draftSummary(source)
  await saveCupDraft(config, next, next.id)
  const stored = await readCupDraft(config, next.id)
  const savedSources = new Set(draftCertificationSources(stored).map(entry => entry.draftId))
  if (next.certificationSources?.some(entry => !savedSources.has(entry.draftId)))
    throw new HttpError(HTTP_STATUS.conflict, 'This edited draft already exists without the same certification history. Review its readiness.')
  return draftSummary(stored)
}
