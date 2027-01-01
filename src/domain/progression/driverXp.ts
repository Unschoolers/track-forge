import { CAREER_REACTIONS, isCareerReactionId, type CareerReaction } from './careerReactions.js'
import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { validDriftMastery, type DriftMastery } from './driftMastery.js'

/** Compiled road centerline length for one lap or stage, not total race distance. */
export const MIN_DRIVER_XP_COURSE_LENGTH = 3000

export function isDriverXpCourseLengthEligible(length: number): boolean {
  return Number.isFinite(length) && length >= MIN_DRIVER_XP_COURSE_LENGTH
}

export const DRIVER_XP = {
  finish: 25,
  win: 25,
  hardWin: 50,
  cleanFinish: 15,
  beatPersonalGhost: 35,
  masteryStar: 250,
  fullMastery: 500,
} as const

export interface DriverLevel {
  readonly level: number
  readonly xp: number
  readonly required: number
}

export const MAX_DRIVER_LEVEL = 50
export const DRIVER_REWARD_POLICY = 2

/** Cost to reach a particular level (1-based). */
export function driverLevelCost(level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > MAX_DRIVER_LEVEL) throw new RangeError('Invalid driver level.')
  return 1000 + 100 * (level - 1)
}

export function driverLevelThreshold(level: number): number {
  if (!Number.isInteger(level) || level < 0 || level > MAX_DRIVER_LEVEL) throw new RangeError('Invalid driver level.')
  let xp = 0
  for (let next = 1; next <= level; next++) xp += driverLevelCost(next)
  return xp
}

/** Lifetime XP remains uncapped; level 50 has a full progress meter. */
export function driverLevel(totalXp: number): DriverLevel {
  if (!Number.isSafeInteger(totalXp) || totalXp < 0) throw new RangeError('Invalid lifetime XP.')
  let level = 0
  let xp = totalXp
  while (level < MAX_DRIVER_LEVEL) {
    const required = driverLevelCost(level + 1)
    if (xp < required) return { level, xp, required }
    xp -= required
    level++
  }
  const required = driverLevelCost(MAX_DRIVER_LEVEL)
  return { level, xp: required, required }
}

/** Every newly claimed level uses the capped reward; old receipts keep policy 1. */
export function driverLevelRewardCans(previousLevel: number, reachedLevel: number, policy: 1 | 2 = DRIVER_REWARD_POLICY): number {
  if (!Number.isInteger(previousLevel) || !Number.isInteger(reachedLevel) ||
      previousLevel < 0 || reachedLevel < previousLevel || reachedLevel > MAX_DRIVER_LEVEL)
    throw new RangeError('Invalid driver reward levels.')
  let cans = 0
  for (let level = previousLevel + 1; level <= reachedLevel; level++) {
    cans += policy === 1 ? 5 * level : Math.min(25, 5 * level)
  }
  return cans
}

export interface TrackMastery {
  readonly winningCars: readonly CarId[]
  readonly hardWin: boolean
  readonly cleanFinish: boolean
  readonly beatPersonalGhost: boolean
}

export const MAX_DRIVER_MASTERY_COURSES = 4096

export interface DriverProgressSnapshot {
  readonly totalXp: number
  readonly claimedLevels?: readonly number[]
  readonly giftedReactionIds?: readonly CareerReaction[]
  /** Highest reaction milestone reached before the XP curve changed. */
  readonly legacyReactionLevel?: number
  readonly mastery: Readonly<Record<string, TrackMastery>>
  readonly driftMastery?: Readonly<Record<string, DriftMastery>>
}

/** The existing bounded Career collection now covers both disciplines. */
export function hasDriverMasteryCapacity(progress: DriverProgressSnapshot): boolean {
  return Object.keys(progress.mastery).length + Object.keys(progress.driftMastery ?? {}).length < MAX_DRIVER_MASTERY_COURSES
}

