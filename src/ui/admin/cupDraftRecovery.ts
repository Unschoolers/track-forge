import { parseSharedTrackImport } from '@/application/library/trackImport'
import { isCarId, type CarId } from '@/domain/carId'
import type { Track } from '@/domain/model'
import { encodeTrackZones } from '@/domain/track/sceneryZonesCodec'
import { MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'
import { SYSTEM_STARTER_TRACK_ID, TRACK_FORGE_CREATOR } from '@/domain/track/trackCreator'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import { decodeCupRoundSettings, MAX_CUP_ROUND_LAPS, type CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { isMixedDriftSeconds } from '@/domain/race/mixedCup'
import { validCupReward } from '@/domain/race/weeklyEvents'
import { cupEventId } from './cupEventId'
import { studioRecovery } from './studioRecovery'

const COPY_VERSION = 1
const MAX_DRAFT_BYTES = 1_500_000
const MAX_TITLE = 80
const PODIUM_SIZE = 3
const MAX_RACER_SELECTION = 200
const REVISION = /^[a-f0-9]{64}$/
const EVENT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const SUFFIX = /^[a-f0-9]{16}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const BUNDLED_TRACK = /^(?:official-[a-z0-9-]{1,55}|drift-(?:circuit|point-to-point))$/
const JSON_LAYOUT = /"(?:\\[\s\S]|[^"\\])*"|[ \t\r\n]+/g

type Model = Record<string, unknown>
function record(value: unknown): value is Model {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export interface CupRoundCopy {
  readonly settings: CupRoundSettings
  readonly track: string | null
  readonly timer: number | null
  readonly incomplete?: true
}

export interface CupDraftCopy {
  readonly title: string
  readonly date: string
  readonly car: CarId
  readonly eventId: string
  readonly suffix: string
  readonly base: string | null
  readonly skin: string
  readonly rank: number
  readonly racer: string
  readonly rounds: readonly CupRoundCopy[]
}

interface RecoveredRound extends CupRoundCopy { readonly name?: string }
export type RecoveredCupDraft = Omit<CupDraftCopy, 'rounds'> & { readonly rounds: readonly RecoveredRound[] }

function readRecoveryEnvelope(content: string) {
  if (content.length > MAX_TRACK_EXPORT_CHARS) return
  let value: unknown
  try { value = JSON.parse(content) } catch { return }
  if (!record(value) || !record(value.track)) return
  if (Object.keys(value).some(key => !['format', 'formatVersion', 'track', 'signature'].includes(key))) return
  // Geometry validation ignores extension fields. Compare against the round-tripped JSON
  // as well, so a duplicate key cannot hide a field in preserved original bytes.
  const compact = content.replace(JSON_LAYOUT, token => token.startsWith('"') ? token : '')
  if (compact !== JSON.stringify(value)) return
  return { track: value.track }
}

function validTrackIdentity(id: unknown) {
  return typeof id === 'string' && (UUID.test(id) || id === SYSTEM_STARTER_TRACK_ID || BUNDLED_TRACK.test(id))
}

function safeCreator(value: unknown) {
  if (value === undefined) return true
  if (!record(value) || typeof value.id !== 'string') return false
  return UUID.test(value.id) || (value.id === TRACK_FORGE_CREATOR.id && value.name === TRACK_FORGE_CREATOR.name)
}

function fullyDecodedFields(raw: unknown, decoded: unknown): boolean {
  if (Array.isArray(raw))
    return Array.isArray(decoded) && raw.length === decoded.length && raw.every((item, index) => fullyDecodedFields(item, decoded[index]))
  if (!record(raw)) return raw === decoded
  if (!record(decoded)) return false
  return Object.keys(raw).every(key => Object.hasOwn(decoded, key) && fullyDecodedFields(raw[key], decoded[key]))
}

function safeTrackPayload(raw: Model, track: Track) {
  const { id, raceRevision, createdAt, updatedAt, ...fields } = raw
  if (id !== undefined && !validTrackIdentity(id)) return false
  if (![raceRevision, createdAt, updatedAt].every(value => value === undefined || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0))) return false
  if (!safeCreator(raw.creator)) return false
  // The decoded model provides the recursive allowlist for authored geometry and
  // appearance. Recover only data it retained, even when a valid signature covers more.
  return fullyDecodedFields(fields, encodeTrackZones(track))
}

export async function decodeRecoveryTrack(content: string) {
  const envelope = readRecoveryEnvelope(content)
  if (!envelope) return
  const result = await parseSharedTrackImport(content)
  if (result.ok && !result.signedChallengeSource && !result.track.creatorChallenge && safeTrackPayload(envelope.track, result.track))
    return result.track
}

