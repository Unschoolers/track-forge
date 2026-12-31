import { checkPublishedPrize } from '../../cups/publishedSkin.js'
import { decodeRacerRef, type RacerRef } from '../../../../../src/domain/contentStudio/racers.js'
import { requirePublishedRacer } from '../racerStore.js'
import { TUNED_CUP_SCORING, VERIFIED_CUP_SCORING, type CupSnapshot } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { decodeMixedCupCalibration, MIXED_CUP_SCORING, MIXED_DRIFT_INDEX, MIXED_ROUNDS } from '../../../../../src/domain/race/mixedCup.js'
import { MAX_CUP_ROUNDS } from '../../../../../src/domain/race/cupLineup.js'
import { decodeCupRoundSettings, MAX_CUP_ROUND_LAPS, type CupRoundSettings } from '../../../../../src/domain/race/cupRoundSettings.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { createHash } from 'node:crypto'
import { weeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { isCarId, type CarId } from '../../../../../src/domain/carId.js'
import { WEEKLY_EVENTS, compileWeeklyEvents, validCupReward, type CupReward, type WeeklyEventDefinition } from '../../../../../src/domain/race/weeklyEvents.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { HttpError } from '../../http/http.js'
import { validatePublication } from '../../tracks/publicationValidation.js'

const partition = 'admin-cup-drafts-v1'
export const MAX_CUP_DRAFT_BYTES = 1_500_000
const DAY = 86400000
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const validRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export interface DraftCertificationSource {
  readonly draftId: string
  readonly title: string
  readonly date: string
}
interface DraftTrack { readonly content: string; readonly revision: string; readonly name: string }
export interface CupDraft {
  readonly id: string
  readonly userId: typeof partition
  readonly kind: 'admin-cup-draft'
  readonly state: 'draft'
  readonly definition: WeeklyEventDefinition & Pick<CupSnapshot, 'scoring' | 'calibration'> & { readonly racerReward?: RacerRef }
  readonly tracks: readonly DraftTrack[]
  readonly createdAt: number
  readonly certificationSources?: readonly DraftCertificationSource[]
  readonly ttl: -1
}
type Validator = typeof validatePublication
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup draft.')
  return value as Record<string, unknown>
}
function reward(value: unknown, car: CarId): CupReward | undefined {
  if (value === undefined) return undefined
  const row = object(value)
  if (!validCupReward(row, car))
    throw new HttpError(HTTP_STATUS.badRequest, 'Select a published or bundled skin for the featured car and a podium rank from 1 to 3.')
  return { skinId: row.skinId, topRank: row.topRank }
}
async function prepareTracks(value: readonly string[], validate: Validator, settings?: readonly CupRoundSettings[]): Promise<DraftTrack[]> {
  const tracks: DraftTrack[] = []
  for (const content of value) {
    const result = await validate(content)
    if (!result.valid) throw new HttpError(HTTP_STATUS.badRequest, `Round ${tracks.length + 1}: ${result.reason}`)
    if (result.driftLayout) throw new HttpError(HTTP_STATUS.badRequest, `Round ${tracks.length + 1}: use a Race track file or the Drift Studio importer.`)
    const round = settings?.[tracks.length]
    if (result.routeKind === 'point-to-point' && round && round.laps !== 1)
      throw new HttpError(HTTP_STATUS.badRequest, `Round ${tracks.length + 1}: point-to-point tracks require one lap.`)
    tracks.push({ content, revision: hash(content), name: result.name })
  }
  if (new Set(tracks.map(track => track.revision)).size !== tracks.length) throw new HttpError(HTTP_STATUS.badRequest, 'Choose distinct track snapshots.')
  return tracks
}
function draftRounds(body: Record<string, unknown>) {
  const tracks = body.tracks
  if (!Array.isArray(tracks) || !tracks.length || tracks.length > MAX_CUP_ROUNDS ||
      tracks.some(item => typeof item !== 'string' || !item.length))
    throw new HttpError(HTTP_STATUS.badRequest, 'Upload 1–12 track exports.')
  const settings = decodeCupRoundSettings(body.roundSettings, tracks.length)
  if (body.roundSettings === undefined ? tracks.length !== 3 : !settings)
    throw new HttpError(HTTP_STATUS.badRequest, 'Provide valid race settings for every configured round.')
  requireCupLapLimit(settings)
  return { tracks: tracks as string[], settings }
}
export function requireCupLapLimit(settings: readonly CupRoundSettings[] | undefined): void {
  if (settings?.some(round => round.laps > MAX_CUP_ROUND_LAPS))
    throw new HttpError(HTTP_STATUS.badRequest, 'Official Cup rounds support at most five laps.')
}
function enforceDraftByteLimit(value: unknown, message: string): void {
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_CUP_DRAFT_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, message)
}

