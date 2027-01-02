import { isCarId, type CarId } from '../carId.js'
import { PLAYER_TUNING_REVISION, type PlayerTuning } from '../race/playerTuningContract.js'
import { decodeCupPlayerTuning } from '../race/replayContract.js'

/** Transport contract shared by the game, dashboard and Functions. No game runtime imports. */
export const MAX_ARCADE_LEVEL_BYTES = 1_950_000
export const MAX_ARCADE_LABEL = 80
export const MAX_BOARD_ENTRIES = 10
export const MAX_ARCADE_SCHEDULE_PER_GAME = 12
export const MAX_ARCADE_SCHEDULE_DAYS = 90
const DAY_MS = 86_400_000
const MAX_UTC_INSTANT = 8_640_000_000_000_000

export function isArcadeStart(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_UTC_INSTANT
}

export function inArcadeScheduleWindow(startsAt: number, now: number): boolean {
  return startsAt > now && startsAt <= now + MAX_ARCADE_SCHEDULE_DAYS * DAY_MS
}

export function isArcadeRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
export const ARCADE_KINDS = ['time-bomb', 'coin-rush', 'precision-jump'] as const
export type ArcadeKind = (typeof ARCADE_KINDS)[number]
export function isArcadeKind(value: unknown): value is ArcadeKind {
  return ARCADE_KINDS.some(kind => kind === value)
}

export function isArcadeDraftKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

export interface ArcadeCard {
  readonly kind: ArcadeKind
  readonly name: string
  readonly revision: string
}

export interface ArcadeDraft extends ArcadeCard {
  readonly createdAt: number
}

export interface ArcadeCatalog {
  readonly live: readonly ArcadeCard[]
  readonly refreshAfterMs?: number
}

export interface ArcadeScheduled extends ArcadeCard {
  readonly startsAt: number
}

export interface ArcadeStudio extends ArcadeCatalog {
  readonly drafts: readonly ArcadeDraft[]
  readonly scheduled: readonly ArcadeScheduled[]
  readonly catalogRevision: string | null
}

type ArcadeChangeGuard = {
  readonly kind: ArcadeKind
  readonly expectedRevision: string | null
  readonly expectedCatalogRevision?: string | null
}

type ScheduledChangeGuard = ArcadeChangeGuard & { readonly expectedCatalogRevision: string | null }

export type ArcadeStudioChange =
  | (ArcadeChangeGuard & { readonly action: 'publish'; readonly draft: string })
  | (ArcadeChangeGuard & { readonly action: 'unpublish' })
  | (ScheduledChangeGuard & { readonly action: 'schedule'; readonly draft: string; readonly startsAt: number })
  | (ScheduledChangeGuard & { readonly action: 'cancel'; readonly revision: string })

export interface ArcadeCourse extends ArcadeCard {
  /** Encoded track and objectives, validated on both sides of the network. */
  readonly level: unknown
}

export interface ArcadeBuild {
  readonly car: CarId
  readonly playerTuning?: PlayerTuning
}

export function validArcadeBuild(value: unknown): value is ArcadeBuild {
  if (!value || typeof value !== 'object' || !('car' in value) || !isCarId(value.car)) return false
  return !('playerTuning' in value) || decodeCupPlayerTuning(value.playerTuning)?.revision === PLAYER_TUNING_REVISION
}

/** Only the server may derive these values for leaderboard writes. */
export interface ArcadeScore extends ArcadeBuild {
  readonly count: number
  readonly timeMs: number
  readonly distance: number
}

export interface ArcadeEntry extends ArcadeScore {
  readonly name: string
  readonly mine: boolean
}

export interface ArcadeBoard {
  readonly revision: string
  readonly entries: readonly ArcadeEntry[]
  readonly best?: ArcadeScore
}
