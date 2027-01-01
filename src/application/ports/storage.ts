import type { AvatarPlacements } from '@/application/avatarPlacement'
import type { TouchLayouts } from '@/application/touchLayouts'
import type { RaceLapCount } from '@/domain/race/raceLaps'
import type { PaintColor } from '@/domain/progression/carPaint'
import type { PlayerBuilds } from '@/domain/race/playerStatAllocation'
import type { DriftBuilds } from '@/domain/race/driftBuild'
import type { CarId, DifficultyId, Track, TrackId } from '@/domain/model'
import type { CupProgress } from '@/application/race/circuitCup'
import type { RaceSetup } from '@/application/race/raceSessionTypes'
import type { PlayerIdentity } from '@/application/multiplayer/playerIdentity'

export interface KeyValueStore {
  /** Shared stores serialize destructive recovery across browser contexts. */
  withExclusiveAccess?(key: string, action: () => void): Promise<void>
  get(key: string): string | null
  getChecked?(key: string): { readonly ok: true; readonly value: string | null } | { readonly ok: false }
  set(key: string, value: string): boolean
  remove(key: string): boolean
}

/** Only null proves absence. An unavailable read must never trigger a migration or replacement write. */
export function readStorageValue(storage: KeyValueStore, key: string): string | null | undefined {
  if (!storage.getChecked) return storage.get(key)
  const result = storage.getChecked(key)
  return result.ok ? result.value : undefined
}

/** Legacy and in-memory writes are synchronous; IndexedDB writes wait for commit. */
export type Persistence<T> = T | Promise<T>

export function mapPersistence<T, U>(value: Persistence<T>, next: (result: T) => Persistence<U>): Persistence<U> {
  return value instanceof Promise ? value.then(next) : next(value)
}

export interface TrackStore {
  list(): readonly Track[]
  find(id: TrackId): Track | undefined
  save(track: Track): Persistence<boolean>
  /** Explicit cloud recovery of a missing owner-scoped Drift course with a legacy receipt. */
  restoreDeletedDrift?(track: Track, owner: string): Persistence<boolean>
  /** Optional optimized atomic batch for attribution changes. */
  saveMany?(tracks: readonly Track[]): Persistence<boolean>
  remove(id: TrackId): Persistence<boolean>
  /** Bounded, non-sensitive error code for the most recent write. */
  failureReason?(): string | null
  /** Reports unreadable device-local Drift data for the current player. */
  driftProblem?(): string | undefined
  /** Checks whether the active player's course still comes from legacy local storage. */
  isLegacyDrift?(id: TrackId): boolean
}

export type { ScoreCategory, ScoreEntry, ScoreStore } from './scoreStorage'

export type PedalMode = 'auto' | 'manual'

export type GraphicsQuality = 'low' | 'medium' | 'high'

export const FRAME_RATE_LIMITS = [30, 60, 120] as const
export type FrameRateLimit = typeof FRAME_RATE_LIMITS[number]
export const DEFAULT_FRAME_RATE_LIMIT: FrameRateLimit = 120

export type SteeringSensitivity = 0.75 | 1 | 1.5

export interface Preferences {
  readonly reactionLoadout?: import('@/domain/progression/reactionLoadout').ReactionLoadoutPreference
  /** Saved player-only garage builds. */
  readonly playerBuilds?: PlayerBuilds
  /** Device-local Drift allocations, independent of race garage builds. */
  readonly driftBuilds?: DriftBuilds
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly audioEnabled: boolean
  readonly musicVolume?: number
  readonly soundEffectsVolume?: number
  readonly hapticsEnabled: boolean
  readonly dynamicZoomEnabled: boolean
  readonly comfortCameraEnabled?: boolean
  readonly graphicsQuality?: GraphicsQuality
  /** Device-local rendering cap; does not affect race simulation. */
  readonly frameRateLimit?: FrameRateLimit
  readonly showFps?: boolean
  readonly showGhost?: boolean
  /** Device-local preferred neon color; absent follows the equipped paint. */
  readonly neonColor?: PaintColor
  /** Device-local decorative artwork, independent of owned/equipped cards. */
  readonly avatarPlacements?: AvatarPlacements
  readonly steeringLayout?: 'drag' | 'buttons'
  readonly steeringHand?: 'left' | 'right'
  readonly controlSize?: 'standard' | 'large' | 'custom'
  /** Device-local overrides for the touch HUD. */
  readonly touchLayouts?: TouchLayouts
  readonly steeringSensitivity?: SteeringSensitivity
  readonly pedalMode?: PedalMode
  readonly raceLaps?: RaceLapCount
  readonly raceMode?: 'normal' | 'ghost' | 'time-trial' | 'boost-practice'
  readonly playerIdentity?: PlayerIdentity
  /** Device-local starter avatar until account progress supplies an explicit selection. */
  readonly profileAvatarId?: string | null
  readonly profileAvatarPendingOwner?: string
  readonly displayName?: string
  readonly creatorId?: string
  /** Personal library ordering, never part of a shared track's geometry. */
  readonly favoriteTrackIds?: readonly string[]
}

export interface PreferencesStore {
  load(): Preferences
  save(preferences: Preferences): boolean
}

export interface LastRace {
  readonly trackId: TrackId
  readonly course: string
  readonly challenge?: import('@/domain/progression/inboxChallengeOrigin').InboxChallengeOrigin
  readonly setup: RaceSetup
}

export interface LastRaceStore {
  load(): LastRace | null
  save(race: LastRace): boolean
}

export interface CupStore {
  load(): CupProgress
  save(progress: CupProgress): boolean
}