function validTitle(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.trim().length <= 80
}

export function cupDraftRevision(definition: CupDraft['definition'], tracks: readonly DraftTrack[]): string {
  return hash(JSON.stringify([definition, tracks.map(track => track.revision)]))
}

function mixedDraftCalibration(value: unknown, settings: readonly CupRoundSettings[] | undefined) {
  const targets = decodeMixedCupCalibration(value)
  const drift = settings?.[MIXED_DRIFT_INDEX]
  if (settings?.length !== MIXED_ROUNDS || !targets || drift?.lighting !== 'day' || drift.weather !== 'clear')
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose one Race round and one Drift round with valid calibration targets. Drift requires daylight and clear weather.')
  return targets
}

function draftRules(body: Record<string, unknown>, settings: readonly CupRoundSettings[] | undefined): Pick<CupSnapshot, 'scoring' | 'calibration'> {
  const { scoring, calibration } = body
  if (scoring === MIXED_CUP_SCORING) return { scoring, calibration: mixedDraftCalibration(calibration, settings) }
  if (calibration !== undefined || (scoring !== undefined && scoring !== VERIFIED_CUP_SCORING && scoring !== TUNED_CUP_SCORING))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup scoring contract.')
  return scoring === undefined ? {} : { scoring }
}

async function draftRacerReward(value: unknown): Promise<RacerRef | undefined> {
  if (value === undefined) return undefined
  let racerReward: RacerRef
  try { racerReward = decodeRacerRef(value) }
  catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer reward.') }
  await requirePublishedRacer(racerReward)
  return racerReward
}

function draftEventIdentity(body: Record<string, unknown>) {
  const { title, date, car, eventId } = body
  if (!validTitle(title) || typeof eventId !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,63}$/.test(eventId) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isCarId(car))
    throw new HttpError(HTTP_STATUS.badRequest, 'Enter a title, unique event ID, Monday UTC date and featured car.')
  return { title: title.trim(), date, car, id: eventId, kind: 'special' as const }
}

function currentDraftReplacement(date: string, now: number, activeReplacement: boolean): boolean {
  const startsAt = Date.parse(`${date}T00:00:00Z`)
  const replacingCurrent = activeReplacement && startsAt === weeklyCupId(now) * DAY
  if (!Number.isFinite(startsAt) || (!replacingCurrent && startsAt <= now) || startsAt > now + 366 * DAY)
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a future Monday within one year or an unlocked current Cup.')
  return replacingCurrent
}