/** Only used to grandfather existing reaction entitlements; never awards XP or paint. */
export function legacyDriverLevel(totalXp: number): number {
  let level = 0
  let remaining = totalXp
  while (level < MAX_DRIVER_LEVEL) {
    const cost = Math.min(2000, 500 + 50 * level)
    if (remaining < cost) break
    remaining -= cost
    level++
  }
  return level
}

export function isDriverRewardLevel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 &&
    value <= MAX_DRIVER_LEVEL
}

export function claimableDriverLevels(progress: DriverProgressSnapshot): number[] {
  return Array.from({ length: driverLevel(progress.totalXp).level }, (_, index) => index + 1)
    .filter(level => !progress.claimedLevels?.includes(level))
}

export function validDriverCourse(value: unknown): value is string {
  return typeof value === 'string' && /^v3:(?:point-to-point:)?[a-f0-9]{16}$/.test(value)
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validTrackMastery(value: unknown): value is TrackMastery {
  if (!object(value) || !Array.isArray(value.winningCars) || value.winningCars.length > CAR_IDS.length ||
      !value.winningCars.every(isCarId) || new Set(value.winningCars).size !== value.winningCars.length) return false
  return typeof value.hardWin === 'boolean' && (!value.hardWin || value.winningCars.length > 0) &&
    typeof value.cleanFinish === 'boolean' && typeof value.beatPersonalGhost === 'boolean'
}

function validLegacyReactionLevel(value: unknown, totalXp: number): value is number | undefined {
  return value === undefined || value === 0 || (isDriverRewardLevel(value) && value <= legacyDriverLevel(totalXp))
}

function validGiftedReactions(value: unknown): value is readonly CareerReaction[] | undefined {
  return value === undefined || (Array.isArray(value) && value.length <= Object.keys(CAREER_REACTIONS).length && value.every(isCareerReactionId) && new Set(value).size === value.length)
}

/** Reject malformed cloud snapshots rather than resetting earned progression. */
export function decodeDriverProgress(value: unknown): DriverProgressSnapshot | undefined {
  if (!object(value) || typeof value.totalXp !== 'number' || !Number.isSafeInteger(value.totalXp) ||
      value.totalXp < 0 || !object(value.mastery)) return undefined
  const gifted = value.giftedReactionIds
  if (!validGiftedReactions(gifted)) return undefined
  const claimed = value.claimedLevels
  const legacyReactionLevel = value.legacyReactionLevel
  if (!validLegacyReactionLevel(legacyReactionLevel, value.totalXp)) return undefined
  const highestClaimable = Math.max(driverLevel(value.totalXp).level, legacyReactionLevel ?? legacyDriverLevel(value.totalXp))
  if (claimed !== undefined && (!Array.isArray(claimed) ||
      !claimed.every(level => isDriverRewardLevel(level) && level <= highestClaimable) ||
      new Set(claimed).size !== claimed.length)) return undefined
  const maps = decodeMasteryMaps(value.mastery, value.driftMastery)
  if (!maps) return undefined
  return { totalXp: value.totalXp, ...maps, ...(gifted === undefined ? {} : { giftedReactionIds: gifted }), ...(claimed === undefined ? {} : { claimedLevels: claimed }),
    ...(legacyReactionLevel === undefined ? {} : { legacyReactionLevel }) }
}

function decodeMasteryMaps(race: Record<string, unknown>, drift: unknown): Pick<DriverProgressSnapshot, 'mastery' | 'driftMastery'> | undefined {
  const entries = Object.entries(race)
  if (entries.length > MAX_DRIVER_MASTERY_COURSES) return undefined
  const mastery: Record<string, TrackMastery> = {}
  for (const [course, progress] of entries) {
    if (!validDriverCourse(course) || !validTrackMastery(progress)) return undefined
    mastery[course] = progress
  }
  if (drift === undefined) return { mastery }
  const driftMastery = decodeDriftMastery(drift, entries.length)
  return driftMastery ? { mastery, driftMastery } : undefined
}

function decodeDriftMastery(value: unknown, raceCount: number): Readonly<Record<string, DriftMastery>> | undefined {
  if (!object(value)) return undefined
  const entries = Object.entries(value)
  if (raceCount + entries.length > MAX_DRIVER_MASTERY_COURSES) return undefined
  const mastery: Record<string, DriftMastery> = {}
  for (const [course, progress] of entries) {
    if (!validDriverCourse(course) || !validDriftMastery(progress)) return undefined
    mastery[course] = progress
  }
  return mastery
}

export function emptyTrackMastery(): TrackMastery {
  return { winningCars: [], hardWin: false, cleanFinish: false, beatPersonalGhost: false }
}

export function masteryObjectiveStates(mastery: TrackMastery) {
  return { win: mastery.winningCars.length > 0, hard: mastery.hardWin, clean: mastery.cleanFinish,
    ghost: mastery.beatPersonalGhost, allCars: CAR_IDS.every(car => mastery.winningCars.includes(car)) }
}

export function masteryStars(mastery: TrackMastery): number {
  return Object.values(masteryObjectiveStates(mastery)).filter(Boolean).length
}

/** Canonical facts from an eligible, completed race, not an XP amount supplied by a client. */
export interface DriverRaceFacts {
  readonly car: CarId
  readonly competitiveWin: boolean
  readonly hardDifficulty: boolean
  readonly recoveryFree: boolean
  readonly beatPersonalGhost: boolean
}

export const GHOST_MASTERY_REASONS = ['not-ghost-race', 'non-personal-or-unknown-origin',
  'not-beaten', 'already-mastered', 'mastery-limit', 'awarded'] as const
export type GhostMasteryReason = (typeof GHOST_MASTERY_REASONS)[number]
export function isGhostMasteryReason(value: unknown): value is GhostMasteryReason {
  return GHOST_MASTERY_REASONS.some(reason => reason === value)
}

export interface DriverXpBreakdown {
  readonly finish: number
  readonly win: number
  readonly hardWin: number
  readonly cleanFinish: number
  readonly beatPersonalGhost: number
  readonly masteryStars: number
  readonly fullMastery: number
}

export interface DriverRaceAward {
  readonly breakdown: DriverXpBreakdown
  readonly mastery: TrackMastery
  readonly newStars: number
  readonly masteryBonus: number
  readonly xp: number
}

/** Pure award policy. The persistence owner must deduplicate races and select
 * the canonical course revision/direction before applying this calculation. */
export function driverRaceAward(previous: TrackMastery, race: DriverRaceFacts): DriverRaceAward {
  const hardWin = race.competitiveWin && race.hardDifficulty
  const mastery: TrackMastery = {
    winningCars: race.competitiveWin && !previous.winningCars.includes(race.car)
      ? [...previous.winningCars, race.car] : previous.winningCars,
    hardWin: previous.hardWin || hardWin,
    cleanFinish: previous.cleanFinish || race.recoveryFree,
    beatPersonalGhost: previous.beatPersonalGhost || race.beatPersonalGhost,
  }
  const before = masteryStars(previous)
  const after = masteryStars(mastery)
  const newStars = after - before
  const breakdown = {
    finish: DRIVER_XP.finish, win: race.competitiveWin ? DRIVER_XP.win : 0,
    hardWin: hardWin ? DRIVER_XP.hardWin : 0, cleanFinish: race.recoveryFree ? DRIVER_XP.cleanFinish : 0,
    beatPersonalGhost: race.beatPersonalGhost ? DRIVER_XP.beatPersonalGhost : 0,
    masteryStars: newStars * DRIVER_XP.masteryStar,
    fullMastery: before < 5 && after === 5 ? DRIVER_XP.fullMastery : 0,
  }
  const masteryBonus = breakdown.masteryStars + breakdown.fullMastery
  const xp = Object.values(breakdown).reduce((total, amount) => total + amount, 0)
  return { mastery, newStars, masteryBonus, xp, breakdown }
}