function emptyRound(settings: CupRoundSettings, incomplete: unknown): CupRoundCopy | undefined {
  if (incomplete !== undefined && incomplete !== true) return
  return { settings, track: null, timer: null, ...(incomplete ? { incomplete: true } : {}) }
}

async function parseRound(raw: unknown): Promise<RecoveredRound | undefined> {
  if (!record(raw)) return
  const settings = decodeCupRoundSettings([raw.settings], 1)?.[0]
  if (!settings || settings.laps > MAX_CUP_ROUND_LAPS) return
  const { track, timer, incomplete } = raw
  if (track === null && timer === null) return emptyRound(settings, incomplete)
  if (typeof track !== 'string' || incomplete !== undefined || (timer !== null && !isMixedDriftSeconds(timer))) return
  const verified = await decodeRecoveryTrack(track)
  return verified ? { settings, track, timer, name: verified.name }
    : { settings, track: null, timer: null, incomplete: true }
}

function validDraftDate(date: string) {
  if (!date) return true
  if (!DATE.test(date)) return false
  const time = new Date(date)
  return Number.isFinite(time.getTime()) && time.toISOString().startsWith(`${date}T`)
}

function parseCupIdentity(value: Model, title: string, date: string) {
  const { eventId, suffix, base } = value
  if (typeof eventId !== 'string' || typeof suffix !== 'string' || !SUFFIX.test(suffix)) return
  if (base !== null && (typeof base !== 'string' || !REVISION.test(base))) return
  if (base ? !EVENT_ID.test(eventId) : eventId !== cupEventId(title, date ? `${date}-${suffix}` : suffix)) return
  return { eventId, suffix, base }
}

function parseCupFields(value: Model) {
  const { title, date, car } = value
  if (typeof title !== 'string' || title.length > MAX_TITLE || typeof date !== 'string' || !isCarId(car) || !validDraftDate(date)) return
  const identity = parseCupIdentity(value, title, date)
  if (identity) return { title, date, car, ...identity }
}

function parseCupRewards(value: Model, car: CarId) {
  const { skin, racer, rank } = value
  if (typeof skin !== 'string' || typeof racer !== 'string' || racer.length > MAX_RACER_SELECTION || typeof rank !== 'number') return
  if (!Number.isInteger(rank) || rank < 1 || rank > PODIUM_SIZE || (skin && !validCupReward({ skinId: skin, topRank: rank }, car))) return
  return { skin, rank, racer }
}

function withinSize(value: object) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_DRAFT_BYTES
}

export async function decodeCupDraftCopy(value: unknown): Promise<RecoveredCupDraft | undefined> {
  if (!record(value) || value.version !== COPY_VERSION || !Array.isArray(value.rounds) || !value.rounds.length ||
      value.rounds.length > MAX_CUP_ROUNDS || !withinSize(value)) return
  const fields = parseCupFields(value)
  if (!fields) return
  const rewards = parseCupRewards(value, fields.car)
  if (!rewards) return
  const rounds = await Promise.all(value.rounds.map(parseRound))
  if (rounds.every(round => round !== undefined)) return { ...fields, ...rewards, rounds }
}

export function cupDraftRecovery(options: {
  current: () => boolean
  restore: (copy: RecoveredCupDraft, current: () => boolean) => Promise<boolean>
  snapshot: () => Promise<CupDraftCopy | undefined>
  failure: (message: string) => void
}) {
  const local = studioRecovery('cup')
  let revision = 0
  let disposed = false
  local.offer(async value => {
    const ticket = revision
    const current = () => !disposed && ticket === revision && options.current()
    const copy = await decodeCupDraftCopy(value)
    if (!copy || !current()) return false
    return options.restore(copy, current)
  })
  async function save() {
    const ticket = ++revision
    if (disposed || !local.active()) return
    try {
      const draft = await options.snapshot()
      if (!draft || ticket !== revision || !local.active()) return
      const value = { ...draft, version: COPY_VERSION }
      if (!withinSize(value)) throw new Error('The device copy exceeds the Cup draft size limit.')
      local.save(value)
    } catch (error) {
      if (ticket === revision && options.current())
        options.failure(error instanceof Error ? error.message : 'Could not update the device copy.')
    }
  }
  return { notice: local.notice, save() { void save() }, clear() { revision++; local.clear() },
    dispose() { disposed = true; revision++ } }
}