export async function prepareCupDraft(input: unknown, now: number, validate: Validator = validatePublication, activeReplacement = false): Promise<CupDraft> {
  const body = object(input)
  enforceDraftByteLimit(body, 'Cup draft exceeds the combined 1.5 MB upload limit.')
  const event = draftEventIdentity(body)
  const { date, car } = event
  const replacingCurrent = currentDraftReplacement(date, now, activeReplacement)
  const extraReward = reward(body.extraReward, car)
  await checkPublishedPrize(extraReward)
  const racerReward = await draftRacerReward(body.racerReward)
  const { tracks: exports, settings } = draftRounds(body)
  const rules = draftRules(body, settings)
  // Reject occupied dates and IDs before expensive track validation.
  const candidate = { id: event.id, title: event.title, date, car, kind: event.kind,
    trackIds: exports.map((_, index) => `official-draft-${index + 1}`),
    ...(settings ? { roundSettings: settings } : {}),
    ...rules,
    ...(extraReward ? { extraReward } : {}), ...(racerReward ? { racerReward } : {}) }
  try { compileWeeklyEvents([...WEEKLY_EVENTS.filter(event => !replacingCurrent || event.date !== date), candidate]) }
  catch (error) { throw new HttpError(HTTP_STATUS.badRequest, error instanceof Error ? error.message : 'Invalid Cup schedule.') }
  const tracks = await prepareTracks(exports, validate, settings)
  const trackIds = tracks.map(track => `official-event-${track.revision}`)
  const definition: CupDraft['definition'] = { ...candidate, trackIds }
  const id = cupDraftRevision(definition, tracks)
  const draft: CupDraft = { id, userId: partition, kind: 'admin-cup-draft', state: 'draft', definition, tracks, createdAt: now, ttl: -1 }
  enforceDraftByteLimit(draft, 'Cup draft exceeds the storage limit.')
  return draft
}
export function draftSummary(draft: CupDraft) {
  return { id: draft.id, state: draft.state, definition: draft.definition, createdAt: draft.createdAt,
    tracks: draft.tracks.map(({ name, revision }) => ({ name, revision })) }
}
const container = (config: ApiConfig) => cosmosContainer(config, 'inbox')
export async function listCupDrafts(config: ApiConfig) {
  const { resources } = await withCosmosRetry(() => container(config).items.query<ReturnType<typeof draftSummary>>({
    query: 'SELECT TOP 50 c.id, c.state, c.definition, c.createdAt, ARRAY(SELECT VALUE {name:t.name,revision:t.revision} FROM t IN c.tracks) AS tracks FROM c WHERE c.kind = "admin-cup-draft" ORDER BY c.createdAt DESC',
  }, { partitionKey: partition }).fetchAll())
  return resources
}
export async function readCupDraft(config: ApiConfig, id: unknown): Promise<CupDraft> {
  if (!validRevision(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid draft revision.')
  try {
    const { resource } = await withCosmosRetry(() => container(config).item(id, partition).read<CupDraft>())
    if (resource && resource.id === id && resource.userId === partition && resource.kind === 'admin-cup-draft' && resource.state === 'draft') return resource
    if (resource) throw new Error('Invalid stored Cup draft.')
  } catch (error) { if (!isNotFoundError(error)) throw error }
  throw new HttpError(HTTP_STATUS.notFound, 'Cup draft not found.')
}
/** Confirmation binds the exact server-validated definition and ordered track bytes. */
export async function saveCupDraft(config: ApiConfig, draft: CupDraft, confirmed: unknown) {
  if (confirmed !== draft.id) throw new HttpError(HTTP_STATUS.conflict, 'Draft changed. Review and confirm the new preview.')
  try { await withCosmosRetry(() => container(config).items.create(draft)) }
  catch (error) {
    if (!isConflictError(error)) throw error
    const existing = await readCupDraft(config, draft.id)
    return draftSummary(existing)
  }
  return draftSummary(draft)
}
export async function deleteCupDraft(config: ApiConfig, id: unknown, confirmed: unknown) {
  if (!validRevision(id) || confirmed !== id) throw new HttpError(HTTP_STATUS.conflict, 'Confirm the exact draft revision before deletion.')
  const draft = await readCupDraft(config, id)
  try { await container(config).item(id, partition).delete() }
  catch (error) { if (!isNotFoundError(error)) throw error }
  return draft
}
